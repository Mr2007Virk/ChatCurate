# ChatCurate (v2.1)

A privacy-first, single-file, 100% offline-safe WhatsApp Export Tri-State Curation, Link Intelligence & Annotation Studio.

## What is New in v2.1 (Security & Data-Integrity Hardened)
- **Tri-State Non-Destructive Curation (`Include | Archive | Exclude`):** Zero delete buttons anywhere in the UI. Live counters strictly enforce `include + archive + exclude === total` across all parsed records, and **Invert Include/Exclude** satisfies strict involution (`invert(invert(S)) === S`) while keeping `Archive` untouched.
- **System-Notice Isolation & Auto Date-Order Detection:** Senderless WhatsApp notices (such as encryption banners or group icon changes) are isolated with `role: 'system'` and defaulted to `Archive`—never dropped and never glued onto the previous speaker's message. Automatically detects `DD/MM/YYYY` vs `MM/DD/YYYY` date ordering and warns when all date tokens are `<= 12`.
- **Idempotent, Case-Preserving `canonicalizeUrl`:** Lowercases scheme and hostname only (preserving case-sensitive YouTube IDs, Google Docs/Drive IDs, and Notion slugs), preserves functional query parameters (`v`, `t`, `q`, `list`, `index`) while stripping tracking parameters (`utm_*`, `si`, `feature`, `fbclid`, `gclid`), rejects non-HTTP(S) or malformed relative strings safely, and preserves balanced parentheses on URLs like Wikipedia articles.
- **Zero-`innerHTML` / Zero-Inline-Handler DOM Security:** All UI elements render via safe DOM APIs (`createElement` + `textContent` + `addEventListener`), and clickable link rendering permits `http:` and `https:` schemes only (rejecting `javascript:`, `data:`, and `vbscript:`).
- **Batched, Consent-Gated Gemini Search Grounding:** 100% offline-safe by default (`0` background requests). Optional 2-pass Google Search link indexing uses an editable Gemini model selector (default `gemini-2.5-flash`—verify the active Search-grounding model ID in Google AI Studio if a `404` occurs), holds your API key strictly in a RAM-only JS variable sent via the `x-goog-api-key` header (never URL query, never `localStorage`/`sessionStorage`/IndexedDB), requires explicit per-run consent, batches `20` URLs per pass, and preserves completed batches on error or cancellation.
- **Clean Scoped Exports (`.md`, `.txt`, `.json`):** Exports `Include` messages and `Include`-referenced `linkIntelligence` by default, with an explicit opt-in toggle to include `Archive` items while always omitting `Exclude` items.

## Automated Verification (Node.js 20+)
```bash
npm ci
npm run check
npm test
```
