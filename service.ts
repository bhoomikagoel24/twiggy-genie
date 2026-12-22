import type pg from "pg";
import { pool, tx } from "./db";
import { checkCart, issue, verify, status, etaMin, violation, type Diet } from "./core";
import { dishes, restaurants, isOpen, search, cityCentre, type Query } from "./catalog";

export type User = {
  id: string; city: string; lat: number; lng: number; address: string | null;
  diet: Diet; allergens: string[]; budget: number;
};
const address = (u: User) => u.address ?? `${u.city} (${u.lat},${u.lng})`;

// Called only inside a user-locked transaction.
async function invalidatePendingConfirmations(c: pg.PoolClient, userId: string) {
  await c.query(
    "delete from confirmations where user_id=$1 and used_at is null",
    [userId],
  );
}

async function cart(db: pg.Pool | pg.PoolClient, u: User) {
  const { rows } = await db.query("select dish_id, qty from cart_items where user_id=$1 order by dish_id", [u.id]);
  return rows.map((r) => ({ dish: dishes.get(r.dish_id)!, qty: r.qty as number }));
}
function check(lines: Awaited<ReturnType<typeof cart>>, u: User) {
  const r = restaurants.get(lines[0]?.dish.restaurantId ?? "");
  return checkCart(lines, u, !!r && isOpen(r));
}
// Locking the user row makes this user's cart changes and orders run one at a time.
const locked = <T>(u: User, fn: (c: pg.PoolClient, freshUser: User) => Promise<T>) =>
  tx(async (c) => {
    const { rows } = await c.query<User>(
      "select id, city, lat, lng, address, diet, allergens, budget from users where id=$1 for update",
      [u.id],
    );
    if (!rows[0]) throw new Error("User not found");
    return fn(c, rows[0]);
  });

export function searchRestaurants(u: User, q: Omit<Query, "city"> & { name?: string }) {
  const hits = search({ ...q, city: u.city }, u, [u.lat, u.lng], 3000)
    .filter((h) => !q.name || h.restaurant.toLowerCase().includes(q.name.toLowerCase()));
  const byId = Map.groupBy(hits, (h) => h.restaurantId);
  return { restaurants: [...byId].slice(0, 8).map(([id, list]) => ({
    id, name: list[0].restaurant, cuisine: restaurants.get(id)!.cuisine,
    dishes: list.slice(0, 4).map((h) => ({ dish_id: h.dishId, name: h.name, price: h.price, spice: h.spice, eta_min: h.eta })),
  })) };
}

export function menu(u: User, id: string) {
  const r = restaurants.get(id);
  if (!r || r.city !== u.city) throw new Error("Restaurant not found in your city");
  return { id, name: r.name, open: isOpen(r), dishes: [...dishes.values()].filter((d) => d.restaurantId === id)
    .map((d) => ({ dish_id: d.id, name: d.name, price: d.price, spice: d.spice,
      eta_min: etaMin(d.prepMin, [r.lat, r.lng], [u.lat, u.lng]), blocked: violation(d, u) })) };
}

export async function viewCart(u: User, db: pg.Pool | pg.PoolClient = pool) {
  const lines = await cart(db, u);
  return {
    items: lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, qty: l.qty, price: l.dish.price })),
    total: lines.reduce((s, l) => s + l.dish.price * l.qty, 0),
  };
}

/** Sets the quantity (0 removes), so "make it two" and swaps are simple. */
export const setItem = (u: User, dishId: string, qty: number) => locked(u, async (c, u) => {
  if (qty === 0) {
    await c.query("delete from cart_items where user_id=$1 and dish_id=$2", [u.id, dishId]);
  } else {
    const dish = dishes.get(dishId);
    if (!dish || restaurants.get(dish.restaurantId)!.city !== u.city) throw new Error("Dish not found in your city");
    check([...(await cart(c, u)).filter((l) => l.dish.id !== dishId), { dish, qty }], u);
    await c.query(`insert into cart_items values ($1,$2,$3)
      on conflict (user_id,dish_id) do update set qty=$3`, [u.id, dishId, qty]);
  }
  await invalidatePendingConfirmations(c, u.id);
  return viewCart(u, c);
});

export const preview = (u: User) => locked(u, async (c, u) => {
  const lines = await cart(c, u);
  const { total, highValue } = check(lines, u);
  const conf = issue(u.id, lines, address(u));
  const { rows } = await c.query(`insert into confirmations (user_id,cart_hash,total,expires_at)
    values ($1,$2,$3,$4) returning id`, [u.id, conf.hash, total, new Date(conf.expiresAt)]);
  return { ...(await viewCart(u, c)), confirmation_id: rows[0].id as string,
    needs_high_value_ack: highValue, over_budget: total > u.budget };
});

export const place = (u: User, confirmationId: string, ack: boolean) => locked(u, async (c, u) => {
  const { rows: [row] } = await c.query(`update confirmations set used_at=now()
    where id::text=$1 and user_id=$2 and used_at is null returning cart_hash, expires_at`, [confirmationId, u.id]);
  const lines = await cart(c, u);
  const { total } = check(lines, u);
  // If this throws, the rollback leaves the confirmation unused.
  verify(row && { userId: u.id, hash: row.cart_hash, expiresAt: row.expires_at.getTime(), used: false },
    u.id, lines, address(u), ack);
  const { rows } = await c.query(`insert into orders (user_id,restaurant_id,items,total)
    values ($1,$2,$3,$4) returning id`,
    [u.id, lines[0].dish.restaurantId, JSON.stringify((await viewCart(u, c)).items), total]);
  await c.query("delete from cart_items where user_id=$1", [u.id]);
  await invalidatePendingConfirmations(c, u.id);
  return { order_id: rows[0].id as string, status: "PLACED", total };
});

export async function order(u: User, id: string, cancel = false) {
  return locked(u, async (c, u) => {
    const { rows: [o] } = await c.query("select * from orders where id::text=$1 and user_id=$2", [id, u.id]);
    if (!o) throw new Error("Order not found");
    let s: string = o.cancelled_at ? "CANCELLED" : status(o.placed_at.getTime());
    if (cancel) {
      if (s !== "PLACED" && s !== "ACCEPTED") throw new Error(`Cannot cancel an order that is ${s}`);
      await c.query("update orders set cancelled_at=now() where id=$1", [o.id]);
      s = "CANCELLED";
    }
    return { order_id: o.id as string, status: s, total: o.total as number };
  });
}

export type ProfileUpdate = {
  address: string; city: string; diet: Diet; allergens: string[]; budget: number;
};

/**
 * Lock, read current profile, save new profile, remove incompatible items,
 * invalidate pending confirmations. All changes commit or roll back together.
 */
export const updateProfile = (user: User, input: ProfileUpdate) => locked(user, async (c, current) => {
  const sameCity = input.city === current.city;
  const [lat, lng] = sameCity
    ? [current.lat, current.lng]
    : cityCentre(input.city);
  const allergens = [...new Set(input.allergens)];
  const updated: User = { ...current, ...input, allergens, lat, lng };
  const existing = await cart(c, current);
  const removed = existing.filter(({ dish }) =>
    restaurants.get(dish.restaurantId)?.city !== updated.city ||
    violation(dish, updated) !== null
  ).map(({ dish }) => ({ dish_id: dish.id, name: dish.name }));
  await c.query(
    `update users set address=$2, city=$3, lat=$4, lng=$5,
      diet=$6, allergens=$7, budget=$8 where id=$1`,
    [current.id, input.address, input.city, lat, lng, input.diet, allergens, input.budget],
  );
  if (removed.length) {
    await c.query("delete from cart_items where user_id=$1 and dish_id=any($2::text[])",
      [current.id, removed.map(d => d.dish_id)]);
  }
  await invalidatePendingConfirmations(c, current.id);
  return { profile: updated, removed_items: removed, cart: await viewCart(updated, c) };
});
