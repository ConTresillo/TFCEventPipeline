import type { Store } from "./store.js";
import type { Event } from "./integration.js";
export type ManualPlatform="devfolio"|"devpost";
const links={devfolio:"https://org.devfolio.co",devpost:"https://devpost.com/hackathons"};
export async function prepareHandoff(store:Store,platform:ManualPlatform,event:Event){
  const key="provider:"+platform+":event:"+encodeURIComponent(event.id);
  const record={status:"action_required",cmsId:event.id,platform,setupUrl:links[platform],event};
  await store.claim(key,JSON.stringify(record));
  return JSON.parse((await store.get(key))!);
}
export async function completeHandoff(store:Store,platform:ManualPlatform,cmsId:string,providerId:string,url:string){
  const u=new URL(url);
  const domain=platform==="devfolio"?"devfolio.co":"devpost.com";
  if(u.protocol!=="https:" || !(u.hostname===domain||u.hostname.endsWith("."+domain)) || u.username || u.password || !providerId.trim()) throw Error("Invalid publication");
  const key="provider:"+platform+":event:"+encodeURIComponent(cmsId);
  const lock=key+":completion-lock";
  if(!await store.claim(lock,"1",30)) throw Error("Busy");
  try{
    const raw=await store.get(key);if(!raw) throw Error("No handoff");
    const record=JSON.parse(raw);
    if(record.status==="created") {
      if(record.providerId!==providerId || record.url!==url) throw Error("Already completed");
      return record;
    }
    if(record.status!=="action_required") throw Error("Invalid state");
    const result={status:"created",cmsId,platform,providerId,url};
    await store.put(key,JSON.stringify(result));return result;
  }finally{await store.release(lock,"1")}
}
