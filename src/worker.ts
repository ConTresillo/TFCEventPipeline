import { handle } from "./handler.js";
export default {
  async fetch(request:Request,env:Record<string,string>){
    Object.assign(process.env,env);
    return handle(request);
  }
};
