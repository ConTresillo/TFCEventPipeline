import { createServer } from "node:http";
import { handle } from "./handler.js";
createServer(async(req,res)=>{
  try{
    const chunks:Buffer[]=[]; let n=0;
    for await(const chunk of req){n+=chunk.length;if(n>65536){res.writeHead(413).end();return} chunks.push(chunk)}
    const headers=new Headers();
    for(const [k,v] of Object.entries(req.headers)) if(v) headers.set(k,Array.isArray(v)?v.join(","):v);
    const response=await handle(new Request("http://localhost:"+ (process.env.PORT??3000)+(req.url??"/"),{method:req.method,headers,body:["GET","HEAD"].includes(req.method??"GET")?undefined:Buffer.concat(chunks)}));
    res.writeHead(response.status,Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500).end()}
}).listen(Number(process.env.PORT??3000),()=>console.log("Local webhook server listening"));
