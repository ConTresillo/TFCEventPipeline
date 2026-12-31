import { randomBytes, timingSafeEqual } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthTokens, OAuthClientInformationMixed } from "@modelcontextprotocol/sdk/shared/auth.js";
import { seal, unseal, type Store } from "./store.js";

export const LUMA = new URL("https://mcp.luma.com");
export function equal(a:string,b:string) {
  const x=Buffer.from(a), y=Buffer.from(b);
  return x.length===y.length && timingSafeEqual(x,y);
}
export function publicUrl() {
  const url=new URL(process.env.PUBLIC_URL!);
  if(url.protocol!=="https:" || url.pathname!=="/" || url.search || url.hash) throw Error("PUBLIC_URL must be an HTTPS origin");
  return url.origin;
}
export class Provider implements OAuthClientProvider {
  readonly flow:string;
  authorizationUrl?:URL;
  constructor(private store:Store, flow?:string, readonly platform:"luma"|"devfolio"="luma"){this.flow=flow ?? randomBytes(32).toString("base64url")}
  get redirectUrl(){return publicUrl()+(this.platform==="luma"?"/oauth/callback":"/oauth/devfolio/callback")}
  get clientMetadataUrl(){return publicUrl()+"/client-metadata.json"}
  get clientMetadata(){return {client_name:"CMS event integration",redirect_uris:[publicUrl()+"/oauth/callback",publicUrl()+"/oauth/devfolio/callback"],grant_types:["authorization_code","refresh_token"],response_types:["code"],token_endpoint_auth_method:"none"}}
  state(){return this.flow}
  async clientInformation():Promise<OAuthClientInformationMixed|undefined>{
    const v=await this.store.get((this.platform==="luma"?"":"devfolio:")+"oauth:client"); return v?unseal(v):undefined;
  }
  async saveClientInformation(v:OAuthClientInformationMixed){await this.store.put((this.platform==="luma"?"":"devfolio:")+"oauth:client",seal(v))}
  async tokens():Promise<OAuthTokens|undefined>{
    const v=await this.store.get((this.platform==="luma"?"":"devfolio:")+"oauth:tokens"); return v?unseal(v):undefined;
  }
  async saveTokens(v:OAuthTokens){await this.store.put((this.platform==="luma"?"":"devfolio:")+"oauth:tokens",seal(v))}
  async saveCodeVerifier(v:string){await this.store.put((this.platform==="luma"?"":"devfolio:")+"oauth:flow:"+this.flow,seal(v),600)}
  async codeVerifier(){const v=await this.store.get((this.platform==="luma"?"":"devfolio:")+"oauth:flow:"+this.flow); if(!v) throw Error("OAuth flow expired"); return unseal<string>(v)}
  redirectToAuthorization(url:URL){this.authorizationUrl=url}
  async invalidateCredentials(scope:"all"|"client"|"tokens"|"verifier"|"discovery"){
    if(scope==="all"||scope==="tokens") await this.store.remove((this.platform==="luma"?"":"devfolio:")+"oauth:tokens");
    if(scope==="all"||scope==="client") await this.store.remove((this.platform==="luma"?"":"devfolio:")+"oauth:client");
    if(scope==="all"||scope==="verifier") await this.store.remove((this.platform==="luma"?"":"devfolio:")+"oauth:flow:"+this.flow);
  }
}



