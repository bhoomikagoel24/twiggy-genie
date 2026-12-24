import { test } from "node:test";
import assert from "node:assert/strict";
import { publicError } from "./api";

test("public errors distinguish unsupported allergen input from internal failures", () => {
  const message = "Blocked D2101: allergy cannot be verified against the catalogue";
  assert.deepEqual(publicError(new Error(message)), { status: 409, message });
  assert.deepEqual(publicError(new Error("Invalid dish price")), { status: 409, message: "Invalid dish price" });
});
