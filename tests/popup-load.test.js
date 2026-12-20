const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loader({ stored, background }) {
  const source = fs.readFileSync('popup.js', 'utf8');
  const start = source.indexOf('async function loadData() {');
  const end = source.indexOf('\n}\n', start) + 3;
  const calls = { initialize: [], receive: [] };
  const context = {
    Promise, setTimeout, clearTimeout, console: { warn() {} },
    STORAGE_KEY: 'quicknotes_v1', collectionLoaded: false,
    normalizeStoredData: data => data,
    collectionClient: { initialize: d => calls.initialize.push(d), receive: d => calls.receive.push(d) },
    chrome: { storage: { local: { get: async () => ({ quicknotes_v1: stored }) } },
      runtime: { sendMessage: () => background } }
  };
  vm.runInNewContext(source.slice(start, end) + '\nthis.loadData = loadData;', context);
  return { context, calls };
}
const saved = { clusters: { inbox: { notes: [{ id: 1, type: 'text', content: 'hi' }] } }, revision: 4 };

test('inbox paints from storage at once even if the background never answers', async () => {
  const { context, calls } = loader({ stored: saved, background: new Promise(() => {}) });
  const started = Date.now();
  await context.loadData();
  assert.ok(Date.now() - started < 100, 'did not wait for the background');
  assert.deepEqual(calls.initialize, [saved]);
  assert.equal(context.collectionLoaded, true);
});

test('a newer background answer is passed to receive() after the instant paint', async () => {
  const newer = { ...saved, revision: 5 };
  const { context, calls } = loader({ stored: saved, background: Promise.resolve({ ok: true, data: newer }) });
  await context.loadData();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.receive, [newer]);
});

test('first run with nothing stored waits for the background to create the inbox', async () => {
  const fresh = { clusters: { inbox: { notes: [] } } };
  const { context, calls } = loader({ stored: undefined, background: Promise.resolve({ ok: true, data: fresh }) });
  await context.loadData();
  assert.deepEqual(calls.initialize, [fresh]);
});
