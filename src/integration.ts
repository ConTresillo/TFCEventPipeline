import { Validator, type Schema } from "@cfworker/json-schema";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { createHmac, randomUUID } from "node:crypto";
import { equal } from "./oauth.js";
import type { Store } from "./store.js";
import { connect,listTools } from "./mcp.js";

export type Event = {id:string; title:string; start:string; end?:string; timezone?:string; description?:string; location?:string; registrationUrl?:string};
export type Mapping = {tool:string; arguments:Record<string,unknown>; visibilityPointer:string; unlistedValue:unknown; idPointer:string; urlPointer:string};
export function verify(raw:string, timestamp:string, signature:string, secret:string, now=Date.now()){
  if(!secret || !/^\d{10}$/.test(timestamp) || Math.abs(now-Number(timestamp)*1000)>300000) return false;
  return equal(createHmac("sha256",secret).update(timestamp+"."+raw).digest("hex"),signature);
}
export function parseEvent(v:unknown):Event {
  if(!v || typeof v!=="object") throw Error("Invalid event");
  const e=v as Record<string,unknown>;
  for(const k of ["id","title","start"]) if(typeof e[k]!=="string" || !(e[k] as string).trim() || (e[k] as string).length>500) throw Error("Invalid event");
  for(const k of ["end","timezone","description","location","registrationUrl"]) if(e[k]!==undefined && typeof e[k]!=="string") throw Error("Invalid event");
  for(const k of ["start","end"]) if(e[k]!==undefined && (!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(e[k] as string)||!Number.isFinite(Date.parse(e[k] as string)))) throw Error("Invalid date");
  if(e.end && Date.parse(e.end as string)<=Date.parse(e.start as string)) throw Error("Invalid end");
  return e as Event;
}
function pointer(v:any,p:string):any {
  if(!p.startsWith("/")) throw Error("Expected JSON pointer");
  return p.slice(1).split("/").reduce((a,k)=>a?.[k.replace(/~1/g,"/").replace(/~0/g,"~")],v);
}
export function mapArgs(template:unknown,e:Event):any {
  if(typeof template==="string" && template.startsWith("$event.")){
    const k=template.slice(7);
    if(!["id","title","start","end","timezone","description","location","registrationUrl"].includes(k)) throw Error("Unknown event field");
    return e[k as keyof Event];
  }
  if(Array.isArray(template)) return template.map(x=>mapArgs(x,e));
  if(template && typeof template==="object") return Object.fromEntries(Object.entries(template).map(([k,v])=>[k,mapArgs(v,e)]).filter(([,v])=>v!==undefined));
  return template;
}
export async function publish(store:Store,e:Event,m:Mapping,open:()=>Promise<Client>=()=>connect(store)){
  const key="event:"+encodeURIComponent(e.id);
  const existing=await store.get(key);
  if(existing) return JSON.parse(existing);
  const lock=randomUUID();
  if(!await store.claim("mcp:lock",lock,180)) throw Error("Busy; retry later");
  let client:Client|undefined;
  try{
    const again=await store.get(key);
    if(again) return JSON.parse(again);
    client=await open();
    const tools=await listTools(client), tool=tools.find(t=>t.name===m.tool);
    if(!tool) throw Error("Configured tool not found");
    const args=mapArgs(m.arguments,e);
    if(e.registrationUrl && !JSON.stringify(args).includes(e.registrationUrl)) throw Error("Luma mapping must include VIT registration link");
    if(m.unlistedValue===undefined || pointer(args,m.visibilityPointer)!==m.unlistedValue) throw Error("Unlisted visibility required");
    const validate=new Validator(tool.inputSchema as Schema,"2020-12");
    if(!validate.validate(args).valid) throw Error("Arguments do not match discovered schema");
    // A durable pending record prevents retries after ambiguous network failures.
    if(!await store.claim(key,JSON.stringify({status:"pending",cmsId:e.id}))) return JSON.parse((await store.get(key))!);
    const result=await client.callTool({name:tool.name,arguments:args});
    if(result.isError) throw Error("Luma reported a tool error; reconcile pending record before retry");
    let data:any=result.structuredContent;
    if(!data && Array.isArray(result.content)){
      const text=result.content.find((x:any)=>x.type==="text");
      if(text && "text" in text) data=JSON.parse(text.text);
    }
    const id=pointer(data,m.idPointer), url=pointer(data,m.urlPointer);
    if(typeof id!=="string" || typeof url!=="string" || !url.startsWith("https://")) throw Error("Unrecognized result; reconcile pending record");
    const saved={status:"created",cmsId:e.id,lumaId:id,url};
    await store.put(key,JSON.stringify(saved));
    return saved;
  } finally {await client?.close().catch(()=>{}); await store.release("mcp:lock",lock)}
}



