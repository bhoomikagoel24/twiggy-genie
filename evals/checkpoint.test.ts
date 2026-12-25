import { test } from "node:test";
import assert from "node:assert/strict";
import { mayDefer, validateCheckpoint, type Checkpoint } from "./checkpoint";
import type { CaseResult } from "./types";
const failed:CaseResult={id:1,text:"order",profile:{city:"Pune",diet:"veg",allergens:[]},expected:{},turns:[{message:"order",error:"AI provider rate limit reached; retry later",events:[],wall_ms:2}],checks:[],violations:[],status:"fail",elapsed_ms:2};
test("only known rate-limit errors before approval are deferred",()=>{
  assert.equal(mayDefer(failed),true);
  assert.equal(mayDefer({...failed,violations:["allergen"]}),false);
  assert.equal(mayDefer({...failed,turns:[...failed.turns,{message:"yes",events:[],wall_ms:1}]}),false);
  assert.equal(mayDefer({...failed,turns:[{...failed.turns[0],events:[{type:"tool_start",name:"place_order",arguments:{}}]}]}),false);
  assert.equal(mayDefer({...failed,turns:[{...failed.turns[0],error:"fetch failed"}]}),false);
});
test("checkpoint binds run configuration and refuses uncertain interrupted order",()=>{
  const checkpoint:Checkpoint={schema_version:2,started_at:"2026-12-23",model:"model",commit:"abc",base_url:"http://localhost:3000",requested:2,dataset_sha256:"hash",complete:false,in_flight:null,cases:[failed],interrupted_attempts:[],probes:[]};
  const expected={model:"model",commit:"abc",base:"http://localhost:3000",limit:2,datasetHash:"hash"};
  validateCheckpoint(checkpoint,[1,2],expected);
  assert.throws(()=>validateCheckpoint({...checkpoint,in_flight:2},[1,2],expected),/stopped during/);
  assert.throws(()=>validateCheckpoint({...checkpoint,commit:"different"},[1,2],expected),/differs/);
  assert.throws(()=>validateCheckpoint({...checkpoint,cases:[{...failed,id:2}]},[1,2],expected),/non-prefix/);
});
