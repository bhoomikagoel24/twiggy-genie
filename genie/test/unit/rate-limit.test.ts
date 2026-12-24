import { test } from "node:test";
import assert from "node:assert/strict";
import { retryAfterMs, withRateLimitRetry } from "../../providers/rate-limit";
test("parses Retry-After in seconds or HTTP-date and rejects invalid values", () => {
  assert.equal(retryAfterMs("2.5"), 2500);
  assert.equal(retryAfterMs("Thu, 01 Jan 1970 00:00:05 GMT", 1000),4000);
  assert.equal(retryAfterMs("nonsense"),null);
});
test("429 respects server delay and then succeeds", async () => {
  const delays:number[]=[]; let n=0;
  const r=await withRateLimitRetry(async()=>++n===1?new Response(null,{status:429,headers:{"retry-after":"3"}}):new Response("ok"),new AbortController().signal,{wait:async ms=>{delays.push(ms)}});
  assert.equal(r.status,200); assert.deepEqual(delays,[3000]); assert.equal(n,2);
});
test("bounded exponential retries and no retry on 500 or long quota reset", async () => {
  const delays:number[]=[]; let n=0;
  const signal=new AbortController().signal;
  const opts={wait:async(ms:number)=>{delays.push(ms)},jitter:()=>0};
  const r=await withRateLimitRetry(async()=>{n++;return new Response(null,{status:429})},signal,opts);
  assert.equal(r.status,429); assert.equal(n,3); assert.deepEqual(delays,[2000,4000]);
  for(const response of [new Response(null,{status:500}),new Response(null,{status:429,headers:{"retry-after":"60"}})]) {
    let count=0; await withRateLimitRetry(async()=>{count++;return response},signal,opts); assert.equal(count,1);
  }
});
test("abort does not start another inference request", async () => {
  const c=new AbortController(); let count=0;
  await assert.rejects(withRateLimitRetry(async()=>{count++;return new Response(null,{status:429})},c.signal,{wait:async()=>{c.abort()}}));
  assert.equal(count,1);
});
