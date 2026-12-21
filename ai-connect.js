// CacheTray AI connectors (Claude / ChatGPT). Loaded by background.js.
// Opt-in: when enabled (Pro only), recent clips are copied to mcp.cachetray.gitflex.lol
// so Claude or ChatGPT can read them through MCP. Secrets never leave: the sensitive
// filter runs again here. Clips older than 7 days are not sent and expire on the server.
(function () {
  'use strict';
  const BASE = 'https://mcp.cachetray.gitflex.lol';
  const SETTINGS_KEY = 'ct_ai_sync_v1';
  const STORAGE_KEY = 'quicknotes_v1';
  const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_CLIPS = 300;
  const MAX_IMAGE_BYTES = 5_000_000;
  let syncTimer = null;
  let running = null;

  async function settings() {
    const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
    return { enabled: false, synced: {}, lastPulledAt: 0, ...(stored || {}) };
  }
  const saveSettings = value => chrome.storage.local.set({ [SETTINGS_KEY]: value });

  async function api(path, options = {}) {
    const sender = await globalThis.CacheTrayTransfer.identity();
    if (!sender?.senderToken) throw new Error('Could not set up this browser. Try again.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(BASE + path, { ...options, signal: controller.signal,
        headers: { Authorization: `Bearer ${sender.senderToken}`, ...(options.body && !options.raw ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { const error = new Error(body.error || `AI connector error (${response.status})`); error.status = response.status; throw error; }
      return body;
    } finally { clearTimeout(timer); }
  }

  // Turns local notes into the server's clip shape. Pure, for tests.
  function toClips(data, now = Date.now(), detect = globalThis.CacheTraySensitive?.detectSensitive) {
    const notes = Object.values(data?.clusters || {}).flatMap(cluster => cluster.notes || []);
    return notes
      .filter(note => note && note.id != null && Number(note.time) > now - RETENTION_MS)
      .sort((a, b) => b.time - a.time)
      .slice(0, MAX_CLIPS)
      .map(note => {
        const type = ['text', 'link', 'code', 'task', 'image'].includes(note.type) ? note.type : 'text';
        const text = type === 'code' ? (note.full || note.content || '') : type === 'image' ? '' : (note.content || '');
        return { id: String(note.id), type, title: type === 'image' ? (note.content || 'Screenshot') : (note.sub || ''),
          text, url: type === 'link' ? (note.url || '') : undefined, createdAt: note.time,
          imageId: type === 'image' ? note.imageId : undefined };
      })
      .filter(clip => !(clip.type !== 'image' && clip.type !== 'link' && detect && detect(clip.text)));
  }
  const signature = clip => `${clip.type}|${clip.title}|${clip.url || ''}|${clip.text.length}|${clip.text.slice(0, 64)}|${clip.imageId ?? ''}`;

  async function syncNow() {
    if (running) return running;
    running = (async () => {
      const state = await settings();
      if (!state.enabled) return { skipped: true };
      const data = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY];
      const clips = toClips(data);
      const changed = clips.filter(clip => state.synced[clip.id] !== signature(clip));
      for (let i = 0; i < changed.length; i += 100) {
        const chunk = changed.slice(i, i + 100);
        await api('/api/clips', { method: 'POST', body: JSON.stringify({ clips: chunk.map(({ imageId, ...clip }) => clip) }) });
        for (const clip of chunk) {
          if (clip.type === 'image' && clip.imageId != null) {
            const blob = await CT.imgDbGetRetry(clip.imageId).catch(() => null);
            if (blob && blob.size <= MAX_IMAGE_BYTES && /^image\/(png|jpeg|webp|gif)$/.test(blob.type)) {
              try {
                await api(`/api/clips/${encodeURIComponent(clip.id)}/image`, { method: 'PUT', body: blob, raw: true, headers: { 'Content-Type': blob.type } });
              } catch (error) {
                // Image storage unavailable (503): keep the record, retry the image on a later sync.
                if (error.status === 503) continue;
                throw error;
              }
            }
          }
          state.synced[clip.id] = signature(clip);
        }
      }
      // Deleted locally (or aged out) → delete the cloud copy too.
      const live = new Set(clips.map(clip => clip.id));
      const gone = Object.keys(state.synced).filter(id => !live.has(id));
      if (gone.length) {
        await api('/api/clips/delete', { method: 'POST', body: JSON.stringify({ ids: gone.slice(0, 500) }) });
        for (const id of gone.slice(0, 500)) delete state.synced[id];
      }
      // Clips Claude/ChatGPT saved with save_to_cachetray → local inbox.
      const { clips: fromAi = [] } = await api(`/api/clips/from-ai?since=${state.lastPulledAt || 0}`);
      for (const clip of fromAi.sort((a, b) => a.createdAt - b.createdAt)) {
        await globalThis.CacheTrayAI.addFromAi(clip);
        state.lastPulledAt = Math.max(state.lastPulledAt || 0, clip.createdAt);
      }
      await saveSettings(state);
      return { uploaded: changed.length, deleted: gone.length, pulled: fromAi.length };
    })().finally(() => { running = null; });
    return running;
  }

  function scheduleSync(delay = 4000) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncNow().catch(error => console.warn('CacheTray AI sync failed', error)); }, delay);
  }

  async function status() {
    const state = await settings();
    const remote = await api('/api/status');
    // The header button shows a green dot while an AI app is connected.
    await chrome.storage.local.set({ ct_ai_status_v1: { connected: (remote.connections || []).length > 0, enabled: state.enabled } });
    return { enabled: state.enabled, connectorUrl: `${BASE}/mcp`, ...remote };
  }

  async function setEnabled(enabled) {
    const state = await settings();
    if (enabled) {
      const remote = await api('/api/status');
      if (!remote.pro) throw new Error('Claude and ChatGPT access is part of CacheTray Pro.');
    }
    state.enabled = Boolean(enabled);
    if (!enabled) {
      await api('/api/clips/delete', { method: 'POST', body: JSON.stringify({}) }).catch(() => {});
      state.synced = {};
    }
    await saveSettings(state);
    if (enabled) await syncNow();
    return status();
  }

  async function connectCode() {
    const state = await settings();
    if (!state.enabled) await setEnabled(true);
    return api('/api/connect-code', { method: 'POST' });
  }

  async function disconnect(deleteClips = true) {
    const result = await api('/api/disconnect', { method: 'POST', body: JSON.stringify({ deleteClips }) });
    const state = await settings();
    state.enabled = false; state.synced = {};
    await saveSettings(state);
    await chrome.storage.local.set({ ct_ai_status_v1: { connected: false, enabled: false } });
    return result;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) settings().then(s => { if (s.enabled) scheduleSync(); }).catch(() => {});
  });

  globalThis.CacheTrayAI = { BASE, toClips, signature, syncNow, scheduleSync, status, setEnabled, connectCode, disconnect,
    addFromAi: async () => {} };
})();
