import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { checkDatabase, closeDatabase } from "./db";
import { databasePublicError } from "./infrastructure/database";
import { authenticate } from "./auth";
import { api, publicError } from "./api";
import { searchInput, menuInput, cartInput, placeInput, orderInput } from "./contracts";
import * as svc from "./service";
import { genieRouter } from "./genie/routes";
import { validateServerConfig, ConfigError } from "./infrastructure/config";
import { requestContext, mcpBoundary, concurrencyGate } from "./infrastructure/http";

const config = (() => {
  try { return validateServerConfig(); }
  catch (error) {
    console.error(JSON.stringify({ event: "invalid_configuration", reason: error instanceof ConfigError ? error.message : "Invalid server config" }));
    process.exit(1);
  }
})();
const app = express();
if (config.trustProxyHops > 0) app.set("trust proxy", config.trustProxyHops);
app.use(requestContext(config.httpLogging));
let draining = false;
const mcpCapacity = concurrencyGate(config.mcpConcurrency);
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
    ...(config.production ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
  });
  next();
});
// Validate the MCP HTTP boundary before parsing a body or querying the database.
app.use("/mcp", mcpBoundary(config));
app.use(express.json({ limit: "100kb" }));
app.use("/api", api);
app.use("/api/genie", genieRouter);
app.get("/health", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (draining) { res.status(503).json({ status: "unavailable" }); return; }
  if (await checkDatabase() && !draining) res.json({ status: "ok" });
  else res.status(503).json({ status: "unavailable" });
});

app.get("/live", (_req,res) => {
  res.set("Cache-Control","no-store").status(draining?503:200).json({status:draining?"unavailable":"ok"});
});

const item = z.object({ dish_id: z.string(), name: z.string(), qty: z.number(), price: z.number() });
const cartOut = { items: z.array(item), total: z.number() };
const orderOut = { order_id: z.string(), status: z.string(), total: z.number() };
const dish = z.object({ dish_id: z.string(), name: z.string(), price: z.number(), spice: z.number(), eta_min: z.number() });

function build(u: svc.User) {
  const s = new McpServer({ name: "twiggy", version: "1.0.0" });
  const tool = <I extends z.ZodRawShape>(name: string, description: string, input: I, output: z.ZodRawShape,
    run: (a: z.output<z.ZodObject<I>>) => unknown) =>
    s.registerTool(name, { description, inputSchema: input as z.ZodRawShape, outputSchema: output }, async (a: any) => {
      try {
        const out = (await run(a)) as Record<string, unknown>;
        return { content: [{ type: "text" as const, text: JSON.stringify(out) }], structuredContent: out };
      } catch (e) {
        return { isError: true, content: [{ type: "text" as const, text: publicError(e).message }] };
      }
    });

  tool("search_restaurants", "Find open restaurants and dishes that are safe for this user.",
    searchInput.shape,
    { restaurants: z.array(z.object({ id: z.string(), name: z.string(), cuisine: z.string(), dishes: z.array(dish) })) },
    (a) => svc.searchRestaurants(u, a));
  tool("get_menu", "Full menu. 'blocked' says why a dish is unsafe for this user.",
    menuInput.shape,
    { id: z.string(), name: z.string(), open: z.boolean(), dishes: z.array(dish.extend({ blocked: z.string().nullable() })) },
    (a) => svc.menu(u, a.restaurant_id));
  tool("add_to_cart", "Set the quantity of a dish. Use 0 to remove it.",
    cartInput.shape, cartOut,
    (a) => svc.setItem(u, a.dish_id, a.qty));
  tool("view_cart", "Show the cart.", {}, cartOut, () => svc.viewCart(u));
  tool("preview_order", "Show this to the user and get a clear yes before place_order.", {},
    { ...cartOut, confirmation_id: z.string(), needs_high_value_ack: z.boolean(), over_budget: z.boolean() },
    () => svc.preview(u));
  tool("place_order", "Only after the user approved the preview. Above ₹2000, ask a second time.",
    placeInput.shape, orderOut,
    (a) => svc.place(u, a.confirmation_id, a.acknowledge_high_value));
  tool("track_order", "Get order status.", orderInput.shape, orderOut, (a) => svc.order(u, a.order_id));
  tool("cancel_order", "Cancel before preparation starts.", orderInput.shape, orderOut,
    (a) => svc.order(u, a.order_id, true));
  return s;
}

app.post("/mcp", async (req, res) => {
  const release = mcpCapacity.acquire();
  if (!release) { res.set("Retry-After", "2").status(429).json({ error: "MCP server busy; retry later" }); return; }
  try {
    const user = await authenticate(req.headers.authorization);
    if (!user) return void res.status(401).json({ error: "Invalid or missing bearer token" });
    const server = build(user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.once("close", () => {
      void transport.close().catch(() => undefined);
      void server.close().catch(() => undefined);
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("MCP request failed", e instanceof Error ? e.name : typeof e);
    if (!res.headersSent) {
      const database=databasePublicError(e);
      res.status(database?.status??500).json({ error:database?.message??"Server error" });
    }
  } finally { release(); }
});
app.all("/mcp", (_req, res) => void res.status(405).end());

// One-origin production delivery: the same Express app serves the built web
// client. The Vite development proxy still forwards /api to this process.
const webDist = fileURLToPath(new URL("./frontend/dist/", import.meta.url));
if (config.production && !existsSync(fileURLToPath(new URL("./frontend/dist/index.html", import.meta.url)))) {
  console.error(JSON.stringify({ event: "frontend_build_missing", reason: "Build the frontend before starting in production" }));
  process.exit(1);
}
if (existsSync(webDist)) {
  app.use(express.static(webDist, {
    index: "index.html",
    setHeaders(res, path) {
      if (path.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      }
    },
  }));
}

const jsonError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  const database=databasePublicError(error);
  if(database){res.status(database.status).json({error:database.message});return;}
  const status = error?.status === 413 ? 413 : error?.status === 400 ? 400 : 500;
  res.status(status).json({ error: status === 413 ? "Request too large" : status === 400 ? "Invalid JSON" : "Internal server error" });
};
app.use(jsonError);

const port = config.port;
const listener = app.listen(port, () => console.log(`Twiggy running on http://localhost:${port}/mcp`));
// These bound incoming HTTP headers/body, not the duration of outgoing SSE.
listener.headersTimeout = 15_000;
listener.requestTimeout = 30_000;
listener.keepAliveTimeout = 5_000;
listener.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.code === "EADDRINUSE"
    ? `Port ${port} is already in use. Stop the existing Twiggy server before restarting.`
    : `Unable to start Twiggy (${error.code ?? "startup error"}).`);
  process.exit(1);
});

function shutdown(signal: "SIGINT" | "SIGTERM") {
  if (draining) return;
  draining = true;
  console.info(JSON.stringify({ event: "shutdown_started", signal }));
  // Let active requests complete, but never wait forever on a disconnected
  // browser, long-running SSE stream or a database operation.
  const deadline = setTimeout(() => {
    console.error(JSON.stringify({ event: "shutdown_deadline" }));
    listener.closeAllConnections();
    process.exit(1);
  }, 15_000);
  deadline.unref();
  listener.close(async () => {
    try {
      await closeDatabase();
      clearTimeout(deadline);
      console.info(JSON.stringify({ event: "shutdown_complete" }));
      process.exit(0);
    } catch {
      process.exit(1);
    }
  });
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
