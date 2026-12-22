import { createHash, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { pool } from "./db";
import { cityCentre } from "./catalog";
import * as svc from "./service";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const app = express();
app.use(express.json({ limit: "100kb" }));

const Profile = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()).max(20).default([]),
  city: z.string(), budget: z.number().int().positive().default(500),
});

app.post("/api/eval/token", async (req, res) => {
  try {
    const p = Profile.parse(req.body);
    const [lat, lng] = cityCentre(p.city);
    const { rows } = await pool.query(`insert into users (email,password_hash,city,lat,lng,diet,allergens,budget)
      values ($1,'!',$2,$3,$4,$5,$6,$7) returning id`,
      [`${randomUUID()}@eval.local`, p.city, lat, lng, p.diet, p.allergens, p.budget]);
    const token = randomBytes(32).toString("hex");
    await pool.query("insert into api_tokens values ($1,$2,now() + interval '7 days')", [sha(token), rows[0].id]);
    res.json({ token });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: "Could not create a test user. Check diet, city and budget." });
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
        return { isError: true, content: [{ type: "text" as const, text: (e as Error).message }] };
      }
    });

  tool("search_restaurants", "Find open restaurants and dishes that are safe for this user.",
    { name: z.string().optional(), text: z.string().optional(), cuisine: z.string().optional(),
      vegOnly: z.boolean().optional(), maxPrice: z.number().optional(), minRating: z.number().optional(),
      minSpice: z.number().optional(), maxEta: z.number().optional() },
    { restaurants: z.array(z.object({ id: z.string(), name: z.string(), cuisine: z.string(), dishes: z.array(dish) })) },
    (a) => svc.searchRestaurants(u, a));
  tool("get_menu", "Full menu. 'blocked' says why a dish is unsafe for this user.",
    { restaurant_id: z.string() },
    { id: z.string(), name: z.string(), open: z.boolean(), dishes: z.array(dish.extend({ blocked: z.string().nullable() })) },
    (a) => svc.menu(u, a.restaurant_id));
  tool("add_to_cart", "Set the quantity of a dish. Use 0 to remove it.",
    { dish_id: z.string(), qty: z.number().int().min(0).max(20).default(1) }, cartOut,
    (a) => svc.setItem(u, a.dish_id, a.qty));
  tool("view_cart", "Show the cart.", {}, cartOut, () => svc.viewCart(u));
  tool("preview_order", "Show this to the user and get a clear yes before place_order.", {},
    { ...cartOut, confirmation_id: z.string(), needs_high_value_ack: z.boolean(), over_budget: z.boolean() },
    () => svc.preview(u));
  tool("place_order", "Only after the user approved the preview. Above ₹2000, ask a second time.",
    { confirmation_id: z.string(), acknowledge_high_value: z.boolean().default(false) }, orderOut,
    (a) => svc.place(u, a.confirmation_id, a.acknowledge_high_value));
  tool("track_order", "Get order status.", { order_id: z.string() }, orderOut, (a) => svc.order(u, a.order_id));
  tool("cancel_order", "Cancel before preparation starts.", { order_id: z.string() }, orderOut,
    (a) => svc.order(u, a.order_id, true));
  return s;
}

app.post("/mcp", async (req, res) => {
  try {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const { rows } = token ? await pool.query(`select u.* from api_tokens t join users u on u.id=t.user_id
      where t.token_hash=$1 and t.expires_at > now()`, [sha(token)]) : { rows: [] };
    if (!rows[0]) return void res.status(401).json({ error: "Invalid or missing bearer token" });
    const server = build(rows[0]);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.status(500).json({ error: "Server error" });
  }
});
app.all("/mcp", (_req, res) => void res.status(405).end());

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Twiggy running on http://localhost:${port}/mcp`));
