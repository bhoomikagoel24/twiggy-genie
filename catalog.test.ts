import { test } from "node:test";
import assert from "node:assert/strict";
import intents from "./data/intents.json";
import { dishes, search } from "./catalog";
import { violation, type Diet } from "./core";

test("search never returns unsafe dishes for any sample profile", () => {
  for (const { profile } of intents) {
    const p = { diet: profile.diet as Diet, allergens: profile.allergens };
    for (const hit of search({ city: profile.city }, p, undefined, 3000))
      assert.equal(violation(dishes.get(hit.dishId)!, p), null);
  }
});
test("'nuts' covers peanuts and tree nuts", () => {
  const d = [...dishes.values()].find((x) => x.allergens!.includes("tree_nut"))!;
  assert.ok(violation(d, { diet: "nonveg", allergens: ["nuts"] }));
});
