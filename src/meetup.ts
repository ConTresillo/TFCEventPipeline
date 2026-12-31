import { createSign, randomUUID } from "node:crypto";
import type { Store } from "./store.js";
import type { Event } from "./integration.js";

const endpoint="https://api.meetup.com/gql-ext";
function required(name:string){const v=process.env[name];if(!v)throw Error("Missing Meetup configuration");return v}
export async function meetupToken(request:typeof fetch=fetch){
  const now=Math.floor(Date.now()/1000);
  const encode=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString("base64url");
  const head=encode({alg:"RS256",typ:"JWT",kid:required("MEETUP_SIGNING_KEY_ID")});
  const claims=encode({iss:required("MEETUP_CLIENT_ID"),sub:required("MEETUP_MEMBER_ID"),aud:"api.meetup.com",exp:now+120});
  const input=head+"."+claims;
  const signature=createSign("RSA-SHA256").update(input).sign(required("MEETUP_PRIVATE_KEY").replace(/\\n/g,"\n"),"base64url");
  const r=await request("https://secure.meetup.com/oauth2/access",{method:"POST",redirect:"error",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:input+"."+signature}),signal:AbortSignal.timeout(15000)});
  if(!r.ok) throw Error("Meetup authentication failed");
  const token=await r.json() as {access_token?:string};
  if(!token.access_token) throw Error("Missing Meetup token");
  return token.access_token;
}
export async function publishMeetup(store:Store,e:Event,request:typeof fetch=fetch){
  const key="provider:meetup:event:"+encodeURIComponent(e.id), lockKey="provider:meetup:lock:"+encodeURIComponent(e.id);
  const existing=await store.get(key);
  if(existing) return JSON.parse(existing);
  const group=required("MEETUP_GROUP_URLNAME");
  if(!e.end) throw Error("Meetup requires an end time");
  const seconds=Math.round((Date.parse(e.end)-Date.parse(e.start))/1000);
  if(!Number.isFinite(seconds)||seconds<=0) throw Error("Invalid duration");
  const lock=randomUUID();
  if(!await store.claim(lockKey,lock,180)) throw Error("Busy");
  try{
    const again=await store.get(key);if(again)return JSON.parse(again);
    const token=await meetupToken(request);
    async function gql(query:string,input:unknown){
      const r=await request(endpoint,{method:"POST",redirect:"error",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify({query,variables:input}),signal:AbortSignal.timeout(30000)});
      if(!r.ok) throw Error("Meetup request failed");
      const result=await r.json() as {data?:any;errors?:unknown[]};
      if(result.errors?.length || !result.data) throw Error("Meetup GraphQL error");
      return result.data;
    }
    // Record intent before creating. Ambiguous responses require reconciliation.
    if(!await store.claim(key,JSON.stringify({status:"pending",cmsId:e.id}))) return JSON.parse((await store.get(key))!);
    const data=await gql(`mutation($input: CreateEventInput!) {
      createEvent(input: $input) { event { id } errors { message code field } }
    }`,{input:{groupUrlname:group,title:e.title,description:e.description??"",startDateTime:e.start,duration:`PT${seconds}S`,publishStatus:"DRAFT"}});
    const draft=data.createEvent;
    if(draft?.errors?.length || !draft?.event?.id) throw Error("Meetup draft requires reconciliation");
    const id=String(draft.event.id);
    await store.put(key,JSON.stringify({status:"draft",cmsId:e.id,providerId:id}));
    const edited=await gql(`mutation($input: EditEventInput!) {
      editEvent(input: $input) { event { id } errors { message code field } }
    }`,{input:{eventId:id,publishStatus:"PUBLISHED"}});
    if(edited.editEvent?.errors?.length || !edited.editEvent?.event?.id) throw Error("Meetup draft needs review");
    const info=await gql(`query($eventId: ID!) { event(id: $eventId) { id eventUrl } }`,{eventId:id});
    const url=info.event?.eventUrl;
    if(typeof url!=="string" || !url.startsWith("https://")) throw Error("Meetup URL requires reconciliation");
    const result={status:"created",cmsId:e.id,providerId:id,url};
    await store.put(key,JSON.stringify(result));return result;
  }finally{await store.release(lockKey,lock)}
}
