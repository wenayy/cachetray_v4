// CacheTray AI connectors: storage, plan checks, connect codes and the MCP tools.
// Pure Worker code (D1 + R2 bindings only) so tests can run it against the real migrations.

export const DAY = 24 * 60 * 60 * 1000;
export const RETENTION_MS = 7 * DAY;
export const MAX_CLIPS = 500;            // per installation, newest kept
export const MAX_TEXT = 100_000;         // characters per clip
export const MAX_IMAGE_BYTES = 5_000_000;
export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const TYPES = ['text', 'link', 'code', 'task', 'image'];
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const MAX_CODE_FAILURES = 10;            // per IP per hour

export const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
export const fail = (error, status = 400) => json({ error }, status);

export const sha256 = async value => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
  byte => byte.toString(16).padStart(2, '0')).join('');

// ── Identity ────────────────────────────────────────────────────────────────
// The extension already holds a sender token from cachetray-transfer-api; it is
// stored there as sha256(token), so the same check works here.
export async function authenticateExtension(request, env) {
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || token.length < 40) return null;
  const device = await env.DB.prepare('SELECT id, plan, platform FROM devices WHERE token_hash = ?')
    .bind(await sha256(token)).first();
  return device?.platform === 'chrome-extension' ? device : null;
}

// Mirrors transfer-worker/src/billing.js effectiveDevice: the newest subscription row decides.
export async function isPro(env, senderId, now = Date.now()) {
  const sub = await env.DB.prepare(`SELECT status, valid_until FROM billing_subscriptions
    WHERE sender_id = ? AND billing_mode = ? AND product_id = ? ORDER BY event_at DESC LIMIT 1`)
    .bind(senderId, env.DODO_MODE || 'test', env.DODO_PRODUCT_ID || '').first();
  if (sub) return sub.status === 'active' && sub.valid_until > now;
  const other = await env.DB.prepare('SELECT id FROM billing_subscriptions WHERE sender_id = ? LIMIT 1').bind(senderId).first();
  if (other) return false;
  const device = await env.DB.prepare('SELECT plan FROM devices WHERE id = ?').bind(senderId).first();
  return device?.plan === 'pro';
}

// ── Connect codes (shown in the extension, typed on the consent page) ──────
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}
export const normalizeCode = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function createConnectCode(env, senderId, now = Date.now()) {
  const code = newCode();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM ai_connect_codes WHERE sender_id = ? OR expires_at <= ?').bind(senderId, now),
    env.DB.prepare('INSERT INTO ai_connect_codes (code_hash, sender_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(code), senderId, now + CODE_TTL_MS)
  ]);
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: now + CODE_TTL_MS };
}

// Single use. Returns the sender id, or an error string. Rate-limited per IP.
export async function redeemConnectCode(env, rawCode, ip, now = Date.now()) {
  const attempts = await env.DB.prepare('SELECT failures, window_start FROM ai_connect_attempts WHERE ip = ?').bind(ip).first();
  const inWindow = attempts && attempts.window_start > now - 60 * 60 * 1000;
  if (inWindow && attempts.failures >= MAX_CODE_FAILURES) return { error: 'Too many wrong codes. Try again in an hour.' };
  const code = normalizeCode(rawCode);
  const row = code.length === 8
    ? await env.DB.prepare('SELECT sender_id, expires_at FROM ai_connect_codes WHERE code_hash = ?').bind(await sha256(code)).first()
    : null;
  if (!row || row.expires_at <= now) {
    await env.DB.prepare(`INSERT INTO ai_connect_attempts (ip, failures, window_start) VALUES (?, 1, ?)
      ON CONFLICT(ip) DO UPDATE SET failures = CASE WHEN window_start > ? THEN failures + 1 ELSE 1 END,
      window_start = CASE WHEN window_start > ? THEN window_start ELSE excluded.window_start END`)
      .bind(ip, now, now - 60 * 60 * 1000, now - 60 * 60 * 1000).run();
    return { error: 'That code is wrong, expired or already used. Each code works once: if you just connected, you are done, so go back to the app. Otherwise get a new code in the CacheTray extension.' };
  }
  const used = await env.DB.prepare('DELETE FROM ai_connect_codes WHERE code_hash = ? AND expires_at > ?')
    .bind(await sha256(code), now).run();
  if (!used.meta.changes) return { error: 'That code was already used. Get a new one in the CacheTray extension.' };
  if (!await isPro(env, row.sender_id, now)) return { error: 'Claude and ChatGPT access is part of CacheTray Pro. Upgrade in the extension, then try again.' };
  return { senderId: row.sender_id };
}

// ── Clip storage ────────────────────────────────────────────────────────────
function cleanClip(input) {
  const id = String(input?.id ?? '').slice(0, 80);
  const type = TYPES.includes(input?.type) ? input.type : 'text';
  if (!/^[\w.:-]{1,80}$/.test(id)) return null;
  const url = typeof input.url === 'string' && /^https?:\/\//i.test(input.url) ? input.url.slice(0, 4000) : null;
  const created = Number(input.createdAt);
  return { id, type, url,
    title: String(input.title || '').slice(0, 300),
    text: String(input.text || '').slice(0, MAX_TEXT),
    createdAt: Number.isFinite(created) && created > 0 ? Math.min(created, Date.now()) : Date.now() };
}

export async function upsertClips(env, senderId, clips, now = Date.now()) {
  if (!Array.isArray(clips) || clips.length > 100) throw new Error('Send 1–100 clips at a time');
  const rows = clips.map(cleanClip).filter(Boolean);
  if (!rows.length) return { saved: 0 };
  await env.DB.batch(rows.map(c => env.DB.prepare(`INSERT INTO ai_clips
      (sender_id, id, type, title, text, url, created_at, expires_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'extension')
      ON CONFLICT(sender_id, id) DO UPDATE SET type = excluded.type, title = excluded.title, text = excluded.text,
      url = excluded.url, created_at = excluded.created_at, expires_at = excluded.expires_at`)
    .bind(senderId, c.id, c.type, c.title, c.text, c.url, c.createdAt, c.createdAt + RETENTION_MS)));
  await trimClips(env, senderId);
  return { saved: rows.length };
}

async function trimClips(env, senderId) {
  const { results } = await env.DB.prepare(`SELECT id, image_key FROM ai_clips WHERE sender_id = ?
    ORDER BY created_at DESC LIMIT -1 OFFSET ?`).bind(senderId, MAX_CLIPS).all();
  if (!results.length) return;
  await deleteRows(env, senderId, results);
}

async function deleteRows(env, senderId, rows) {
  const keys = rows.map(r => r.image_key).filter(Boolean);
  if (keys.length && env.OBJECTS) await env.OBJECTS.delete(keys);
  await env.DB.batch(rows.map(r => env.DB.prepare('DELETE FROM ai_clips WHERE sender_id = ? AND id = ?').bind(senderId, r.id)));
}

export async function putImage(env, senderId, clipId, body, mime) {
  // Image storage (R2) can be unavailable; text, links and code still sync.
  if (!env.OBJECTS) { const error = new Error('Image sync is not available yet'); error.status = 503; throw error; }
  if (!IMAGE_MIMES.includes(mime)) throw new Error('Unsupported image type');
  if (!body || body.byteLength > MAX_IMAGE_BYTES) throw new Error('Image too large (5 MB max)');
  const row = await env.DB.prepare('SELECT id FROM ai_clips WHERE sender_id = ? AND id = ?').bind(senderId, clipId).first();
  if (!row) throw new Error('Upload the clip record first');
  const key = `ai/${senderId}/${clipId}`;
  await env.OBJECTS.put(key, body, { httpMetadata: { contentType: mime } });
  await env.DB.prepare("UPDATE ai_clips SET image_key = ?, image_mime = ?, type = 'image' WHERE sender_id = ? AND id = ?")
    .bind(key, mime, senderId, clipId).run();
}

export async function deleteClips(env, senderId, ids) {
  const where = ids ? `AND id IN (${ids.map(() => '?').join(',')})` : '';
  if (ids && !ids.length) return { deleted: 0 };
  const { results } = await env.DB.prepare(`SELECT id, image_key FROM ai_clips WHERE sender_id = ? ${where}`)
    .bind(senderId, ...(ids || [])).all();
  if (results.length) await deleteRows(env, senderId, results);
  return { deleted: results.length };
}

export async function listClips(env, senderId, { type, query, limit = 20, origin, since } = {}, now = Date.now()) {
  const clauses = ['sender_id = ?', 'expires_at > ?'];
  const args = [senderId, now];
  if (type && TYPES.includes(type)) { clauses.push('type = ?'); args.push(type); }
  if (origin) { clauses.push('origin = ?'); args.push(origin); }
  if (since) { clauses.push('created_at > ?'); args.push(Number(since) || 0); }
  if (query) {
    clauses.push("(title LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')");
    const like = `%${String(query).slice(0, 200).replace(/[\\%_]/g, m => '\\' + m)}%`;
    args.push(like, like, like);
  }
  const n = Math.max(1, Math.min(50, Number(limit) || 20));
  const { results } = await env.DB.prepare(`SELECT id, type, title, text, url, image_key, origin, created_at FROM ai_clips
    WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ${n}`).bind(...args).all();
  return results;
}

export async function getClip(env, senderId, id, now = Date.now()) {
  return env.DB.prepare(`SELECT id, type, title, text, url, image_key, image_mime, created_at FROM ai_clips
    WHERE sender_id = ? AND id = ? AND expires_at > ?`).bind(senderId, String(id), now).first();
}

export async function cleanupExpired(env, now = Date.now()) {
  const { results } = await env.DB.prepare('SELECT sender_id, id, image_key FROM ai_clips WHERE expires_at <= ? LIMIT 500').bind(now).all();
  const keys = results.map(r => r.image_key).filter(Boolean);
  if (keys.length && env.OBJECTS) await env.OBJECTS.delete(keys);
  if (results.length) await env.DB.prepare('DELETE FROM ai_clips WHERE expires_at <= ?').bind(now).run();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM ai_connect_codes WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM ai_connect_attempts WHERE window_start <= ?').bind(now - DAY)
  ]);
  return results.length;
}

// ── MCP (JSON-RPC 2.0 over Streamable HTTP, stateless, JSON responses) ──────
export const SERVER_INFO = { name: 'cachetray', title: 'CacheTray', version: '1.0.0', websiteUrl: 'https://cachetray.gitflex.lol',
  icons: [{ src: 'https://mcp.cachetray.gitflex.lol/icon.png', mimeType: 'image/png', sizes: ['128x128'] }] };
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS = 'CacheTray holds what the user copied in Chrome in the last 7 days: screenshots, links, text and code. ' +
  'Use list_recent_clips or search_clips to find items, get_clip for full text, and get_image to see a screenshot.';

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const TOOLS = [
  { name: 'list_recent_clips', title: 'List recent clips',
    description: 'List the newest items the user copied in Chrome (screenshots, links, text, code), newest first.',
    inputSchema: { type: 'object', properties: {
      type: { type: 'string', enum: ['image', 'link', 'text', 'code', 'task'], description: 'Only this kind of clip' },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } }, additionalProperties: false },
    annotations: readOnly },
  { name: 'search_clips', title: 'Search clips',
    description: 'Search the user\'s copied text, links and screenshot names for words.',
    inputSchema: { type: 'object', properties: {
      query: { type: 'string', minLength: 1, maxLength: 200 },
      type: { type: 'string', enum: ['image', 'link', 'text', 'code', 'task'] },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } }, required: ['query'], additionalProperties: false },
    annotations: readOnly },
  { name: 'get_clip', title: 'Get a clip',
    description: 'Get the full text or link of one clip by its id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    annotations: readOnly },
  { name: 'get_image', title: 'Get a screenshot',
    description: 'Get one saved screenshot or image by its id, so you can look at it.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    annotations: readOnly },
  { name: 'save_to_cachetray', title: 'Save to CacheTray',
    description: 'Save text or a link into the user\'s CacheTray inbox, for them to use later.',
    inputSchema: { type: 'object', properties: {
      text: { type: 'string', minLength: 1, maxLength: 20000 },
      url: { type: 'string', description: 'Optional http(s) link' },
      title: { type: 'string', maxLength: 200 } }, required: ['text'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } }
];

const describe = c => ({ id: c.id, type: c.type, title: c.title || (c.url || c.text || '').slice(0, 80),
  url: c.url || undefined, preview: c.type === 'image' ? undefined : (c.text || '').slice(0, 280),
  hasImage: Boolean(c.image_key), copiedAt: new Date(c.created_at).toISOString() });
const textResult = (data, structured) => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
  ...(structured ? { structuredContent: structured } : {}) });
const toolError = message => ({ content: [{ type: 'text', text: message }], isError: true });

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function callTool(env, senderId, name, args = {}, now = Date.now()) {
  if (!await isPro(env, senderId, now)) return toolError('CacheTray Pro has ended for this account. Renew it in the CacheTray extension to keep using clips here.');
  if (name === 'list_recent_clips' || name === 'search_clips') {
    if (name === 'search_clips' && !String(args.query || '').trim()) return toolError('query is required');
    const clips = (await listClips(env, senderId, { type: args.type, query: args.query, limit: args.limit || 10 }, now)).map(describe);
    const summary = clips.length ? { clips } : { clips, note: 'No matching clips. Clips sync from the CacheTray extension and are kept for 7 days.' };
    return textResult(summary, summary);
  }
  if (name === 'get_clip') {
    const clip = await getClip(env, senderId, args.id, now);
    if (!clip) return toolError('No clip with that id (it may have expired).');
    const full = { ...describe(clip), text: clip.text || undefined, preview: undefined };
    return textResult(full, full);
  }
  if (name === 'get_image') {
    const clip = await getClip(env, senderId, args.id, now);
    if (!clip?.image_key) return toolError('No image with that id (it may have expired, or it is not an image).');
    if (!env.OBJECTS) return toolError('Images are not available right now. Text, links and code still work.');
    const object = await env.OBJECTS.get(clip.image_key);
    if (!object) return toolError('The image file is missing. Copy it again in Chrome.');
    return { content: [
      { type: 'image', data: toBase64(await object.arrayBuffer()), mimeType: clip.image_mime || 'image/png' },
      { type: 'text', text: `${clip.title || 'Screenshot'} (copied ${new Date(clip.created_at).toISOString()})` }] };
  }
  if (name === 'save_to_cachetray') {
    const text = String(args.text || '').trim().slice(0, 20000);
    if (!text) return toolError('text is required');
    const url = typeof args.url === 'string' && /^https?:\/\//i.test(args.url) ? args.url.slice(0, 4000) : null;
    const id = `ai-${crypto.randomUUID()}`;
    await env.DB.prepare(`INSERT INTO ai_clips (sender_id, id, type, title, text, url, origin, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, 'ai', ?, ?)`).bind(senderId, id, url ? 'link' : 'text',
      String(args.title || '').slice(0, 200), text, url, now, now + RETENTION_MS).run();
    await trimClips(env, senderId);
    return textResult({ saved: true, id, note: 'Saved. It appears in the CacheTray extension inbox within a few minutes.' });
  }
  return toolError(`Unknown tool: ${name}`);
}

// Handles one JSON-RPC message (or a batch). Returns a Response.
export async function handleMcp(request, env, senderId) {
  if (request.method === 'GET') return new Response('Use POST for MCP requests', { status: 405, headers: { Allow: 'POST' } });
  if (request.method === 'DELETE') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (Number(request.headers.get('content-length')) > 1_000_000) return fail('Request too large', 413);
  let message;
  try { message = await request.json(); } catch (_) {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  const batch = Array.isArray(message);
  const replies = [];
  for (const item of batch ? message : [message]) {
    const reply = await handleRpc(item, env, senderId);
    if (reply) replies.push(reply);
  }
  if (!replies.length) return new Response(null, { status: 202 });
  return json(batch ? replies : replies[0]);
}

async function handleRpc(msg, env, senderId) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return msg && 'id' in msg ? { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32600, message: 'Invalid request' } } : null;
  }
  const isNotification = !('id' in msg);
  const ok = result => isNotification ? null : { jsonrpc: '2.0', id: msg.id, result };
  const err = (code, message) => isNotification ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } };
  try {
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion;
        return ok({ protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS });
      case 'tools/call': {
        const name = msg.params?.name;
        if (!TOOLS.some(t => t.name === name)) return err(-32602, `Unknown tool: ${name}`);
        return ok(await callTool(env, senderId, name, msg.params?.arguments || {}));
      }
      case 'resources/list': return ok({ resources: [] });
      case 'prompts/list': return ok({ prompts: [] });
      default:
        if (msg.method.startsWith('notifications/')) return null;
        return err(-32601, `Method not found: ${msg.method}`);
    }
  } catch (error) {
    console.error('MCP error', msg.method, error);
    return err(-32603, 'Internal error');
  }
}
