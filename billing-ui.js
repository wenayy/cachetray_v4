(function () {
  'use strict';
  const version = chrome.runtime.getManifest().version;
  const byId = id => document.getElementById(id);
  const overlay = document.createElement('div'); overlay.className = 'modal-overlay';
  overlay.id = 'billingModal';
  overlay.innerHTML = `<div class="modal billing-modal billing-compact" role="dialog" aria-modal="true" aria-labelledby="billingTitle">
    <div class="billing-heading"><div class="modal-title" id="billingTitle">CacheTray Pro</div><button id="billingClose" type="button" class="modal-btn cancel">Close</button></div>
    <div class="billing-scroll">
    <p class="billing-pitch">Saving clips in Chrome is <b>free and unlimited</b>. Pro sends <b>more to your phone</b> and lets <b>Claude &amp; ChatGPT</b> use what you copied.</p>
    <div class="billing-price"><strong>$4.99</strong><span>/ month USD</span></div>
    <p class="billing-price-note">Plus applicable taxes · cancel anytime</p>
    <p id="billingPlanSummary" class="billing-summary" role="status">Checking your plan…</p>
    <table class="billing-comparison" aria-label="What Free and Pro include"><thead><tr><th scope="col">What you get</th><th scope="col">Free</th><th scope="col">Pro</th></tr></thead><tbody>
      <tr><th scope="row">Screenshots &amp; images</th><td><b>5</b><small>per day</small></td><td><b id="billingProImages">50</b><small>at a time · no daily limit</small></td></tr>
      <tr><th scope="row">Text, links &amp; code</th><td><b>20</b><small>of each type</small></td><td><b id="billingProClips">100</b><small>of each type</small></td></tr>
      <tr><th scope="row">Phones</th><td><b>1</b><small>connected</small></td><td><b id="billingProPhones">2</b><small>connected</small></td></tr>
      <tr><th scope="row">Claude &amp; ChatGPT</th><td><b>–</b><small>not included</small></td><td><b>✓</b><small>ask about your clips</small></td></tr>
    </tbody></table>
    <p class="billing-table-note">On both plans, things sent to your phone clear after 24 hours.</p>
    <section id="billingRecovery" class="billing-recovery-card" hidden aria-labelledby="billingKeyTitle">
      <div class="billing-step-title" id="billingKeyTitle">Step 1 · Save your recovery key</div>
      <p class="billing-key-why">CacheTray has no accounts or passwords. This key is the <b>only way</b> to get Pro back if you reinstall Chrome or the extension, or switch computers. Save it in a password manager or notes app.</p>
      <label class="visually-hidden" for="billingRecoveryKey">Your recovery key</label>
      <input id="billingRecoveryKey" class="phone-pair-input billing-key-input" readonly>
      <div class="billing-key-actions"><button id="copyRecovery" type="button" class="modal-btn cloud-primary">Copy key</button>
      <button id="newRecovery" type="button" class="modal-btn">New key</button></div>
      <label id="billingSavedLabel" class="billing-saved"><input id="recoverySaved" type="checkbox"> I saved this key somewhere safe</label>
    </section>
    <section id="aiSection" class="billing-ai" aria-labelledby="aiTitle">
      <div class="billing-step-title" id="aiTitle">Use in Claude &amp; ChatGPT</div>
      <p class="billing-key-why">Let Claude and ChatGPT use what you copied in the last 7 days. Ask “use my last screenshot” or “find the link I saved about webhooks”.</p>
      <p id="aiProOnly" class="billing-table-note">Included with Pro.</p>
      <div id="aiControls" hidden>
        <label class="billing-saved"><input id="aiSync" type="checkbox"> Copy my recent clips to CacheTray’s server for AI apps</label>
        <p class="billing-table-note">Kept 7 days, then deleted. Passwords, keys and card numbers are never sent. Turn off anytime to delete the copy.</p>
        <button id="aiGetCode" type="button" class="modal-btn cloud-primary">Get connect code</button>
        <div id="aiCodeBox" class="billing-ai-code" hidden>
          <p class="billing-table-note">1. Add this connector URL:</p>
          <div class="billing-key-actions"><input id="aiUrl" class="phone-pair-input billing-key-input" readonly><button id="aiCopyUrl" type="button" class="modal-btn">Copy</button></div>
          <p class="billing-table-note"><b>Claude:</b> Settings → Connectors → Add custom connector.<br><b>ChatGPT:</b> Plugins → + → Add custom MCP server.</p>
          <p class="billing-table-note">2. When it asks, type this code (valid 10 minutes):</p>
          <div id="aiCode" class="billing-ai-code-value" aria-live="polite"></div>
        </div>
        <p id="aiConnections" class="billing-table-note"></p>
        <button id="aiDisconnect" type="button" class="modal-btn" hidden>Disconnect all and delete cloud copy</button>
      </div>
      <p id="aiError" class="phone-transfer-error" role="alert"></p>
    </section>
    <details class="billing-fine-print"><summary>How the limits work</summary><ul><li>Free: send up to 5 images in any 24 hours. Each send frees up again 24 hours later. Deleting an image on your phone does not give the send back.</li><li>Pro: no daily limit. Up to 50 images can be on your phone at once; deleting one, or letting it clear after 24 hours, makes room for another.</li><li>Text, links, code and tasks each count separately toward the clip limit.</li><li>Clips saved in Chrome are never limited by your plan.</li><li>Cancel anytime with Manage subscription.</li></ul></details>
    <details class="billing-restore"><summary>Already paid? Restore Pro with your key</summary>
      <label for="restoreRecovery">Saved recovery key</label><input id="restoreRecovery" class="phone-pair-input" autocomplete="off" spellcheck="false" maxlength="200">
      <button id="billingRestore" type="button" class="modal-btn">Restore Pro</button></details>
    <p id="billingError" class="phone-transfer-error" role="alert"></p>
    </div><div class="billing-footer"><button id="billingCheckout" type="button" class="modal-btn cloud-primary" disabled>Upgrade · $4.99/month</button>
    <button id="billingPortal" type="button" class="modal-btn" hidden>Manage subscription</button></div></div>`;
  document.body.appendChild(overlay);
  const news = document.createElement('div'); news.className = 'modal-overlay';
  news.innerHTML = `<div class="modal billing-modal release-modal" role="dialog" aria-modal="true" aria-labelledby="newsTitle">
    <div class="release-version">WHAT’S NEW · ${version}</div>
    <div class="modal-title" id="newsTitle">Your clips, now in Claude &amp; ChatGPT</div>
    <div class="release-features">
      <div class="release-feature"><span class="release-icon" aria-hidden="true">✦</span><div><strong>Ask Claude &amp; ChatGPT about your clips <em class="release-tag">Pro</em></strong><p>Connect once with a code, then ask “show my last screenshot”, “find the link I saved about pricing” or “save this to CacheTray”. Go Pro → <b>Use in Claude &amp; ChatGPT</b>.</p></div></div>
      <div class="release-feature"><span class="release-icon" aria-hidden="true">▧</span><div><strong>Your clips on your phone</strong><p>Scan the QR code with your phone to get your images, text, links and code there. Share or download in one tap.</p></div></div>
      <div class="release-feature"><span class="release-icon" aria-hidden="true">⌁</span><div><strong>Select, then paste</strong><p>Highlight text on any page to copy and save it. Passwords and keys are never saved.</p></div></div>
    </div>
    <div class="release-pro"><strong>Pro <span>$4.99/month</span></strong><div class="release-stats"><span><b>50</b>images / phone</span><span><b>2</b>paired phones</span><span><b>AI</b>Claude &amp; ChatGPT</span></div></div>
    <div class="modal-actions" style="justify-content:flex-start;margin:4px 0 8px"><button id="newsTryAi" type="button" class="modal-btn cloud-primary">Use in Claude &amp; ChatGPT</button></div>
    <details class="release-details"><summary>Free limits &amp; phone app</summary><p>Free: 5 image sends per rolling 24 hours, 20 clips per category &amp; 1 phone. Deleting images doesn’t reset sends.</p><p>Phone content expires after 24 hours on both plans. Your local extension clips are separate.</p><p>Install the phone app at <a href="https://cachetray.gitflex.lol/received.html#install" target="_blank" rel="noopener noreferrer">cachetray.gitflex.lol ↗</a>. Pro price is USD, plus applicable taxes.</p></details>
    <div class="modal-actions"><button id="newsClose" type="button" class="modal-btn">Got it</button></div></div>`;
  document.body.appendChild(news);
  const bar = document.querySelector('.app-bar-right');
  const planButton = byId('goProBtn') || document.createElement('button'); planButton.type = 'button';
  planButton.className = 'billing-plan-button'; planButton.textContent = 'Checking…'; planButton.title = 'CacheTray Pro · $4.99/month';
  const newsButton = document.createElement('button'); newsButton.type = 'button';
  newsButton.className = 'billing-news-button icon-action'; newsButton.title = 'What’s new'; newsButton.setAttribute('aria-label', 'What’s new');
  newsButton.textContent = '✦';
  if (!planButton.parentElement) bar?.append(planButton);
  bar?.append(newsButton);
  let account = null;
  let aiHintSeen = true;
  let aiConnected = false;
  // Pro is a status, not an action: a small tag beside the name. The header button
  // becomes the Pro feature people use: Claude & ChatGPT.
  const proTag = document.createElement('button'); proTag.type = 'button';
  proTag.className = 'pro-tag'; proTag.textContent = 'PRO'; proTag.hidden = true;
  proTag.title = 'CacheTray Pro · plan, recovery key and billing'; proTag.setAttribute('aria-label', 'CacheTray Pro: plan and billing');
  document.querySelector('.app-identity .app-name')?.after?.(proTag);
  const AI_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M12 8.5l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z" fill="currentColor" stroke="none"/></svg>';
  chrome.storage.local.get('ct_ai_status_v1').then(s => { aiConnected = s.ct_ai_status_v1?.connected === true; render(); }).catch(() => {});
  chrome.storage.local.get('ct_ai_hint_seen_v1').then(s => { aiHintSeen = s.ct_ai_hint_seen_v1 === true; render(); }).catch(() => {});
  let busy = false;
  async function call(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || 'Could not load billing');
    return result;
  }
  function render() {
    const pro = account?.plan === 'pro';
    const available = account?.billing?.available === true;
    byId('billingPlanSummary').textContent = pro
      ? `You’re on Pro ✓ · ${account?.usage?.imagesUsed || 0} of ${account?.limits?.imagesPerPhone || 50} images on your phone now`
      : `You’re on Free · ${account?.usage?.imagesSentLast24h || 0} of 5 image sends used in the last 24 hours`;
    const cap = account?.limits;
    byId('billingProImages').textContent = String(pro && cap ? cap.imagesPerPhone : 50);
    byId('billingProClips').textContent = String(pro && cap ? cap.clipsPerCategory : 100);
    byId('billingProPhones').textContent = String(pro && cap ? cap.phones : 2);
    byId('billingSavedLabel').hidden = pro || account?.billing?.subscribed === true;
    // Until the plan check answers, billing is unknown: still show a key we already have.
    const billingKnown = account?.billing != null;
    const keyReady = Boolean(byId('billingRecoveryKey').value);
    byId('billingRecovery').hidden = billingKnown ? !available && !account?.billing?.subscribed : !keyReady && !loading;
    byId('newRecovery').hidden = account?.billing?.subscribed === true;
    byId('billingCheckout').hidden = account?.billing?.subscribed === true || pro;
    const saved = byId('recoverySaved').checked;
    const hasKey = Boolean(byId('billingRecoveryKey').value);
    byId('billingRecoveryKey').placeholder = 'Creating your key…';
    byId('copyRecovery').disabled = !hasKey;
    byId('recoverySaved').disabled = !hasKey;
    if (!account || (account.placeholder && loading)) byId('billingPlanSummary').textContent = 'Checking your plan…';
    byId('billingKeyTitle').textContent = account?.billing?.subscribed === true || pro ? 'Your recovery key' : 'Step 1 · Save your recovery key';
    byId('billingCheckout').textContent = !billingKnown && loading ? 'Loading…' : !available ? 'Pro checkout coming soon'
      : saved ? 'Step 2 · Upgrade · $4.99/month' : 'Save your recovery key to continue';
    byId('billingCheckout').disabled = busy || !available || !saved;
    byId('billingPortal').hidden = !account?.billing?.hasSubscription;
    proTag.hidden = !pro;
    // Pro users already bought: hide the sales pitch and price, lead with what they use.
    for (const sel of ['.billing-pitch', '.billing-price', '.billing-price-note']) {
      const el = overlay.querySelector?.(sel); if (el) el.hidden = pro;
    }
    if (pro) {
      const label = aiConnected ? 'Claude & ChatGPT · connected' : aiHintSeen ? 'Use in Claude & ChatGPT' : 'New: use your clips in Claude & ChatGPT';
      planButton.className = 'ai-btn icon-action' + (aiConnected ? ' active' : '') + (!aiHintSeen ? ' has-ai-hint' : '');
      planButton.innerHTML = AI_ICON + '<span class="cloud-status-dot" aria-hidden="true"></span>';
      planButton.title = label; planButton.setAttribute('aria-label', label); planButton.setAttribute('data-tooltip', 'AI');
    } else {
      planButton.className = 'billing-plan-button'; planButton.textContent = 'Go Pro';
      planButton.title = 'CacheTray Pro · $4.99/month'; planButton.setAttribute('aria-label', 'Go Pro');
    }
  }
  const KEY_STORE = 'ct_billing_recovery_v1';
  const SAVED_STORE = 'ct_billing_key_saved_v1';
  let shownKey = '';
  let loading = false;
  // Remember "I saved this key" per key (only a short fingerprint is stored), so
  // returning users are not asked again, and a new key always asks again.
  async function showKey(key) {
    if (!key || key === shownKey) return;
    shownKey = key;
    byId('billingRecoveryKey').value = key;
    const marker = (await chrome.storage.local.get(SAVED_STORE).catch(() => ({})))?.[SAVED_STORE];
    byId('recoverySaved').checked = marker === key.slice(0, 12);
  }
  async function load(newKey = false) {
    loading = true; render();
    try {
      const result = await call({ type: 'BILLING_PREPARE', newKey });
      account = result.account;
      await showKey(result.recoveryKey);
    } finally { loading = false; render(); }
  }
  // ── AI connectors ──
  let aiState = null;
  let aiPoll = null;
  function renderAi() {
    const pro = account?.plan === 'pro';
    byId('aiProOnly').hidden = pro;
    byId('aiControls').hidden = !pro;
    if (!pro) return;
    byId('aiSync').checked = aiState?.enabled === true;
    byId('aiUrl').value = aiState?.connectorUrl || 'https://mcp.cachetray.gitflex.lol/mcp';
    const connections = aiState?.connections || [];
    byId('aiConnections').textContent = connections.length
      ? `Connected: ${connections.map(c => c.client).join(', ')} · ${aiState.clips || 0} clips available`
      : aiState?.enabled ? `${aiState.clips || 0} clips ready. Connect Claude or ChatGPT with a code.` : '';
    byId('aiDisconnect').hidden = !connections.length && !aiState?.enabled;
  }
  async function aiCall(message) {
    byId('aiError').textContent = '';
    try { const result = await call(message); aiState = { ...aiState, ...result }; return result; }
    catch (error) { byId('aiError').textContent = error.message; return null; }
    finally { renderAi(); }
  }
  byId('aiSync').onchange = () => aiCall({ type: 'AI_SET_SYNC', enabled: byId('aiSync').checked });
  byId('aiGetCode').onclick = async () => {
    byId('aiGetCode').disabled = true;
    const result = await aiCall({ type: 'AI_CONNECT_CODE' });
    byId('aiGetCode').disabled = false;
    if (!result) return;
    byId('aiCode').textContent = result.code;
    byId('aiCodeBox').hidden = false;
    const before = (await aiCall({ type: 'AI_STATUS' }))?.connections?.length || 0;
    // Watch for the new connection so people know it worked; the code is single use.
    clearInterval(aiPoll);
    const until = Date.now() + 10 * 60 * 1000;
    aiPoll = setInterval(async () => {
      if (!overlay.classList.contains('open') || Date.now() > until) { clearInterval(aiPoll); return; }
      const status = await aiCall({ type: 'AI_STATUS' });
      if ((status?.connections?.length || 0) > before) {
        clearInterval(aiPoll); byId('aiCodeBox').hidden = true;
        byId('aiConnections').textContent = `✓ Connected to ${status.connections.at(-1).client}. Go back and ask about your clips.`;
      }
    }, 3000);
  };
  byId('aiCopyUrl').onclick = async () => {
    try { await navigator.clipboard.writeText(byId('aiUrl').value); byId('aiCopyUrl').textContent = 'Copied ✓'; }
    catch (_) { byId('aiUrl').select(); }
  };
  byId('aiDisconnect').onclick = async () => {
    if (!confirm('Disconnect Claude and ChatGPT and delete the cloud copy of your clips?')) return;
    await aiCall({ type: 'AI_DISCONNECT', deleteClips: true });
    byId('aiCodeBox').hidden = true;
    aiCall({ type: 'AI_STATUS' });
  };

  async function open() {
    overlay.classList.add('open'); byId('billingError').textContent = '';
    byId('billingClose').focus();
    // Paint instantly from local storage (key + last known plan); the network
    // refresh below only updates it. The key is created locally, so it is
    // usually already here.
    try {
      const stored = await chrome.storage.local.get([KEY_STORE, 'ct_phone_plan_v1']);
      if ((!account || account.placeholder) && stored.ct_phone_plan_v1) account = stored.ct_phone_plan_v1;
      await showKey(stored[KEY_STORE]);
    } catch (_) { /* fall through to the live load */ }
    render();
    try { await load(); } catch (error) { byId('billingError').textContent = error.message; }
    renderAi();
    if (account?.plan === 'pro') {
      aiCall({ type: 'AI_STATUS' });
      // Pro users came here for the extras: show the AI section first.
      byId('billingPlanSummary').after(byId('aiSection'));
      if (!aiHintSeen) { aiHintSeen = true; chrome.storage.local.set({ ct_ai_hint_seen_v1: true }).catch(() => {}); render(); }
    }
  }
  const close = () => { overlay.classList.remove('open'); planButton.focus(); };
  planButton.onclick = open;
  byId('billingClose').onclick = close;
  overlay.onclick = event => { if (event.target === overlay) close(); };
  byId('recoverySaved').onchange = () => {
    const key = byId('billingRecoveryKey').value;
    if (key) (byId('recoverySaved').checked
      ? chrome.storage.local.set({ [SAVED_STORE]: key.slice(0, 12) })
      : chrome.storage.local.remove(SAVED_STORE)).catch(() => {});
    render();
  };
  byId('copyRecovery').onclick = async () => {
    try {
      await navigator.clipboard.writeText(byId('billingRecoveryKey').value);
      byId('copyRecovery').textContent = 'Copied ✓';
      setTimeout(() => { byId('copyRecovery').textContent = 'Copy key'; }, 2000);
    } catch (_) { byId('billingError').textContent = 'Select the recovery key and copy it manually.'; }
  };
  byId('newRecovery').onclick = async () => {
    if (!confirm('Replace the key for a new checkout? Keep any earlier key until you know that checkout was not paid.')) return;
    byId('recoverySaved').checked = false;
    await chrome.storage.local.remove(SAVED_STORE).catch(() => {});
    try { await load(true); } catch (error) { byId('billingError').textContent = error.message; }
  };
  async function action(name, button) {
    if (busy) return;
    busy = true; button.disabled = true; byId('billingError').textContent = '';
    try {
      await call({ type: 'BILLING_ACTION', action: name, recoveryKey: byId('restoreRecovery').value });
      if (name === 'restore') { await load(); byId('billingError').textContent = 'Subscription restored.'; }
      else byId('billingError').textContent = 'Opened in a browser tab. Your plan updates after payment is verified.';
    } catch (error) { byId('billingError').textContent = error.message; }
    finally { busy = false; button.disabled = false; render(); }
  }
  byId('billingCheckout').onclick = () => action('checkout', byId('billingCheckout'));
  byId('billingPortal').onclick = () => action('portal', byId('billingPortal'));
  byId('billingRestore').onclick = () => {
    const typed = byId('restoreRecovery').value.replace(/[^a-f0-9]/gi, '').toLowerCase();
    // Each install makes its own new key; that one can never restore an earlier payment.
    if (typed && typed === byId('billingRecoveryKey').value.trim().toLowerCase()) {
      byId('billingError').textContent = 'That is this install’s own new key. Enter the key you saved when you paid for Pro.';
      return;
    }
    return action('restore', byId('billingRestore'));
  };
  newsButton.onclick = () => { news.classList.add('open'); byId('newsClose').focus(); };
  proTag.onclick = () => open();
  byId('newsTryAi').onclick = async () => { await byId('newsClose').onclick(); open(); };
  byId('newsClose').onclick = async () => {
    news.classList.remove('open'); newsButton.classList.remove('has-update');
    await chrome.storage.local.set({ ct_release_seen: version });
    await chrome.storage.local.remove('ct_release_pending');
    newsButton.focus();
  };
  news.onclick = event => { if (event.target === news) byId('newsClose').click(); };
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { if (overlay.classList.contains('open')) close(); if (news.classList.contains('open')) byId('newsClose').click(); }
  });
  chrome.storage.local.get(['ct_release_pending', 'ct_release_seen']).then(stored => {
    if (stored.ct_release_pending === version && stored.ct_release_seen !== version) {
      newsButton.classList.add('has-update'); newsButton.title = `Updated to ${version} · What’s new`;
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ct_ai_status_v1) { aiConnected = changes.ct_ai_status_v1.newValue?.connected === true; render(); }
    if (area === 'local' && changes.ct_phone_plan_v1?.newValue) {
      account = changes.ct_phone_plan_v1.newValue;
      render();
    }
  });
  // A new popup must load its plan, not reset a paid user to the default label.
  // Cached state is display-only; the Worker still authorizes every paid action.
  // Never leave the button stuck on "Checking…": unknown plan shows "Go Pro"
  // (clicking it loads the real plan). A known cached plan is never downgraded.
  const settle = () => { if (!account) { account = { plan: 'free', placeholder: true }; render(); } };
  const fallbackTimer = setTimeout(settle, 4000);
  const withTimeout = (promise, ms) => Promise.race([promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Plan check timed out')), ms))]);
  async function checkPlan(attempt = 0) {
    try {
      const result = await withTimeout(call({ type: 'TRANSFER_DEVICES' }), 15000);
      if (result.account) { account = result.account; render(); }
      else settle();
    } catch (_) {
      settle();
      // Service worker may have been asleep or the network flaky: retry once quietly.
      if (attempt < 1) setTimeout(() => checkPlan(attempt + 1), 3000);
    }
  }
  chrome.storage.local.get('ct_phone_plan_v1').then(stored => {
    if (!account && stored.ct_phone_plan_v1) { account = stored.ct_phone_plan_v1; render(); clearTimeout(fallbackTimer); }
  }).catch(() => {}).finally(() => checkPlan());
  globalThis.CacheTrayBillingUI = { open };
})();
