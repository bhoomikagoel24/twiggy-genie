import { test } from "node:test";
import assert from "node:assert/strict";
import { providerErrorCategory } from "../../providers/llm";

test("provider diagnostics only classify allow-listed codes, never return raw messages", () => {
  assert.equal(providerErrorCategory({error:{code:"tool_use_failed",message:"secret",failed_generation:"private"}}),"tool_use_failed");
  assert.equal(providerErrorCategory({error:{code:"injected private data"}}),"unknown");
  assert.equal(providerErrorCategory({error:{type:"invalid_request_error"}}),"invalid_request_error");
  assert.equal(providerErrorCategory({error:"private"}),"unknown");
  assert.equal(providerErrorCategory(null),"unknown");
});
