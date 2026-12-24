import { handleLogout } from "../../../_lib/oauth.js";

export async function onRequestPost(context) {
  return handleLogout(context.request, context.env);
}
