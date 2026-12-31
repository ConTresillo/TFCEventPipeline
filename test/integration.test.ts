import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListToolsRequestSchema,CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { handle } from "../src/handler.js";
import { seal,unseal,type Store } from "../src/store.js";
import type { Mapping } from "../src/integration.js";

class Memory implements Store {
  constructor(private data=new Map<string,string>()){}
  async get(k:string){return this.data.get(k)??null}
  async put(k:string,v:string){this.data.set(k,v)}
  async claim(k:string,v:string){if(this.data.has(k)) return false; this.data.set(k,v);return true}
  async remove(k:string){this.data.delete(k)}
  async release(k:string,v:string){if(this.data.get(k)===v) this.data.delete(k)}
}
test("signed mock webhook discovers and calls MCP, deduplicates after reconnect",async()=>{
  // Fixture schema belongs only to this local test server.
  const mapping:Mapping={tool:"fixture_create",arguments:{name:"$event.title",visibility:"unlisted"},visibilityPointer:"/visibility",unlistedValue:"unlisted",idPointer:"/id",urlPointer:"/url"};
  process.env.LUMA_MAPPING=JSON.stringify(mapping);
  process.env.CMS_WEBHOOK_SECRET="test-secret";
  let calls=0;
  const open=async()=>{
    const server=new Server({name:"fixture",version:"1"},{capabilities:{tools:{}}});
    server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[{name:"fixture_create",inputSchema:{type:"object",properties:{name:{type:"string"},visibility:{const:"unlisted"}},required:["name","visibility"],additionalProperties:false}}]}));
    server.setRequestHandler(CallToolRequestSchema,async()=>{calls++;return {content:[{type:"text",text:JSON.stringify({id:"fixture-id",url:"https://example.com/event"})}]}});
    const [a,b]=InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client=new Client({name:"test",version:"1"});await client.connect(a);return client;
  };
  const raw=JSON.stringify({id:"cms-1",title:"Mock event",start:"2030-01-01T12:00:00Z"});
  const ts=String(Math.floor(Date.now()/1000));
  const signature=createHmac("sha256","test-secret").update(ts+"."+raw).digest("hex");
  const request=(sig=signature)=>new Request("https://example.com/webhooks/cms",{method:"POST",body:raw,headers:{"x-cms-timestamp":ts,"x-cms-signature":sig}});
  const data=new Map<string,string>();
  assert.equal((await handle(request("bad"),{store:new Memory(data),open})).status,401);
  const first=await handle(request(),{store:new Memory(data),open});
  assert.equal(first.status,200);
  const result=await first.json();
  assert.deepEqual(result,{status:"created",cmsId:"cms-1",lumaId:"fixture-id",url:"https://example.com/event"});
  const afterRestart=await handle(request(),{store:new Memory(data),open});
  assert.deepEqual(await afterRestart.json(),result);
  assert.equal(calls,1);
});
test("token encryption roundtrip and tamper detection",()=>{
  process.env.TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,7).toString("base64");
  const encrypted=seal({refresh_token:"secret"});
  assert(!encrypted.includes("secret"));
  assert.deepEqual(unseal(encrypted),{refresh_token:"secret"});
  const bytes=Buffer.from(encrypted,"base64");bytes[15]^=1;
  assert.throws(()=>unseal(bytes.toString("base64")));
});
