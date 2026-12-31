import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { publishMeetup } from "../src/meetup.js";
import { prepareHandoff,completeHandoff } from "../src/handoff.js";
import type { Store } from "../src/store.js";
function memory():Store{
  const m=new Map<string,string>();
  return {get:async k=>m.get(k)??null,put:async(k,v)=>{m.set(k,v)},claim:async(k,v)=>{if(m.has(k))return false;m.set(k,v);return true},remove:async k=>{m.delete(k)},release:async(k,v)=>{if(m.get(k)===v)m.delete(k)}};
}
const event={id:"cms-test",title:"Test",start:"2030-01-01T12:00:00Z",end:"2030-01-01T13:00:00Z"};
test("Meetup draft, publish and URL retrieval are deduplicated",async()=>{
  const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  Object.assign(process.env,{MEETUP_CLIENT_ID:"client",MEETUP_MEMBER_ID:"member",MEETUP_SIGNING_KEY_ID:"key",MEETUP_PRIVATE_KEY:privateKey.export({type:"pkcs8",format:"pem"}).toString(),MEETUP_GROUP_URLNAME:"test-group"});
  let calls=0;
  const request:typeof fetch=async(url,init)=>{
    calls++;
    if(String(url).includes("oauth2/access")) return Response.json({access_token:"test"});
    const {query,variables}=JSON.parse(init!.body as string);
    if(query.includes("createEvent")){assert.equal(variables.input.publishStatus,"DRAFT");return Response.json({data:{createEvent:{event:{id:"123"},errors:[]}}})}
    if(query.includes("editEvent")){assert.equal(variables.input.publishStatus,"PUBLISHED");return Response.json({data:{editEvent:{event:{id:"123"},errors:[]}}})}
    return Response.json({data:{event:{id:"123",eventUrl:"https://www.meetup.com/test-group/events/123/"}}});
  };
  const store=memory();
  const result=await publishMeetup(store,event,request);
  assert.equal(result.status,"created");
  assert.deepEqual(await publishMeetup(store,event,request),result);
  assert.equal(calls,4);
});
test("manual handoff requires explicit completion",async()=>{
  const store=memory();
  assert.equal((await prepareHandoff(store,"devfolio",event)).status,"action_required");
  await assert.rejects(()=>completeHandoff(store,"devfolio",event.id,"123","https://evil.example/"));
  const result=await completeHandoff(store,"devfolio",event.id,"123","https://demo.devfolio.co/");
  assert.equal(result.status,"created");
  assert.deepEqual(await prepareHandoff(store,"devfolio",event),result);
});
