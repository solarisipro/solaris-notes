import { getCurrentUser, getProviders, jsonResponse } from '../../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  const user = await getCurrentUser(request, env);
  return jsonResponse({
    user,
    providers: getProviders(env),
  });
}
