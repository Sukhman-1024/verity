const auditBtn = document.getElementById('auditBtn');
const statusEl = document.getElementById('status');

auditBtn.addEventListener('click', async () => {
  auditBtn.disabled = true;
  statusEl.textContent = 'Extracting public tab metadata...';
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found.');

    const [{ result: payload }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content_extractor.js'],
    });

    const { verityRelayToken, verityApiBase } = await chrome.storage.local.get([
      'verityRelayToken',
      'verityApiBase',
    ]);
    if (!verityRelayToken) {
      throw new Error('Sign in on Verity first to sync a short-lived relay token.');
    }

    const base = String(verityApiBase || 'http://127.0.0.1:8000').replace(/\/+$/, '');
    const resp = await fetch(`${base}/api/relay/tab-audit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${verityRelayToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.detail || `Relay error (${resp.status})`);
    statusEl.textContent = `Queued audit (${data.status || 'accepted'}).`;
  } catch (err) {
    statusEl.textContent = err?.message || 'Unable to relay this tab.';
  } finally {
    auditBtn.disabled = false;
  }
});
