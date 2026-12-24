import {test} from "node:test";
import assert from "node:assert/strict";
const origin=process.env.TEST_BASE_URL??"http://localhost:3000";
test("voice discovery and transcription require authentication; unsupported recording cannot hit provider",async()=>{
  const status=await fetch(origin+"/api/genie/voice/status");assert.equal(status.status,401);
  const denied=await fetch(origin+"/api/genie/voice/transcribe",{method:"POST",headers:{"Content-Type":"audio/webm"},body:"invalid"});assert.equal(denied.status,401);
  const issued=await fetch(origin+"/api/eval/token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({city:"Bengaluru",diet:"veg",allergens:["peanut"],budget:500})});
  assert.equal(issued.status,200);const {token}=await issued.json() as {token:string};
  const headers={Authorization:"Bearer "+token};const available=await fetch(origin+"/api/genie/voice/status",{headers});assert.equal(available.status,200);
  const capability=await available.json() as {available:boolean};assert.equal(typeof capability.available,"boolean");
  const malformed=await fetch(origin+"/api/genie/voice/transcribe",{method:"POST",headers:{...headers,"Content-Type":"audio/webm"},body:"not audio"});
  assert.equal(malformed.status,capability.available?400:503);
  const cart=await fetch(origin+"/api/cart",{headers});assert.equal(cart.status,200);assert.equal((await cart.json()).total,0);
});
