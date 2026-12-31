import { RedisStore } from "./store.js";
import { connect,listTools } from "./mcp.js";
const client=await connect(new RedisStore());
try {console.log(JSON.stringify(await listTools(client),null,2))} finally {await client.close()}
