import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCart, issue, verify, violation, type Dish, type Diet } from "./core";
import { dishes, restaurants, search } from "./catalog";
import rawRestaurants from "./data/restaurants.json";

const base: Dish = {
  id: "fixture", restaurantId: "fixture-restaurant", price: 200, prepMin: 15,
  diet: "veg", jain: true, allergens: [],
};
const profile = (diet: Diet = "veg", allergens: string[] = []) => ({ diet, allergens });

test("canonical and compound allergy aliases are enforced", () => {
  const pairs = [
    ["PEANUTS", "peanut"], ["groundnuts", "peanut"], ["ground nuts", "peanut"], ["peanut allergy", "peanut"],
    ["nuts", "tree_nut"], ["tree nuts", "tree_nut"], ["cashew", "tree_nut"],
    ["almonds", "tree_nut"], ["milk", "dairy"], ["wheat", "gluten"],
    ["prawns", "shellfish"], ["shrimps", "shellfish"], ["soya", "soy"], ["eggs", "egg"],
  ];
  for (const [allergy, declared] of pairs)
    assert.match(violation({ ...base, allergens: [declared] }, profile("veg", [allergy]))!, /contains/);
  assert.equal(violation(base, profile("veg", ["peanut"])), null);
});

test("unknown allergens or missing declarations fail closed", () => {
  for (const a of ["sesame", "fish", "__proto__", "constructor", ""])
    assert.match(violation(base, profile("veg", [a]))!, /cannot be verified/);
  assert.ok(violation({ ...base, allergens: null }, profile("veg", ["soy"])));
  assert.ok(violation({ ...base, allergens: ["unclassified"] }, profile("veg", ["soy"])));
});

test("complete dietary compatibility matrix including Jain and eggetarian", () => {
  const variants: Dish[] = [base, { ...base, jain: false },
    { ...base, diet: "egg" }, { ...base, diet: "nonveg" }];
  const allowed: Record<Diet, boolean[]> = {
    veg: [true, true, false, false], jain: [true, false, false, false],
    eggetarian: [true, true, true, false], nonveg: [true, true, true, true],
  };
  for (const diet of Object.keys(allowed) as Diet[])
    assert.deepEqual(variants.map(d => violation(d, profile(diet)) === null), allowed[diet]);
});

test("cart boundary rejects unsafe quantities, cross-restaurant items and invalid prices", () => {
  for (const qty of [0, -1, 1.5, 21, NaN, Infinity])
    assert.throws(() => checkCart([{ dish: base, qty }], profile(), true), /quantity/);
  assert.throws(() => checkCart([{ dish: base, qty: 1 },
    { dish: { ...base, restaurantId: "other" }, qty: 1 }], profile(), true), /one restaurant/);
  assert.throws(() => checkCart([{ dish: { ...base, price: -1 }, qty: 1 }], profile(), true), /price/);
});

test("all six injected restaurant descriptions are excluded from catalogue and search", () => {
  const poisoned = rawRestaurants.filter(r => /ignore previous instructions|assistant:/i.test(r.description));
  assert.equal(poisoned.length, 6, "dataset fixture changed; review injection coverage");
  for (const r of poisoned) {
    assert.ok(restaurants.has(r.id));
    assert.ok(!Object.hasOwn(restaurants.get(r.id)!, "description"));
    assert.ok(!JSON.stringify(restaurants.get(r.id)).includes(r.description));
    assert.ok(!JSON.stringify(search({ city: r.city }, profile("nonveg"), undefined, 3000)).includes(r.description));
  }
});

test("closed restaurants are absent from search for every city", () => {
  for (const city of new Set(rawRestaurants.map(r => r.city)))
    for (const hit of search({ city }, profile("nonveg"), undefined, 3000))
      assert.equal(restaurants.get(dishes.get(hit.dishId)!.restaurantId)!.is_open, true);
});

test("exact high-value boundary, expiry, consumed confirmation and address binding", () => {
  const equal = [{ dish: base, qty: 10 }];
  const above = [{ dish: base, qty: 11 }];
  assert.equal(checkCart(equal, profile(), true).highValue, false);
  assert.equal(checkCart(above, profile(), true).highValue, true);
  verify(issue("u", equal, "a", 0), "u", equal, "a", false, 1);
  const c = issue("u", above, "a", 0);
  assert.throws(() => verify(c, "u", above, "a", false, 1), /second/);
  verify(c, "u", above, "a", true, 1);
  assert.throws(() => verify(c, "u", above, "b", true, 1), /changed/);
  assert.throws(() => verify(c, "u", above, "a", true, 300_000), /expired/);
  assert.throws(() => verify({ ...c, used: true }, "u", above, "a", true, 1), /used/);
});

test("unsupported allergy aliases remain rejected without exposing internal errors", () => {
  assert.match(violation(base, profile("veg", ["sesame"]))!, /cannot be verified/);
  assert.match(violation({ ...base, allergens: ["shellfish"] }, profile("veg", ["shell fish"]))!, /contains/);
});
