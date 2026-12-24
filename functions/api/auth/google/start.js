import { handleStart } from "../../../_lib/oauth.js";

export async function onRequestGet(context) {
  return handleStart(context.request, context.env);
}
