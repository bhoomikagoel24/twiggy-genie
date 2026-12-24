import {test} from "node:test";
import assert from "node:assert/strict";
import {audioFormat,MAX_AUDIO_BYTES,transcribeVoice,VoiceError} from "../../voice/transcription";
const webm=Buffer.concat([Buffer.from([0x1a,0x45,0xdf,0xa3]),Buffer.alloc(20)]);
const signal=new AbortController().signal;
test("recorded voice uses a fixed Groq multipart endpoint, auto language and no commerce operation",async()=>{
  const result=await transcribeVoice(webm,"audio/webm;codecs=opus","auto","fake-key",signal,async (url,init)=>{
    assert.equal(url,"https://api.groq.com/openai/v1/audio/transcriptions");
    assert.equal(init?.method,"POST");assert.equal(new Headers(init?.headers).get("authorization"),"Bearer fake-key");
    const form=init?.body as FormData;
    assert.equal(form.get("model"),"whisper-large-v3-turbo");assert.equal(form.has("language"),false);
    const file=form.get("file") as File;assert.equal(file.name,"recording.webm");assert.equal(file.size,webm.length);
    return Response.json({text:"  Order dosa, no peanuts  "});
  });
  assert.deepEqual(result,{text:"Order dosa, no peanuts",truncated:false});
});
test("language selection is bounded and transcripts are editable bounded strings",async()=>{
  const result=await transcribeVoice(webm,"audio/webm","hi","key",signal,async (_url,init)=>{
    assert.equal((init?.body as FormData).get("language"),"hi");return Response.json({text:"a".repeat(2100)});
  });
  assert.equal(result.text.length,2000);assert.equal(result.truncated,true);
});
test("malformed, oversized, unsupported and unconfigured recordings never reach provider",async()=>{
  const never:typeof fetch=async()=>{throw new Error("unexpected provider call");};
  for(const [bytes,mime,language,key,status] of [
    [Buffer.alloc(20),"audio/webm","auto","key",400],
    [Buffer.concat([webm,Buffer.alloc(MAX_AUDIO_BYTES)]),"audio/webm","auto","key",413],
    [webm,"text/html","auto","key",415],
    [webm,"audio/webm","../../","key",400],
    [webm,"audio/webm","auto",undefined,503],
  ] as const){
    await assert.rejects(transcribeVoice(bytes,mime,language,key,signal,never),(e:unknown)=>e instanceof VoiceError&&e.status===status);
  }
  assert.equal(audioFormat("Audio/MP4; codecs=mp4a.40.2"),"audio/mp4");
});
test("provider failures never expose secrets, raw provider bodies or fake transcripts",async()=>{
  for(const [providerStatus,status] of [[401,503],[429,429],[400,422],[500,503]]){
    await assert.rejects(transcribeVoice(webm,"audio/webm","auto","secret",signal,async()=>new Response("secret", {status:providerStatus})),(e:unknown)=>e instanceof VoiceError&&e.status===status&&!e.message.includes("secret"));
  }
  await assert.rejects(transcribeVoice(webm,"audio/webm","auto","key",signal,async()=>Response.json({text:" "})),(e:unknown)=>e instanceof VoiceError&&e.status===422);
  await assert.rejects(transcribeVoice(webm,"audio/webm","auto","key",signal,async()=>Response.json({text:123})),(e:unknown)=>e instanceof VoiceError&&e.status===503);
});
test("provider receives cancellation signal",async()=>{
  const controller=new AbortController();
  await assert.rejects(transcribeVoice(webm,"audio/webm","auto","key",controller.signal,async(_url,init)=>{
    controller.abort();assert.equal(init?.signal?.aborted,true);throw new Error("cancelled");
  }),VoiceError);
});
