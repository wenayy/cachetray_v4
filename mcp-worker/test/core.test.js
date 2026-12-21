import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeEnv } from '../../transfer-worker/test/sqlite-env.js';
import {
  sha256, authenticateExtension, isPro, createConnectCode, redeemConnectCode, upsertClips, putImage,
  deleteClips, listClips, callTool, handleMcp, cleanupExpired, RETENTION_MS, TOOLS
} from '../src/core.js';

const TOKEN = 't'.repeat(64);
function env() {
  const base = fakeEnv();
  const objects = new Map();
  base.OBJECTS = {
    async put(key, body, opts) { objects.set(key, { body: new Uint8Array(body), type: opts?.httpMetadata?.contentType }); },
    async get(key) { const o = objects.get(key); return o && { arrayBuffer: async () => o.body.buffer }; },
    async delete(keys) { for (const k of [].concat(keys)) objects.delete(k); }
  };
  base.objects = objects;
  base.DODO_MODE = 'live'; base.DODO_PRODUCT_ID = 'pdt_live';
  return base;
}
async function addDevice(e, id = 'ext-1', plan = 'free') {
  e.sqlite.prepare(`INSERT INTO devices (id, name, platform, token_hash, created_at, last_seen_at, plan)
    VALUES (?, 'Chrome', 'chrome-extension', ?, 0, 0, ?)`).run(id, await sha256(id === 'ext-1' ? TOKEN : id.repeat(20)), plan);
}
function subscribe(e, sender, status = 'active', validUntil = Date.now() + 86400000) {
  e.sqlite.prepare(`INSERT INTO billing_checkouts (id, sender_id, recovery_hash, created_at, billing_mode, product_id)
    VALUES (?, ?, ?, 0, 'live', 'pdt_live')`).run('co-' + sender, sender, 'h-' + sender);
  e.sqlite.prepare(`INSERT INTO billing_subscriptions (id, checkout_id, sender_id, customer_id, status, valid_until, event_at, billing_mode, product_id)
    VALUES (?, ?, ?, 'cus', ?, ?, ?, 'live', 'pdt_live')`).run('sub-' + sender, 'co-' + sender, sender, status, validUntil, Date.now());
}
const rpc = (e, body) => handleMcp(new Request('https://x/mcp', { method: 'POST', body: JSON.stringify(body) }), e, 'ext-1');

test('extension token authenticates only chrome-extension devices', async () => {
  const e = env(); await addDevice(e);
  const ok = await authenticateExtension(new Request('https://x', { headers: { Authorization: `Bearer ${TOKEN}` } }), e);
  assert.equal(ok.id, 'ext-1');
  assert.equal(await authenticateExtension(new Request('https://x', { headers: { Authorization: 'Bearer short' } }), e), null);
});

test('Pro follows the newest live subscription; an ended one is free', async () => {
  const e = env(); await addDevice(e);
  assert.equal(await isPro(e, 'ext-1'), false);
  subscribe(e, 'ext-1');
  assert.equal(await isPro(e, 'ext-1'), true);
  e.sqlite.prepare("UPDATE billing_subscriptions SET valid_until = 1").run();
  assert.equal(await isPro(e, 'ext-1'), false);
});

test('connect codes are single use, expire, need Pro, and are rate limited per IP', async () => {
  const e = env(); await addDevice(e); subscribe(e, 'ext-1');
  const { code } = await createConnectCode(e, 'ext-1');
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.deepEqual(await redeemConnectCode(e, code.toLowerCase(), '1.1.1.1'), { senderId: 'ext-1' });
  assert.match((await redeemConnectCode(e, code, '1.1.1.1')).error, /wrong, expired or already used/);
  const second = await createConnectCode(e, 'ext-1', Date.now() - 11 * 60 * 1000);
  assert.match((await redeemConnectCode(e, second.code, '1.1.1.1')).error, /wrong, expired or already used/, 'expired');
  for (let i = 0; i < 10; i++) await redeemConnectCode(e, 'ZZZZ-ZZZZ', '9.9.9.9');
  const fresh = await createConnectCode(e, 'ext-1');
  assert.match((await redeemConnectCode(e, fresh.code, '9.9.9.9')).error, /Too many/);
  await addDevice(e, 'ext-free');
  const freeCode = await createConnectCode(e, 'ext-free');
  assert.match((await redeemConnectCode(e, freeCode.code, '2.2.2.2')).error, /Pro/);
});

test('clips sync, search, expire, and stay per installation', async () => {
  const e = env(); await addDevice(e); await addDevice(e, 'ext-2'); subscribe(e, 'ext-1');
  await upsertClips(e, 'ext-1', [
    { id: 'n1', type: 'link', title: 'Dodo webhooks guide', url: 'https://docs.dodopayments.com/webhooks', text: 'https://docs.dodopayments.com/webhooks', createdAt: Date.now() - 1000 },
    { id: 'n2', type: 'text', text: 'Meeting notes 100% done_ok', createdAt: Date.now() },
    { id: 'bad id!', type: 'text', text: 'dropped' }
  ]);
  await upsertClips(e, 'ext-2', [{ id: 'n1', type: 'text', text: 'other user secret notes' }]);
  assert.deepEqual((await listClips(e, 'ext-1')).map(c => c.id), ['n2', 'n1']);
  assert.deepEqual((await listClips(e, 'ext-1', { query: 'webhooks' })).map(c => c.id), ['n1']);
  assert.deepEqual((await listClips(e, 'ext-1', { query: '100%' })).map(c => c.id), ['n2'], 'LIKE wildcards are escaped');
  assert.equal((await listClips(e, 'ext-1', { query: 'other user' })).length, 0, 'never another installation\'s clips');
  assert.equal((await listClips(e, 'ext-1', {}, Date.now() + RETENTION_MS + 5000)).length, 0, 'expired clips are hidden');
});

test('images upload to R2, come back as MCP image content, and are deleted with the clip', async () => {
  const e = env(); await addDevice(e); subscribe(e, 'ext-1');
  await assert.rejects(putImage(e, 'ext-1', 'img1', new Uint8Array([1]).buffer, 'image/png'), /record first/);
  await upsertClips(e, 'ext-1', [{ id: 'img1', type: 'image', title: 'screenshot.png' }]);
  await assert.rejects(putImage(e, 'ext-1', 'img1', new Uint8Array([1]).buffer, 'image/svg+xml'), /Unsupported/);
  await putImage(e, 'ext-1', 'img1', new Uint8Array([137, 80, 78, 71]).buffer, 'image/png');
  const result = await callTool(e, 'ext-1', 'get_image', { id: 'img1' });
  assert.equal(result.content[0].type, 'image');
  assert.equal(result.content[0].mimeType, 'image/png');
  assert.equal(result.content[0].data, Buffer.from([137, 80, 78, 71]).toString('base64'));
  assert.equal((await deleteClips(e, 'ext-1', ['img1'])).deleted, 1);
  assert.equal(e.objects.size, 0);
});

test('MCP: initialize, tools/list, tools/call, notifications and errors', async () => {
  const e = env(); await addDevice(e); subscribe(e, 'ext-1');
  await upsertClips(e, 'ext-1', [{ id: 'c1', type: 'code', text: 'const tray = 1', title: 'snippet' }]);
  const init = await (await rpc(e, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.capabilities.tools);
  assert.equal((await rpc(e, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const list = await (await rpc(e, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.equal(list.result.tools.length, TOOLS.length);
  for (const tool of list.result.tools) {
    for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof tool.annotations[hint], 'boolean', `${tool.name} ${hint}`);
  }
  const call = await (await rpc(e, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search_clips', arguments: { query: 'tray' } } })).json();
  assert.equal(call.result.structuredContent.clips[0].id, 'c1');
  const unknown = await (await rpc(e, { jsonrpc: '2.0', id: 4, method: 'nope' })).json();
  assert.equal(unknown.error.code, -32601);
  const bad = await handleMcp(new Request('https://x/mcp', { method: 'POST', body: '{' }), e, 'ext-1');
  assert.equal(bad.status, 400);
  assert.equal((await handleMcp(new Request('https://x/mcp'), e, 'ext-1')).status, 405);
});

test('save_to_cachetray stores an AI clip; tools refuse once Pro ends', async () => {
  const e = env(); await addDevice(e); subscribe(e, 'ext-1');
  const saved = await callTool(e, 'ext-1', 'save_to_cachetray', { text: 'Summary from Claude', url: 'javascript:alert(1)' });
  assert.equal(saved.isError, undefined);
  const [clip] = await listClips(e, 'ext-1', { origin: 'ai' });
  assert.equal(clip.text, 'Summary from Claude');
  assert.equal(clip.url, null, 'only http(s) links are kept');
  e.sqlite.prepare("UPDATE billing_subscriptions SET status = 'cancelled'").run();
  assert.equal((await callTool(e, 'ext-1', 'list_recent_clips', {})).isError, true);
});

test('cleanup removes expired clips and their images', async () => {
  const e = env(); await addDevice(e); subscribe(e, 'ext-1');
  await upsertClips(e, 'ext-1', [{ id: 'old', type: 'image', createdAt: Date.now() - RETENTION_MS - 1000 }]);
  await putImage(e, 'ext-1', 'old', new Uint8Array([1]).buffer, 'image/png');
  assert.equal(await cleanupExpired(e), 1);
  assert.equal(e.objects.size, 0);
});

test('without R2, image upload is a 503 and get_image explains; text still works', async () => {
  const e = env(); delete e.OBJECTS; await addDevice(e); subscribe(e, 'ext-1');
  await upsertClips(e, 'ext-1', [{ id: 'i', type: 'image', title: 'a.png' }, { id: 't', type: 'text', text: 'hello' }]);
  await assert.rejects(putImage(e, 'ext-1', 'i', new Uint8Array([1]).buffer, 'image/png'), err => err.status === 503);
  assert.equal((await callTool(e, 'ext-1', 'get_image', { id: 'i' })).isError, true);
  assert.equal((await callTool(e, 'ext-1', 'search_clips', { query: 'hello' })).structuredContent.clips[0].id, 't');
  assert.equal((await deleteClips(e, 'ext-1', null)).deleted, 2);
});
