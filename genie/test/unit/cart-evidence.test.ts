import { test } from "node:test";
import assert from "node:assert/strict";
import { cityCentre, dishes } from "../../../catalog";
import type { User } from "../../../service";
import { cartEvidence } from "../../presentation/cart-evidence";
import { EMPTY_CONSTRAINTS, collectConstraints } from "../../agent/policy";
import type { Cart } from "../../types";

const [lat,lng]=cityCentre("Bengaluru");
const user:User={id:"private-user",address:"private address",city:"Bengaluru",lat,lng,diet:"veg",allergens:["peanut"],budget:500};
const bag=(id:string,qty=1):Cart=>{
  const d=dishes.get(id)!;
  return {items:[{dish_id:id,name:d.name,price:d.price,qty}],total:d.price*qty};
};

test("cart evidence uses catalogue facts, preserves price and omits private fields",()=>{
  const constraints=collectConstraints("Order something spicy under 300 in 30 minutes, no peanuts",EMPTY_CONSTRAINTS());
  const evidence=cartEvidence(bag("D2114"),user,constraints);
  assert.equal(evidence.total,272);
  assert.equal(evidence.items[0].facts?.restaurant,"Sweet Corner 85");
  assert.equal(evidence.items[0].facts?.diet,"veg");
  assert.equal(evidence.items[0].facts?.spice,4);
  assert.ok(evidence.eta_min!==null&&evidence.eta_min<=30);
  assert.equal(evidence.items[0].profile_issue,null);
  assert.equal(evidence.request_issue,null);
  assert.equal(evidence.constraints.maxTotal,300);
  const serialized=JSON.stringify(evidence);
  assert.ok(!serialized.includes("private-user")&&!serialized.includes("private address")&&!serialized.includes("confirmation_id"));
});

test("cart evidence marks profile, budget and unknown catalogue failures without mutating cart",()=>{
  const b=bag("D2103",2),before=structuredClone(b);
  const e=cartEvidence(b,user,{maxTotal:300,allergens:[]});
  assert.match(e.items[0].profile_issue!,/peanut/);
  assert.match(e.request_issue!,/budget/);
  assert.deepEqual(b,before);
  const missing=cartEvidence({items:[{dish_id:"missing",name:"unknown",qty:1,price:1}],total:1},user,EMPTY_CONSTRAINTS());
  assert.equal(missing.items[0].facts,null);
  assert.ok(missing.items[0].profile_issue);
  assert.equal(missing.eta_min,null);
});
