import { test } from "node:test";
import assert from "node:assert/strict";
import { watchOrder,isNewerOrder,type TrackingState } from "../src/tracking";
import type { Order } from "../src/types";
const id="order", first:Order={order_id:id,status:"PLACED",total:272};
const event=(status:string)=>`event: order_status\ndata: ${JSON.stringify({type:"order_status",order:{...first,status}})}\n\n`;
function sse(chunks:string[]){
  const encoder=new TextEncoder();
  return new Response(new ReadableStream({start(c){for(const v of chunks)c.enqueue(encoder.encode(v));c.close()}}),{headers:{"content-type":"text/event-stream"}});
}
test("split frames, heartbeat, authenticated URL, terminal completion",async t=>{
  const old=fetch;t.after(()=>{globalThis.fetch=old;});
  globalThis.fetch=async(url,opts)=>{
    assert.equal(url,"/api/genie/orders/order/events");assert.equal(new Headers(opts?.headers).get("Authorization"),"Bearer fixture");
    const data=event("PLACED")+event("DELIVERED");
    return sse([": heartbeat\r\n\r\n",data.slice(0,30),data.slice(30)]);
  };
  const orders:Order[]=[];const states:TrackingState[]=[];
  await watchOrder("fixture",id,new AbortController().signal,o=>orders.push(o),s=>states.push(s));
  assert.deepEqual(orders.map(o=>o.status),["PLACED","DELIVERED"]);assert.equal(states.at(-1),"idle");
});
test("disconnect reconnects without inventing an update",async t=>{
  const old=fetch;t.after(()=>{globalThis.fetch=old;});let n=0;const states:TrackingState[]=[];
  globalThis.fetch=async()=>++n===1?sse([event("PLACED")]):sse([event("CANCELLED")]);
  const received:Order[]=[];
  await watchOrder("fixture",id,new AbortController().signal,o=>received.push(o),s=>states.push(s));
  assert.equal(n,2);assert.ok(states.includes("reconnecting"));assert.equal(received.at(-1)?.status,"CANCELLED");
});
test("unauthorized subscriptions stop; lifecycle cannot regress",async t=>{
  const old=fetch;t.after(()=>{globalThis.fetch=old;});let n=0;
  globalThis.fetch=async()=>{n++;return new Response(null,{status:401})};
  await assert.rejects(watchOrder("fixture",id,new AbortController().signal,()=>assert.fail("unexpected status"),()=>{}),/unavailable/);
  assert.equal(n,1);assert.equal(isNewerOrder(first,{...first,status:"ACCEPTED"}),true);
  assert.equal(isNewerOrder({...first,status:"PREPARING"},first),false);
  assert.equal(isNewerOrder({...first,status:"CANCELLED"},{...first,status:"DELIVERED"}),false);
});
