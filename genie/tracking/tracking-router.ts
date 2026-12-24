import { Router } from "express";
import { setTimeout as sleep } from "node:timers/promises";
import { authenticate } from "../../auth";
import { pool } from "../../db";
import { trackingSnapshot, terminal, type OrderRow } from "./tracking";

export const orderTrackingRouter = Router();
const VALID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POLL_MS = 4_000;
const MAX_STREAM_MS = 50_000;
const active = new Map<string, number>();
let totalStreams = 0;

async function readOrder(userId: string, orderId?: string) {
  const args = orderId ? [userId, orderId] : [userId];
  const {rows} = await pool.query<OrderRow>(
    `select id::text, total, placed_at, cancelled_at from orders
      where user_id = $1 ${orderId ? "and id = $2::uuid" : ""}
      order by placed_at desc, id desc limit 1`, args);
  return rows[0] ? trackingSnapshot(rows[0]) : null;
}
orderTrackingRouter.get("/latest", async (req,res) => {
  try {
    const user = await authenticate(req.headers.authorization);
    if(!user){res.status(401).json({error:"Authentication required"});return;}
    res.json({order:await readOrder(user.id)});
  } catch {res.status(503).json({error:"Order history unavailable"});}
});
orderTrackingRouter.get("/:id/events", async (req,res) => {
  const auth = req.headers.authorization;
  const controller = new AbortController();
  const onClose = () => controller.abort();
  res.on("close",onClose);
  let owner: string | undefined;
  try {
    const user = await authenticate(auth);
    if(!user){res.status(401).json({error:"Authentication required"});return;}
    if(!VALID_ID.test(req.params.id)){res.status(404).json({error:"Order not found"});return;}
    const count=active.get(user.id)??0;
    if(count>=3||totalStreams>=200){res.status(429).set("Retry-After","5").json({error:"Too many tracking connections"});return;}
    // Reserve synchronously before the database read, release on every exit.
    owner=user.id;active.set(owner,count+1);totalStreams++;
    let snapshot=await readOrder(user.id,req.params.id);
    if(!snapshot){res.status(404).json({error:"Order not found"});return;}
    if(controller.signal.aborted)return;
    res.status(200).set({"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache, no-transform",
      "Connection":"keep-alive","X-Accel-Buffering":"no"});
    res.flushHeaders();
    const write=(event:string,data:unknown)=>{
      if(controller.signal.aborted||res.writableEnded||res.destroyed)return false;
      const ok=res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if(!ok)controller.abort(); // reconnect instead of accumulating unbounded queued writes
      return ok;
    };
    if(!write("order_status",{type:"order_status",order:snapshot})||terminal(snapshot.status))return;
    const ends=Date.now()+MAX_STREAM_MS;
    let heartbeatAt=Date.now();
    while(!controller.signal.aborted&&Date.now()<ends) {
      await sleep(POLL_MS,undefined,{signal:controller.signal});
      if(controller.signal.aborted||Date.now()>=ends)break;
      // Check the same bearer token again so revoked sessions stop receiving updates.
      const current=await authenticate(auth);
      if(!current||current.id!==owner){write("tracking_error",{type:"tracking_error",code:"unauthorized"});break;}
      const next=await readOrder(owner,req.params.id);
      if(!next){write("tracking_error",{type:"tracking_error",code:"not_found"});break;}
      if(next.status!==snapshot.status) {
        snapshot=next;
        if(!write("order_status",{type:"order_status",order:snapshot})||terminal(snapshot.status))break;
      } else if(Date.now()-heartbeatAt>=12_000) {
        heartbeatAt=Date.now();
        if(!res.write(": heartbeat\n\n"))break;
      }
    }
  } catch {
    if(!controller.signal.aborted&&!res.headersSent)res.status(503).json({error:"Tracking unavailable"});
    // If SSE already started, close; the client reconnects using its last authoritative status.
  } finally {
    if(owner){const count=(active.get(owner)??1)-1;count>0?active.set(owner,count):active.delete(owner);totalStreams--;}
    res.off("close",onClose);
    if(res.headersSent&&!res.writableEnded&&!res.destroyed)res.end();
  }
});
