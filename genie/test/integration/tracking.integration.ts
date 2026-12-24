import { test } from "node:test";
import assert from "node:assert/strict";
import type { Order } from "../../types";
const BASE=process.env.TWIGGY_TEST_URL??"http://localhost:3000";
async function identity(){
  const r=await fetch(BASE+"/api/eval/token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({diet:"veg",allergens:["peanut"],city:"Bengaluru",budget:500})});
  assert.equal(r.status,200);const {token}=await r.json() as {token:string};
  return {Authorization:`Bearer ${token}`,"Content-Type":"application/json"};
}
async function json<T>(path:string,headers:Record<string,string>,method="GET",body?:unknown){
  const r=await fetch(BASE+path,{headers,method,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  assert.ok(r.ok,`${method} ${path}: ${r.status}`);
  return await r.json() as T;
}
test("authenticated SSE sends initial and cancellation snapshots, excludes other users",async()=>{
  const a=await identity(),b=await identity();
  assert.equal((await json<{order:Order|null}>("/api/genie/orders/latest",b)).order,null);
  await json("/api/cart/items/D2114",a,"PUT",{qty:1});
  const p=await json<{confirmation_id:string}>("/api/orders/preview",a,"POST",{});
  const order=await json<Order>("/api/orders",a,"POST",{confirmation_id:p.confirmation_id});
  const url=BASE+`/api/genie/orders/${order.order_id}/events`;
  const denied=await fetch(url,{headers:b});assert.equal(denied.status,404);await denied.body?.cancel();
  const unauth=await fetch(url);assert.equal(unauth.status,401);await unauth.body?.cancel();
  assert.equal((await json<{order:Order}>("/api/genie/orders/latest",a)).order.order_id,order.order_id);
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),20000);
  try {
    const response=await fetch(url,{headers:a,signal:abort.signal});
    assert.equal(response.status,200);assert.match(response.headers.get("content-type")??"",/text\/event-stream/);
    const reader=response.body!.getReader();const decoder=new TextDecoder();let buffer="";
    const next=async():Promise<Order>=>{
      for(;;){
        const end=buffer.indexOf("\n\n");
        if(end>=0){
          const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);
          const data=frame.split("\n").find(s=>s.startsWith("data: "));
          if(data){const e=JSON.parse(data.slice(6));assert.equal(e.type,"order_status");return e.order;}
        }else{const chunk=await reader.read();assert.equal(chunk.done,false,"stream ended without status");buffer+=decoder.decode(chunk.value,{stream:true});}
      }
    };
    const initial=await next();assert.equal(initial.order_id,order.order_id);assert.ok(["PLACED","ACCEPTED"].includes(initial.status));
    await json(`/api/orders/${order.order_id}/cancel`,a,"POST",{});
    const cancelled=await next();assert.equal(cancelled.status,"CANCELLED");
    assert.equal((await reader.read()).done,true);
    assert.equal((await json<{order:Order}>("/api/genie/orders/latest",a)).order.status,"CANCELLED");
  }finally{clearTimeout(timer);abort.abort();}
});
