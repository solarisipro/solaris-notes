/**
 * KARVETHIUM（烬誓界）服务端安全反代：
 * 仅将主站同源 /api/cases 与 /api/cases/* 透传至私有后端，
 * 使公开仓库 solaris-notes 绝不存放 cases-secrets.js 或案件答案。
 */

const DEFAULT_UPSTREAM_ORIGIN = 'https://karvethium.pages.dev';
const FORWARD_HEADERS = ['cookie', 'authorization', 'content-type', 'accept', 'accept-language'];

export async function proxyKarvethiumCasesApi({ request, env }) {
  const reqUrl = new URL(request.url);
  const { pathname, search } = reqUrl;

  if (
    !(pathname === '/api/cases' || pathname.startsWith('/api/cases/')) ||
    pathname.includes('..') ||
    pathname.includes('\\')
  ) {
    return new Response(JSON.stringify({ error: 'Invalid cases API path' }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  const upstreamOrigin = String(env?.KARVETHIUM_API_ORIGIN || DEFAULT_UPSTREAM_ORIGIN).replace(
    /\/+$/,
    '',
  );
  const targetUrl = `${upstreamOrigin}${pathname}${search}`;

  const headers = new Headers();
  for (const name of FORWARD_HEADERS) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  let body;
  if (hasBody) {
    body = await request.arrayBuffer();
  }

  try {
    const upstreamRes = await fetch(targetUrl, {
      method,
      headers,
      body,
      redirect: 'manual',
    });

    const outHeaders = new Headers();
    const contentType = upstreamRes.headers.get('content-type');
    if (contentType) outHeaders.set('Content-Type', contentType);
    outHeaders.set('Cache-Control', 'no-store');

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: outHeaders,
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Karvethium upstream unavailable' }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}
