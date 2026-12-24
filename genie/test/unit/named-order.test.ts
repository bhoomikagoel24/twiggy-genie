import { test } from "node:test";
import assert from "node:assert/strict";
import { namedOrder, matchesNamedOrder } from "../../agent/named-order";
test("named food quantities are grounded in catalogue names", () => {
  const request = namedOrder("chicken biryani for two");
  assert.equal(request?.qty, 2);
  assert.ok(request?.matchingNames.some(n => n.includes("chicken biryani")));
  assert.equal(namedOrder("Order 3 masala dosas")?.qty, 3);
  assert.equal(namedOrder("I want Mysore Masala Dosa")?.qty, 1);
  assert.equal(matchesNamedOrder("D2114", namedOrder("Order Mysore Masala Dosa")!), true);
});
test("queries, compound requests and unknown names remain outside the deterministic path", () => {
  for (const text of ["Suggest chicken biryani for two", "Is masala dosa available?", "Paneer biryani",
    "Order a dosa without peanuts", "Order pizza from R002", "Order 2 unicorn noodles", "Order 2 dosas for three"])
    assert.equal(namedOrder(text), null, text);
});

test("explicit bulk quantities preserve the named food when an occasion is supplied", () => {
  assert.equal(namedOrder("order 10 paneer biryanis for the office")?.qty,10);
  assert.equal(namedOrder("order 5 masala dosas for our family")?.qty,5);
  assert.equal(namedOrder("order 2 masala dosas for someone with a nut allergy"),null);
});
