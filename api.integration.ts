import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const BASE = "http://localhost:3000";
const profile = {
  address: "123 Test Street, Bengaluru",
  city: "Bengaluru",
  diet: "veg",
  allergens: [] as string[],
  budget: 500,
};
const password = "Synthetic-Integration-Password-2026!";
type Account = { token: string; user: { id: string; email: string; allergens: string[] } };
type Cart = { total: number; items: { dish_id: string; qty: number }[] };
type Preview = Cart & { confirmation_id: string; over_budget: boolean };

async function request<T>(
  method: string, path: string, expected: number, body?: unknown, token?: string,
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(BASE + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.equal(response.status, expected, `${method} ${path}`);
  if (expected === 204) return undefined as T;
  return await response.json() as T;
}
async function signup() {
  const email = `test-${randomUUID()}@example.com`;
  const account = await request<Account>("POST", "/api/auth/signup", 201,
    { ...profile, email, password });
  assert.ok(account.token);
  return { account, email };
}

test("signup, duplicate email, login and logout use secure sessions", async () => {
  const { account, email } = await signup();
  assert.equal(account.user.email, email);
  assert.equal("password_hash" in account.user, false);
  await request("POST", "/api/auth/signup", 409, { ...profile, email, password });
  await request("POST", "/api/auth/login", 401, { email, password: "WrongPassword!" });
  const login = await request<Account>("POST", "/api/auth/login", 200, { email, password });
  assert.equal(login.user.id, account.user.id);
  assert.notEqual(login.token, account.token);
  await request("GET", "/api/profile", 401);
  await request("GET", "/api/profile", 200, undefined, login.token);
  await request("POST", "/api/auth/logout", 204, undefined, login.token);
  await request("GET", "/api/profile", 401, undefined, login.token);
  await request("GET", "/api/profile", 200, undefined, account.token);
});

test("profile changes remove unsafe cart items and invalidate authorization", async () => {
  const { account: { token } } = await signup();
  const cart = await request<Cart>("PUT", "/api/cart/items/D2103", 200, { qty: 1 }, token);
  assert.equal(cart.total, 272);
  const preview = await request<Preview>("POST", "/api/orders/preview", 200, {}, token);
  const updated = await request<{
    user: Account["user"]; removed_items: { dish_id: string }[]; cart: Cart;
  }>("PUT", "/api/profile", 200, { ...profile, allergens: ["peanut"] }, token);
  assert.deepEqual(updated.user.allergens, ["peanut"]);
  assert.equal(updated.removed_items[0].dish_id, "D2103");
  assert.equal(updated.cart.total, 0);
  await request("PUT", "/api/cart/items/D2103", 409, { qty: 1 }, token);
  await request("PUT", "/api/cart/items/D2114", 200, { qty: 1 }, token);
  await request("POST", "/api/orders", 409, { confirmation_id: preview.confirmation_id }, token);
});

test("REST search, menu, cart, preview, place, track and cancel", async () => {
  const { account: { token } } = await signup();
  const search = await request<{ restaurants: { dishes: { price: number; eta_min: number }[] }[] }>(
    "POST", "/api/restaurants/search", 200, { maxPrice: 300, maxEta: 30, minSpice: 3 }, token,
  );
  assert.ok(search.restaurants.length > 0);
  assert.ok(search.restaurants.flatMap(r => r.dishes).every(d => d.price <= 300 && d.eta_min <= 30));
  await request("GET", "/api/restaurants/R085/menu", 200, undefined, token);
  await request("PUT", "/api/cart/items/D2114", 200, { qty: 1 }, token);
  const cart = await request<Cart>("GET", "/api/cart", 200, undefined, token);
  assert.equal(cart.total, 272);
  await request("POST", "/api/orders", 409, { confirmation_id: "invalid" }, token);
  const preview = await request<Preview>("POST", "/api/orders/preview", 200, {}, token);
  assert.equal(preview.total, 272);
  const order = await request<{ order_id: string; status: string; total: number }>(
    "POST", "/api/orders", 201, { confirmation_id: preview.confirmation_id }, token,
  );
  assert.equal(order.status, "PLACED");
  assert.equal(order.total, 272);
  await request("GET", `/api/orders/${order.order_id}`, 200, undefined, token);
  const cancelled = await request<{ status: string }>(
    "POST", `/api/orders/${order.order_id}/cancel`, 200, {}, token,
  );
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal((await request<Cart>("GET", "/api/cart", 200, undefined, token)).total, 0);
});

test("evaluation token remains compatible", async () => {
  const { token } = await request<{ token: string }>(
    "POST", "/api/eval/token", 200, { ...profile, diet: "jain", allergens: [] },
  );
  assert.ok(token);
  assert.equal((await request<Cart>("GET", "/api/cart", 200, undefined, token)).total, 0);
});

test("invalid inputs and unauthorized requests fail safely", async () => {
  const { account: { token } } = await signup();
  await request("GET", "/api/cart", 401);
  await request("POST", "/api/restaurants/search", 400, { maxPrice: -50 }, token);
  await request("PUT", "/api/cart/items/D2114", 400, { qty: 21 }, token);
  await request("PUT", "/api/profile", 400, { ...profile, diet: "invalid" }, token);
});
