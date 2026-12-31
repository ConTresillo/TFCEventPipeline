import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker-provider.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Provider } from "./oauth.js";
import { listTools } from "./mcp.js";
import type { Store } from "./store.js";

export const DEVFOLIO=new URL("https://mcp.devfolio.co/mcp");
export const DEVPOST=new URL("https://devpost.com/mcp");
export async function inspectPlatform(platform:"devfolio"|"devpost",store?:Store){
  const transport=new StreamableHTTPClientTransport(platform==="devfolio"?DEVFOLIO:DEVPOST,
    platform==="devfolio"?{authProvider:new Provider(store ?? (()=>{throw Error("Store required")})(),undefined,"devfolio")}:undefined);
  const client=new Client({name:"cms-capabilities",version:"1.0.0"},{jsonSchemaValidator:new CfWorkerJsonSchemaValidator()});
  try{
    await client.connect(transport);
    const tools=await listTools(client);
    return {platform,tools:tools.map(({name,description,inputSchema,outputSchema})=>({name,description,inputSchema,outputSchema}))};
  }finally{await client.close().catch(()=>{})}
}

