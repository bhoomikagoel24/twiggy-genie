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

// The catalogue declares only these seven allergen categories.
const KNOWN_ALLERGENS = new Set(["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"]);
const ALIAS: Record<string, string[]> = {
  groundnut: ["peanut"], groundnuts: ["peanut"], ground_nut: ["peanut"], ground_nuts: ["peanut"], peanuts: ["peanut"],
  milk: ["dairy"], lactose: ["dairy"], casein: ["dairy"], milk_protein: ["dairy"], whey: ["dairy"],
  eggs: ["egg"], wheat: ["gluten"], soya: ["soy"], soybean: ["soy"], soybeans: ["soy"], soy_bean: ["soy"], soy_beans: ["soy"],
  prawn: ["shellfish"], prawns: ["shellfish"], shrimp: ["shellfish"], shrimps: ["shellfish"], shell_fish: ["shellfish"],
  crab: ["shellfish"], crabs: ["shellfish"], lobster: ["shellfish"], lobsters: ["shellfish"], oyster: ["shellfish"], oysters: ["shellfish"],
  tree_nuts: ["tree_nut"], treenut: ["tree_nut"], treenuts: ["tree_nut"],
  cashew: ["tree_nut"], cashews: ["tree_nut"], almond: ["tree_nut"], almonds: ["tree_nut"],
  walnut: ["tree_nut"], walnuts: ["tree_nut"], pistachio: ["tree_nut"], pistachios: ["tree_nut"],
  hazelnut: ["tree_nut"], hazelnuts: ["tree_nut"], pecan: ["tree_nut"], pecans: ["tree_nut"],
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"],
};

export function normalizeAllergen(value: string): string[] {
  const key = value.trim().toLowerCase().replace(/\s+allerg(?:y|ies)$/i, "")
    .replace(/[\s-]+/g, "_");
  return Object.hasOwn(ALIAS, key) ? ALIAS[key] : [key];
}

/** Fail closed when the catalogue cannot establish compatibility with an allergy. */
export function violation(d: Dish, p: Profile): string | null {
  if (!["veg", "egg", "nonveg"].includes(d.diet)) return "diet information is missing";
  if (!["veg", "jain", "eggetarian", "nonveg"].includes(p.diet)) return "invalid dietary preference";
  if (p.allergens.length) {
    const mine = new Set(p.allergens.flatMap(normalizeAllergen));
    if ([...mine].some(a => !KNOWN_ALLERGENS.has(a)))
      return "allergy cannot be verified against the catalogue";
    if (!Array.isArray(d.allergens) || d.allergens.some(a => typeof a !== "string"))
      return "allergen information is missing";
    const declared = d.allergens.flatMap(normalizeAllergen);
    if (declared.some(a => !KNOWN_ALLERGENS.has(a))) return "allergen information is unverified";
    const hit = declared.find(a => mine.has(a));
    if (hit) return `contains ${hit}`;
  }
  if (p.diet === "veg" && d.diet !== "veg") return "not vegetarian";
  if (p.diet === "jain" && !(d.diet === "veg" && d.jain === true)) return "not Jain-friendly";
  if (p.diet === "eggetarian" && d.diet !== "veg" && d.diet !== "egg") return "not eggetarian";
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
    if (!Number.isSafeInteger(dish.price) || dish.price < 0) throw new Error("Invalid dish price");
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
