import { test } from "node:test";
import assert from "node:assert/strict";
import { appendHistory, archiveAndReset, acquireTurn, getSession, resetSession } from "../../sessions/state";
import { transcriptSnapshot } from "../../sessions/history-store";

test("model context remains bounded while archive preserves up to 80 messages and original title",()=>{
  const owner="archive-unit-context";
  const session=getSession(owner);
  try{
    appendHistory(session,{role:"user",content:"Spicy   lunch under 300"});
    for(let i=0;i<90;i++)appendHistory(session,{role:"assistant",content:"Reply "+i});
    const snapshot=transcriptSnapshot(session);
    assert.equal(session.history.length,18);
    assert.equal(snapshot.messages.length,80);
    assert.equal(snapshot.title,"Spicy lunch under 300");
    assert.deepEqual(Object.keys(snapshot).sort(),["messages","title"]);
    assert.equal(snapshot.messages.at(-1)?.content,"Reply 89");
  }finally{resetSession(owner);}
});

test("reset saves first, rejects concurrent turns, and preserves session if archive write fails",async()=>{
  const owner="archive-unit-reset";
  const session=getSession(owner);
  appendHistory(session,{role:"user",content:"Checkout"});
  try{
    await assert.rejects(archiveAndReset(owner,async()=>{
      assert.throws(()=>acquireTurn(owner),/already running/);
      throw new Error("archive unavailable");
    }),/archive unavailable/);
    assert.equal(getSession(owner).id,session.id);
    let captured="";
    await archiveAndReset(owner,async record=>{captured=record.id;});
    assert.equal(captured,session.id);
    assert.notEqual(getSession(owner).id,session.id);
  }finally{resetSession(owner);}
});

import { continueConversation, editArchive, ConversationNotFound } from "../../sessions/state";
test("continuation copies bounded context but not checkout state or active session ID",async()=>{
  const owner="archive-unit-continue";
  const prior=getSession(owner);
  prior.constraints.maxTotal=300;
  prior.pending={kind:"cancel",orderId:"old-order",expiresAt:Date.now()+1000};
  appendHistory(prior,{role:"user",content:"checkout"});
  try {
    await assert.rejects(continueConversation(owner,"absent",async()=>null,async()=>{}),ConversationNotFound);
    await assert.rejects(continueConversation(owner,"archive",async()=>({title:"Lunch",messages:[]}),async()=>{throw Error("save failed");}),/save failed/);
    assert.equal(getSession(owner).id,prior.id);
    const next=await continueConversation(owner,"archive",async()=>({title:"Lunch",messages:[{role:"user",content:"I want lunch"}]}),async(s)=>{assert.equal(s.id,prior.id);});
    assert.notEqual(next.id,prior.id);assert.deepEqual(next.constraints,{allergens:[]});assert.equal(next.pending,undefined);
    assert.equal(next.lastOrder,undefined);assert.equal(next.history[0].content,"I want lunch");
    await assert.rejects(editArchive(owner,next.id,async()=>true),/another chat/);
  }finally{resetSession(owner);}
});
