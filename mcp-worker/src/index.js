// cachetray-mcp: Claude / ChatGPT connector for CacheTray, at https://mcp.cachetray.gitflex.lol
//   /mcp            MCP endpoint (OAuth bearer token required)
//   /authorize      consent page: the person types the code shown in the CacheTray extension
//   /token, /register, /.well-known/*   served by @cloudflare/workers-oauth-provider
//   /api/*          used by the CacheTray extension (its existing sender token)
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import {
  json, fail, authenticateExtension, isPro, createConnectCode, redeemConnectCode,
  upsertClips, putImage, deleteClips, listClips, handleMcp, cleanupExpired, RETENTION_MS
} from './core.js';
import { ICON_PNG_BASE64 } from './icon.js';
const ICON = Uint8Array.from(atob(ICON_PNG_BASE64), c => c.charCodeAt(0));

const SCOPE = 'clips';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://cachetray.gitflex.lol; form-action 'self' https:; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex'
};
const page = (title, body, status = 200) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" href="/icon.png"><title>${escapeHtml(title)}</title><style>
body{margin:0;background:#141414;color:#eee;font:16px/1.5 system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh}
main{max-width:440px;padding:32px 24px}h1{font-size:22px;margin:12px 0}p,li{color:#bbb}b{color:#c8f060}
input{width:100%;box-sizing:border-box;font:600 24px ui-monospace,monospace;letter-spacing:4px;text-align:center;padding:12px;border-radius:10px;border:1px solid #555;background:#1e1e1e;color:#fff;text-transform:uppercase}
button{width:100%;margin-top:12px;padding:12px;border:0;border-radius:10px;background:#c8f060;color:#111;font-weight:700;font-size:16px;cursor:pointer}
.err{color:#f87171}.muted{font-size:13px;color:#888}a{color:#c8f060}header{display:flex;gap:10px;align-items:center;font-weight:700}
</style></head><body><main><header><img src="https://cachetray.gitflex.lol/logo-icon.png" width="32" height="32" alt="">CacheTray</header>${body}</main></body></html>`,
  { status, headers: PAGE_HEADERS });

function consentForm(request, consent, error = '') {
  const action = new URL(request.url); // keep the OAuth query string on POST
  return page('Connect CacheTray', `<h1>Connect ${escapeHtml(consent.clientName || 'this app')} to CacheTray</h1>
  <p>${escapeHtml(consent.clientName || 'This app')} will be able to <b>read the clips you copied in the last 7 days</b>
  (screenshots, links, text) and <b>save new clips</b> to your inbox.</p>
  <ol><li>Open the CacheTray extension in Chrome.</li><li>Go Pro → <b>Use in Claude &amp; ChatGPT</b> → <b>Get connect code</b>.</li><li>Type the code here.</li></ol>
  <form method="post" action="${escapeHtml(action.pathname + action.search)}">
  <label class="muted" for="code">Connect code</label>
  <input id="code" name="code" autocomplete="one-time-code" maxlength="24" placeholder="ABCD-2345" required autofocus>
  ${error ? `<p class="err" role="alert">${escapeHtml(error)}</p>` : ''}
  <button type="submit">Allow access</button></form>
  <p class="muted">Sending you back to ${escapeHtml(consent.clientDomain || new URL(consent.redirectUri).hostname)}. You can disconnect anytime in the extension. <a href="https://cachetray.gitflex.lol/privacy">Privacy</a></p>`,
  error ? 400 : 200);
}

async function authorize(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  let authRequest;
  try { authRequest = await oauth.parseAuthRequest(request); } catch (error) {
    if (error?.redirectTo) return Response.redirect(error.redirectTo, 302);
    return page('Cannot connect', `<h1>This link is not valid</h1><p>${escapeHtml(error?.description || error?.message || 'Start again from Claude or ChatGPT.')}</p>`, 400);
  }
  const consent = await oauth.describeConsent(authRequest);
  if (request.method === 'GET') return consentForm(request, consent);
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const form = await request.formData();
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const result = await redeemConnectCode(env, form.get('code'), ip);
  if (result.error) return consentForm(request, consent, result.error);
  const { redirectTo } = await oauth.completeAuthorization({
    request: authRequest, userId: result.senderId, metadata: { client: consent.clientName || consent.clientId },
    scope: [SCOPE], props: { senderId: result.senderId }
  });
  return Response.redirect(redirectTo, 302);
}

function cors(response, request, env) {
  const origin = request.headers.get('Origin');
  if (origin && origin === env.EXTENSION_ORIGIN) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    response.headers.set('Vary', 'Origin');
  }
  return response;
}

async function extensionApi(request, env, url) {
  const device = await authenticateExtension(request, env);
  if (!device) return fail('Unauthorized', 401);
  const sender = device.id;
  const path = url.pathname;
  if (path === '/api/status' && request.method === 'GET') {
    const pro = await isPro(env, sender);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM ai_clips WHERE sender_id = ? AND expires_at > ?').bind(sender, Date.now()).first();
    const grants = await env.OAUTH_PROVIDER.listUserGrants(sender);
    return json({ pro, clips: count?.n || 0, retentionDays: RETENTION_MS / 86400000,
      connections: grants.items.map(g => ({ id: g.id, client: g.metadata?.client || 'AI app', createdAt: g.createdAt })) });
  }
  if (!await isPro(env, sender)) return fail('Claude and ChatGPT access is part of CacheTray Pro.', 403);
  if (path === '/api/connect-code' && request.method === 'POST') return json(await createConnectCode(env, sender));
  if (path === '/api/clips' && request.method === 'POST') {
    const body = await request.json();
    return json(await upsertClips(env, sender, body?.clips));
  }
  const image = path.match(/^\/api\/clips\/([\w.:-]{1,80})\/image$/);
  if (image && request.method === 'PUT') {
    if (Number(request.headers.get('content-length')) > 5_000_000) return fail('Image too large (5 MB max)', 413);
    try { await putImage(env, sender, image[1], await request.arrayBuffer(), (request.headers.get('Content-Type') || '').split(';')[0]); }
    catch (error) { return fail(error.message, error.status || 400); }
    return json({ ok: true });
  }
  if (path === '/api/clips/delete' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const ids = Array.isArray(body?.ids) ? body.ids.map(String).slice(0, 500) : null;
    return json(await deleteClips(env, sender, ids));
  }
  if (path === '/api/clips/from-ai' && request.method === 'GET') {
    const clips = await listClips(env, sender, { origin: 'ai', since: url.searchParams.get('since'), limit: 50 });
    return json({ clips: clips.map(c => ({ id: c.id, type: c.type, title: c.title, text: c.text, url: c.url, createdAt: c.created_at })) });
  }
  if (path === '/api/disconnect' && request.method === 'POST') {
    const grants = await env.OAUTH_PROVIDER.listUserGrants(sender);
    for (const grant of grants.items) await env.OAUTH_PROVIDER.revokeGrant(grant.id, sender);
    const body = await request.json().catch(() => ({}));
    const wiped = body?.deleteClips ? await deleteClips(env, sender, null) : { deleted: 0 };
    return json({ revoked: grants.items.length, ...wiped });
  }
  return fail('Not found', 404);
}

const appHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (['/favicon.ico', '/favicon.png', '/icon.png', '/apple-touch-icon.png'].includes(url.pathname)) {
        return new Response(ICON, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
      }
      if (url.pathname === '/authorize') return await authorize(request, env);
      if (url.pathname.startsWith('/api/')) {
        if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }), request, env);
        return cors(await extensionApi(request, env, url), request, env);
      }
      if (url.pathname === '/' || url.pathname === '') {
        return page('CacheTray for Claude & ChatGPT', `<h1>CacheTray for Claude &amp; ChatGPT</h1>
        <p>Use what you copied in Chrome (screenshots, links, text) inside Claude and ChatGPT. Requires CacheTray Pro.</p>
        <p>Connector URL:</p><p><b>https://mcp.cachetray.gitflex.lol/mcp</b></p>
        <p class="muted"><a href="https://cachetray.gitflex.lol/">cachetray.gitflex.lol</a> · <a href="https://cachetray.gitflex.lol/privacy">Privacy</a> · <a href="https://cachetray.gitflex.lol/support">Support</a></p>`);
      }
      return fail('Not found', 404);
    } catch (error) {
      console.error('Request failed', url.pathname, error);
      const response = fail(error?.message?.length < 120 ? error.message : 'Request failed', 400);
      return url.pathname.startsWith('/api/') ? cors(response, request, env) : response;
    }
  }
};

const mcpHandler = {
  async fetch(request, env, ctx) {
    if (!ctx.props?.senderId || !ctx.auth?.scope?.includes(SCOPE)) return fail('Forbidden', 403);
    return handleMcp(request, env, ctx.props.senderId);
  }
};

// Built per origin so local dev (http://localhost) and production share one code path.
let provider = null;
function getProvider(env) {
  const origin = env.PUBLIC_ORIGIN || 'https://mcp.cachetray.gitflex.lol';
  if (provider?.origin === origin) return provider.instance;
  const instance = new OAuthProvider({
    apiRoute: '/mcp',
    apiHandler: mcpHandler,
    defaultHandler: appHandler,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    scopesSupported: [SCOPE],
    requiredScopes: [SCOPE],
    clientIdMetadataDocumentEnabled: true,
    accessTokenTTL: 60 * 60,
    resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: 'CacheTray' }
  });
  provider = { origin, instance };
  return instance;
}

export default {
  fetch: (request, env, ctx) => getProvider(env).fetch(request, env, ctx),
  async scheduled(_event, env) { await cleanupExpired(env); }
};
