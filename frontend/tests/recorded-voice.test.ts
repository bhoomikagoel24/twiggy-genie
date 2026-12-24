import {test} from "node:test";
import assert from "node:assert/strict";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {preferredRecordingType,recordingError,RecordedDictation,RECORDING_SECONDS,MAX_RECORDING_BYTES} from "../src/components/RecordedDictation";
import {transcribeAudio,ApiError} from "../src/api";
test("recording selects compatible MediaRecorder format, including Safari mp4",()=>{
  assert.equal(preferredRecordingType(t=>t==="audio/mp4"),"audio/mp4");
  assert.equal(preferredRecordingType(()=>true),"audio/webm;codecs=opus");
  assert.equal(preferredRecordingType(()=>false),undefined);
  assert.equal(RECORDING_SECONDS,30);assert.equal(MAX_RECORDING_BYTES,4*1024*1024);
});
test("recording consent and unavailable state remain readable without microphone",()=>{
  const html=renderToStaticMarkup(createElement(RecordedDictation,{onUse:()=>{},onClose:()=>{},onBrowser:()=>{}}));
  assert.match(html,/sent to Groq/);assert.match(html,/not sent to Genie automatically/);assert.match(html,/supported browser, microphone and HTTPS/);assert.match(html,/disabled/);
  assert.match(recordingError(new DOMException("denied","NotAllowedError")),/permission denied/);
});
test("transcription request is authenticated and isolated from chat; invalid output is rejected",async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  const blob=new Blob(["audio"],{type:"audio/webm"});const signal=new AbortController().signal;
  globalThis.fetch=async(url,init)=>{
    assert.equal(url,"/api/genie/voice/transcribe?language=auto");assert.equal(init?.body,blob);
    assert.equal(new Headers(init?.headers).get("authorization"),"Bearer test-token");assert.equal(init?.signal,signal);
    return Response.json({text:"  No peanuts  ",truncated:false});
  };
  assert.deepEqual(await transcribeAudio("test-token",blob,"auto",signal),{text:"No peanuts",truncated:false});
  globalThis.fetch=async()=>Response.json({text:""});await assert.rejects(transcribeAudio("test-token",blob,"auto",signal),/No usable transcript/);
  globalThis.fetch=async()=>Response.json({error:"Busy"},{status:429});await assert.rejects(transcribeAudio("test-token",blob,"auto",signal),(e:unknown)=>e instanceof ApiError&&e.status===429);
});
