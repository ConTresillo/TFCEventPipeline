import test from "node:test";
import assert from "node:assert/strict";
import { AdapterRegistry,configuredRegistry } from "../src/adapters.js";
import { publishHttp } from "../src/http-adapter.js";
import type { Store } from "../src/store.js";
test("registry enables only configured providers",()=>{
  process.env.HTTP_PROVIDERS=JSON.stringify([{id:"example",endpoint:"https://example.com/events",body:{},idPointer:"/id",urlPointer:"/url"}]);
  process.env.ENABLED_PROVIDERS="example";
  assert.deepEqual(configuredRegistry().list(),["example"]);
  process.env.ENABLED_PROVIDERS="unknown";
  assert.throws(()=>configuredRegistry());
  delete process.env.ENABLED_PROVIDERS;delete process.env.HTTP_PROVIDERS;
  assert.throws(()=>new AdapterRegistry([{id:"bad/id",publish:async()=>({})}]));
});
test("HTTP adapter maps and deduplicates",async()=>{
  const data=new Map<string,string>();
  const store:Store={
    get:async k=>data.get(k)??null,put:async(k,v)=>{data.set(k,v)},
    claim:async(k,v)=>{if(data.has(k))return false;data.set(k,v);return true},
    remove:async k=>{data.delete(k)},release:async(k,v)=>{if(data.get(k)===v)data.delete(k)}
  };
  let count=0;
  const request:typeof fetch=async(_url,init)=>{
    count++;assert.deepEqual(JSON.parse(init!.body as string),{title:"Demo"});
    return Response.json({id:"1",url:"https://example.com/e/1"});
  };
  const config={id:"example",endpoint:"https://example.com/events",body:{title:"$event.title"},idPointer:"/id",urlPointer:"/url"};
  const event={id:"cms1",title:"Demo",start:"2030-01-01T12:00:00Z"};
  const first=await publishHttp(store,event,config,request);
  assert.deepEqual(await publishHttp(store,event,config,request),first);
  assert.equal(count,1);
});
