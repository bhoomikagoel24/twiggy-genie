import {test} from "node:test";
import assert from "node:assert/strict";
const base=process.env.TEST_BASE_URL??"http://localhost:3000";
async function fresh(){
  const r=await fetch(base+"/api/eval/token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({city:"Bengaluru",diet:"veg",allergens:["peanut"],budget:500})});
  assert.equal(r.status,200);
  const {token}=await r.json() as {token:string};
  return {Authorization:"Bearer "+token,"Content-Type":"application/json"};
}
test("archive continuation, rename and delete are owned; old checkout cannot be reactivated",async()=>{
  const a=await fresh(),b=await fresh();
  const call=(path:string,headers:Record<string,string>,method="GET",body?:unknown)=>fetch(base+path,{headers,method,body:body===undefined?undefined:JSON.stringify(body)});
  const add=await call("/api/cart/items/D2114",a,"PUT",{qty:1});assert.equal(add.status,200);await add.text();
  const chat=await call("/api/genie/chat",a,"POST",{message:"checkout"});assert.equal(chat.status,200);
  const initial=await chat.text();assert.match(initial,/"type":"preview"/);
  const id=initial.match(/"conversation_id":"([^"]+)"/)?.[1];assert.ok(id);
  const path="/api/genie/history/"+id;
  assert.equal((await call("/api/genie/reset",a,"POST")).status,204);
  for(const [method,suffix,body] of [["GET","",undefined],["PATCH","",{title:"Other user's title"}],["DELETE","",undefined],["POST","/continue",undefined]] as const)
    assert.equal((await call(path+suffix,b,method,body)).status,404);
  assert.equal((await call(path,a,"PATCH",{title:"Lunch revisited"})).status,204);
  const renamed=await call(path,a);assert.equal(renamed.status,200);assert.equal((await renamed.json() as {title:string}).title,"Lunch revisited");
  const resume=await call(path+"/continue",a,"POST");assert.equal(resume.status,200);
  const s=await resume.json() as {conversation_id:string;history:unknown[];preview:unknown};
  assert.notEqual(s.conversation_id,id);assert.ok(s.history.length);assert.equal(s.preview,null);
  const yes=await call("/api/genie/chat",a,"POST",{message:"yes",conversation_id:s.conversation_id});
  assert.equal(yes.status,200);const result=await yes.text();assert.doesNotMatch(result,/"type":"order"/);
  const c=await call("/api/cart",a);assert.equal(c.status,200);assert.equal((await c.json() as {total:number}).total,272);
  assert.equal((await call(path,a,"DELETE")).status,204);
  assert.equal((await call(path,a)).status,404);
});
