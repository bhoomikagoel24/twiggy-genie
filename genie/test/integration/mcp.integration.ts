import { test } from "node:test";
import assert from "node:assert/strict";
import { createGenieMcp, MODEL_TOOLS } from "../../mcp";

test("Genie exposes only model-safe tools through the real authenticated MCP connection", async t => {
  const response = await fetch("http://localhost:3000/api/eval/token", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 }),
  });
  assert.equal(response.status, 200);
  const { token } = await response.json() as { token: string };
  const mcp = await createGenieMcp(token);
  t.after(async () => mcp.close());
  assert.deepEqual((await mcp.listModelTools()).map(t => t.name).sort(), [...MODEL_TOOLS].sort());
  for (const name of ["preview_order", "place_order", "cancel_order"])
    await assert.rejects(mcp.callModelTool(name), /not permitted/);
  await mcp.callModelTool("add_to_cart", { dish_id: "D2114", qty: 1 });
  assert.equal((await mcp.getCart()).total, 272);
  assert.equal((await mcp.previewOrder()).total, 272);
});
