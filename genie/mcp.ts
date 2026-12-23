import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { Mcp, ToolDefinition } from "./types";

export const MODEL_TOOLS = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "track_order"] as const;
const allowed = new Set<string>(MODEL_TOOLS);
const cart = z.object({
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), qty: z.number(), price: z.number() })),
  total: z.number(),
});
const preview = cart.extend({
  confirmation_id: z.string(), needs_high_value_ack: z.boolean(), over_budget: z.boolean(),
});
const order = z.object({ order_id: z.string(), status: z.string(), total: z.number() });
type Result = { isError?: boolean; content?: { type: string; text?: string }[]; structuredContent?: Record<string, unknown> };

export class GenieMcpError extends Error {
  constructor(message: string) { super(message); this.name = "GenieMcpError"; }
}

export async function createGenieMcp(token: string): Promise<Mcp> {
  if (!/^[a-f0-9]{64}$/i.test(token)) throw new GenieMcpError("Invalid authentication token");
  const url = new URL(`http://127.0.0.1:${process.env.PORT || "3000"}/mcp`);
  const client = new Client({ name: "twiggy-genie", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` }, redirect: "error" },
  });
  try { await client.connect(transport); }
  catch (error) { await client.close().catch(() => undefined); throw error; }
  async function execute(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as Result;
    if (result.isError) {
      throw new GenieMcpError(result.content?.filter(c => c.type === "text").map(c => c.text ?? "").join(" ") || "MCP tool failed");
    }
    if (!result.structuredContent) throw new GenieMcpError("Missing structured tool response");
    return result.structuredContent;
  }
  return {
    async listModelTools(): Promise<ToolDefinition[]> {
      const { tools } = await client.listTools();
      const subset = tools.filter(t => allowed.has(t.name));
      if (subset.length !== MODEL_TOOLS.length) throw new GenieMcpError("Required MCP tools unavailable");
      return subset.map(t => {
        const { $schema: _dialect, ...inputSchema } = t.inputSchema as Record<string, unknown>;
        return { name: t.name, description: t.description ?? "", inputSchema };
      });
    },
    async callModelTool(name, args = {}) {
      if (!allowed.has(name)) throw new GenieMcpError("Tool is not permitted for autonomous execution");
      return execute(name, args);
    },
    async previewOrder() { return preview.parse(await execute("preview_order")); },
    async placeConfirmedOrder(id, ack = false) {
      return order.parse(await execute("place_order", { confirmation_id: id, acknowledge_high_value: ack }));
    },
    async cancelConfirmedOrder(id) { return order.parse(await execute("cancel_order", { order_id: id })); },
    async getCart() { return cart.parse(await execute("view_cart")); },
    async close() { await client.close(); },
  };
}
