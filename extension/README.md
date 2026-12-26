# Verity Zero-Block Audit Relay (Chrome MV3)

Minimal-permission Manifest V3 extension (`activeTab`, `scripting`, `storage` — zero `<all_urls>`).
Never reads or transmits `document.cookie`, browser sessions, or third-party auth headers.

## Load Unpacked in Chrome
1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select `/Users/sukhman/Documents/verity/extension`
4. Sign in to Verity (`http://localhost:5173` or `https://verity.app`), then open any public YouTube, Instagram, X, or Reddit tab and click **Audit This Tab**.
