import { createHmac } from "node:crypto";
const raw=JSON.stringify({id:process.argv[2]??"mock-001",title:"Mock CMS event",start:"2030-06-01T12:00:00Z"});
const timestamp=String(Math.floor(Date.now()/1000));
const provider=process.env.PROVIDER??"luma";
const signature=createHmac("sha256",process.env.CMS_WEBHOOK_SECRET??"local-mock-secret").update(timestamp+"."+(provider==="luma"?raw:provider+"."+raw)).digest("hex");
const response=await fetch((process.env.WEBHOOK_URL??("http://127.0.0.1:38761/webhooks/cms/"+provider)),{method:"POST",headers:{"content-type":"application/json","x-cms-timestamp":timestamp,"x-cms-signature":signature},body:raw});
console.log(response.status,await response.text());


