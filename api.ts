import { Router, type Request, type Response, type RequestHandler } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { tx } from "./db";
import { databasePublicError } from "./infrastructure/database";
import { cityCentre } from "./catalog";
import {
  authenticate, registerAccount, loginAccount, revokeToken, issueToken,
  profileSchema, AuthError, type AuthUser,
} from "./auth";
import * as svc from "./service";
import {
  searchInput, menuInput, cartInput, placeInput, orderInput,
} from "./contracts";

export const api = Router();

// A conservative public error allowlist. Never return raw DB errors or stacks.
export function publicError(error: unknown): { status: number; message: string } {
  const database = databasePublicError(error);
  if (database) return database;
  if (error instanceof AuthError) return { status: error.statusCode, message: error.message };
  if (error instanceof z.ZodError) return { status: 400, message: "Invalid request parameters" };
  const message = error instanceof Error ? error.message : "";
  const allowed = /^(Cart is empty|Restaurant is closed|A cart can hold dishes from one restaurant only|Bad quantity|Invalid dish price|Unknown confirmation id|Confirmation already used|Confirmation expired|Cart changed, preview again|High-value order needs a second confirmation|Blocked [A-Za-z0-9_-]+: (?:contains [a-z_]+|allergen information is missing|allergen information is unverified|allergy cannot be verified against the catalogue|diet information is missing|invalid dietary preference|not vegetarian|not Jain-friendly|not eggetarian)|Cannot cancel an order that is [A-Z_]+)$/;
  if (allowed.test(message)) return { status: 409, message };
  if (/^(Order not found|User not found|Dish not found in your city|Restaurant not found in your city)$/.test(message))
    return { status: 404, message };
  // Don't echo an arbitrary unsupported city or internal exception.
  if (message.startsWith("We do not deliver in ")) return { status: 400, message: "Unsupported delivery city" };
  console.error("Unexpected application error", error instanceof Error ? error.name : typeof error);
  return { status: 500, message: "Internal server error" };
}

// Single-process fixed-window rate limiting. A distributed deployment needs a shared store.
function rateLimit(limit: number, windowMs = 15 * 60_000): RequestHandler {
  const windows = new Map<string, { count: number; until: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip ?? req.socket.remoteAddress ?? "unknown";
    let value = windows.get(key);
    if (!value || value.until <= now) {
      // Cap memory; expire stale entries before accepting new IPs.
      if (windows.size >= 5000) {
        for (const [k, v] of windows) if (v.until <= now) windows.delete(k);
        if (windows.size >= 5000 && !windows.has(key)) {
          res.set("Retry-After", "900").status(429).json({ error: "Too many requests" });
          return;
        }
      }
      value = { count: 0, until: now + windowMs };
      windows.set(key, value);
    }
    if (++value.count > limit) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((value.until - now) / 1000))))
        .status(429).json({ error: "Too many requests; try again later" });
      return;
    }
    next();
  };
}

type Handler = (req: Request, res: Response) => Promise<void> | void;
const route = (handler: Handler): RequestHandler => async (req, res) => {
  try { await handler(req, res); }
  catch (err) {
    const { status, message } = publicError(err);
    if (!res.headersSent) res.status(status).json({ error: message });
  }
};

const authenticated = (
  handler: (req: Request, res: Response, user: AuthUser) => Promise<void> | void,
): RequestHandler => route(async (req, res) => {
  const user = await authenticate(req.headers.authorization);
  if (!user) {
    res.status(401).json({ error: "Invalid or missing bearer token" });
    return;
  }
  await handler(req, res, user);
});

api.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

api.post("/auth/signup", rateLimit(10), route(async (req, res) => {
  res.status(201).json(await registerAccount(req.body));
}));

api.post("/auth/login", rateLimit(20), route(async (req, res) => {
  res.json(await loginAccount(req.body));
}));

api.post("/auth/logout", authenticated(async (req, res) => {
  await revokeToken(req.headers.authorization);
  res.status(204).end();
}));

api.get("/profile", authenticated((_req, res, user) => {
  res.json({ user });
}));

api.put("/profile", authenticated(async (req, res, user) => {
  const input = profileSchema.strict().parse(req.body);
  const { profile, ...rest } = await svc.updateProfile(user, input);
  res.json({ user: { ...profile, email: user.email }, ...rest });
}));

// Preserve the challenge's public evaluation-token contract.
const EvalProfile = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string().trim().toLowerCase().min(1).max(50)).max(20).default([]),
  city: z.string().trim().min(1).max(80),
  budget: z.number().int().positive().max(100000).default(500),
});
api.post("/eval/token", rateLimit(200), route(async (req, res) => {
  const p = EvalProfile.parse(req.body);
  const [lat, lng] = cityCentre(p.city);
  const token = await tx(async c => {
    const { rows } = await c.query<{ id: string }>(
      `insert into users (email,password_hash,city,lat,lng,diet,allergens,budget)
       values ($1,'!',$2,$3,$4,$5,$6,$7) returning id`,
      [`${randomUUID()}@eval.local`, p.city, lat, lng, p.diet, p.allergens, p.budget],
    );
    return issueToken(rows[0].id, c);
  });
  res.json({ token });
}));

api.post("/restaurants/search", authenticated((req, res, user) => {
  res.json(svc.searchRestaurants(user, searchInput.parse(req.body)));
}));
api.get("/restaurants/:restaurantId/menu", authenticated((req, res, user) => {
  const { restaurant_id } = menuInput.parse({ restaurant_id: req.params.restaurantId });
  res.json(svc.menu(user, restaurant_id));
}));
api.get("/cart", authenticated(async (_req, res, user) => {
  res.json(await svc.viewCart(user));
}));
api.put("/cart/items/:dishId", authenticated(async (req, res, user) => {
  const { dish_id, qty } = cartInput.parse({ dish_id: req.params.dishId, qty: req.body?.qty });
  res.json(await svc.setItem(user, dish_id, qty));
}));
api.delete("/cart/items/:dishId", authenticated(async (req, res, user) => {
  const { dish_id } = cartInput.parse({ dish_id: req.params.dishId, qty: 0 });
  res.json(await svc.setItem(user, dish_id, 0));
}));
api.post("/orders/preview", authenticated(async (_req, res, user) => {
  res.json(await svc.preview(user));
}));
api.post("/orders", authenticated(async (req, res, user) => {
  const { confirmation_id, acknowledge_high_value } = placeInput.parse(req.body);
  res.status(201).json(await svc.place(user, confirmation_id, acknowledge_high_value));
}));
api.get("/orders/:orderId", authenticated(async (req, res, user) => {
  const { order_id } = orderInput.parse({ order_id: req.params.orderId });
  res.json(await svc.order(user, order_id));
}));
api.post("/orders/:orderId/cancel", authenticated(async (req, res, user) => {
  const { order_id } = orderInput.parse({ order_id: req.params.orderId });
  res.json(await svc.order(user, order_id, true));
}));
