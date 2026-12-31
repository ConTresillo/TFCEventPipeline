import { randomUUID } from "node:crypto";
import { mapArgs, type Event } from "./integration.js";
import type { Store } from "./store.js";

export interface HttpProviderConfig {
  id:string;
  endpoint:string;
  tokenEnv?:string;
  body:Record<string,unknown>;
  idPointer:string;
  urlPointer:string;
  idempotencyHeader?:string;
}
function readPointer(v:any,p:string):unknown {
  if(!p.startsWith("/")) throw Error("Invalid JSON pointer");
  return p.slice(1).split("/").reduce((a,k)=>a?.[k.replace(/~1/g,"/").replace(/~0/g,"~")],v);
}
// For documented create-event endpoints that accept JSON and bearer auth.
export async function publishHttp(store:Store,event:Event,c:HttpProviderConfig,request:typeof fetch=fetch){
  const endpoint=new URL(c.endpoint);
  if(endpoint.protocol!=="https:" || endpoint.username || endpoint.password) throw Error("HTTPS endpoint required");
  if(c.tokenEnv && !/^[A-Z][A-Z0-9_]*$/.test(c.tokenEnv)) throw Error("Invalid token variable");
  const token=c.tokenEnv?process.env[c.tokenEnv]:undefined;
  if(c.tokenEnv && !token) throw Error("Missing provider token");
  const key="provider:"+c.id+":event:"+encodeURIComponent(event.id);
  const existing=await store.get(key);
  if(existing) return JSON.parse(existing);
  const lock=randomUUID(), lockKey="provider:"+c.id+":lock:"+encodeURIComponent(event.id);
  if(!await store.claim(lockKey,lock,180)) throw Error("Busy");
  try{
    const again=await store.get(key);if(again) return JSON.parse(again);
    const payload=mapArgs(c.body,event);
    if(event.registrationUrl && !JSON.stringify(payload).includes(event.registrationUrl)) throw Error("HTTP mapping must include VIT registration link");
    const headers=new Headers({"content-type":"application/json"});
    if(token) headers.set("authorization","Bearer "+token);
    if(c.idempotencyHeader) headers.set(c.idempotencyHeader,encodeURIComponent(event.id));
    if(!await store.claim(key,JSON.stringify({status:"pending",cmsId:event.id}))) return JSON.parse((await store.get(key))!);
    const r=await request(endpoint,{method:"POST",headers,body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(60000)});
    if(!r.ok) throw Error("Provider request failed; reconcile pending record");
    const data=await r.json(), id=readPointer(data,c.idPointer), url=readPointer(data,c.urlPointer);
    if(typeof id!=="string" || typeof url!=="string" || !url.startsWith("https://")) throw Error("Unrecognized response");
    const result={status:"created",cmsId:event.id,providerId:id,url};
    await store.put(key,JSON.stringify(result));return result;
  }finally{await store.release(lockKey,lock)}
}

