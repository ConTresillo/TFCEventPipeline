import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker-provider.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LUMA, Provider } from "./oauth.js";
import type { Store } from "./store.js";
export async function connect(store:Store) {
  const provider=new Provider(store);
  const transport=new StreamableHTTPClientTransport(LUMA,{authProvider:provider});
  const client=new Client({name:"cms-luma",version:"1.0.0"},{jsonSchemaValidator:new CfWorkerJsonSchemaValidator()});
  try {await client.connect(transport); return client}
  catch(e){await client.close().catch(()=>{}); throw e}
}
export async function listTools(client:Client) {
  const tools:Awaited<ReturnType<Client["listTools"]>>["tools"]=[];
  let cursor:string|undefined;
  do {const page=await client.listTools(cursor?{cursor}:undefined); tools.push(...page.tools); cursor=page.nextCursor} while(cursor);
  return tools;
}

