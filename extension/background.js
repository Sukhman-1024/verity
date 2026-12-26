// Verity MV3 background service worker — zero cookie access, short-lived relay JWT only.

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  if (message?.type === 'VERITY_SET_RELAY_TOKEN' && typeof message.token === 'string') {
    chrome.storage.local.set(
      {
        verityRelayToken: message.token,
        verityApiBase: message.apiBase || 'http://127.0.0.1:8000',
      },
      () => sendResponse({ ok: true })
    );
    return true;
  }
  return false;
});
