import { pool } from "../../db";
import { MEMORY_DAYS, MEMORY_ORDERS, type HistoryOrder } from "./memory";

/** This function receives only the already authenticated server-side user ID. */
export async function readOrderMemory(userId: string): Promise<HistoryOrder[]> {
  const result = await pool.query<HistoryOrder>(
    `select restaurant_id, items, placed_at
       from orders
      where user_id = $1
        and cancelled_at is null
        and placed_at >= now() - ($2::int * interval '1 day')
      order by placed_at desc, id desc
      limit $3`,
    [userId, MEMORY_DAYS, MEMORY_ORDERS],
  );
  return result.rows;
}
