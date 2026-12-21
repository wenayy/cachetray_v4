const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function load() {
  const context = { console, setTimeout, clearTimeout, chrome: { storage: { onChanged: { addListener() {} } } },
    CacheTraySensitive: require('../sensitive.js') };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync('ai-connect.js', 'utf8'), context);
  return context.CacheTrayAI;
}

test('only the last 7 days are sent, newest first, and secrets never leave', () => {
  const ai = load();
  const now = Date.now();
  const data = { clusters: { inbox: { notes: [
    { id: 'a', type: 'text', content: 'Meeting notes', time: now - 1000 },
    { id: 'b', type: 'link', content: 'Dodo docs', url: 'https://docs.dodopayments.com', time: now - 500 },
    { id: 'c', type: 'code', content: 'const a = 1', full: 'const a = 1\nconst b = 2', time: now - 2000 },
    { id: 'd', type: 'image', content: 'shot.png', imageId: 7, time: now - 100 },
    { id: 'old', type: 'text', content: 'Old note', time: now - 8 * 24 * 3600 * 1000 },
    { id: 'pw', type: 'text', content: 'password: hunter2!', time: now - 50 },
    { id: 'key', type: 'text', content: 'sk-ant-api03-Zx8Qw2Lp9Rt4Vb6Nm1Kj3Hg5Fd7Sa0Pq8Wo2Ei4Ru6Ty', time: now - 60 }
  ] } } };
  const clips = ai.toClips(data, now);
  assert.deepEqual(Array.from(clips, c => c.id), ['d', 'b', 'a', 'c']);
  assert.equal(clips.find(c => c.id === 'c').text, 'const a = 1\nconst b = 2', 'code sends the full snippet');
  assert.equal(clips.find(c => c.id === 'b').url, 'https://docs.dodopayments.com');
  assert.equal(clips.find(c => c.id === 'd').title, 'shot.png');
  assert.equal(clips.find(c => c.id === 'd').imageId, 7);
});

test('a changed clip gets a new signature so it re-uploads', () => {
  const ai = load();
  const clip = { id: 'a', type: 'text', title: '', text: 'one', url: undefined, imageId: undefined };
  assert.notEqual(ai.signature(clip), ai.signature({ ...clip, text: 'two' }));
});

test('AI settings messages are accepted only from CacheTray pages', () => {
  const source = fs.readFileSync('background.js', 'utf8');
  assert.match(source, /message\.type\.startsWith\('AI_'\) && !extensionPage/);
  assert.match(source, /'ai-connect\.js'\)/);
  assert.match(fs.readFileSync('scripts/package-extension.cjs', 'utf8'), /'ai-connect\.js'/);
});
