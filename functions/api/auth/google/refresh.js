import { handleRefresh } from "../../../_lib/oauth.js";

export async function onRequestPost(context) {
  return handleRefresh(context.request, context.env);
}
