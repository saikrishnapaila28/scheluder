import { handleCallback } from "../../../_lib/oauth.js";

export async function onRequestGet(context) {
  return handleCallback(context.request, context.env);
}
