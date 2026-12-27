import { proxyKarvethiumCasesApi } from '../../_lib/karvethium-proxy.js';

export function onRequest({ request, env }) {
  return proxyKarvethiumCasesApi({ request, env });
}
