import { z } from "zod";

// Shared input validation for both REST and MCP. Existing tool names stay the same.
export const searchInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  text: z.string().trim().min(1).max(120).optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  vegOnly: z.boolean().optional(),
  maxPrice: z.number().nonnegative().optional(),
  minRating: z.number().min(0).max(5).optional(),
  minSpice: z.number().int().min(0).max(5).optional(),
  maxSpice: z.number().int().min(0).max(5).optional(),
  maxEta: z.number().nonnegative().optional(),
}).strict();

const id = z.string().min(1).max(120);
export const menuInput = z.object({ restaurant_id: id }).strict();
export const cartInput = z.object({
  dish_id: id,
  qty: z.number().int().min(0).max(20).default(1),
}).strict();
export const placeInput = z.object({
  confirmation_id: id,
  acknowledge_high_value: z.boolean().default(false),
}).strict();
export const orderInput = z.object({ order_id: id }).strict();
export const emptyInput = z.object({}).strict();
