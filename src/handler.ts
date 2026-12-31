import { withVitRegistration } from "./registration.js";
import { completeHandoff, type ManualPlatform } from "./handoff.js";
import { configuredRegistry } from "./adapters.js";
import { DEVFOLIO } from "./capabilities.js";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { Provider,LUMA,equal } from "./oauth.js";
import { RedisStore, type Store } from "./store.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { verify,parseEvent,type Mapping } from "./integration.js";

const json=(v:unknown,status=200,headers:Record<string,string>={})=>Response.json(v,{status,headers:{"Cache-Control":"no-store",...headers}});
async function body(req:Request){
  const reader=req.body?.getReader(); if(!reader) return "";
  const chunks:Uint8Array[]=[]; let n=0;
  for(;;){const {done,value}=await reader.read(); if(done) break; n+=value.length; if(n>65536){await reader.cancel(); throw Error("too large")} chunks.push(value)}
  return Buffer.concat(chunks).toString("utf8");
}
export async function handle(req:Request, deps?:{store:Store; open:()=>Promise<Client>}):Promise<Response>{
  const url=new URL(req.url);
  try{
    if(req.method==="GET" && url.pathname==="/client-metadata.json") return json(new Provider(new RedisStore()).clientMetadata);
    if(req.method==="POST" && url.pathname==="/admin/handoffs/complete"){
      const password=process.env.ADMIN_PASSWORD;
      if(!password || !equal(req.headers.get("authorization")??"","Basic "+Buffer.from("admin:"+password).toString("base64"))) return json({error:"Unauthorized"},401);
      let input:any;
      try{input=JSON.parse(await body(req));}catch{return json({error:"Invalid input"},400)}
      if(!["devfolio","devpost"].includes(input.platform) || ![input.cmsId,input.providerId,input.url].every(v=>typeof v==="string" && v.length>0 && v.length<=2000)) return json({error:"Invalid input"},400);
      return json(await completeHandoff(new RedisStore(),input.platform as ManualPlatform,input.cmsId,input.providerId,input.url));
    }
    if(req.method==="GET" && url.pathname==="/oauth/devfolio/start"){
      const password=process.env.ADMIN_PASSWORD;
      if(!password || !equal(req.headers.get("authorization")??"","Basic "+Buffer.from("admin:"+password).toString("base64"))) return json({error:"Unauthorized"},401,{"WWW-Authenticate":'Basic realm="Devfolio setup"'});
      const p=new Provider(new RedisStore(),undefined,"devfolio");
      const result=await auth(p,{serverUrl:DEVFOLIO,scope:"profile.read hackathons.read offline_access"});
      if(result==="AUTHORIZED") return json({status:"Already authorized"});
      if(!p.authorizationUrl) throw Error("No authorization URL");
      return new Response(null,{status:302,headers:{Location:p.authorizationUrl.href,"Cache-Control":"no-store","Set-Cookie":`devfolio_flow=${p.flow}; HttpOnly; Secure; SameSite=Lax; Path=/oauth/devfolio/callback; Max-Age=600`}});
    }
    if(req.method==="GET" && url.pathname==="/oauth/devfolio/callback"){
      const state=url.searchParams.get("state"), code=url.searchParams.get("code"), issuer=url.searchParams.get("iss");
      const cookie=req.headers.get("cookie")?.split(";").map(x=>x.trim()).find(x=>x.startsWith("devfolio_flow="))?.slice(14);
      if(!state || !cookie || !equal(state,cookie) || !code || (issuer && issuer!=="https://platform.devfolio.co")) return json({error:"Invalid OAuth callback"},400);
      const store=new RedisStore();
      if(!await store.claim("devfolio:oauth:used:"+state,"1",600)) return json({error:"Already used"},400);
      const p=new Provider(store,state,"devfolio");
      try{
        await p.codeVerifier();
        if(await auth(p,{serverUrl:DEVFOLIO,authorizationCode:code})!=="AUTHORIZED") throw Error("Authorization failed");
      }finally{await store.remove("devfolio:oauth:flow:"+state)}
      return json({status:"Authorized"},200,{"Set-Cookie":"devfolio_flow=; HttpOnly; Secure; SameSite=Lax; Path=/oauth/devfolio/callback; Max-Age=0"});
    }
    if(req.method==="GET" && url.pathname==="/oauth/start"){
      const password=process.env.ADMIN_PASSWORD;
      const supplied=req.headers.get("authorization")??"";
      const expected="Basic "+Buffer.from("admin:"+password).toString("base64");
      if(!password || !equal(supplied,expected)) return json({error:"Unauthorized"},401,{"WWW-Authenticate":'Basic realm="Luma setup"'});
      const p=new Provider(new RedisStore());
      const result=await auth(p,{serverUrl:LUMA});
      if(result==="AUTHORIZED") return json({status:"Already authorized"});
      if(!p.authorizationUrl) throw Error("No authorization URL");
      return new Response(null,{status:302,headers:{Location:p.authorizationUrl.href,"Cache-Control":"no-store","Set-Cookie":`luma_flow=${p.flow}; HttpOnly; Secure; SameSite=Lax; Path=/oauth/callback; Max-Age=600`}});
    }
    if(req.method==="GET" && url.pathname==="/oauth/callback"){
      const state=url.searchParams.get("state"), code=url.searchParams.get("code");
      const cookie=req.headers.get("cookie")?.split(";").map(x=>x.trim()).find(x=>x.startsWith("luma_flow="))?.slice(10);
      if(url.searchParams.get("iss") !== "https://api.luma.com" || !state || !cookie || !equal(state,cookie) || !code) return json({error:"Invalid OAuth callback"},400);
      const store=new RedisStore();
      if(!await store.claim("oauth:used:"+state,"1",600)) return json({error:"Already used"},400);
      const p=new Provider(store,state);
      try{
        await p.codeVerifier();
        const result=await auth(p,{serverUrl:LUMA,authorizationCode:code});
        if(result!=="AUTHORIZED") throw Error("Authorization failed");
      } finally {await store.remove("oauth:flow:"+state)}
      return json({status:"Authorized"},200,{"Set-Cookie":"luma_flow=; HttpOnly; Secure; SameSite=Lax; Path=/oauth/callback; Max-Age=0"});
    }
    const route=/^\/webhooks\/cms(?:\/([a-z][a-z0-9-]*))?$/.exec(url.pathname);
    if(req.method==="POST" && route){
      const provider=route[1]??"luma";
      let raw:string; try{raw=await body(req)}catch{return json({error:"Payload too large"},413)}
      if(!verify(provider==="luma"?raw:provider+"."+raw,req.headers.get("x-cms-timestamp")??"",req.headers.get("x-cms-signature")??"",process.env.CMS_WEBHOOK_SECRET??"")) return json({error:"Unauthorized"},401);
      let event; try{event=parseEvent(JSON.parse(raw))}catch{return json({error:"Invalid event"},400)}
      try{event=withVitRegistration(event,!deps)}catch{return json({error:"VIT registration URL missing or invalid"},400)}
      const adapter=configuredRegistry().get(provider);
      if(!adapter) return json({error:"Provider unavailable"},404);
      const mappingKey=provider.toUpperCase().replace(/-/g,"_")+"_MAPPING";
      if(provider==="luma" && !process.env[mappingKey]) return json({error:"Mapping not configured"},503);
      const mapping=JSON.parse(process.env[mappingKey]??"{}") as Mapping;
      const result=await adapter.publish(event,{store:deps?.store ?? new RedisStore(),mapping,open:deps?.open}) as {status:string};
      return json(result,result.status==="action_required"?202:["pending","draft"].includes(result.status)?409:200);
    }
    return json({error:"Not found"},404);
  }catch{
    // Never return upstream errors, tokens, or webhook contents.
    return json({error:"Integration unavailable; check configuration and reconcile pending records"},503);
  }
}







