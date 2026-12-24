import { test } from "node:test";
import assert from "node:assert/strict";
import { cityCentre, dishes, restaurants } from "../../../catalog";
import type { User } from "../../../service";
import { EMPTY_CONSTRAINTS } from "../../agent/policy";
import { memoryIntent, selectMemory, cartSignature, type HistoryOrder } from "../../memory/memory";

const now=Date.parse("2026-12-23T07:00:00Z");
const day=86_400_000;
const [lat,lng]=cityCentre("Bengaluru");
const user:User={id:"fixture",city:"Bengaluru",address:null,lat,lng,diet:"veg",allergens:["peanut"],budget:500};
const selection=memoryIntent("what's my usual?")!;
const past=(dish_id="D2114",days=1,qty=1):HistoryOrder=>({
  restaurant_id:dishes.get(dish_id)!.restaurantId,placed_at:new Date(now-days*day),
  items:[{dish_id,qty,name:"ignored historical name",price:1}],
});
test("only explicit repeat verbs prepare; questions remain read-only",()=>{
  assert.equal(memoryIntent("What's my usual?")?.action,"suggest");
  assert.equal(memoryIntent("order my usual")?.action,"prepare");
  assert.equal(memoryIntent("repeat my last order")?.selection,"last");
  assert.equal(memoryIntent("order my usual from Sweet Corner 85 under ₹300")?.restaurant,"Sweet Corner 85");
  for(const text of ["yes","don't order my usual","make it two","order my usual but add two","suggest something"])
    assert.equal(memoryIntent(text),null,text);
});
test("repeated baskets beat a single recent basket; reprice from catalogue",()=>{
  const alternate=past("D2101",0.5);
  const r=selectMemory([alternate,past("D2114",1),past("D2114",2)],user,EMPTY_CONSTRAINTS(),selection,now);
  assert.equal(r.kind,"found");
  if(r.kind!=="found")return;
  assert.equal(r.basket.times,2);assert.equal(r.basket.cart.total,272);
  assert.equal(r.basket.cart.items[0].name,dishes.get("D2114")!.name);
  assert.equal(r.basket.restaurantName,restaurants.get("R085")!.name);
});
test("current allergy, diet, budget and city can invalidate a remembered order",()=>{
  for(const p of [{...user,budget:100},{...user,city:"Mumbai"},{...user,diet:"jain" as const}])
    assert.equal(selectMemory([past()],p,EMPTY_CONSTRAINTS(),selection,now).kind,"unavailable");
  assert.equal(selectMemory([past("D2103")],user,EMPTY_CONSTRAINTS(),selection,now).kind,"unavailable");
  assert.equal(selectMemory([past()],user,{allergens:[],maxTotal:200},selection,now).kind,"unavailable");
});
test("last order never silently substitutes an older eligible basket",()=>{
  const result=selectMemory([past("D2103",1),past("D2114",2)],user,EMPTY_CONSTRAINTS(),memoryIntent("repeat my last order")!,now);
  assert.equal(result.kind,"unavailable");
  assert.equal(selectMemory([past("D2103",1),past("D2114",2)],user,EMPTY_CONSTRAINTS(),selection,now).kind,"found");
});
test("no history, old history, malformed quantities and unknown restaurant are safe",()=>{
  assert.equal(selectMemory([],user,EMPTY_CONSTRAINTS(),selection,now).kind,"empty");
  assert.equal(selectMemory([past("D2114",181)],user,EMPTY_CONSTRAINTS(),selection,now).kind,"empty");
  assert.equal(selectMemory([past("D2114",1,0)],user,EMPTY_CONSTRAINTS(),selection,now).kind,"unavailable");
  assert.equal(selectMemory([past()],user,EMPTY_CONSTRAINTS(),memoryIntent("order my usual from Not A Restaurant")!,now).kind,"unavailable");
});
test("closed restaurants and mismatched basket snapshots cannot be recalled",()=>{
  const r=restaurants.get("R085")!;
  const old=r.is_open;
  try {r.is_open=false;assert.equal(selectMemory([past()],user,EMPTY_CONSTRAINTS(),selection,now).kind,"unavailable");}
  finally {r.is_open=old;}
  const a={items:[{dish_id:"D2114",name:"a",qty:1,price:272}],total:272};
  assert.notEqual(cartSignature(a),cartSignature({...a,total:544,items:[{...a.items[0],qty:2}]}));
});
