import { status } from "../../core";
import type { Order } from "../types";

export type OrderRow = { id: string; total: number; placed_at: Date | string; cancelled_at: Date | string | null };
export const terminal = (value: string) => value === "DELIVERED" || value === "CANCELLED";
export function trackingSnapshot(row: OrderRow, now = Date.now()): Order {
  return { order_id: row.id, total: row.total,
    status: row.cancelled_at ? "CANCELLED" : status(new Date(row.placed_at).getTime(), now) };
}
