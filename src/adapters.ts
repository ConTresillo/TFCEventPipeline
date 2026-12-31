import { publishMeetup } from "./meetup.js";
import { prepareHandoff } from "./handoff.js";
import { publishHttp, type HttpProviderConfig } from "./http-adapter.js";
import { publish, type Event, type Mapping } from "./integration.js";
import type { Store } from "./store.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

export interface PublishContext {
  store:Store;
  mapping:unknown;
  open?:()=>Promise<Client>;
}
export interface EventAdapter {
  readonly id:string;
  publish(event:Event,context:PublishContext):Promise<unknown>;
}
// Each adapter owns its authentication, idempotency namespace and result mapping.
export const lumaAdapter:EventAdapter={
  id:"luma",
  publish:(event,ctx)=>publish(ctx.store,event,ctx.mapping as Mapping,ctx.open)
};
export class AdapterRegistry {
  private adapters=new Map<string,EventAdapter>();
  constructor(adapters:EventAdapter[]){
    for(const adapter of adapters){
      if(!/^[a-z][a-z0-9-]*$/.test(adapter.id) || this.adapters.has(adapter.id)) throw Error("Invalid or duplicate adapter ID");
      this.adapters.set(adapter.id,adapter);
    }
  }
  get(id:string){return this.adapters.get(id)}
  list(){return [...this.adapters.keys()]}
}
// Register implementations here. ENABLED_PROVIDERS controls activation.
export function configuredRegistry(){
  const configs:HttpProviderConfig[]=JSON.parse(process.env.HTTP_PROVIDERS??"[]");
  if(!Array.isArray(configs)) throw Error("Invalid HTTP_PROVIDERS");
  const httpAdapters:EventAdapter[]=configs.map(c=>({id:c.id,publish:(event,ctx)=>publishHttp(ctx.store,event,c)}));
  const available:EventAdapter[]=[lumaAdapter, {id:"meetup",publish:(e,c)=>publishMeetup(c.store,e)}, ...(["devfolio","devpost"] as const).map(id=>({id,publish:(e:Event,c:PublishContext)=>prepareHandoff(c.store,id,e)})), ...httpAdapters];
  const enabled=new Set((process.env.ENABLED_PROVIDERS??"luma").split(",").map(s=>s.trim()).filter(Boolean));
  for(const id of enabled) if(!available.some(a=>a.id===id)) throw Error("Unknown enabled provider");
  return new AdapterRegistry(available.filter(a=>enabled.has(a.id)));
}


