import type { Event } from "./integration.js";

export function withVitRegistration(event:Event,required=true):Event {
  const official=process.env.VIT_REGISTRATION_URL;
  if(!official && !event.registrationUrl) {
    if(required) throw Error("Configure VIT_REGISTRATION_URL");
    return event;
  }
  if(!official) throw Error("Configure the official VIT registration URL");
  const base=new URL(official);
  const target=new URL(event.registrationUrl??official);
  if(base.protocol!=="https:" || target.protocol!=="https:" || target.origin!==base.origin ||
     base.username || base.password || target.username || target.password) throw Error("Invalid VIT registration URL");
  const registrationUrl=target.href;
  const line="Register on the official VIT website: "+registrationUrl;
  const description=event.description?.includes(registrationUrl)?event.description:[line,event.description].filter(Boolean).join("\n\n");
  return {...event,registrationUrl,description};
}
