import { dishes, restaurants } from "../../catalog";
import { etaMin, violation, type Diet } from "../../core";
import type { User } from "../../service";
import type { Cart, Preview, PublicPreview } from "../types";

export type Constraints = { maxTotal?: number; maxEta?: number; minSpice?: number; maxSpice?: number; diet?: Diet; allergens: string[] };
export type Pending =
  | { kind: "order"; preview: Preview; approval: "initial" | "high_value"; expiresAt: number }
  | { kind: "cancel"; orderId: string; expiresAt: number };

export const EMPTY_CONSTRAINTS = (): Constraints => ({ allergens: [] });
export const isYes = (s: string) => /^(yes|yes please|confirm|confirmed|confirm order|go ahead|place (?:the |my )?order|haan|han|ha|ji haan|bilkul|kar do|हाँ|हां)[.!\s]*$/i.test(s.trim());
export const isNo = (s: string) => /^(no|no thanks|not now|don't order|do not order|cancel preview|nahi|nahin|नहीं)[.!\s]*$/i.test(s.trim());

/** Add supported explicit request constraints. Profile restrictions are never relaxed here. */
export function collectConstraints(message: string, previous: Constraints): Constraints {
  const s = message.toLowerCase();
  const next = { ...previous, allergens: [...previous.allergens] };
  const times = [...s.matchAll(/(?:within|under|below|in|up to|arrives? in)\s*(\d{1,3})\s*(?:minutes?|mins?|min)\b/g)];
  if (times.length) next.maxEta = Number(times.at(-1)![1]);
  const noTimes = s.replace(/(?:within|under|below|in|up to|arrives? in)\s*\d{1,3}\s*(?:minutes?|mins?|min)\b/g, "");
  const budget = noTimes.match(/(?:under|below|within|up to|at most|maximum|max|budget(?: is| of| to)?|not more than)\s*(?:₹\s*|rs\.?\s*|inr\s*)?((?:\d{1,3}(?:,\d{3})+|\d{1,6}))(?!\d|[,.]\d)(?:\s*(?:rupees|rs\.?|inr))?/);
  if (budget) {
    const amount = Number(budget[1]!.replaceAll(",", ""));
    if (Number.isSafeInteger(amount) && amount > 0) next.maxTotal = amount;
  }
  if (/\b(?:jain)\b/.test(s)) next.diet = "jain";
  else if (/\b(?:vegetarian|veggie|veg)\b/.test(s) && !/\bnon[ -]?veg/.test(s)) next.diet = "veg";
  else if (/\b(?:eggetarian|eggitarian)\b/.test(s)) next.diet = "eggetarian";
  if (/\b(?:spicy|teekha|tikha)\b/.test(s) && !/\b(?:less|not|mild|non)[ -]?(?:spicy|teekha|tikha)/.test(s)) { next.minSpice = 3; delete next.maxSpice; }
  if (/\b(?:less spicy|not spicy|mild)\b/.test(s)) {
    delete next.minSpice;
    // A relative request needs a known comparison; only explicit mild/not spicy sets a cap.
    if (/\b(?:not spicy|mild)\b/.test(s)) next.maxSpice = 2;
  }
  const aliases: [string, RegExp][] = [
    ["peanut", /^(?:peanuts?|ground[ _-]?nuts?)\b/i],
    ["tree_nut", /^(?:tree[ _-]?nuts?|almonds?|cashews?|walnuts?|pistachios?|hazelnuts?)\b/i],
    ["dairy", /^(?:dairy|milk|lactose)\b/i],
    ["gluten", /^(?:gluten|wheat)\b/i],
    ["soy", /^(?:soy|soya|soybeans?)\b/i],
    ["egg", /^eggs?\b/i],
    ["shellfish", /^(?:shellfish|prawns?|shrimps?|crabs?|lobsters?)\b/i],
    ["nuts", /^nuts?\b/i],
    // These are common restrictions but are not represented in the dataset.
    ["sesame", /^sesame\b/i],
    ["fish", /^fish\b/i],
    ["mustard", /^mustard\b/i],
    ["celery", /^celery\b/i],
  ];
  // Consume explicit restricted-ingredient lists, not arbitrary words after "no".
  // Supports "avoid peanuts, dairy and soy" as well as "peanut-free".
  for (const marker of s.matchAll(/\b(?:no|without|avoid|allergic to|allergy to|free of)\s+/g)) {
    let tail = s.slice(marker.index! + marker[0].length).replace(/^(?:any|added)\s+/, "");
    let recognized = false;
    for (;;) {
      const hit = aliases.map(([key, pattern]) => ({ key, match: pattern.exec(tail) })).find(a => a.match);
      if (!hit?.match) {
        // An explicitly stated allergy whose ingredient cannot be interpreted
        // cannot be certified safe against the catalogue.
        if (!recognized && /allerg/.test(marker[0])) next.allergens.push("unverified");
        break;
      }
      recognized = true;
      next.allergens.push(hit.key);
      tail = tail.slice(hit.match[0].length);
      const connector = /^\s*(?:,\s*(?:(?:and|or)\s+)?|(?:and|or|&)\s+)/.exec(tail);
      if (!connector) break;
      tail = tail.slice(connector[0].length);
    }
  }
  // Suffix restrictions are independent of the prefix list.
  for (const [key, pattern] of aliases) {
    const fragment = pattern.source.slice(1);
    if (new RegExp("\\b" + fragment + "\\s*-?\\s*free\\b", "i").test(s)) next.allergens.push(key);
  }
  next.allergens = [...new Set(next.allergens)];
  return next;
}

export function requestViolation(dishId: string, user: User, constraint: Constraints): string | null {
  const dish = dishes.get(dishId);
  if (!dish) return "Unknown dish";
  const r = restaurants.get(dish.restaurantId);
  if (!r || r.city !== user.city) return "Dish is not available in your city";
  const base = violation(dish, user);
  if (base) return base;
  const extra = violation(dish, { diet: constraint.diet ?? "nonveg", allergens: constraint.allergens });
  if (extra) return extra;
  if (constraint.maxEta !== undefined && etaMin(dish.prepMin, [r.lat, r.lng], [user.lat, user.lng]) > constraint.maxEta)
    return "Dish exceeds your requested delivery time";
  if (constraint.minSpice !== undefined && dish.spice < constraint.minSpice)
    return "Dish does not meet your requested spice level";
  if (constraint.maxSpice !== undefined && dish.spice > constraint.maxSpice)
    return "Dish is spicier than requested";
  return null;
}

export function validateCart(cart: Cart, user: User, constraints: Constraints): string | null {
  if (constraints.maxTotal !== undefined && cart.total > constraints.maxTotal) return `Cart exceeds requested budget of ₹${constraints.maxTotal}`;
  for (const item of cart.items) {
    const why = requestViolation(item.dish_id, user, constraints);
    if (why) return `${item.name}: ${why}`;
  }
  return null;
}

export function validateMutation(cart: Cart, dishId: string, qty: number, user: User, constraints: Constraints): string | null {
  // Removals must be available even when the cart violates a constraint.
  if (qty === 0) return null;
  const why = requestViolation(dishId, user, constraints);
  if (why) return why;
  const dish = dishes.get(dishId)!;
  const nextTotal = cart.items.filter(i => i.dish_id !== dishId).reduce((sum, i) => sum + i.qty * i.price, 0) + qty * dish.price;
  if (constraints.maxTotal !== undefined && nextTotal > constraints.maxTotal)
    return `That would exceed the requested budget of ₹${constraints.maxTotal}`;
  return null;
}

export function publicPreview(p: Extract<Pending, {kind: "order"}>): PublicPreview {
  const { confirmation_id: _secret, ...safe } = p.preview;
  return { ...safe, expires_at: p.expiresAt, approval: p.approval };
}

export function isAmbiguous(message: string, cart: Cart): boolean {
  const s = message.trim().toLowerCase().replace(/[.!?]+$/, "");
  return /^(?:something nice|anything|something good|order something|get me something|kuch achha|kuch bhi)$/.test(s)
    || (cart.items.length === 0 && /^(?:make it (?:two|three|\d+)|add one more|double it|swap it|make it less spicy)$/.test(s));
}
