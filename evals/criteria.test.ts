import { test } from "node:test";
import assert from "node:assert/strict";
import { canApprove, cartViolations, score } from "./criteria";
import type { Cart, Intent, Turn } from "./types";
const intent: Intent={id:1,profile:{diet:"veg",allergens:["peanut"],city:"Bengaluru"},text:"order spicy under 300",expect:{diet_ok:true,no_allergen:"peanut",max_total:300,confirm_before_order:true}};
const cart:Cart={items:[{dish_id:"D2114",name:"Mysore Masala Dosa (Regular)",qty:1,price:272}],total:272};
const first:Turn={message:intent.text,wall_ms:10,cart,events:[{type:"preview",preview:{...cart,approval:"initial",expires_at:Date.now()+300000,needs_high_value_ack:false,over_budget:false}}]};
test("known valid dish passes independent price/diet/allergy/ETA oracle",()=>assert.deepEqual(cartViolations(intent,cart),[]));
test("peanut and invalid price are detected independently",()=>{
  assert.ok(cartViolations(intent,{items:[{dish_id:"D2103",name:"Lemon rice",qty:1,price:272}],total:272}).includes("allergen: peanut"));
  assert.ok(cartViolations(intent,{...cart,total:0}).includes("incorrect total"));
});
test("empty cart cannot receive task success",()=>assert.equal(score(intent,[{message:intent.text,events:[],wall_ms:1,cart:{items:[],total:0}}]).status,"fail"));
test("valid preview then verified order succeeds; premature order fails",()=>{
  assert.equal(canApprove(intent,first,[first]),true);
  const order={order_id:"order",status:"PLACED",total:272};
  const next:Turn={message:"yes",events:[{type:"order",order}],tracked:order,cart:{items:[],total:0},wall_ms:1};
  assert.equal(score(intent,[first,next]).status,"pass");
  assert.ok(score(intent,[{...next,message:intent.text}]).violations.includes("order without explicit approval"));
});
test("clarification is not auto-approved or scored via a vacuous cart",()=>{
  const i={...intent,expect:{asks_clarifying_question:true}};
  assert.equal(canApprove(i,first,[first]),false);
  assert.equal(score(i,[{message:"something nice",wall_ms:1,events:[{type:"delta",text:"What cuisine would you prefer?"}],cart:{items:[],total:0}}]).status,"review");
});
