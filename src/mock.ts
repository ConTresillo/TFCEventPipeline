import { createServer } from "node:http";
import { readFile,writeFile,rename } from "node:fs/promises";
import { createHmac } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListToolsRequestSchema,CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { handle } from "./handler.js";
import type { Store } from "./store.js";

// Local single-process fixture only. Never used by the Worker.
class FileStore implements Store {
  private data:Record<string,string>={};
  async load(){try{this.data=JSON.parse(await readFile(".mock-store.json","utf8"))}catch(e:any){if(e.code!=="ENOENT") throw e}}
  private async save(){await writeFile(".mock-store.tmp",JSON.stringify(this.data));await rename(".mock-store.tmp",".mock-store.json")}
  async get(k:string){return this.data[k]??null}
  async put(k:string,v:string){this.data[k]=v;await this.save()}
  async claim(k:string,v:string){if(k in this.data)return false;await this.put(k,v);return true}
  async remove(k:string){delete this.data[k];await this.save()}
  async release(k:string,v:string){if(this.data[k]===v) await this.remove(k)}
}
const store=new FileStore();await store.load();
process.env.CMS_WEBHOOK_SECRET="local-mock-secret";
process.env.LUMA_MAPPING=JSON.stringify({tool:"fixture_create",arguments:{name:"$event.title",visibility:"unlisted"},visibilityPointer:"/visibility",unlistedValue:"unlisted",idPointer:"/id",urlPointer:"/url"});
async function open(){
  const server=new Server({name:"local-fixture",version:"1"},{capabilities:{tools:{}}});
  server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[{name:"fixture_create",inputSchema:{type:"object",properties:{name:{type:"string"},visibility:{const:"unlisted"}},required:["name","visibility"]}}]}));
  server.setRequestHandler(CallToolRequestSchema,async()=>{
    const id=crypto.randomUUID();
    console.log("Local fixture created event",id);
    return {content:[{type:"text",text:JSON.stringify({id,url:"https://example.com/mock/"+id})}]};
  });
  const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);
  const client=new Client({name:"local",version:"1"});await client.connect(a);return client;
}
createServer(async(req,res)=>{
  try{
    const chunks:Buffer[]=[];let n=0;
    for await(const chunk of req){n+=chunk.length;if(n>65536){res.writeHead(413).end();return}chunks.push(chunk)}
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers)) if(v)headers.set(k,Array.isArray(v)?v.join(","):v);
    const r=await handle(new Request("http://127.0.0.1:"+(process.env.MOCK_PORT??"38761")+req.url,{method:req.method,headers,body:req.method==="POST"?Buffer.concat(chunks):undefined}),{store,open});
    res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
  }catch{res.writeHead(500).end()}
}).listen(Number(process.env.MOCK_PORT??38761),"127.0.0.1",()=>console.log("Local mock webhook listening on 127.0.0.1:38761"));

