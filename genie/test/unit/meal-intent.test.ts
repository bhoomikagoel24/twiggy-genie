import { test } from "node:test";
import assert from "node:assert/strict";
import { cityCentre, dishes, restaurants, search } from "../../../catalog";
import { violation } from "../../../core";
import type { User } from "../../../service";
import { mealIntent } from "../../agent/meal-intent";
import { runTurn } from "../../agent/agent";
import { EMPTY_CONSTRAINTS } from "../../agent/policy";
import type { Session } from "../../sessions/state";
import type { Cart, Event, Llm, Mcp } from "../../types";

test("recognizes meal categories and exact cuisine labels, not literal preference text", () => {
  assert.deepEqual(mealIntent("get me a mild Jain lunch"), { cuisine: undefined, meal: true, light: false });
  assert.equal(mealIntent("a dessert under ₹150")?.cuisine, "Desserts");
  assert.equal(mealIntent("Chinese food, I am allergic to soy")?.cuisine, "Chinese");
  assert.equal(mealIntent("get me a light Jain lunch")?.cuisine, "Healthy");
  assert.ok(mealIntent("vegetarian dinner without dairy under 350"));
  assert.ok(mealIntent("Jain food, gluten free"));
  for (const msg of ["suggest a dessert under 150", "what is a Jain lunch?", "order 2 desserts",
    "Chinese food except noodles", "don't order dessert", "order Chinese food with extra garlic",
    "order Jain food from restaurant 12", "vegetarian dinner without sesame", "add dessert to my order",
    "order dinner under 1,500", "Chinese food or dessert"]) assert.equal(mealIntent(msg),null,msg);
});

function mock(user: User) {
  let cart: Cart = { items: [], total: 0 };
  let placements=0;
  const mcp: Mcp={
    async listModelTools() { throw Error("Unexpected model invocation"); },
    async callModelTool(name,args={}) {
      if(name==="search_restaurants") {
        const hits=search({...args,city:user.city}, user, [user.lat,user.lng],3000);
        return { restaurants:[...Map.groupBy(hits,h=>h.restaurantId)].slice(0,8).map(([id,rows])=>({
          id,dishes:rows.slice(0,4).map(h=>({dish_id:h.dishId,price:h.price}))
        })) };
      }
      assert.equal(name,"add_to_cart");
      const d=dishes.get(String(args.dish_id))!, qty=Number(args.qty);
      assert.equal(violation(d,user),null);
      cart={items:[{dish_id:d.id,name:d.name,qty,price:d.price}],total:d.price*qty};
      return {...cart};
    },
    async getCart(){return structuredClone(cart);},
    async previewOrder(){return {...structuredClone(cart),confirmation_id:"private",needs_high_value_ack:cart.total>2000,over_budget:cart.total>user.budget};},
    async placeConfirmedOrder(id){assert.equal(id,"private");placements++;const total=cart.total;cart={items:[],total:0};return {order_id:"test-order",status:"PLACED",total};},
    async cancelConfirmedOrder(){throw Error("Unexpected cancel");},
    async close(){}
  };
  return {mcp, placements:()=>placements};
}
const noModel:Llm={async complete(){throw Error("Unexpected inference");},async stream(){throw Error("Unexpected inference");}};
function setup(city: string,diet:User["diet"],allergens:string[]) {
  const [lat,lng]=cityCentre(city);
  const user:User={id:"unit",city,lat,lng,diet,allergens,address:null,budget:500};
  const session:Session={id:"unit",ownerId:user.id,updatedAt:Date.now(),history:[],constraints:EMPTY_CONSTRAINTS()};
  const f=mock(user);
  async function turn(message:string) {
    const events:Event[]=[];
    await runTurn({user,session,message,mcp:f.mcp,llm:noModel,emit:e=>events.push(e)});
    assert.ok(!events.some(e=>e.type==="error"),JSON.stringify(events));
    return events;
  }
  return {...f,turn};
}

for (const city of new Set([...restaurants.values()].map(r=>r.city))) {
  test(`constrained meal selection uses safe catalogue matches in ${city}, then waits for approval`,async()=>{
    for (const [diet,allergens,prompt,cap] of [
      ["jain",["gluten"],"Jain food, gluten free",500],
      ["veg",["dairy"],"a vegetarian dinner without dairy under 350",350]
    ] as const) {
      const f=setup(city,diet,[...allergens]);
      const events=await f.turn(prompt);
      const p=events.find(e=>e.type==="preview");
      assert.ok(p?.preview.items.length,JSON.stringify(events));
      assert.ok(p.preview.total<=cap);
      assert.equal(f.placements(),0);
      await f.turn("yes");
      assert.equal(f.placements(),1);
    }
  });
}

test("category selection stays within matching cuisine and budget; no fabricated match",async()=>{
  const f=setup("Bengaluru","veg",["tree_nut"]);
  const events=await f.turn("a dessert under 150");
  const p=events.find(e=>e.type==="preview");
  assert.ok(p?.preview.items.length);
  assert.ok(p.preview.items.every(i=>restaurants.get(dishes.get(i.dish_id)!.restaurantId)?.cuisine==="Desserts"));
  assert.ok(p.preview.total<=150);
  assert.equal(f.placements(),0);
  const none=setup("Bengaluru","veg",["soy"]);
  const refusal=await none.turn("Chinese food, I am allergic to soy");
  assert.equal((await none.mcp.getCart()).items.length,0);
  assert.ok(refusal.some(e=>e.type==="delta" && /allergy/.test(e.text)));
  assert.equal(none.placements(),0);
});
test("light meal uses catalogue Healthy label as an approximation, not medical claims", async()=>{
  const f=setup("Mumbai","jain",[]);
  const events=await f.turn("get me a light Jain lunch");
  const p=events.find(e=>e.type==="preview");
  assert.ok(p?.preview.items.length,JSON.stringify(events));
  assert.ok(p.preview.items.every(i=>restaurants.get(dishes.get(i.dish_id)!.restaurantId)?.cuisine==="Healthy"));
  assert.equal(f.placements(),0);
});
