import { test } from "node:test";
import assert from "node:assert/strict";
import { streamChat, ApiError } from "../src/api.ts";
import type { ChatEvent } from "../src/types.ts";

function mocked(body: string[], status = 200) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of body) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { status, headers: { "Content-Type": "text/event-stream" } });
}
test("handles split SSE frames, CRLF, heartbeat and done", async t => {
  const original = globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch = async () => mocked([
    ': heartbeat\r\n\r\nevent: delta\r\nda',
    'ta: {"type":"delta","text":"Hello"}\r\n\r\n',
    'event: done\ndata: {"type":"done","metrics":{"tool_calls":0,"latency_ms":1,"input_tokens":0,"output_tokens":0,"cost_usd":null}}\n\n',
  ]);
  const events:ChatEvent[]=[];
  await streamChat("fake",{message:"test"},e=>events.push(e),new AbortController().signal);
  assert.deepEqual(events.map(e=>e.type),["delta","done"]);
  assert.equal(events[0].type==="delta"&&events[0].text,"Hello");
});
test("rejects truncated streams instead of claiming success", async t => {
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=async()=>mocked(['data: {"type":"delta","text":"Incomplete"}\n\n']);
  await assert.rejects(streamChat("fake",{message:"test"},()=>{},new AbortController().signal),/ended early/);
});
test("surfaces authenticated session errors", async t => {
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=async()=>new Response(JSON.stringify({error:"Authentication required"}),{status:401,headers:{"Content-Type":"application/json"}});
  await assert.rejects(streamChat("fake",{message:"test"},()=>{},new AbortController().signal),e=>e instanceof ApiError&&e.status===401);
});
