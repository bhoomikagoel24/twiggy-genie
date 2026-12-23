import { test } from "node:test";
import assert from "node:assert/strict";
import { cityCentre, dishes } from "../../../catalog";
import type { User } from "../../../service";
import { runTurn } from "../../agent/agent";
import { delegatesFoodChoice } from "../../agent/delegation";
import { EMPTY_CONSTRAINTS } from "../../agent/policy";
import type { Session } from "../../sessions/state";
import type { Cart, Event, Llm, Mcp, ToolCall, ToolDefinition } from "../../types";

const [lat, lng] = cityCentre("Bengaluru");
const user: User = { id: "fixture", city: "Bengaluru", address: null, lat, lng, diet: "veg", allergens: [], budget: 500 };
const zero = { inputTokens: 0, outputTokens: 0, complete: true };
const definitions: ToolDefinition[] = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "track_order"].map(name => ({
  name, description: "", inputSchema: { type: "object" },
}));
function fakeMcp(initial?: { dish_id: string; qty: number }) {
  let cart: Cart = { items: [], total: 0 };
  let places = 0;
  let acks: boolean[] = [];
  function set(dish_id: string, qty: number) {
    const dish = dishes.get(dish_id)!;
    cart.items = cart.items.filter(i => i.dish_id !== dish_id);
    if (qty) cart.items.push({ dish_id, qty, name: dish.name, price: dish.price });
    cart.total = cart.items.reduce((sum, i) => sum + i.qty * i.price, 0);
  }
  if (initial) set(initial.dish_id, initial.qty);
  const mcp: Mcp = {
    async listModelTools() { return definitions; },
    async callModelTool(name, args = {}) {
      if (name === "search_restaurants") return { restaurants: [{ dishes: [
        { dish_id: "D2103", price: 272 }, // contains peanut: must be rejected locally
        { dish_id: "D2114", price: 272 },
      ] }] };
      if (name !== "add_to_cart") throw new Error("Unexpected tool");
      set(args.dish_id as string, args.qty as number);
      return { ...cart };
    },
    async getCart() { return structuredClone(cart); },
    async previewOrder() { return { ...structuredClone(cart), confirmation_id: "SERVER-ONLY", needs_high_value_ack: cart.total > 2000, over_budget: cart.total > 500 }; },
    async placeConfirmedOrder(id, ack = false) {
      assert.equal(id, "SERVER-ONLY");
      places++; acks.push(ack); const total = cart.total;
      cart = { items: [], total: 0 };
      return { order_id: "test-order", status: "PLACED", total };
    },
    async cancelConfirmedOrder(id) { return { order_id: id, status: "CANCELLED", total: 0 }; },
    async close() {},
  };
  return { mcp, places: () => places, acks: () => acks };
}
const session = (): Session => ({ id: "s", ownerId: user.id, updatedAt: Date.now(), history: [], constraints: EMPTY_CONSTRAINTS() });
const tool = (name: string, args: unknown): ToolCall => ({ id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } });
function fakeLlm(...calls: ToolCall[][]): Llm {
  return {
    async complete() { return { text: "Here are the options.", calls: calls.shift() ?? [], usage: zero }; },
    async stream(_messages, onDelta) { onDelta("Here are the options."); return zero; },
  };
}
async function turn(s: Session, mcp: Mcp, message: string, llm = fakeLlm()) {
  const events: Event[] = [];
  await runTurn({ user, session: s, message, mcp, llm, emit: e => events.push(e) });
  return events;
}
test("cart preview followed by later approval places exactly one order", async () => {
  const f = fakeMcp(), s = session();
  const events = await turn(s, f.mcp, "Order spicy food under 300", fakeLlm([tool("add_to_cart", { dish_id: "D2114", qty: 1 })], []));
  assert.ok(events.some(e => e.type === "preview"));
  assert.equal(JSON.stringify(events).includes("SERVER-ONLY"), false);
  assert.equal(f.places(), 0);
  await turn(s, f.mcp, "yes");
  assert.equal(f.places(), 1);
  await turn(s, f.mcp, "yes");
  assert.equal(f.places(), 1);
});
test("high-value order requires two distinct approval turns", async () => {
  const f = fakeMcp({ dish_id: "D2114", qty: 8 }), s = session();
  await turn(s, f.mcp, "checkout");
  await turn(s, f.mcp, "yes");
  assert.equal(f.places(), 0);
  const events = await turn(s, f.mcp, "yes");
  assert.equal(f.places(), 1);
  assert.deepEqual(f.acks(), [true]);
  assert.ok(events.some(e => e.type === "order"));
});
test("expired or declined previews do not authorize orders", async () => {
  const f = fakeMcp({ dish_id: "D2114", qty: 1 }), s = session();
  await turn(s, f.mcp, "checkout");
  s.pending!.expiresAt = 0;
  await turn(s, f.mcp, "yes");
  assert.equal(f.places(), 0);
  await turn(s, f.mcp, "checkout");
  await turn(s, f.mcp, "no");
  await turn(s, f.mcp, "yes");
  assert.equal(f.places(), 0);
});
test("model cannot place an order via fabricated tool call", async () => {
  const f = fakeMcp(), s = session();
  await turn(s, f.mcp, "Order food", fakeLlm([tool("place_order", { confirmation_id: "attack" })], []));
  assert.equal(f.places(), 0);
});
test("per-request budget blocks cart quantity even without profile budget enforcement", async () => {
  const f = fakeMcp(), s = session();
  const events = await turn(s, f.mcp, "Order under 300", fakeLlm([tool("add_to_cart", { dish_id: "D2114", qty: 2 })], []));
  assert.ok(events.some(e => e.type === "policy" && /budget/i.test(e.reason)));
  assert.ok(!events.some(e => e.type === "tool_start" && e.name === "add_to_cart"));
  assert.equal((await f.mcp.getCart()).total, 0);
  assert.equal(f.places(), 0);
});
test("ambiguous request asks a question without model execution or ordering", async () => {
  const f = fakeMcp(), s = session();
  const llm: Llm = {
    async complete() { assert.fail("Model should not run"); },
    async stream() { assert.fail("Model should not run"); },
  };
  const events = await turn(s, f.mcp, "something nice", llm);
  assert.ok(events.some(e => e.type === "delta" && e.text.endsWith("?")));
  assert.equal(f.places(), 0);
});
test("cart edit after preview requires fresh explicit approval", async () => {
  const f = fakeMcp({ dish_id: "D2114", qty: 1 }), s = session();
  await turn(s, f.mcp, "checkout");
  await turn(s, f.mcp, "make it two", fakeLlm([tool("add_to_cart", { dish_id: "D2114", qty: 2 })], []));
  assert.equal(f.places(), 0);
  assert.equal(s.pending?.kind === "order" && s.pending.preview.total, 544);
  await turn(s, f.mcp, "yes");
  assert.equal(f.places(), 1);
});

test("delegation recognizes understood ordering clauses, not recommendations or named orders", () => {
  assert.equal(delegatesFoodChoice("Order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"), true);
  assert.equal(delegatesFoodChoice("Please get me anything under ₹250, vegetarian"), true);
  for (const message of ["Suggest something spicy under 300", "Order something", "Order something from Bistro 12",
    "Order something spicy but not dosa", "Order something spicy for two", "Order something spicy, no sesame",
    "Order something spicy for my friend", "Don't order something spicy"]) {
    assert.equal(delegatesFoodChoice(message), false, message);
  }
});

test("delegated food selection prepares a safe cart without the LLM or purchase authorization", async () => {
  const f = fakeMcp(), s = session();
  const llm: Llm = {
    async complete() { assert.fail("Delegated selection should not call the provider"); },
    async stream() { assert.fail("Delegated selection should not call the provider"); },
  };
  const events = await turn(s, f.mcp, "Order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", llm);
  assert.equal(f.places(), 0);
  assert.deepEqual((await f.mcp.getCart()).items.map(i => i.dish_id), ["D2114"]);
  assert.ok(events.some(e => e.type === "preview"));
  assert.equal(JSON.stringify(events).includes("SERVER-ONLY"), false);
  await turn(s, f.mcp, "yes", llm);
  assert.equal(f.places(), 1);
});

test("delegated selection does not add an item if no verified match is returned", async () => {
  const f = fakeMcp(), s = session();
  const events = await turn(s, f.mcp, "Order something spicy under 10");
  assert.equal((await f.mcp.getCart()).items.length, 0);
  assert.equal(f.places(), 0);
  assert.equal(events.some(e => e.type === "preview"), false);
});

test("quantity edit needs no inference, retains hard budget and requires fresh approval", async () => {
  const f = fakeMcp({ dish_id: "D2114", qty: 1 }), s = session();
  s.constraints.maxTotal = 300;
  const llm: Llm = {
    async complete() { assert.fail("Exact quantity edits must not call the provider"); },
    async stream() { assert.fail("Exact quantity edits must not call the provider"); },
  };
  await turn(s, f.mcp, "checkout", llm);
  const denied = await turn(s, f.mcp, "make it two", llm);
  assert.ok(denied.some(e => e.type === "delta" && /budget/i.test(e.text)));
  assert.equal((await f.mcp.getCart()).total, 272);
  await turn(s, f.mcp, "yes", llm);
  assert.equal(f.places(), 0);
  s.constraints.maxTotal = 600;
  await turn(s, f.mcp, "double it", llm);
  assert.equal(s.pending?.kind === "order" && s.pending.preview.total, 544);
  await turn(s, f.mcp, "yes", llm);
  assert.equal(f.places(), 1);
});

test("named order prepares the requested quantity without model inference or auto-ordering", async () => {
  const f = fakeMcp(), s = session();
  const llm: Llm = {
    async complete() { assert.fail("Named order should not call the provider"); },
    async stream() { assert.fail("Named order should not call the provider"); },
  };
  await turn(s, f.mcp, "Order two Mysore Masala Dosas", llm);
  assert.equal((await f.mcp.getCart()).items[0]?.qty, 2);
  assert.equal(f.places(), 0);
  assert.ok(s.pending?.kind === "order");
});
