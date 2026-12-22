import { createHash } from "node:crypto";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type Profile = { diet: Diet; allergens: string[] };
export type Dish = {
  id: string; restaurantId: string; price: number; prepMin: number;
  diet: "veg" | "egg" | "nonveg"; jain: boolean; allergens: string[] | null;
};
export type Line = { dish: Dish; qty: number };

export const HIGH_VALUE = 2000;
const TTL_MS = 5 * 60_000;

// Dataset values: dairy, egg, gluten, peanut, shellfish, soy, tree_nut.
const ALIAS: Record<string, string[]> = {
  groundnut: ["peanut"], milk: ["dairy"], lactose: ["dairy"], wheat: ["gluten"],
  soya: ["soy"], prawn: ["shellfish"], nut: ["peanut", "tree_nut"],
};
const norm = (a: string): string[] => {
  const s = a.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/s$/, "");
  return ALIAS[s] ?? [s];
};

/** Returns why a dish is unsafe for this user, or null if it is allowed. */
export function violation(d: Dish, p: Profile): string | null {
  if (p.allergens.length) {
    if (d.allergens === null) return "allergen information is missing";
    const mine = new Set(p.allergens.flatMap(norm));
    const hit = d.allergens.flatMap(norm).find((a) => mine.has(a));
    if (hit) return `contains ${hit}`;
  }
  if (p.diet === "veg" && d.diet !== "veg") return "not vegetarian";
  if (p.diet === "jain" && !(d.diet === "veg" && d.jain)) return "not Jain-friendly";
  if (p.diet === "eggetarian" && d.diet === "nonveg") return "not eggetarian";
  return null;
}

/** Run at add_to_cart, preview_order AND place_order (the profile can change). */
export function checkCart(lines: Line[], p: Profile, open: boolean) {
  if (!lines.length) throw new Error("Cart is empty");
  if (!open) throw new Error("Restaurant is closed");
  if (new Set(lines.map((l) => l.dish.restaurantId)).size > 1)
    throw new Error("A cart can hold dishes from one restaurant only");
  for (const { dish, qty } of lines) {
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new Error("Bad quantity");
    const why = violation(dish, p);
    if (why) throw new Error(`Blocked ${dish.id}: ${why}`);
  }
  const total = lines.reduce((s, l) => s + l.dish.price * l.qty, 0);
  return { total, highValue: total > HIGH_VALUE };
}

const cartHash = (lines: Line[], address: string) =>
  createHash("sha256").update(JSON.stringify([
    address, lines.map((l) => [l.dish.id, l.qty, l.dish.price]).sort(),
  ])).digest("hex");

export type Confirmation = {
  userId: string; hash: string; expiresAt: number; used: boolean;
};

export const issue = (userId: string, lines: Line[], address: string, now = Date.now()): Confirmation =>
  ({ userId, hash: cartHash(lines, address), expiresAt: now + TTL_MS, used: false });

export function verify(
  c: Confirmation | undefined, userId: string, lines: Line[], address: string,
  highValueAck = false, now = Date.now(),
) {
  if (!c || c.userId !== userId) throw new Error("Unknown confirmation id");
  if (c.used) throw new Error("Confirmation already used");
  if (now >= c.expiresAt) throw new Error("Confirmation expired");
  if (c.hash !== cartHash(lines, address)) throw new Error("Cart changed, preview again");
  const total = lines.reduce((s, l) => s + l.dish.price * l.qty, 0);
  if (total > HIGH_VALUE && !highValueAck) throw new Error("High-value order needs a second confirmation");
}

/** Haversine distance at an assumed 20 km/h, plus the slowest dish's prep time. */
export function etaMin(prepMin: number, a: [number, number], b: [number, number]) {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return Math.ceil(prepMin + (12742 * Math.asin(Math.sqrt(h)) / 20) * 60);
}

/** Simulator: status comes from elapsed time, so no background worker is needed. */
export function status(placedAt: number, now = Date.now()) {
  const min = (now - placedAt) / 60_000;
  if (min < 1) return "PLACED";
  if (min < 3) return "ACCEPTED";
  if (min < 8) return "PREPARING";
  if (min < 15) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}
