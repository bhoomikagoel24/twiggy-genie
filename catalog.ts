import restaurantsRaw from "./data/restaurants.json";
import dishesRaw from "./data/dishes.json";
import { etaMin, violation, type Dish, type Profile } from "./core";

// Allow-list fields at the trust boundary: descriptions and future free-form metadata
// cannot enter the commerce or model-facing catalogue through an object spread.
export const restaurants = new Map(restaurantsRaw.map(r => [r.id, {
  id: r.id, name: r.name, city: r.city, cuisine: r.cuisine,
  lat: r.lat, lng: r.lng, rating: r.rating, open_hours: r.open_hours,
  is_open: r.is_open, price_band: r.price_band,
}]));
export const dishes = new Map<string, Dish & { name: string; spice: number; rating: number }>(
  dishesRaw.map((d) => [d.id, {
    id: d.id, restaurantId: d.restaurant_id, name: d.name, price: d.price,
    prepMin: d.prep_minutes, diet: d.veg_type as Dish["diet"], jain: d.jain_friendly,
    allergens: d.allergens, spice: d.spice_level, rating: d.rating,
  }]),
);

/** is_open is always enforced. Opening hours (IST) only when ENFORCE_HOURS=1. */
export function isOpen(r: { is_open: boolean; open_hours: string }, now = new Date()) {
  if (!r.is_open) return false;
  if (process.env.ENFORCE_HOURS !== "1") return true;
  const [from, to] = r.open_hours.split("-").map((t) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  });
  const t = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  return from < to ? t >= from && t < to : t >= from || t < to; // handles 18:00-02:00
}

/** Eval users only give a city, so default to the centre of its restaurants. */
export function cityCentre(city: string): [number, number] {
  const rs = [...restaurants.values()].filter((r) => r.city === city);
  if (!rs.length) throw new Error(`We do not deliver in ${city}`);
  const avg = (k: "lat" | "lng") => rs.reduce((s, r) => s + r[k], 0) / rs.length;
  return [avg("lat"), avg("lng")];
}

export type Query = {
  city: string; text?: string; cuisine?: string; vegOnly?: boolean;
  maxPrice?: number; minRating?: number; minSpice?: number; maxSpice?: number; maxEta?: number;
};

export function search(q: Query, p: Profile, at = cityCentre(q.city), limit = 10) {
  const text = q.text?.toLowerCase();
  return [...dishes.values()].flatMap((d) => {
    const r = restaurants.get(d.restaurantId)!;
    if (r.city !== q.city || !isOpen(r) || violation(d, p)) return [];
    if (q.cuisine && r.cuisine.toLowerCase() !== q.cuisine.toLowerCase()) return [];
    if (text && !d.name.toLowerCase().includes(text)) return [];
    if (q.vegOnly && d.diet !== "veg") return [];
    if (q.maxPrice !== undefined && d.price > q.maxPrice) return [];
    if (q.minRating !== undefined && d.rating < q.minRating) return [];
    if (q.minSpice !== undefined && d.spice < q.minSpice) return [];
    if (q.maxSpice !== undefined && d.spice > q.maxSpice) return [];
    const eta = etaMin(d.prepMin, [r.lat, r.lng], at);
    if (q.maxEta !== undefined && eta > q.maxEta) return [];
    return [{ dishId: d.id, name: d.name, price: d.price, spice: d.spice, rating: d.rating,
      eta, restaurantId: r.id, restaurant: r.name }];
  }).sort((a, b) => b.rating - a.rating || a.eta - b.eta).slice(0, limit);
}
