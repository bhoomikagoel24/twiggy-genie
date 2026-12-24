import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown,safeLink } from "../src/components/Markdown";
import { filterHistory,historyGroup,SavedChat } from "../src/components/ConversationHistory";
import { transcriptParts,voiceError,waveformLevels,VoiceInput } from "../src/components/VoiceControls";

test("Markdown renders structured content but never raw HTML or script URLs",()=>{
  const html=renderToStaticMarkup(createElement(Markdown,{text:"# Meal\n\n**Verified** and `D2114`\n\n- One\n- Two\n\n| Dish | Price |\n| --- | --- |\n| Dosa | ₹272 |\n\n<img src=x onerror=alert(1)> [bad](javascript:alert) [good](https://example.com)"}));
  assert.match(html,/<strong>Verified<\/strong>/);assert.match(html,/<table>/);assert.match(html,/<ul>/);
  assert.doesNotMatch(html,/<img|href="javascript:/i);assert.match(html,/&lt;img/);assert.match(html,/rel="noopener noreferrer"/);
  assert.equal(safeLink("data:text/html,test"),undefined);assert.equal(safeLink("//example.com"),undefined);
});
test("history search and grouping keep stable records",()=>{
  const rows=[{conversation_id:"a",title:"Jain lunch",updated_at:"2026-12-24T09:00:00"},{conversation_id:"b",title:"Dosa",updated_at:"2026-12-23T09:00:00"}];
  assert.deepEqual(filterHistory(rows," JAIN ").map(r=>r.conversation_id),["a"]);
  assert.equal(historyGroup(rows[0].updated_at,new Date("2026-12-24T12:00:00")),"Today");
  assert.equal(historyGroup(rows[1].updated_at,new Date("2026-12-24T12:00:00")),"Yesterday");
});
test("archived chat exposes explicit continuation and reuse, not approval controls",()=>{
  const record={conversation_id:"a",title:"Lunch",updated_at:"2026-12-24T10:00:00",messages:[{role:"user" as const,content:"Order lunch"},{role:"assistant" as const,content:"**Preview**"}]};
  const html=renderToStaticMarkup(createElement(SavedChat,{record,onBack:()=>{},onContinue:()=>{},onReuse:()=>{}}));
  assert.match(html,/Continue chat/);assert.match(html,/Reuse prompt/);assert.match(html,/previous approvals and request limits are not restored/);
  assert.match(html,/<strong>Preview<\/strong>/);assert.doesNotMatch(html,/Confirm order|Send message/);
});
test("speech results distinguish final and interim text without duplication",()=>{
  assert.deepEqual(transcriptParts([{isFinal:true,0:{transcript:"order lunch"}},{isFinal:false,0:{transcript:" no peanuts"}}]),{final:"order lunch",interim:"no peanuts"});
  assert.match(voiceError("network"),/could not connect/);assert.match(voiceError("not-allowed"),/permission denied/);
});
test("waveform is computed from real amplitudes; silence stays flat",()=>{
  assert.deepEqual(waveformLevels(new Uint8Array([128,128,128,128]),2),[0,0]);
  assert.deepEqual(waveformLevels(new Uint8Array([128,192,0,128]),2),[0.5,1]);
});
test("voice control remains discoverable even without browser recognition support",()=>{
  const html=renderToStaticMarkup(createElement(VoiceInput,{disabled:false,onText:()=>{}}));
  assert.match(html,/Dictate message/);assert.match(html,/Voice recognition language/);
});
