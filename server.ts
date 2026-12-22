import express, { type ErrorRequestHandler } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { pool } from "./db";
import { authenticate } from "./auth";
import { api, publicError } from "./api";
import { searchInput, menuInput, cartInput, placeInput, orderInput } from "./contracts";
import * as svc from "./service";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.use("/api", api);
app.get("/health", async (_req, res) => {
  try {
    await pool.query("select 1");
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});

const item = z.object({ dish_id: z.string(), name: z.string(), qty: z.number(), price: z.number() });
const cartOut = { items: z.array(item), total: z.number() };
const orderOut = { order_id: z.string(), status: z.string(), total: z.number() };
const dish = z.object({ dish_id: z.string(), name: z.string(), price: z.number(), spice: z.number(), eta_min: z.number() });

function build(u: svc.User) {
  const s = new McpServer({ name: "twiggy", version: "1.0.0" });
  const tool = <I extends z.ZodRawShape>(name: string, description: string, input: I, output: z.ZodRawShape,
    run: (a: z.objectOutputType<I, z.ZodTypeAny>) => unknown) =>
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
  try {
    const user = await authenticate(req.headers.authorization);
    if (!user) return void res.status(401).json({ error: "Invalid or missing bearer token" });
    const server = build(user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("MCP request failed", e instanceof Error ? e.name : typeof e);
    if (!res.headersSent) res.status(500).json({ error: "Server error" });
  }
});
app.all("/mcp", (_req, res) => void res.status(405).end());

const jsonError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  const status = error?.status === 413 ? 413 : error?.status === 400 ? 400 : 500;
  res.status(status).json({ error: status === 413 ? "Request too large" : status === 400 ? "Invalid JSON" : "Internal server error" });
};
app.use(jsonError);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Twiggy running on http://localhost:${port}/mcp`));
