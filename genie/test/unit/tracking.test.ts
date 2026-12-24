import { test } from "node:test";
import assert from "node:assert/strict";
import { trackingSnapshot, terminal } from "../../tracking/tracking";
const start=Date.parse("2026-12-23T04:00:00Z");
const row={id:"fixture",total:272,placed_at:new Date(start),cancelled_at:null};
test("tracking uses the shared simulator's exact lifecycle boundaries",()=>{
  const expected:[[number,string],...[number,string][]]=[[0,"PLACED"],[59,"PLACED"],[60,"ACCEPTED"],[180,"PREPARING"],[480,"OUT_FOR_DELIVERY"],[900,"DELIVERED"]];
  for(const [seconds,state] of expected)assert.equal(trackingSnapshot(row,start+seconds*1000).status,state);
});
test("cancellation overrides elapsed time and terminal states stop subscriptions",()=>{
  const cancelled=trackingSnapshot({...row,cancelled_at:new Date(start+1000)},start+900000);
  assert.equal(cancelled.status,"CANCELLED");assert.ok(terminal(cancelled.status));
  assert.ok(terminal("DELIVERED"));assert.equal(terminal("PREPARING"),false);
});
