const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { detectSensitive, fingerprint } = require('../sensitive.js');

// Fake credentials are assembled from parts so this file never contains a
// contiguous real-looking secret.
const j = (...parts) => parts.join('');

const SENSITIVE = [
  ['private key', j('-----BEGIN RSA ', 'PRIVATE KEY-----\nMIIEowIBAAKCAQEA')],
  ['openssh key', j('-----BEGIN OPENSSH ', 'PRIVATE KEY-----\nb3BlbnNzaC1rZXk')],
  ['aws key id', j('AKIA', 'Z7Q3VJ4K2LMN8RTX')],
  ['github pat', j('ghp_', 'aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY2zA4')],
  ['github fine-grained', j('github_pat_', '11AbCdEfG0123456789_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789AbCdEfGhIjKl')],
  ['openai env', j('export OPENAI_API_KEY=sk-proj-', 'Qw3rT9yU1iO5pA7sD2fG4hJ6kL8zX0cV')],
  ['anthropic', j('sk-ant-api03-', 'Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0LmNb')],
  ['google api', j('AIza', 'SyD4f8Gk2Lm9Pq3Rs7Tv1Wx5Yz0Ab6Cd8Ef')],
  ['stripe secret', j('sk_live_', '51HxQ2eZvKYlo2C0aBcDeFgHiJkLmNoP')],
  ['slack', j('xoxb-', '1234567890-0987654321-AbCdEfGhIjKlMnOpQrStUvWx')],
  ['npm', j('npm_', 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78')],
  ['webhook secret', j('whsec', '_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw')],
  ['jwt', j('eyJhbGciOiJIUzI1NiJ9', '.eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U')],
  ['bearer header', j('Authorization: Bearer ', '9fK2mQ8xL4vN7pR1sT6wY3zB5cD0eG')],
  ['password in url', 'postgres://admin:S3cr3tPass@db.example.com:5432/app'],
  ['visa grouped', '4111 1111 1111 1111'],
  ['visa dashed', '4242-4242-4242-4242'],
  ['mastercard with words', 'Card: 5555555555554444 exp 04/29'],
  ['amex alone', '378282246310005'],
  ['password label', 'password: hunter22'],
  ['json password with spaces', '"password": "correct horse battery"'],
  ['env password', 'DB_PASSWORD=Tr0ub4dor'],
  ['client secret', "client_secret='abcDEF123456'"],
  ['login block', 'username: vinay\npassword: Gr33nTea!'],
  ['human password', 'Summer2024!'],
  ['generated password', 'xK9#mP2$qL'],
  ['random alnum', 'aB3dE5fG7hJ9kL'],
  ['leet password', 'P@ssw0rd123'],
];

const NORMAL = [
  'Hello, how are you doing today?',
  'Forgot your password? Reset it here.',
  'Password: must be at least 8 characters',
  'The secret: be kind.',
  'https://github.com/wenayy/cachetray_v4.git',
  'docs.google.com/document/d/1AbC/edit',
  'vinay@example.com',
  '@anthropic-ai/sdk',
  '3f9a1c7e-5b2d-4086-a1e9-c3b7f2d5e8a0',
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  'password = req.body.password',
  'const token = getToken();',
  'token: string;',
  'process.env.STRIPE_SECRET_KEY',
  'API_KEY=${API_KEY}',
  'password: <your-password>',
  'function login(password) { return check(password); }',
  'foo.bar(1)',
  'useState()',
  'if (a && b) return c;',
  'SELECT * FROM users WHERE id = 42;',
  'max_tokens=4096',
  '+1 (415) 555-2671',
  '$1,299.99',
  '42',
  '10:30AM',
  '2024-12-20',
  'v1.7.9',
  'ISBN 978-3-16-148410-0',
  'Order #4111111111111111 shipped',
  'tracking 1Z999AA10123456784',
  '1234 5678 9012 3456',
  '/Users/vinay/cachetray_v4/popup.js',
  'README.md',
  'CacheTray-1.7.9.zip',
  'getUserById2',
  'iPhone15Pro',
  'camelCaseVariable',
  'snake_case_name',
  'node_modules',
  'JIRA-12345',
  '#c8f060',
  'Hello!!!!!',
  'sk-learn is a python lib',
  j('ghp_', 'x'.repeat(36)),
  '',
  '   ',
];

test('detects passwords, keys, tokens and card numbers', () => {
  for (const [name, text] of SENSITIVE) {
    assert.ok(detectSensitive(text), `should flag ${name}: ${JSON.stringify(text)}`);
  }
});

test('leaves prose, links, ids, hashes, numbers and code alone', () => {
  for (const text of NORMAL) {
    assert.equal(detectSensitive(text), null, `false positive: ${JSON.stringify(text)} -> ${JSON.stringify(detectSensitive(text))}`);
  }
  assert.equal(detectSensitive(null), null);
  assert.equal(detectSensitive(12345), null);
});

test('reasons describe the kind of secret', () => {
  assert.equal(detectSensitive('4111 1111 1111 1111').reason, 'card-number');
  assert.equal(detectSensitive('password: hunter22').reason, 'credential');
  assert.equal(detectSensitive('Summer2024!').reason, 'password-like');
  assert.equal(detectSensitive(j('AKIA', 'Z7Q3VJ4K2LMN8RTX')).reason, 'api-token');
});

test('a secret inside a longer pasted config is still caught', () => {
  const config = ['# app settings', 'PORT=3000', 'LOG_LEVEL=debug', j('STRIPE_SECRET_KEY=sk_live_', '51HxQ2eZvKYlo2C0aBcDeFgHiJkLmNoP')].join('\n');
  assert.ok(detectSensitive(config));
});

function contentScriptSensitiveBlock(extra = {}) {
  const source = fs.readFileSync('content-script.js', 'utf8');
  const start = source.indexOf('  // ── Sensitive fields');
  const end = source.indexOf('  function normalizeClipboardText(', start);
  assert.ok(start > 0 && end > start, 'sensitive block present in content-script.js');
  const context = { document: { activeElement: null }, chrome: { runtime: { sendMessage: async () => ({}) } },
    showCaptureToast() {}, String, Math, ...extra };
  vm.runInNewContext(source.slice(start, end) + '\nthis.api = { fingerprintText, isSensitiveField, copyIsFromSensitiveField };', context);
  return context;
}

test('content-script fingerprint matches sensitive.js exactly', () => {
  const { api } = contentScriptSensitiveBlock();
  for (const text of ['hunter22', '  spaced  ', 'line\r\nbreak', 'ünïcödé ✓', '', 'x'.repeat(5000)]) {
    assert.equal(api.fingerprintText(text), fingerprint(text));
  }
  assert.match(fingerprint('abc'), /^[0-9a-f]{16}:3$/);
  assert.notEqual(fingerprint('abc'), fingerprint('abd'));
});

test('password, one-time-code and card fields are recognised as sensitive', () => {
  const { api } = contentScriptSensitiveBlock();
  const field = (tagName, attrs = {}) => ({ nodeType: 1, tagName, type: attrs.type || 'text', name: attrs.name || '', id: attrs.id || '',
    getAttribute: key => attrs[key] ?? null });
  assert.equal(api.isSensitiveField(field('INPUT', { type: 'password' })), true);
  assert.equal(api.isSensitiveField(field('INPUT', { type: 'PASSWORD' })), true);
  assert.equal(api.isSensitiveField(field('INPUT', { autocomplete: 'one-time-code' })), true);
  assert.equal(api.isSensitiveField(field('INPUT', { autocomplete: 'cc-number' })), true);
  assert.equal(api.isSensitiveField(field('INPUT', { name: 'user_password' })), true, 'revealed password field');
  assert.equal(api.isSensitiveField(field('INPUT', { id: 'cvc' })), true);
  assert.equal(api.isSensitiveField(field('INPUT', { name: 'pin' })), true);
  assert.equal(api.isSensitiveField(field('INPUT', { name: 'email', autocomplete: 'email' })), false);
  assert.equal(api.isSensitiveField(field('INPUT', { name: 'search' })), false);
  assert.equal(api.isSensitiveField(field('INPUT', { name: 'spinner' })), false, 'pin inside a word');
  assert.equal(api.isSensitiveField(field('TEXTAREA', { name: 'comment' })), false);
  assert.equal(api.isSensitiveField(field('DIV', { name: 'password' })), false);
  assert.equal(api.isSensitiveField(null), false);
  const ctx = contentScriptSensitiveBlock({ document: { activeElement: field('INPUT', { type: 'password' }) } });
  assert.equal(ctx.api.copyIsFromSensitiveField({ composedPath: () => [] }), true);
});

function backgroundGuard() {
  const source = fs.readFileSync('background.js', 'utf8');
  const start = source.indexOf('// ── Sensitive capture guard');
  const fnStart = source.indexOf('async function addStoredNote(', start);
  const fnEnd = source.indexOf('\n}\n', fnStart) + 3;
  assert.ok(start > 0 && fnStart > start && fnEnd > fnStart);
  const storage = {};
  const context = {
    Date, Map, Number, String, CacheTraySensitive: require('../sensitive.js'), CAPTURE_KEY: 'qn_capture_enabled',
    chrome: { storage: { local: {
      async get(key) { return { [key]: storage[key] }; },
      async set(values) { Object.assign(storage, structuredClone(values)); }
    } } },
    // Reaching loadData means the note was not skipped and would be saved.
    async loadData() { throw new Error('PROCEEDED'); }
  };
  vm.runInNewContext(source.slice(start, fnEnd) + '\nthis.api = { addStoredNote, suppressTextPrint };', context);
  return { api: context.api, storage };
}

test('auto-capture skips secrets, counts once, and never stores the text', async () => {
  const { api, storage } = backgroundGuard();
  const result = await api.addStoredNote('password: hunter22', {});
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'credential');
  assert.equal(result.notify, true);
  const again = await api.addStoredNote('password: hunter22', {});
  assert.equal(again.notify, false, 'same copy seen again (e.g. clipboard poll) is not double counted');
  assert.equal(storage.ct_sensitive_skipped_v1.count, 1);
  assert.equal(storage.ct_sensitive_skipped_v1.lastReason, 'credential');
  assert.doesNotMatch(JSON.stringify(storage), /hunter22/);
});

test('normal text, explicit saves, links and images still save', async () => {
  const { api } = backgroundGuard();
  await assert.rejects(api.addStoredNote('Meeting notes for Tuesday', {}), /PROCEEDED/);
  await assert.rejects(api.addStoredNote('password: hunter22', { force: true }), /PROCEEDED/, 'shortcut save is the user’s choice');
  await assert.rejects(api.addStoredNote('Login page', { type: 'link', url: 'https://example.com/login' }), /PROCEEDED/);
  await assert.rejects(api.addStoredNote('shot.png', { type: 'image', dataUrl: 'data:image/png;base64,AAAA' }), /PROCEEDED/);
});

test('copying the CacheTray Pro recovery key never saves it to history', async () => {
  const { api, storage } = backgroundGuard();
  const key = '3f9a1c7e5b2d4086a1e9c3b7f2d5e8a04c6b1f9e7d3a5c2b8e0f4a6d1c9b3e7f';
  await assert.rejects(api.addStoredNote(key, {}), /PROCEEDED/, 'an unrelated hash still saves');
  storage.ct_billing_recovery_v1 = key;
  const result = await api.addStoredNote(key, {});
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'recovery-key');
  assert.doesNotMatch(JSON.stringify(storage.ct_sensitive_skipped_v1), new RegExp(key));
});

test('a copy reported from a password field is refused when the poller sees it', async () => {
  const { api } = backgroundGuard();
  const ordinary = 'blue lantern river';
  api.suppressTextPrint(fingerprint(ordinary));
  const result = await api.addStoredNote(`  ${ordinary}\n`, {});
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'sensitive-field');
});

test('SENSITIVE_COPY is accepted only from web pages and only as a fingerprint', () => {
  const source = fs.readFileSync('background.js', 'utf8');
  assert.match(source, /message\.type === 'SENSITIVE_COPY' && !contentPage/);
  assert.match(source, /\^\[0-9a-f\]\{16\}:\\d\{1,7\}\$/);
  const content = fs.readFileSync('content-script.js', 'utf8');
  assert.match(content, /type: 'SENSITIVE_COPY', print \}/);
});

test('sensitive.js is loaded by the service worker and packaged', () => {
  assert.match(fs.readFileSync('background.js', 'utf8'), /importScripts\([^)]*'sensitive\.js'/);
  assert.match(fs.readFileSync('scripts/package-extension.cjs', 'utf8'), /'sensitive\.js'/);
});
