import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface Store {
  get(key:string):Promise<string|null>;
  put(key:string,value:string, ttl?:number):Promise<void>;
  claim(key:string,value:string,ttl?:number):Promise<boolean>;
  remove(key:string):Promise<void>;
  release(key:string,value:string):Promise<void>;
}
export class RedisStore implements Store {
  constructor(private url=process.env.UPSTASH_REDIS_REST_URL!, private token=process.env.UPSTASH_REDIS_REST_TOKEN!) {
    if (!url?.startsWith("https://") || !token) throw Error("Redis REST configuration required");
  }
  private async command(...args:(string|number)[]):Promise<any> {
    const r=await fetch(this.url,{method:"POST",headers:{Authorization:`Bearer ${this.token}`,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});
    if(!r.ok) throw Error("Redis request failed");
    const data=await r.json() as {result:any,error?:string};
    if(data.error) throw Error("Redis command failed");
    return data.result;
  }
  private key(k:string){return "cms-luma:"+k}
  get(k:string){return this.command("GET",this.key(k))}
  async put(k:string,v:string,ttl?:number){await this.command("SET",this.key(k),v,...(ttl?["EX",ttl]:[]))}
  async claim(k:string,v:string,ttl?:number){return await this.command("SET",this.key(k),v,"NX",...(ttl?["EX",ttl]:[]))==="OK"}
  async remove(k:string){await this.command("DEL",this.key(k))}
  async release(k:string,v:string){await this.command("EVAL","if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",1,this.key(k),v)}
}
export function seal(value:unknown):string {
  const key=Buffer.from(process.env.TOKEN_ENCRYPTION_KEY ?? "", "base64");
  if(key.length!==32) throw Error("TOKEN_ENCRYPTION_KEY must be 32 base64-encoded bytes");
  const iv=randomBytes(12), c=createCipheriv("aes-256-gcm",key,iv);
  const data=Buffer.concat([c.update(JSON.stringify(value),"utf8"),c.final()]);
  return Buffer.concat([iv,c.getAuthTag(),data]).toString("base64");
}
export function unseal<T>(value:string):T {
  const key=Buffer.from(process.env.TOKEN_ENCRYPTION_KEY ?? "","base64");
  const b=Buffer.from(value,"base64"), d=createDecipheriv("aes-256-gcm",key,b.subarray(0,12));
  d.setAuthTag(b.subarray(12,28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString());
}
