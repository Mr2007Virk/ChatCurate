# ChatCurate Privacy Policy (v2.1.1)

**Effective Date:** December 19, 2026  
**Project:** ChatCurate (Open-Source MIT — GitHub Pages PWA & Microsoft Edge Add-on)  
**Repository:** https://github.com/Mr2007Virk/ChatCurate

## 1. Local-First & Zero Telemetry
ChatCurate operates 100% locally inside your browser by default. The developer operates **zero backend servers**, collects **zero analytics or telemetry**, and never receives, stores, or sells your chat logs, notes, or exported files.

## 2. Zero Persistent Browser Storage
ChatCurate does **not** use `localStorage`, `sessionStorage`, `indexedDB`, or cookies. All pasted or imported chats, curation shelves (`Include | Archive | Exclude`), labels, and notes remain strictly in temporary page memory (RAM) until you export them or close the tab/side panel.

## 3. Optional User-Keyed (BYOK) Gemini Search Grounding
ChatCurate includes an optional, **off-by-default** 2-Pass Link Intelligence indexer:
- **Zero outbound calls by default:** Unless you explicitly enter your own Google Gemini API key, check the single-run consent box, and click **Run 2-Pass Search Indexer**, ChatCurate makes zero network requests.
- **RAM-only key hygiene:** Your API key is read into a closure-private JavaScript variable, immediately cleared from the DOM input field, sent strictly via the `x-goog-api-key` HTTP header (never in URL query strings), and never written to disk.
- **Data sent when opted in:** Only the deduplicated canonical URLs extracted from your chat are sent directly from your browser to Google's Gemini API (`https://generativelanguage.googleapis.com`) using your own API key. Review Google's Gemini API Terms for how Google processes API requests.

## 4. Minimal Permissions (Microsoft Edge Extension)
The ChatCurate Microsoft Edge extension requests **zero host permissions** and only one browser permission:
- **`sidePanel`**: Enables opening ChatCurate optionally inside Microsoft Edge's Side Panel in addition to opening a full studio tab when clicking the toolbar icon.

## 5. Non-Affiliation
ChatCurate is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Microsoft, Google, or WhatsApp / Meta.

## 6. Contact
Questions or security reports: https://github.com/Mr2007Virk/ChatCurate/issues
