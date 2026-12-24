import { test } from "node:test";
import assert from "node:assert/strict";
import { cartSignature, matchesEvidence, type CartEvidence } from "../src/evidence";
import type { Profile } from "../src/types";
const profile:Profile={id:"id",email:"test@example.com",city:"Bengaluru",address:null,lat:0,lng:0,diet:"veg",allergens:["peanut","soy"],budget:500};
const evidence:CartEvidence={
  total:272,items:[{dish_id:"D2114",name:"Dosa",qty:1,price:272,facts:null,profile_issue:null,request_issue:null}],
  profile:{city:"Bengaluru",diet:"veg",allergens:["soy","peanut"],budget:500},
  constraints:{maxTotal:300,allergens:[]},request_issue:null,eta_min:null,
};
test("evidence is accepted only for the same bag and profile",()=>{
  const cart={total:272,items:[{dish_id:"D2114",name:"Dosa",qty:1,price:272}]};
  assert.ok(matchesEvidence(evidence,cart,profile));
  assert.ok(!matchesEvidence(evidence,{total:544,items:[{...cart.items[0],qty:2}]},profile));
  assert.ok(!matchesEvidence(evidence,cart,{...profile,diet:"jain"}));
  assert.ok(!matchesEvidence(evidence,cart,{...profile,allergens:[]}));
  assert.ok(!matchesEvidence(evidence,cart,{...profile,budget:1000}));
  assert.ok(!matchesEvidence(evidence,cart,{...profile,city:"Delhi"}));
});
test("cart snapshot comparison is independent of item order but binds quantity and price",()=>{
  const one={dish_id:"a",name:"A",qty:1,price:10},two={dish_id:"b",name:"B",qty:2,price:10};
  assert.equal(cartSignature({items:[one,two],total:30}),cartSignature({items:[two,one],total:30}));
  assert.notEqual(cartSignature({items:[one,two],total:30}),cartSignature({items:[{...one,price:20},{...two,price:5}],total:30}));
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EvidencePanel } from "../src/components/CartEvidence";
import { CartPanel } from "../src/components/CartPanel";
import type { Preview } from "../src/types";

test("evidence UI distinguishes matched checks, failure and unavailable details",()=>{
  const good:CartEvidence={...evidence,eta_min:19,items:[{...evidence.items[0],facts:{restaurant:"Sweet Corner 85",cuisine:"South Indian",rating:4.5,diet:"veg",jain:false,spice:4,eta_min:19,declared_allergens:["gluten"],open:true}}]};
  const render=(e:CartEvidence|null,unavailable=false)=>renderToStaticMarkup(createElement(EvidencePanel,{evidence:e,unavailable}));
  const match=render(good);
  assert.match(match,/Matches saved dietary and allergen preferences/);
  assert.match(match,/Matches recognized chat constraints/);
  assert.match(match,/19 min/);
  assert.match(match,/cross-contact/);
  const blocked=render({...good,request_issue:"Cart exceeds requested budget"});
  assert.match(blocked,/Chat constraint mismatch/);
  assert.doesNotMatch(blocked,/Matches recognized chat constraints/);
  assert.match(render(null,true),/Catalogue checks unavailable/);
});

test("checkout footer presents confirmation only for a current matching preview",()=>{
  const cart={items:evidence.items.map(({dish_id,name,qty,price})=>({dish_id,name,qty,price})),total:272};
  const now=1000;
  const preview:Preview={...cart,approval:"initial",expires_at:2000,needs_high_value_ack:false,over_budget:false};
  const noop=()=>{};
  const render=(p:Preview)=>renderToStaticMarkup(createElement(CartPanel,{cart,preview:p,now,order:null,tracking:"idle",profile,busy:false,evidence:null,evidenceFailed:false,onQuantity:noop,onCheckout:noop,onApprove:noop,onReject:noop,onCancel:noop,onRefresh:noop}));
  assert.match(render(preview),/Confirm order/);
  assert.match(render({...preview,approval:"high_value"}),/Confirm again/);
  assert.doesNotMatch(render({...preview,expires_at:900}),/Confirm order/);
  assert.doesNotMatch(render({...preview,total:999}),/Confirm order/);
});
