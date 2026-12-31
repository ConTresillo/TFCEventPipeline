import test from "node:test";
import assert from "node:assert/strict";
import { withVitRegistration } from "../src/registration.js";
const event={id:"1",title:"Workshop",start:"2030-01-01T12:00:00Z"};
test("VIT link is included in description and limited to configured origin",()=>{
  process.env.VIT_REGISTRATION_URL="https://vit.example.edu/register";
  const enriched=withVitRegistration({...event,registrationUrl:"https://vit.example.edu/events/1"});
  assert.equal(enriched.registrationUrl,"https://vit.example.edu/events/1");
  assert(enriched.description?.includes(enriched.registrationUrl!));
  assert.throws(()=>withVitRegistration({...event,registrationUrl:"https://other.example/register"}));
  assert.throws(()=>withVitRegistration({...event,registrationUrl:"http://vit.example.edu/register"}));
  assert.equal(withVitRegistration(event).registrationUrl,"https://vit.example.edu/register");
  delete process.env.VIT_REGISTRATION_URL;
});
