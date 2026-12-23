import { test } from "node:test";
import assert from "node:assert/strict";
import type { Event } from "../../types";
const BASE = "http://localhost:3000";
async function fresh(qty: number) {
  const response = await fetch(BASE + "/api/eval/token", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 }),
  });
  assert.equal(response.status, 200);
  const { token } = await response.json() as { token: string };
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const cart = await fetch(BASE + "/api/cart/items/D2114", { method: "PUT", headers, body: JSON.stringify({ qty }) });
  assert.equal(cart.status, 200);
  let conversation_id: string | undefined;
  async function chat(message: string) {
    const response = await fetch(BASE + "/api/genie/chat", {
      method: "POST", headers, body: JSON.stringify({ message, conversation_id }),
    });
    assert.equal(response.status, 200, "Genie route/provider configuration must be available");
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    const text = await response.text();
    assert.equal(text.includes("confirmation_id"), false);
    const events = text.split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)) as Event);
    const session = events.find(e => e.type === "session");
    if (session?.type === "session") conversation_id = session.conversation_id;
    assert.equal(events.some(e => e.type === "error"), false);
    assert.ok(events.some(e => e.type === "done"));
    return events;
  }
  return chat;
}
test("real SSE endpoint previews before ordering and rejects subsequent replay", async () => {
  const chat = await fresh(1);
  const preview = await chat("checkout");
  assert.ok(preview.some(e => e.type === "preview"));
  assert.equal(preview.some(e => e.type === "order"), false);
  const confirmation = await chat("yes");
  assert.ok(confirmation.some(e => e.type === "order" && e.order.status === "PLACED"));
  assert.equal((await chat("yes")).some(e => e.type === "order"), false);
});
test("real high-value checkout requires two separate yes messages", async () => {
  const chat = await fresh(8);
  const initial = await chat("checkout");
  assert.ok(initial.some(e => e.type === "preview" && e.preview.needs_high_value_ack));
  const first = await chat("yes");
  assert.ok(first.some(e => e.type === "preview" && e.preview.approval === "high_value"));
  assert.equal(first.some(e => e.type === "order"), false);
  assert.ok((await chat("yes")).some(e => e.type === "order" && e.order.status === "PLACED"));
});

test("cart evidence is authenticated, isolated, read-only and hides confirmation identifiers", async () => {
  const make=async()=>{
    const r=await fetch(BASE+"/api/eval/token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({city:"Bengaluru",diet:"veg",allergens:["peanut"],budget:500})});
    assert.equal(r.status,200);
    const {token}=await r.json() as {token:string};
    return {Authorization:"Bearer "+token,"Content-Type":"application/json"};
  };
  const path=BASE+"/api/genie/cart-evidence";
  assert.equal((await fetch(path)).status,401);
  const a=await make(),b=await make();
  const added=await fetch(BASE+"/api/cart/items/D2114",{method:"PUT",headers:a,body:JSON.stringify({qty:1})});
  assert.equal(added.status,200);
  const chat=await fetch(BASE+"/api/genie/chat",{method:"POST",headers:a,body:JSON.stringify({message:"checkout"})});
  assert.equal(chat.status,200);
  assert.match(await chat.text(),/"type":"preview"/);
  const result=await fetch(path,{headers:a});
  assert.equal(result.status,200);
  const evidence=await result.json() as {total:number;items:{facts:{spice:number};profile_issue:null|string}[]};
  assert.equal(evidence.total,272);
  assert.equal(evidence.items[0].facts.spice,4);
  assert.equal(evidence.items[0].profile_issue,null);
  assert.equal(JSON.stringify(evidence).includes("confirmation_id"),false);
  const other=await fetch(path,{headers:b});
  assert.equal(other.status,200);
  assert.deepEqual((await other.json() as {items:unknown[]}).items,[]);
  const session=await fetch(BASE+"/api/genie/session",{headers:a});
  assert.ok((await session.json() as {preview:unknown}).preview,"read-only evidence must not invalidate preview");
});

test("saved conversation survives new chat and cannot authorize checkout or cross accounts",async()=>{
  const make=async()=>{
    const r=await fetch(BASE+"/api/eval/token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({city:"Bengaluru",diet:"veg",allergens:["peanut"],budget:500})});
    assert.equal(r.status,200);
    const {token}=await r.json() as {token:string};
    return {Authorization:"Bearer "+token,"Content-Type":"application/json"};
  };
  const a=await make(),b=await make();
  const add=await fetch(BASE+"/api/cart/items/D2114",{method:"PUT",headers:a,body:JSON.stringify({qty:1})});
  assert.equal(add.status,200);
  const chat=await fetch(BASE+"/api/genie/chat",{method:"POST",headers:a,body:JSON.stringify({message:"checkout"})});
  assert.equal(chat.status,200);
  const text=await chat.text();
  const id=(text.match(/"conversation_id":"([^"]+)"/)||[])[1];
  assert.ok(id);
  assert.match(text,/"type":"preview"/);
  assert.equal((await fetch(BASE+"/api/genie/reset",{method:"POST",headers:a})).status,204);
  const list=await fetch(BASE+"/api/genie/history",{headers:a});
  assert.equal(list.status,200);
  assert.ok((await list.json() as {conversations:{conversation_id:string}[]}).conversations.some(c=>c.conversation_id===id));
  const record=await fetch(BASE+"/api/genie/history/"+id,{headers:a});
  assert.equal(record.status,200);
  const raw=await record.text();
  assert.match(raw,/checkout/);
  assert.doesNotMatch(raw,/confirmation_id/);
  assert.equal((await fetch(BASE+"/api/genie/history/"+id,{headers:b})).status,404);
  assert.equal((await fetch(BASE+"/api/genie/history")).status,401);
  const old=await fetch(BASE+"/api/genie/chat",{method:"POST",headers:a,body:JSON.stringify({message:"yes",conversation_id:id})});
  assert.equal(old.status,409);
  const current=await fetch(BASE+"/api/genie/session",{headers:a});
  assert.equal((await current.json() as {preview:unknown}).preview,null);
  const cart=await fetch(BASE+"/api/cart",{headers:a});
  assert.equal((await cart.json() as {total:number}).total,272);
});
