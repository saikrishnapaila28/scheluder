import { handleStatus } from "../../../_lib/oauth.js";

export async function onRequestGet(context) {
  return handleStatus(context.request, context.env);
}
