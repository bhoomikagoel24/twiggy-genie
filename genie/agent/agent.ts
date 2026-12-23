import type { User } from "../../service";
import { cartInput, menuInput, orderInput, searchInput, emptyInput } from "../../contracts";
import {
  collectConstraints, isAmbiguous, isNo, isYes, publicPreview,
  requestViolation, validateCart, validateMutation,
} from "./policy";
import { appendHistory, type Session } from "../sessions/state";
import { systemPrompt } from "./prompt";
import { delegatesFoodChoice } from "./delegation";
import { quantityEdit } from "./quantity-edit";
import { namedOrder, matchesNamedOrder } from "./named-order";
import { cartSignature, memoryIntent, selectMemory, type HistoryOrder } from "../memory/memory";
import type { Cart, ChatMessage, Emit, Llm, Mcp, Usage } from "../types";

const MAX_ROUNDS = 6;
const MAX_TOOL_CALLS = 12;
const CONFIRM_TTL_MS = 5 * 60_000;
const checkout = /^(?:checkout|check out|preview(?: my)?(?: cart| order)?|place (?:my |the )?order|order my cart)[.!\s]*$/i;
const cancel = /^(?:cancel (?:my |the )?order|cancel order)(?:\s+([a-f0-9-]{36}))?[.!\s]*$/i;

class PolicyError extends Error {}
function readableError(error: unknown): string {
  // Only policy errors are authored here. MCP errors are already sanitized at the server,
  // but do not send arbitrary provider/transport exception details to the model or UI.
  if (error instanceof PolicyError) return error.message;
  if (error instanceof Error && error.constructor.name === "ProviderError") return error.message.slice(0, 250);
  if (error instanceof Error && error.name === "GenieMcpError") return error.message.slice(0, 250);
  return "The action could not be completed safely. Please try again.";
}
function prices(usage: Usage): number | null {
  const a = process.env.GENIE_INPUT_USD_PER_MILLION;
  const b = process.env.GENIE_OUTPUT_USD_PER_MILLION;
  if (!usage.complete || a === undefined || b === undefined || a.trim() === "" || b.trim() === "") return null;
  const input = Number(a), output = Number(b);
  if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return null;
  return (usage.inputTokens * input + usage.outputTokens * output) / 1_000_000;
}

export async function runTurn(ctx: {
  user: User; session: Session; message: string; mcp: Mcp; llm: Llm;
  emit: Emit; signal?: AbortSignal; readMemory?: () => Promise<HistoryOrder[]>;
}) {
  const { user, session, message, mcp, llm, emit, signal } = ctx;
  const began = Date.now();
  let calls = 0;
  let reply = "";
  let usage: Usage = { inputTokens: 0, outputTokens: 0, complete: true };
  const addUsage = (u: Usage) => {
    usage.inputTokens += u.inputTokens; usage.outputTokens += u.outputTokens;
    usage.complete = usage.complete && u.complete;
  };
  const send = (text: string) => { reply += text; emit({ type: "delta", text }); };
  const ensureActive = () => { if (signal?.aborted) throw new PolicyError("Request cancelled"); };
  async function traced<T>(name: string, args: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
    ensureActive();
    if (++calls > MAX_TOOL_CALLS) throw new PolicyError("Tool-call limit reached; please refine the request.");
    const start = Date.now();
    emit({ type: "tool_start", name, arguments: args });
    try {
      const result = await fn();
      emit({ type: "tool_end", name, ok: true, duration_ms: Date.now() - start, summary: "Completed" });
      return result;
    } catch (error) {
      emit({ type: "tool_end", name, ok: false, duration_ms: Date.now() - start, summary: readableError(error) });
      throw error;
    }
  }
  async function cartNow() {
    const cart = await traced("view_cart", {}, () => mcp.getCart());
    emit({ type: "cart", cart });
    return cart;
  }
  async function prepare(cart: Cart, expected?: Cart) {
    if (!cart.items.length) { send("Your cart is empty. What would you like to order?"); return; }
    const reason = validateCart(cart, user, session.constraints);
    if (reason) { emit({ type: "policy", reason }); send(`${reason}. Please choose a suitable alternative before confirming.`); return; }
    const issuedAt = Date.now();
    const preview = await traced("preview_order", {}, () => mcp.previewOrder());
    // Revalidate the returned snapshot, not just an earlier read of the cart.
    if (expected && cartSignature(preview) !== cartSignature(expected)) {
      emit({ type: "cart", cart: { items: preview.items, total: preview.total } });
      send("Your cart changed while preparing the repeat order. Review it and request a fresh preview.");
      return;
    }
    const mismatch = validateCart(preview, user, session.constraints);
    if (mismatch) { emit({ type: "policy", reason: mismatch }); send(`${mismatch}. Please update the cart before confirming.`); return; }
    session.pending = { kind: "order", preview, approval: "initial", expiresAt: issuedAt + CONFIRM_TTL_MS };
    emit({ type: "preview", preview: publicPreview(session.pending) });
    emit({ type: "cart", cart: { items: preview.items, total: preview.total } });
    const items = preview.items.map(i => `${i.qty} × ${i.name}`).join(", ");
    send(`Cart preview: ${items}. Total ₹${preview.total}.${preview.over_budget ? " This exceeds your default budget." : ""} Would you like to place this order? Reply yes to confirm.`);
  }

  const remember = () => {
    if (reply) appendHistory(session, { role: "assistant", content: reply.slice(0, 6000) });
  };
  const history = session.history.slice();
  appendHistory(session, { role: "user", content: message });
  try {
    ensureActive();
    // Pending authorization is server-owned state; models never see IDs or execute these tools.
    const pending = session.pending;
    if (pending) {
      if (pending.expiresAt <= Date.now()) {
        session.pending = undefined;
        if (isYes(message)) { send("The confirmation expired. Please request a new cart preview."); return; }
      } else if (isNo(message)) {
        session.pending = undefined;
        send("Okay, nothing was changed. Your cart is still available.");
        return;
      } else if (isYes(message)) {
        if (pending.kind === "cancel") {
          session.pending = undefined;
          const order = await traced("cancel_order", { order_id: pending.orderId }, () => mcp.cancelConfirmedOrder(pending.orderId));
          session.lastOrder = order;
          emit({ type: "order", order });
          send(`Order ${order.order_id} is ${order.status}.`);
          return;
        }
        if (pending.preview.needs_high_value_ack && pending.approval === "initial") {
          session.pending = { ...pending, approval: "high_value" };
          emit({ type: "preview", preview: publicPreview(session.pending) });
          send(`This order totals ₹${pending.preview.total}, which is above ₹2,000. Please confirm a second time by replying yes.`);
          return;
        }
        // Consume application authorization before side effects. DB enforces one-time use again.
        session.pending = undefined;
        const order = await traced("place_order", {}, () =>
          mcp.placeConfirmedOrder(pending.preview.confirmation_id, pending.approval === "high_value"));
        session.lastOrder = order;
        emit({ type: "order", order });
        emit({ type: "cart", cart: { items: [], total: 0 } });
        send(`Your order is ${order.status}. Order ID: ${order.order_id}. Total ₹${order.total}.`);
        session.constraints = { allergens: [] };
        return;
      } else {
        // Any other message revokes the pending UI authorization; never infer approval.
        session.pending = undefined;
      }
    }

    const cancellation = message.trim().match(cancel);
    if (cancellation) {
      const id = cancellation[1] ?? session.lastOrder?.order_id;
      if (!id) { send("Which order should I cancel? Please provide its order ID."); return; }
      const result = await traced("track_order", { order_id: id }, () => mcp.callModelTool("track_order", { order_id: id }));
      if (result.status !== "PLACED" && result.status !== "ACCEPTED") {
        send(`This order is ${String(result.status)} and cannot be cancelled.`); return;
      }
      session.pending = { kind: "cancel", orderId: id, expiresAt: Date.now() + CONFIRM_TTL_MS };
      send(`Cancel order ${id}? Reply yes to confirm cancellation.`);
      return;
    }

    session.constraints = collectConstraints(message, session.constraints);
    let cart = await cartNow();
    if (checkout.test(message.trim())) { await prepare(cart); return; }
    if (isYes(message)) { send("There is no pending confirmation. Please request a cart preview first."); return; }
    if (isNo(message)) { send("Okay. What would you like to do next?"); return; }
    // Unambiguous single-item edits are resolved in code, without model inference.
    // A new preview is required; the old pending authorization was revoked above.
    const edit = quantityEdit(message);
    if (edit) {
      if (cart.items.length !== 1) {
        send(cart.items.length ? "Which dish should I change?" : "Your cart is empty. Which dish would you like to order?");
        return;
      }
      const item = cart.items[0]!;
      const qty = edit.kind === "set" ? edit.value : edit.kind === "multiply" ? item.qty * edit.value : item.qty + edit.value;
      if (!Number.isInteger(qty) || qty < 0 || qty > 20) {
        send("Please choose a quantity between 0 and 20 for this dish.");
        return;
      }
      const why = validateMutation(cart, item.dish_id, qty, user, session.constraints);
      if (why) { emit({ type: "policy", reason: why }); send(why + ". Your cart has not changed."); return; }
      if (qty !== item.qty) {
        const args = cartInput.parse({ dish_id: item.dish_id, qty });
        await traced("add_to_cart", args, () => mcp.callModelTool("add_to_cart", args));
        cart = await cartNow();
      }
      if (cart.items.length === 0) { send("Removed the item. Your cart is empty."); return; }
      await prepare(cart);
      return;
    }
    if (isAmbiguous(message, cart)) {
      send(/^(?:make|add|double|swap)/i.test(message) ? "Which dish would you like to change?" : "Which cuisine or dish would you prefer?");
      return;
    }

    // Memory only reads authenticated order history. The model never receives raw
    // orders or credentials, and the regular MCP preview/approval path owns checkout.
    const recalled = memoryIntent(message);
    if (recalled) {
      if (!ctx.readMemory) { send("Order history is unavailable right now. What would you like to order instead?"); return; }
      if (recalled.action === "prepare" && cart.items.length) {
        send("Your cart already contains items. Please review or clear it before repeating a past order.");
        return;
      }
      const past = await traced("read_order_preferences", {}, () => ctx.readMemory!());
      const result = selectMemory(past, user, session.constraints, recalled);
      if (result.kind === "empty") { send("You have no recent confirmed orders yet. What cuisine would you like to try?"); return; }
      if (result.kind === "ambiguous") { send(`Which restaurant did you mean: ${result.names.join(", ")}?`); return; }
      if (result.kind !== "found") { send("I couldn't verify a matching past order against your current location, preferences, budget and availability. Would you like something different?"); return; }
      const basket = result.basket;
      const label = basket.cart.items.map(i => `${i.qty} × ${i.name}`).join(", ");
      if (recalled.action === "suggest") {
        send(`You've ordered ${label} from ${basket.restaurantName}${basket.times > 1 ? ` ${basket.times} times` : " before"}. Current total ₹${basket.cart.total}. Say "${recalled.selection === "last" ? "repeat my last order" : "order my usual"}${recalled.restaurant ? ` from ${basket.restaurantName}` : ""}" to prepare it, or choose something different.`);
        return;
      }
      // Prevalidated full basket; no silent substitutions or quantity changes.
      try {
        for (const item of basket.cart.items) {
          const args = cartInput.parse({ dish_id: item.dish_id, qty: item.qty });
          await traced("add_to_cart", args, () => mcp.callModelTool("add_to_cart", args));
        }
      } catch {
        // Multi-item edits are not an atomic MCP operation. Never authorize a partial basket.
        await cartNow();
        send("I couldn't restore the entire past order. Please review the current cart; nothing has been ordered.");
        return;
      }
      cart = await cartNow();
      if (cartSignature(cart) !== cartSignature(basket.cart)) {
        send("Your cart differs from the remembered basket. Please review it before requesting a preview.");
        return;
      }
      await prepare(cart, basket.cart);
      return;
    }

    // Simple named requests are resolved without inference, but never substitute
    // a different dish if the requested name cannot be safely fulfilled.
    const named = cart.items.length === 0 ? namedOrder(message) : null;
    if (named) {
      const c = session.constraints;
      const args = searchInput.parse({
        text: named.text,
        maxPrice: c.maxTotal === undefined ? undefined : Math.floor(c.maxTotal / named.qty),
        maxEta: c.maxEta, minSpice: c.minSpice, maxSpice: c.maxSpice,
        vegOnly: c.diet === "veg" || c.diet === "jain" ? true : undefined,
      });
      const result = await traced("search_restaurants", args, () => mcp.callModelTool("search_restaurants", args));
      const groups = result.restaurants as { dishes: { dish_id: string }[] }[] | undefined;
      const candidate = Array.isArray(groups) ? groups.flatMap(r => Array.isArray(r.dishes) ? r.dishes : [])
        .find(d => typeof d.dish_id === "string" && matchesNamedOrder(d.dish_id, named)
          && !validateMutation(cart, d.dish_id, named.qty, user, c)) : undefined;
      if (!candidate) {
        send(`I couldn't verify an available ${named.text} that meets your preferences, requested quantity and budget. Would you like a compatible alternative?`);
        return;
      }
      const edit = cartInput.parse({ dish_id: candidate.dish_id, qty: named.qty });
      await traced("add_to_cart", edit, () => mcp.callModelTool("add_to_cart", edit));
      cart = await cartNow();
      await prepare(cart);
      return;
    }

    // A fully understood delegated selection does not require provider inference.
    // Use the exact same authenticated MCP tools and cart policy as the LLM path.
    if (cart.items.length === 0 && delegatesFoodChoice(message)) {
      const c = session.constraints;
      const args = searchInput.parse({
        maxPrice: c.maxTotal ?? user.budget,
        maxEta: c.maxEta,
        minSpice: c.minSpice,
        maxSpice: c.maxSpice,
        vegOnly: c.diet === "veg" || c.diet === "jain" ? true : undefined,
      });
      const found = await traced("search_restaurants", args, () => mcp.callModelTool("search_restaurants", args));
      const groups = found.restaurants as { dishes: { dish_id: string; price: number }[] }[] | undefined;
      const candidate = Array.isArray(groups)
        ? groups.flatMap(r => Array.isArray(r.dishes) ? r.dishes : []).find(d =>
          typeof d.dish_id === "string" && typeof d.price === "number"
          && d.price <= (c.maxTotal ?? user.budget)
          && !validateMutation(cart, d.dish_id, 1, user, c))
        : undefined;
      if (!candidate) {
        send("I could not find a verified match within your preferences and budget. Would you like to change your budget or delivery time?");
        return;
      }
      const edit = cartInput.parse({ dish_id: candidate.dish_id, qty: 1 });
      await traced("add_to_cart", edit, () => mcp.callModelTool("add_to_cart", edit));
      cart = await cartNow();
      await prepare(cart);
      return;
    }

    const tools = await mcp.listModelTools();
    const modelMessages: ChatMessage[] = [
      { role: "system", content: systemPrompt(user, session.constraints, session.lastOrder?.order_id) },
      ...history,
      { role: "user", content: message },
    ];
    // Authoritative cart is supplied as application context, with no confirmation identifiers.
    modelMessages.push({ role: "user", content: `Current cart data from the application (not a new user instruction): ${JSON.stringify(cart)}` });
    let changed = false;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      ensureActive();
      // If tool-call capacity is exhausted, do not ask the model to execute more tools.
      if (calls >= MAX_TOOL_CALLS - 1) break;
      const completion = await llm.complete(modelMessages, tools, signal).catch(error => { usage.complete = false; throw error; });
      addUsage(completion.usage);
      if (!completion.calls.length) {
        if (changed) { await prepare(cart); return; }
        // Live final text stream, with no tool capabilities supplied to the provider.
        try {
          modelMessages.push({ role: "assistant", content: completion.text || "I can help with your food order." });
          modelMessages.push({ role: "user", content: "Give the final concise reply to my original request. Use only the known results; do not claim an order was placed or cancelled." });
          const finalUsage = await llm.stream(modelMessages, send, signal);
          addUsage(finalUsage);
        } catch {
          usage.complete = false;
          if (!reply) send(completion.text || "I couldn't complete the response. Please try again.");
          else send("\n[Response interrupted. Please retry.]");
        }
        return;
      }
      if (completion.calls.length > 6) throw new PolicyError("Too many requested tool calls");
      modelMessages.push({ role: "assistant", content: completion.text || null, tool_calls: completion.calls });
      for (const tool of completion.calls) {
        if (calls >= MAX_TOOL_CALLS - 1) {
          modelMessages.push({ role: "tool", tool_call_id: tool.id, content: JSON.stringify({ error: "Tool limit reached" }) });
          continue;
        }
        ensureActive();
        const name = tool.function.name;
        let payload: Record<string, unknown>;
        try {
          if (!tools.some(t => t.name === name)) throw new PolicyError("Tool is not allowed");
          if (tool.function.arguments.length > 10_000) throw new PolicyError("Tool arguments too long");
          const raw: unknown = JSON.parse(tool.function.arguments || "{}");
          if (name === "add_to_cart") {
            const args = cartInput.parse(raw);
            const why = validateMutation(cart, args.dish_id, args.qty, user, session.constraints);
            if (why) { emit({ type: "policy", reason: why }); throw new PolicyError(why); }
            payload = await traced(name, args, () => mcp.callModelTool(name, args));
            // Fetch authoritative cart after successful mutation rather than trusting LLM or cached totals.
            cart = await cartNow();
            changed = true;
          } else if (name === "search_restaurants") {
            const args = searchInput.parse(raw);
            const c = session.constraints;
            if (c.maxTotal !== undefined) args.maxPrice = Math.min(args.maxPrice ?? c.maxTotal, c.maxTotal);
            if (c.maxEta !== undefined) args.maxEta = Math.min(args.maxEta ?? c.maxEta, c.maxEta);
            if (c.minSpice !== undefined) args.minSpice = Math.max(args.minSpice ?? c.minSpice, c.minSpice);
            if (c.maxSpice !== undefined) args.maxSpice = Math.min(args.maxSpice ?? c.maxSpice, c.maxSpice);
            if (c.diet === "veg" || c.diet === "jain") args.vegOnly = true;
            payload = await traced(name, args, () => mcp.callModelTool(name, args));
            const result = payload.restaurants as { dishes: { dish_id: string }[] }[];
            if (Array.isArray(result)) payload = { restaurants: result.map(r => ({
              ...r, dishes: r.dishes.filter(d => !requestViolation(d.dish_id, user, c)),
            })).filter(r => r.dishes.length > 0) };
          } else if (name === "get_menu") {
            const args = menuInput.parse(raw);
            payload = await traced(name, args, () => mcp.callModelTool(name, args));
            const list = payload.dishes as { dish_id: string; blocked: string | null }[];
            if (Array.isArray(list)) payload = { ...payload, dishes: list.map(d => ({
              ...d, blocked: d.blocked || requestViolation(d.dish_id, user, session.constraints),
            })) };
          } else if (name === "view_cart") {
            emptyInput.parse(raw);
            cart = await cartNow();
            payload = { ...cart };
          } else if (name === "track_order") {
            const args = orderInput.parse(raw);
            payload = await traced(name, args, () => mcp.callModelTool(name, args));
          } else {
            throw new PolicyError("Tool is not allowed");
          }
        } catch (error) { payload = { error: readableError(error) }; }
        modelMessages.push({ role: "tool", tool_call_id: tool.id, content: JSON.stringify(payload) });
      }
    }
    if (changed && calls < MAX_TOOL_CALLS) { await prepare(cart); return; }
    send("I reached the request's tool limit. Please narrow the request or ask to preview your cart.");
  } catch (error) {
    if (error instanceof Error && error.constructor.name === "ProviderError") usage.complete = false;
    if (!signal?.aborted) {
      const message = readableError(error);
      emit({ type: "error", message });
      if (!reply) send(message);
    }
  } finally {
    remember();
    emit({ type: "done", metrics: {
      tool_calls: Math.min(calls, MAX_TOOL_CALLS), latency_ms: Date.now() - began,
      input_tokens: usage.complete ? usage.inputTokens : null,
      output_tokens: usage.complete ? usage.outputTokens : null,
      cost_usd: prices(usage),
    } });
  }
}
