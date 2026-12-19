# ChatCurate v2.1.1 — Microsoft Edge Certification Notes

ChatCurate v2.1.1 is a 100% offline-first, open-source MIT extension with zero developer servers, zero host permissions, and no accounts or credentials required.

## Fastest End-to-End Verification Steps (No Accounts Needed)
1. **Launch Full Studio Tab:** Click the ChatCurate toolbar icon — a full local `studio.html` extension tab opens immediately with zero network traffic.
2. **Optional Side Panel:** Right-click the ChatCurate toolbar icon (or use Edge's Side Panel switcher) and choose **Open side panel** to view the same studio inside Edge's Side Panel.
3. **1-Click Sample Test:** Click **Load Sample Chat** inside the studio:
   - Confirm the system-notice banner appears and stats show `Include: 4 | Archive: 1 | Exclude: 0` (exact sum = 5 / 5).
   - Test Stage 1 bundle merge, Stage 2 labeling/notes, **Invert Selection**, and Stage 3 Markdown/JSON export download.
4. **Offline File Import:** Paste any WhatsApp `.txt` export or drop a local `.txt` chat file to verify local parsing and canonical URL extraction.

## Conditional / Optional Feature (Off by Default)
5. **BYOK Gemini 2-Pass Link Indexer:** Completely disabled until a user supplies their own Google Gemini API key, checks the single-run consent checkbox, and clicks **Run 2-Pass Search Indexer**. The API key is held strictly in RAM (`x-goog-api-key` header) and cleared from the DOM input immediately.

## Permissions & CSP
- Permissions: `["sidePanel"]` only (zero `tabs`, zero `host_permissions`, zero remote code).
- Privacy Policy: https://github.com/Mr2007Virk/ChatCurate/blob/main/docs/PRIVACY_POLICY.md
- Non-affiliation: Independent open-source MIT project, not affiliated with Microsoft, Google, or WhatsApp / Meta.
