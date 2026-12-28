/**
 * KARVETHIUM（烬誓界）子路径 SPA 路由兜底：
 * Cloudflare Pages 在站点存在 404.html 时会忽略 `_redirects` 中的 200 内部重写规则，
 * 因此通过此函数将无扩展名的 /karvethium/* 深链接返回 /karvethium/index.html（HTTP 200），
 * 静态资源（/karvethium/assets/*、manifest.webmanifest 等）直接由 ASSETS 原样返回。
 */

export async function onRequestGet({ request, env }) {
  const assetRes = await env.ASSETS.fetch(request);
  if (assetRes.status !== 404) {
    const contentType = assetRes.headers.get('Content-Type') || '';
    if (contentType.includes('text/html')) {
      const headers = new Headers(assetRes.headers);
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      });
    }
    return assetRes;
  }

  const url = new URL(request.url);
  const lastSegment = url.pathname.split('/').pop() || '';
  if (lastSegment.includes('.')) {
    return assetRes;
  }

  const indexUrl = new URL('/karvethium/index.html', url.origin);
  const indexRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), { method: 'GET' }));
  if (indexRes.status !== 200) {
    return assetRes;
  }

  const headers = new Headers(indexRes.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(indexRes.body, {
    status: 200,
    headers,
  });
}

export async function onRequestHead({ request, env }) {
  const res = await onRequestGet({ request, env });
  return new Response(null, {
    status: res.status,
    headers: res.headers,
  });
}
