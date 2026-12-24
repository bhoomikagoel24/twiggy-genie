import { test } from "node:test";
import assert from "node:assert/strict";
import { quantityEdit } from "../../agent/quantity-edit";
test("recognizes exact quantity edits", () => {
  assert.deepEqual(quantityEdit("make it two"), {kind:"set", value:2});
  assert.deepEqual(quantityEdit("double it"), {kind:"multiply", value:2});
  assert.deepEqual(quantityEdit("add one more"), {kind:"add", value:1});
  assert.deepEqual(quantityEdit("remove it"), {kind:"set", value:0});
});
test("does not silently interpret compound or named requests", () => {
  for (const message of ["make it two and add paneer", "double the dosa", "yes but make it two", "don't double it"])
    assert.equal(quantityEdit(message), null);
});
