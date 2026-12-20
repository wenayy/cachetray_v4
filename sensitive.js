/**
 * CacheTray – sensitive-content detector.
 * Loaded by: background.js (importScripts). Pure: no chrome.* or DOM access.
 *
 * Goal: never AUTO-save passwords, API keys, private keys or card numbers.
 * Precision matters more than recall: a false positive silently drops a normal
 * clip, so every rule below is shaped to leave prose, URLs, emails, UUIDs,
 * hashes and ordinary code alone. Explicit user saves bypass this entirely.
 */
(function (root) {
  'use strict';

  // ── Helpers ────────────────────────────────────────────────────────────────
  function entropy(text) {
    if (!text) return 0;
    const counts = new Map();
    for (const ch of text) counts.set(ch, (counts.get(ch) || 0) + 1);
    let bits = 0;
    const length = [...text].length;
    for (const count of counts.values()) { const p = count / length; bits -= p * Math.log2(p); }
    return bits;
  }

  function charClasses(text) {
    return {
      lower: /[a-z]/.test(text), upper: /[A-Z]/.test(text), digit: /\d/.test(text),
      // Identifier/slug/filename punctuation (_ - .) is not a "strong" symbol.
      strong: /[!@#$%^&*+=?~|<>{}\[\];:,'"`\\]/.test(text),
      weak: /[_.\-]/.test(text)
    };
  }

  // Share of 1-character pieces after splitting at case/digit boundaries.
  // Identifiers split into words (get|User|By|Id|2 -> 0.2); random strings
  // shatter into single characters (a|B|3|d|E|5… -> 1.0).
  function fragmentRatio(text) {
    const parts = text.split(/(?=[A-Z])|(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])/).filter(Boolean);
    return parts.length ? parts.filter(part => part.length === 1).length / parts.length : 0;
  }

  // Token bodies must look random, so placeholders (ghp_xxxx…, sk-your-key-here)
  // and long readable slugs are not treated as real credentials.
  function looksRandom(body) {
    if (!body || body.length < 16) return false;
    if (/^(.)\1+$/.test(body) || /(x{6,}|\*{4,}|0{8,}|your|example|placeholder|redacted)/i.test(body)) return false;
    const c = charClasses(body);
    const kinds = [c.lower, c.upper, c.digit].filter(Boolean).length;
    return kinds >= 2 && entropy(body) >= 3.3;
  }

  // ── Rules ──────────────────────────────────────────────────────────────────
  // PEM header. Written with a character class so the packaging credential
  // scan never matches this source file itself.
  const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----/;

  // Well-known credential formats. `body` is the group checked by looksRandom.
  const TOKEN_RULES = [
    /\b(?:AKIA|ASIA)([0-9A-Z]{16})\b/,                         // AWS access key id
    /\bgh[pousr]_([A-Za-z0-9]{36,255})\b/,                     // GitHub tokens
    /\bgithub_pat_([A-Za-z0-9_]{60,255})\b/,                   // GitHub fine-grained PAT
    /\bxox[abposr]-([A-Za-z0-9-]{20,})/,                       // Slack
    /\b(?:sk|rk)_(?:live|test)_([A-Za-z0-9]{16,})\b/,          // Stripe secret/restricted
    /\bsk-ant-(?:[a-z0-9]+-)?([A-Za-z0-9_-]{20,})/,            // Anthropic
    /\bsk-(?:proj-|svcacct-|admin-)?([A-Za-z0-9_-]{20,})/,     // OpenAI-style
    /\bAIza([0-9A-Za-z_-]{35})\b/,                             // Google API key
    /\bnpm_([A-Za-z0-9]{36})\b/,                               // npm
    /\bwhsec_([A-Za-z0-9+/=]{20,})/,                           // webhook signing secret
    /\bglpat-([A-Za-z0-9_-]{20,})/,                            // GitLab
    /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/,                   // HTTP bearer token
  ];
  // AWS key ids are uppercase+digits by spec; looksRandom needs 2 classes, which
  // AKIA ids satisfy. JWTs are checked structurally instead of by entropy.
  const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/;
  const URL_PASSWORD = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:([^\s@/]{3,})@[^\s]/i;

  // key = value / key: value, where the key names a secret.
  const SECRET_KEY = '(?:pass(?:word|wd|phrase|code)?|pwd|secret|client[_-]?secret|api[_-]?key|apikey|access[_-]?key(?:[_-]?id)?|secret[_-]?key|private[_-]?key|auth[_-]?token|access[_-]?token|refresh[_-]?token|bearer[_-]?token|token)';
  // Value is either quoted (may contain spaces) or a bare run of non-space.
  const KEY_VALUE = new RegExp(`(^|[^A-Za-z0-9])([A-Za-z0-9_.-]*?${SECRET_KEY})["']?\\s*[:=]\\s*(?:(["'\`])([^"'\`\\n]{6,200})\\3|([^\\s"'\`,;]{6,}))`, 'gi');
  const PLACEHOLDER = /^(x+|\*+|\.+|<.*>|\$\{.*\}|\{\{.*\}\}|%.*%|\$[A-Za-z_]\w*|your[_-]?.*|change[_-]?me|example.*|placeholder|password|passwd|secret|token|dummy|redacted|null|undefined|none|true|false|string|number|required|optional|hidden|text)$/i;

  function secretValue(value, quoted, key) {
    if (PLACEHOLDER.test(value)) return false;
    // Code reads secrets from somewhere: process.env.X, req.body.password,
    // getToken(), this.secret. Those are references, not values.
    if (/[()]/.test(value) || /^[A-Za-z_$][\w$]*(\.[\w$]+)+$/.test(value)) return false;
    if (quoted) return true;
    // ENV-style keys (API_KEY=…, DB_PASSWORD: …) hold literal values.
    if (/^[A-Z0-9_]+$/.test(key) && /[A-Z]/.test(key)) return true;
    // Unquoted prose/code: require something a word or identifier rarely has.
    const c = charClasses(value);
    return c.digit || c.strong;
  }

  function keyValueSecret(text) {
    KEY_VALUE.lastIndex = 0;
    let match;
    while ((match = KEY_VALUE.exec(text))) {
      const key = match[2], quoted = Boolean(match[3]), value = quoted ? match[4] : match[5];
      // TypeScript/JSON-schema style `token: string` and `password?: string`.
      if (/^(string|number|boolean|any|unknown)$/i.test(value)) continue;
      if (secretValue(value, quoted, key)) return true;
    }
    return false;
  }

  // Card numbers: Luhn + issuer prefix + a shape that real cards have (grouped
  // in fours, the whole clip, or card words nearby). Bare 16-digit order or
  // tracking numbers pass Luhn 10% of the time, so Luhn alone is not enough.
  const CARD_CANDIDATE = /(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d])/g;
  const CARD_PREFIX = /^(?:4|5[1-5]|2[2-7]|3[47]|3[0689]|35|6(?:011|5|4[4-9]|22))/;
  const CARD_WORDS = /\b(card|credit|debit|visa|master\s?card|amex|american express|discover|cvv|cvc|expir|exp\b)/i;
  function luhn(digits) {
    let sum = 0, double = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = digits.charCodeAt(i) - 48;
      if (double) { d *= 2; if (d > 9) d -= 9; }
      sum += d; double = !double;
    }
    return sum % 10 === 0;
  }
  function cardNumber(text) {
    CARD_CANDIDATE.lastIndex = 0;
    let match;
    while ((match = CARD_CANDIDATE.exec(text))) {
      const raw = match[0];
      const digits = raw.replace(/[ -]/g, '');
      if (digits.length < 13 || digits.length > 19 || !CARD_PREFIX.test(digits) || !luhn(digits)) continue;
      if (/^(\d)\1+$/.test(digits)) continue;
      const grouped = /^\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}$/.test(raw) || /^\d{4} \d{6} \d{5}$/.test(raw);
      const whole = text.trim() === raw.trim();
      const context = CARD_WORDS.test(text.slice(Math.max(0, match.index - 60), match.index + raw.length + 60));
      if (grouped || whole || context) return true;
    }
    return false;
  }

  // A single copied token that looks like a password.
  function passwordLike(text) {
    const t = text.trim();
    if (t.length < 8 || t.length > 64 || /\s/.test(t)) return false;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(www\.)?[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/i.test(t)) return false; // URL / domain / filename
    if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(t)) return false;                                   // email
    if (/^@[\w.-]+(\/[\w.-]+)?(@[\w.^~-]+)?$/.test(t)) return false;                              // @handle / @scope/pkg@1.2
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return false;   // UUID
    if (/^(0x)?[0-9a-f]+$/i.test(t)) return false;                                                 // hex / hash
    if (/^(~|\.{1,2})?[\/\\]/.test(t) || /^[A-Za-z]:\\/.test(t) || (t.match(/\//g) || []).length >= 2) return false; // path
    if (/^v?\d+(\.\d+){1,3}([-+][\w.]+)?$/.test(t) || /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(t)) return false; // semver / date
    if (/^[+(]?[\d\s().,:%$€£¥+-]+[a-z%]{0,3}$/i.test(t)) return false;                           // numbers, prices, phones, times
    if (/[()]|=>|::|==|&&|\|\||->|\[\]|\{\}/.test(t) || /^[.#$@!][A-Za-z_][\w-]*$/.test(t) || /;$/.test(t)) return false; // code-looking
    if (/^#[0-9a-f]{3,8}$/i.test(t)) return false;                                                 // CSS colour
    if (/^[A-Za-z_][\w.-]*[:=][^=]*$/.test(t)) return false;                                       // key=value; handled by keyValueSecret
    const c = charClasses(t);
    const kinds = [c.lower, c.upper, c.digit, c.strong].filter(Boolean).length;
    if (kinds < 3) return false;
    const bits = entropy(t);
    // Has a strong symbol (e.g. Summer2024!, xK9#mP2$qL): typical human or
    // generated password. Low-entropy shouts like "Hello!!!!!" are excluded.
    if (c.strong) return bits >= 2.8;
    // Alphanumeric only: only flag clearly random strings (aB3dE5fG7hJ9),
    // not identifiers/product names like getUserById2 or iPhone15Pro.
    if (/[_.\-]/.test(t)) return false; // snake_case, slugs, file names
    const digitRuns = (t.match(/\d+/g) || []).length;
    return c.upper && c.lower && c.digit && t.length >= 10 && bits >= 3.2 && digitRuns >= 2 && fragmentRatio(t) >= 0.5;
  }

  /** @returns {null | { reason: string }} */
  function detectSensitive(input) {
    if (typeof input !== 'string') return null;
    const text = input.length > 1_000_000 ? input.slice(0, 1_000_000) : input;
    if (!text.trim()) return null;
    if (PRIVATE_KEY.test(text)) return { reason: 'private-key' };
    for (const rule of TOKEN_RULES) {
      const match = text.match(rule);
      if (match && looksRandom(match[1])) return { reason: 'api-token' };
    }
    if (JWT.test(text)) return { reason: 'api-token' };
    const urlPassword = text.match(URL_PASSWORD);
    if (urlPassword && !PLACEHOLDER.test(urlPassword[1])) return { reason: 'password-in-url' };
    if (cardNumber(text)) return { reason: 'card-number' };
    if (keyValueSecret(text)) return { reason: 'credential' };
    if (passwordLike(text)) return { reason: 'password-like' };
    return null;
  }

  // Short, non-reversible fingerprint used to suppress a clipboard copy that
  // came from a password field. content-script.js carries an identical copy
  // (it is injected alone); tests/sensitive.test.js keeps the two in sync.
  function fingerprint(input) {
    const text = String(input || '').replace(/\r\n?/g, '\n').trim();
    let a = 0x811c9dc5, b = 0x01000193 ^ text.length;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 0x01000193) >>> 0;
      b = Math.imul(b ^ code, 0x5bd1e995) >>> 0;
    }
    return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0') + ':' + text.length;
  }

  const api = { detectSensitive, fingerprint };
  root.CacheTraySensitive = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
