import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryList, SavedChat } from "../src/components/ConversationHistory";
const record={conversation_id:"conversation-one",title:"Spicy lunch",updated_at:"2026-12-23T12:00:00Z",messages:[{role:"user" as const,content:"Checkout"},{role:"assistant" as const,content:"Review your previous cart."}]};
const noop=()=>{};
test("history navigation provides selected state and explicit back action",()=>{
  const list=renderToStaticMarkup(createElement(HistoryList,{items:[record],selected:record.conversation_id,loading:false,error:"",busy:false,onOpen:noop,onRetry:noop}));
  assert.match(list,/Recent chats/);
  assert.match(list,/Spicy lunch/);
  assert.match(list,/aria-current="page"/);
  const archive=renderToStaticMarkup(createElement(SavedChat,{record,onBack:noop}));
  assert.match(archive,/Back to current chat/);
  assert.match(archive,/Read-only conversation/);
  assert.match(archive,/Review your previous cart/);
  assert.doesNotMatch(archive,/Confirm order|Send message|textarea|<form/);
});
test("history errors are recoverable and empty lists have meaningful guidance",()=>{
  const props={items:[],selected:null,loading:false,error:"",busy:false,onOpen:noop,onRetry:noop};
  assert.match(renderToStaticMarkup(createElement(HistoryList,props)),/Your previous chats will appear here/);
  assert.match(renderToStaticMarkup(createElement(HistoryList,{...props,error:"Unavailable"})),/Retry/);
});
