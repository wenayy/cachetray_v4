-- AI connectors (Claude / ChatGPT via MCP). Served by mcp-worker; same database.
-- Opt-in cloud copy of an extension's clips. Rows expire; images live in R2 under ai/<sender>/<clip>.
CREATE TABLE ai_clips (
  sender_id TEXT NOT NULL REFERENCES devices(id),
  id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('text', 'link', 'code', 'task', 'image')),
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  url TEXT,
  image_key TEXT,
  image_mime TEXT,
  origin TEXT NOT NULL DEFAULT 'extension' CHECK(origin IN ('extension', 'ai')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (sender_id, id)
);
CREATE INDEX ai_clips_recent ON ai_clips(sender_id, created_at DESC);
CREATE INDEX ai_clips_expiry ON ai_clips(expires_at);

-- One-time codes the extension shows so a person can approve Claude/ChatGPT on the consent page.
CREATE TABLE ai_connect_codes (
  code_hash TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES devices(id),
  expires_at INTEGER NOT NULL
);

-- Failed code attempts per client IP, to stop guessing.
CREATE TABLE ai_connect_attempts (
  ip TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
