import { test } from "node:test";
import assert from "node:assert/strict";
import type { Event, Cart } from "../../types";

const BASE=process.env.TWIGGY_TEST_URL??"http://localhost:3000";
async function account() {
  const tokenRes=await fetch(BASE+"/api/eval/token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({city:"Bengaluru",diet:"veg",allergens:["peanut"],budget:500})});
  assert.equal(tokenRes.status,200);
  const {token}=await tokenRes.json() as {token:string};
  const headers={Authorization:`Bearer ${token}`,"Content-Type":"application/json"};
  let conversation_id:string|undefined;
  async function chat(message:string) {
    const res=await fetch(BASE+"/api/genie/chat",{method:"POST",headers,body:JSON.stringify({message,conversation_id}),signal:AbortSignal.timeout(30000)});
    assert.equal(res.status,200);
    const events=(await res.text()).split("\n").filter(l=>l.startsWith("data: ")).map(l=>JSON.parse(l.slice(6)) as Event);
    const session=events.find(e=>e.type==="session");
    if(session?.type==="session")conversation_id=session.conversation_id;
    assert.equal(events.some(e=>e.type==="error"),false,JSON.stringify(events.filter(e=>e.type==="error")));
    assert.ok(events.some(e=>e.type==="done"));
    assert.equal(JSON.stringify(events).includes("confirmation_id"),false);
    return events;
  }
  async function reset() {
    const response=await fetch(BASE+"/api/genie/reset",{method:"POST",headers});
    assert.equal(response.status,204);conversation_id=undefined;
  }
  async function orderOne() {
    const response=await fetch(BASE+"/api/cart/items/D2114",{method:"PUT",headers,body:JSON.stringify({qty:1})});
    assert.equal(response.status,200);
    assert.ok((await chat("checkout")).some(e=>e.type==="preview"));
    const result=(await chat("yes")).find(e=>e.type==="order");
    assert.ok(result?.type==="order"&&result.order.status==="PLACED");
    return result.order.order_id;
  }
  async function cart() {
    const response=await fetch(BASE+"/api/cart",{headers});assert.equal(response.status,200);
    return await response.json() as Cart;
  }
  return {chat,reset,orderOne,cart};
}
const text=(events:Event[])=>events.flatMap(e=>e.type==="delta"?[e.text]:[]).join("");
test("confirmed history survives chat reset; suggestion is read-only and repeat needs explicit yes",async()=>{
  const user=await account();
  await user.orderOne();
  await user.reset();
  const suggestion=await user.chat("what's my usual?");
  assert.match(text(suggestion),/Mysore Masala Dosa/i);
  assert.match(text(suggestion),/Sweet Corner 85/i);
  assert.equal((await user.cart()).items.length,0);
  assert.equal(suggestion.some(e=>e.type==="preview"||e.type==="order"),false);
  const repeat=await user.chat("order my usual");
  assert.ok(repeat.some(e=>e.type==="preview"&&e.preview.total===272));
  assert.equal(repeat.some(e=>e.type==="order"),false);
  assert.ok((await user.chat("yes")).some(e=>e.type==="order"&&e.order.status==="PLACED"));
});
test("new users cannot see previous accounts' preferences; cancelled orders are not learned",async()=>{
  const user=await account();
  const first=await user.chat("what's my usual?");
  assert.match(text(first),/no recent confirmed orders/i);
  assert.equal((await user.cart()).items.length,0);
  const id=await user.orderOne();
  const cancel=await user.chat(`cancel order ${id}`);
  assert.match(text(cancel),/reply yes/i);
  assert.ok((await user.chat("yes")).some(e=>e.type==="order"&&e.order.status==="CANCELLED"));
  await user.reset();
  assert.match(text(await user.chat("what's my usual?")),/no recent confirmed orders/i);
});
