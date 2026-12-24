import { dishes, restaurants, isOpen } from "../../catalog";
import type { User } from "../../service";
import { validateCart, type Constraints } from "../agent/policy";
import type { Cart } from "../types";

export const MEMORY_DAYS = 180;
export const MEMORY_ORDERS = 100;
export const MEMORY_MAX_LINES = 6;
const DAY = 86_400_000;
const HALF_LIFE_DAYS = 30;

export type HistoryOrder = { restaurant_id: string; items: unknown; placed_at: Date | string };
export type MemoryIntent = { action: "suggest" | "prepare"; selection: "usual" | "last"; restaurant?: string };
export type RememberedBasket = { restaurantId: string; restaurantName: string; cart: Cart; times: number; lastOrderedAt: number; score: number };
export type MemoryResult = { kind: "found"; basket: RememberedBasket } |
  { kind: "empty" | "unavailable" } | { kind: "ambiguous"; names: string[] };

const clean = (s: string) => s.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");

/** Read-only by default; only explicit order/repeat verbs allow a cart mutation. */
export function memoryIntent(message: string): MemoryIntent | null {
  let text = message.trim().replace(/[.!?]+$/, "").trim();
  // A supported explicit cap is independently extracted by collectConstraints.
  text = text.replace(/\s+(?:under|below|at most|up to)\s*(?:₹\s*|rs\.?\s*|inr\s*)?[1-9]\d{0,5}(?:\s*(?:rupees|rs\.?|inr))?$/i, "");
  const from = text.match(/\s+from\s+(.+)$/i);
  const restaurant = from?.[1].trim();
  if (restaurant) text = text.slice(0, from!.index).trim();
  const s = clean(text);
  const withRestaurant = (action: MemoryIntent["action"], selection: MemoryIntent["selection"]): MemoryIntent =>
    ({action,selection,...(restaurant ? {restaurant} : {})});
  if (/^(?:please )?(?:order|reorder|get me|prepare) (?:my|the) usual$/.test(s)) return withRestaurant("prepare","usual");
  if (/^(?:please )?(?:repeat|reorder|order) (?:my|the) last order$/.test(s)) return withRestaurant("prepare","last");
  if (/^(?:(?:what is|what's|show me|tell me) )?my usual$/.test(s)) return withRestaurant("suggest","usual");
  if (/^(?:what did i order last|what was my last order|show me my last order)$/.test(s)) return withRestaurant("suggest","last");
  if (!restaurant && /^(?:what should i order(?: today)?|recommend (?:something|food) based on my past orders|suggest my usual)$/.test(s)) return withRestaurant("suggest","usual");
  return null;
}

export const cartSignature = (cart: Cart) => JSON.stringify([cart.total,cart.items.map(i=>[i.dish_id,i.qty,i.price]).sort()]);
function historicalBasket(order: HistoryOrder): Cart | null {
  if (!Array.isArray(order.items) || !order.items.length || order.items.length > MEMORY_MAX_LINES) return null;
  const ids = new Set<string>();
  const items: Cart["items"] = [];
  for (const raw of order.items) {
    if (!raw || typeof raw !== "object" || typeof raw.dish_id !== "string" || !Number.isSafeInteger(raw.qty) || raw.qty < 1 || raw.qty > 20 || ids.has(raw.dish_id))
      return null;
    const dish = dishes.get(raw.dish_id);
    if (!dish || dish.restaurantId !== order.restaurant_id || !Number.isSafeInteger(dish.price) || dish.price < 0) return null;
    ids.add(dish.id);
    // Only current trusted catalogue names and prices are used, never historical text/prices.
    items.push({dish_id:dish.id,name:dish.name,qty:raw.qty,price:dish.price});
  }
  items.sort((a,b)=>a.dish_id.localeCompare(b.dish_id));
  return {items,total:items.reduce((s,i)=>s+i.qty*i.price,0)};
}

export function selectMemory(history: HistoryOrder[], user: User, constraints: Constraints, intent: MemoryIntent, now = Date.now()): MemoryResult {
  const recent = history.map(order=>({order,time:new Date(order.placed_at).getTime()}))
    .filter(x=>Number.isFinite(x.time)&&x.time<=now&&x.time>=now-MEMORY_DAYS*DAY)
    .sort((a,b)=>b.time-a.time).slice(0,MEMORY_ORDERS);
  if (!recent.length) return {kind:"empty"};
  let relevant=recent;
  if (intent.restaurant) {
    const query=clean(intent.restaurant);
    const options = [...new Set(recent.map(x => x.order.restaurant_id))]
      .map(id => restaurants.get(id))
      .filter(
        (r): r is NonNullable<typeof r> =>
          r !== undefined && r.city === user.city
      );

    const exact = options.filter(r => clean(r.name) === query);

    const matches = exact.length
      ? exact
      : options.filter(r => clean(r.name).includes(query));
    if (matches.length > 1) {
      return {
        kind: "ambiguous",
        names: matches.map(r => r.name).sort(),
      };
    }

    const selected = matches[0];

    if (!selected) {
      return { kind: "unavailable" };
    }

    relevant = recent.filter(
      x => x.order.restaurant_id === selected.id
    );
  }
  const eligible = (cart: Cart, restaurantId: string) => {
    const restaurant=restaurants.get(restaurantId);
    return !!restaurant && restaurant.city===user.city && isOpen(restaurant,new Date(now))
      && cart.total <= (constraints.maxTotal ?? user.budget) && !validateCart(cart,user,constraints);
  };
  const ranked=new Map<string,RememberedBasket>();
  for(const {order,time} of relevant) {
    const cart=historicalBasket(order);
    if(!cart || !eligible(cart,order.restaurant_id)) {
      if(intent.selection==="last") return {kind:"unavailable"};
      continue;
    }
    const key=order.restaurant_id+":"+cartSignature(cart);
    const existing=ranked.get(key);
    const weight=2 ** (-(now-time)/(HALF_LIFE_DAYS*DAY));
    if(existing) {existing.times++;existing.score+=weight;}
    else ranked.set(key,{restaurantId:order.restaurant_id,restaurantName:restaurants.get(order.restaurant_id)!.name,cart,times:1,lastOrderedAt:time,score:weight});
    // Last order means the actual latest order, not a different earlier eligible order.
    if(intent.selection==="last") break;
  }
  const best=[...ranked.values()].sort((a,b)=>b.score-a.score||b.lastOrderedAt-a.lastOrderedAt||cartSignature(a.cart).localeCompare(cartSignature(b.cart)))[0];
  return best?{kind:"found",basket:best}:{kind:"unavailable"};
}
