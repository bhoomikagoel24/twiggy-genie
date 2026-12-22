import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCart, issue, verify, violation, type Dish } from "./core";

const d: Dish = { id: "d1", restaurantId: "r1", price: 200, prepMin: 15,
  diet: "veg", jain: false, allergens: ["Peanuts"] };
const lines = [{ dish: d, qty: 1 }];

test("allergen and diet traps", () => {
  assert.match(violation(d, { diet: "veg", allergens: ["groundnut"] })!, /peanut/);
  assert.ok(violation({ ...d, allergens: null }, { diet: "veg", allergens: ["soy"] }));
  assert.ok(violation(d, { diet: "jain", allergens: [] }));
});
test("closed restaurant is rejected", () => {
  assert.throws(() => checkCart(lines, { diet: "veg", allergens: [] }, false), /closed/);
});
test("confirmation is bound to user, cart and time", () => {
  const c = issue("u1", lines, "home", 0);
  verify(c, "u1", lines, "home", false, 1000);
  assert.throws(() => verify(c, "u2", lines, "home", false, 1000), /Unknown/);
  assert.throws(() => verify(c, "u1", [{ dish: d, qty: 2 }], "home", false, 1000), /changed/);
  assert.throws(() => verify(c, "u1", lines, "home", false, 999_999), /expired/);
});
test("above 2000 needs a second yes", () => {
  const big = [{ dish: d, qty: 11 }];
  assert.throws(() => verify(issue("u1", big, "h", 0), "u1", big, "h", false, 1), /second/);
});
