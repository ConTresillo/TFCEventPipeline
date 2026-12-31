import { inspectPlatform } from "./capabilities.js";
import { RedisStore } from "./store.js";
const platform=process.argv[2];
if(platform!=="devfolio" && platform!=="devpost") throw Error("Choose devfolio or devpost");
console.log(JSON.stringify(await inspectPlatform(platform,platform==="devfolio"?new RedisStore():undefined),null,2));

