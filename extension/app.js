(function () {
  "use strict";

  const VALID_STATES = ["include", "archive", "exclude"];
  const TRACKING_PARAMS = new Set([
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
    "si", "feature", "ref", "fbclid", "gclid", "igshid", "mc_cid", "mc_eid"
  ]);
  const AI_BATCH_SIZE = 20;
  const URL_TOKEN_REGEX = /https?:\/\/[^\s<>"'`]+/gi;

  let messages = [];
  let bundles = [];
  let rules = [];
  let manualOverrides = new Map();
  let linkIndex = Object.create(null);
  let lastMatchedCanonUrls = [];
  let customLabels = ["Action Item", "Key Insight", "Reference Link", "Follow Up"];
  let parseMeta = { dateOrderUsed: "dmy", ambiguousDates: false, systemCount: 0 };
  let ramOnlyGeminiKey = "";
  let activeScanAbortController = null;
  let nextBundleSeq = 1;

  function clearChildren(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function isSafeHttpUrl(candidate) {
    try {
      const parsed = new URL(String(candidate || "").trim());
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch (_err) {
      return false;
    }
  }

  function createSafeLinkNode(urlText) {
    if (isSafeHttpUrl(urlText)) {
      const a = makeEl("a", "link-url", urlText);
      a.href = new URL(urlText).href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      return a;
    }
    return makeEl("span", "link-url", urlText);
  }

  function countChar(str, target) {
    let c = 0;
    for (let i = 0; i < str.length; i++) {
      if (str[i] === target) c++;
    }
    return c;
  }

  function stripUnbalancedTrailingPunct(raw) {
    let s = String(raw || "").trim();
    while (s.length > 0) {
      const last = s[s.length - 1];
      if (/[.,;:!?]/.test(last)) {
        s = s.slice(0, -1);
        continue;
      }
      if (last === ")" && countChar(s, ")") > countChar(s, "(")) {
        s = s.slice(0, -1);
        continue;
      }
      if (last === "]" && countChar(s, "]") > countChar(s, "[")) {
        s = s.slice(0, -1);
        continue;
      }
      break;
    }
    return s;
  }

  function canonicalizeUrl(rawUrl) {
    if (typeof rawUrl !== "string") return "";
    const cleaned = stripUnbalancedTrailingPunct(rawUrl);
    if (!cleaned) return "";
    let u;
    try {
      u = new URL(cleaned);
    } catch (_err) {
      return "";
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";

    const protocol = u.protocol.toLowerCase();
    let host = u.hostname.toLowerCase();
    if (host === "www.youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      host = "youtube.com";
    }
    const portPart = u.port ? ":" + u.port : "";

    const keptEntries = [];
    u.searchParams.forEach((val, key) => {
      if (!TRACKING_PARAMS.has(key.toLowerCase())) keptEntries.push([key, val]);
    });

    if (host === "youtu.be") {
      const seg = u.pathname.replace(/^\/+/, "").split("/")[0];
      if (seg) {
        const ytParams = new URLSearchParams();
        ytParams.set("v", seg);
        keptEntries.forEach(([k, v]) => {
          if (k.toLowerCase() !== "v") ytParams.append(k, v);
        });
        return "https://youtube.com/watch?" + ytParams.toString();
      }
    }

    if (host === "youtube.com") {
      const shortsMatch = u.pathname.match(/^\/(shorts|embed|live)\/([^/?#]+)/);
      if (shortsMatch && shortsMatch[2]) {
        const ytParams = new URLSearchParams();
        ytParams.set("v", shortsMatch[2]);
        keptEntries.forEach(([k, v]) => {
          if (k.toLowerCase() !== "v") ytParams.append(k, v);
        });
        return "https://youtube.com/watch?" + ytParams.toString();
      }
      if (u.pathname === "/watch") {
        const vEntry = keptEntries.find(([k]) => k === "v");
        if (vEntry && vEntry[1]) {
          const ytParams = new URLSearchParams();
          ytParams.set("v", vEntry[1]);
          keptEntries.forEach(([k, v]) => {
            if (k !== "v") ytParams.append(k, v);
          });
          return "https://youtube.com/watch?" + ytParams.toString();
        }
      }
    }

    let pathname = u.pathname || "/";
    pathname = pathname.length > 1 ? pathname.replace(/\/+$/, "") : "";
    const outParams = new URLSearchParams();
    keptEntries.forEach(([k, v]) => outParams.append(k, v));
    const qs = outParams.toString();
    return protocol + "//" + host + portPart + pathname + (qs ? "?" + qs : "");
  }

  function extractUrlsFromText(txt) {
    const matches = String(txt || "").match(URL_TOKEN_REGEX) || [];
    const results = [];
    for (let i = 0; i < matches.length; i++) {
      const raw = stripUnbalancedTrailingPunct(matches[i]);
      const canon = canonicalizeUrl(raw);
      if (canon) results.push({ raw, canon });
    }
    return results;
  }

  function detectDateOrder(dateStrings, preferredMode) {
    if (preferredMode === "dmy" || preferredMode === "mdy") {
      return { order: preferredMode, ambiguous: false };
    }
    let firstGt12 = 0;
    let secondGt12 = 0;
    let sawNumericPair = false;
    for (let i = 0; i < dateStrings.length; i++) {
      const parts = dateStrings[i].split(/[\/\-\.]/).map(Number);
      if (parts.length >= 3 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
        sawNumericPair = true;
        if (parts[0] > 12) firstGt12++;
        if (parts[1] > 12) secondGt12++;
      }
    }
    if (firstGt12 > 0 && secondGt12 === 0) return { order: "dmy", ambiguous: false };
    if (secondGt12 > 0 && firstGt12 === 0) return { order: "mdy", ambiguous: false };
    return { order: "dmy", ambiguous: sawNumericPair };
  }

  function parseTimestamp(dateStr, timeStr, order) {
    const parts = dateStr.split(/[\/\-\.]/).map(Number);
    let day = parts[0] || 1;
    let month = parts[1] || 1;
    let year = parts[2] || 2026;
    if (order === "mdy") {
      month = parts[0] || 1;
      day = parts[1] || 1;
    }
    if (year < 100) year += 2000;
    const cleanTime = timeStr.replace(/\u202f/g, " ").trim();
    const tParts = cleanTime.replace(/\s*(AM|PM)$/i, "").split(":").map(Number);
    let hr = tParts[0] || 0;
    const min = tParts[1] || 0;
    const sec = tParts[2] || 0;
    if (/PM$/i.test(cleanTime) && hr < 12) hr += 12;
    if (/AM$/i.test(cleanTime) && hr === 12) hr = 0;
    const ms = new Date(year, month - 1, day, hr, min, sec).getTime();
    return Number.isFinite(ms) ? ms : 0;
  }

  function parseRawText() {
    const raw = document.getElementById("rawInput").value.trim();
    if (!raw) return;

    const lines = raw.split(/\r?\n/);
    const iosHeader = /^\[(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f]*[AP]M)?)\]\s*(.*)$/i;
    const androidHeader = /^(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f]*[AP]M)?)\s*-\s*(.*)$/i;

    const rawEntries = [];
    for (let i = 0; i < lines.length; i++) {
      const clean = lines[i].replace(/^[\u200e\u200f]/, "");
      const m = clean.match(iosHeader) || clean.match(androidHeader);
      if (m) {
        const colonIdx = m[3].indexOf(": ");
        if (colonIdx > 0) {
          rawEntries.push({
            date: m[1], time: m[2], role: "user",
            sender: m[3].slice(0, colonIdx).trim(),
            text: m[3].slice(colonIdx + 2)
          });
        } else {
          rawEntries.push({
            date: m[1], time: m[2], role: "system",
            sender: "System Notice",
            text: m[3].trim()
          });
        }
      } else if (rawEntries.length > 0) {
        rawEntries[rawEntries.length - 1].text += "\n" + clean;
      }
    }

    const prefOrder = document.getElementById("dateOrderSelect").value;
    const detected = detectDateOrder(rawEntries.map((e) => e.date), prefOrder);

    manualOverrides.clear();
    let sysCount = 0;
    messages = rawEntries.map((entry, idx) => {
      if (entry.role === "system") sysCount++;
      return {
        id: idx, role: entry.role, date: entry.date, time: entry.time,
        sender: entry.sender, text: entry.text,
        ts: parseTimestamp(entry.date, entry.time, detected.order),
        urls: extractUrlsFromText(entry.text),
        state: entry.role === "system" ? "archive" : "include",
        label: "", note: ""
      };
    });

    parseMeta = { dateOrderUsed: detected.order, ambiguousDates: detected.ambiguous, systemCount: sysCount };
    renderParseBanner();
    rebuildBundles();
    applyRules();
  }

  function renderParseBanner() {
    const banner = document.getElementById("parseBanner");
    const notices = [];
    if (parseMeta.ambiguousDates) {
      notices.push("Ambiguous date tokens (all days <= 12): defaulted to DD/MM/YYYY. Switch 'Date Order' above if this export uses US MM/DD/YYYY.");
    }
    if (parseMeta.systemCount > 0) {
      notices.push("Isolated " + parseMeta.systemCount + " WhatsApp system notice(s) with role='system' (defaulted to Archive so they never glue onto user messages and are counted explicitly in Include + Archive + Exclude = Total).");
    }
    banner.textContent = notices.join(" • ");
    banner.style.display = notices.length ? "block" : "none";
  }

  function reparseTimestampsAndRebundle() {
    if (!messages.length) return;
    const prefOrder = document.getElementById("dateOrderSelect").value;
    const detected = detectDateOrder(messages.map((m) => m.date), prefOrder);
    parseMeta.dateOrderUsed = detected.order;
    parseMeta.ambiguousDates = detected.ambiguous;
    messages.forEach((m) => { m.ts = parseTimestamp(m.date, m.time, detected.order); });
    renderParseBanner();
    rebuildBundles();
    applyRules();
  }

  function rebuildBundles() {
    const gapMs = Number(document.getElementById("gapSelect").value) * 60 * 1000;
    const maxLen = Number(document.getElementById("maxBundleSelect").value);
    bundles = [];
    nextBundleSeq = 1;
    let current = [];
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      if (!current.length) {
        current.push(msg.id);
      } else {
        const prev = messages[current[current.length - 1]];
        if ((msg.ts - prev.ts > gapMs) || current.length >= maxLen) {
          bundles.push({ id: nextBundleSeq++, msgIds: current });
          current = [msg.id];
        } else {
          current.push(msg.id);
        }
      }
    }
    if (current.length) bundles.push({ id: nextBundleSeq++, msgIds: current });
  }

  function findBundleById(bundleId) {
    return bundles.find((b) => b.id === bundleId) || null;
  }

  function mergeBundleDown(bundleId) {
    const idx = bundles.findIndex((b) => b.id === bundleId);
    if (idx < 0 || idx >= bundles.length - 1) return;
    bundles[idx].msgIds.push(...bundles[idx + 1].msgIds);
    bundles.splice(idx + 1, 1);
    if (rules.some((r) => r.ctx === "bundle")) applyRules();
    else renderBundles();
  }

  function expandContext(msgIndex, ctxMode, targetSet) {
    if (ctxMode === "bundle") {
      const msgId = messages[msgIndex].id;
      const b = bundles.find((item) => item.msgIds.includes(msgId));
      if (b) b.msgIds.forEach((id) => targetSet.add(id));
    } else {
      const win = Number(ctxMode) || 0;
      for (let i = Math.max(0, msgIndex - win); i <= Math.min(messages.length - 1, msgIndex + win); i++) {
        targetSet.add(messages[i].id);
      }
    }
  }

  function applyRules() {
    const hasPositiveInclude = rules.some((r) => r.type === "include");
    for (let i = 0; i < messages.length; i++) {
      messages[i].state = messages[i].role === "system" ? "archive" : (hasPositiveInclude ? "exclude" : "include");
    }
    for (let rIdx = 0; rIdx < rules.length; rIdx++) {
      const rule = rules[rIdx];
      const matchedIds = new Set();
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        let hit = false;
        if (rule.kind === "keyword") {
          const q = rule.val.toLowerCase();
          hit = m.text.toLowerCase().includes(q) || m.sender.toLowerCase().includes(q);
        } else if (rule.kind === "link") {
          hit = m.urls.some((u) => u.canon === rule.val);
        } else if (rule.kind === "linkBatch") {
          hit = m.urls.some((u) => rule.urls.includes(u.canon));
        } else if (rule.kind === "topic") {
          const q = rule.val.toLowerCase();
          const textHit = m.text.toLowerCase().includes(q);
          const linkHit = m.urls.some((u) => {
            const info = linkIndex[u.canon];
            return Boolean(info && ((info.title || "") + " " + (info.community || "") + " " + (info.summary || "")).toLowerCase().includes(q));
          });
          hit = textHit || linkHit;
        }
        if (hit) expandContext(i, rule.ctx, matchedIds);
      }
      matchedIds.forEach((id) => { messages[id].state = rule.type; });
    }
    manualOverrides.forEach((overrideState, msgId) => {
      if (messages[msgId] && VALID_STATES.includes(overrideState)) messages[msgId].state = overrideState;
    });
    renderRules();
    renderBundles();
    if (document.getElementById("stage2").classList.contains("active")) renderReview();
    if (document.getElementById("stage3").classList.contains("active")) renderExport();
  }

  function setMsgState(msgId, newState) {
    if (!messages[msgId] || !VALID_STATES.includes(newState)) return;
    manualOverrides.set(msgId, newState);
    messages[msgId].state = newState;
    renderBundles();
  }

  function cycleMsgState(msgId) {
    const cur = messages[msgId] ? messages[msgId].state : "include";
    setMsgState(msgId, cur === "include" ? "archive" : (cur === "archive" ? "exclude" : "include"));
  }

  function setBundleState(bundleId, newState) {
    const b = findBundleById(bundleId);
    if (!b || !VALID_STATES.includes(newState)) return;
    b.msgIds.forEach((id) => {
      manualOverrides.set(id, newState);
      messages[id].state = newState;
    });
    renderBundles();
  }

  function invertSelection() {
    messages.forEach((m) => {
      if (m.state === "include") {
        m.state = "exclude";
        manualOverrides.set(m.id, "exclude");
      } else if (m.state === "exclude") {
        m.state = "include";
        manualOverrides.set(m.id, "include");
      }
    });
    renderBundles();
  }

  function resetManualOverrides() {
    manualOverrides.clear();
    applyRules();
  }

  function computeStateCounts() {
    let inc = 0; let arc = 0; let exc = 0;
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].state === "include") inc++;
      else if (messages[i].state === "archive") arc++;
      else exc++;
    }
    return { include: inc, archive: arc, exclude: exc, total: messages.length };
  }

  function addKeywordRule(type) {
    const input = document.getElementById("kwInput");
    const kw = input.value.trim();
    if (!kw) return;
    rules.push({ kind: "keyword", type, val: kw, ctx: document.getElementById("ctxSelect").value });
    input.value = "";
    applyRules();
  }

  function addTopicRule(type) {
    const input = document.getElementById("topicInput");
    const topic = input.value.trim();
    if (!topic) return;
    rules.push({ kind: "topic", type, val: topic, ctx: document.getElementById("ctxSelect").value });
    input.value = "";
    applyRules();
  }

  function addSingleLinkRule(type, canonUrl) {
    rules.push({ kind: "link", type, val: canonUrl, ctx: document.getElementById("ctxSelect").value });
    applyRules();
  }

  function extractAndMatchLinks() {
    const extracted = extractUrlsFromText(document.getElementById("linkParaInput").value);
    const uniqueMap = new Map();
    extracted.forEach((u) => { if (!uniqueMap.has(u.canon)) uniqueMap.set(u.canon, u.raw); });
    const exportCanonSet = new Set();
    messages.forEach((m) => m.urls.forEach((u) => exportCanonSet.add(u.canon)));

    const matched = []; const unmatched = [];
    uniqueMap.forEach((raw, canon) => {
      if (exportCanonSet.has(canon)) matched.push({ raw, canon });
      else unmatched.push({ raw, canon });
    });

    lastMatchedCanonUrls = matched.map((x) => x.canon);
    document.getElementById("linkMatchResults").style.display = "grid";
    document.getElementById("matchedCount").textContent = String(matched.length);
    document.getElementById("unmatchedCount").textContent = String(unmatched.length);

    const matchedEl = document.getElementById("matchedLinksList");
    const unmatchedEl = document.getElementById("unmatchedLinksList");
    clearChildren(matchedEl);
    clearChildren(unmatchedEl);

    if (!matched.length) {
      matchedEl.appendChild(makeEl("span", "", "None matched"));
    } else {
      matched.forEach((item) => {
        const row = makeEl("div", "link-item");
        row.appendChild(createSafeLinkNode(item.canon));
        const actions = makeEl("div", "row");
        actions.style.marginTop = "0.35rem";
        [["include", "+ Include", "btn-include"], ["archive", "~ Archive", "btn-archive"], ["exclude", "− Exclude", "btn-exclude"]].forEach(([st, lbl, cls]) => {
          const b = makeEl("button", "btn " + cls + " btn-sm", lbl);
          b.type = "button";
          b.addEventListener("click", () => addSingleLinkRule(st, item.canon));
          actions.appendChild(b);
        });
        row.appendChild(actions);
        matchedEl.appendChild(row);
      });
    }

    if (!unmatched.length) {
      unmatchedEl.appendChild(makeEl("span", "", "None"));
    } else {
      unmatched.forEach((item) => {
        const row = makeEl("div", "link-item");
        row.appendChild(createSafeLinkNode(item.canon));
        unmatchedEl.appendChild(row);
      });
    }
  }

  function applyLinkBatch(type) {
    if (!lastMatchedCanonUrls.length) extractAndMatchLinks();
    if (!lastMatchedCanonUrls.length) return;
    rules.push({
      kind: "linkBatch", type,
      val: lastMatchedCanonUrls.length + " extracted links",
      urls: lastMatchedCanonUrls.slice(),
      ctx: document.getElementById("ctxSelect").value
    });
    applyRules();
  }

  function renderRules() {
    const listEl = document.getElementById("rulesList");
    clearChildren(listEl);
    rules.forEach((r, idx) => {
      const cls = r.type === "include" ? "inc" : (r.type === "archive" ? "arc" : "exc");
      const pill = makeEl("span", "pill " + cls);
      pill.appendChild(makeEl("span", "", "[" + r.kind.toUpperCase() + "] " + r.type.toUpperCase() + ': "' + r.val + '" (' + (r.ctx === "bundle" ? "Bundle" : ("±" + r.ctx)) + ")"));
      const delBtn = makeEl("button", "", "×");
      delBtn.type = "button";
      delBtn.addEventListener("click", () => { rules.splice(idx, 1); applyRules(); });
      pill.appendChild(delBtn);
      listEl.appendChild(pill);
    });
  }

  function parseBalancedJsonArray(text) {
    const src = String(text || "");
    const BS = String.fromCharCode(92);
    for (let start = 0; start < src.length; start++) {
      if (src[start] !== "[") continue;
      let depth = 0; let inStr = false; let esc = false;
      for (let i = start; i < src.length; i++) {
        const ch = src[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === BS) esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === "[") depth++;
        else if (ch === "]") {
          depth--;
          if (depth === 0) {
            try {
              const parsed = JSON.parse(src.slice(start, i + 1));
              if (Array.isArray(parsed)) return parsed;
            } catch (_err) {
              break;
            }
          }
        }
      }
    }
    return [];
  }

  async function callGeminiGrounded(apiKey, modelId, promptText, signal) {
    const cleanModel = String(modelId || "").trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(cleanModel)) {
      throw new Error("Invalid Gemini model ID format. Check the editable model box.");
    }
    const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(cleanModel) + ":generateContent";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: promptText }] }], tools: [{ googleSearch: {} }] }),
      signal
    });
    if (!res.ok) {
      if (res.status === 404) throw new Error("Gemini API returned HTTP 404 for model '" + cleanModel + "'. Verify the active Search-grounding model ID in Google AI Studio.");
      if (res.status === 401 || res.status === 403) throw new Error("Gemini API rejected the key (HTTP " + res.status + "). Check permissions in Google AI Studio.");
      if (res.status === 429) throw new Error("Gemini API rate limit reached (HTTP 429). Earlier completed batches were preserved.");
      throw new Error("Gemini API request failed with HTTP " + res.status + ".");
    }
    const data = await res.json();
    const parts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    return parts.map((p) => p.text || "").join("");
  }

  async function runAiLinkIntelligence() {
    const keyInput = document.getElementById("geminiApiKey");
    const typedKey = keyInput.value.trim();
    if (typedKey) {
      ramOnlyGeminiKey = typedKey;
      keyInput.value = "";
    }
    const consentEl = document.getElementById("aiConsentCheck");
    const statusEl = document.getElementById("aiStatus");

    if (!ramOnlyGeminiKey) {
      statusEl.textContent = "Action needed: Paste your Gemini API key (stored in RAM-only memory for this tab) before running.";
      return;
    }
    if (!consentEl.checked) {
      statusEl.textContent = "Consent required: Check the single-run consent box above before sending URLs/snippets to the Gemini API.";
      return;
    }

    const modelId = document.getElementById("geminiModelInput").value.trim() || "gemini-2.5-flash";
    const uniqueUrls = new Map();
    messages.forEach((m) => {
      if (m.role === "system") return;
      m.urls.forEach((u) => {
        if (!uniqueUrls.has(u.canon)) {
          uniqueUrls.set(u.canon, { canon: u.canon, context: (m.sender + ": " + m.text).slice(0, 180) });
        }
      });
    });

    const allItems = Array.from(uniqueUrls.values());
    if (!allItems.length) {
      statusEl.textContent = "No URLs found in the loaded export.";
      return;
    }

    const scanBtn = document.getElementById("aiScanBtn");
    const cancelBtn = document.getElementById("aiCancelBtn");
    scanBtn.disabled = true;
    cancelBtn.disabled = false;
    consentEl.checked = false;
    activeScanAbortController = new AbortController();
    const signal = activeScanAbortController.signal;

    const totalBatches = Math.ceil(allItems.length / AI_BATCH_SIZE);
    let completedBatches = 0;

    try {
      for (let b = 0; b < totalBatches; b++) {
        const batch = allItems.slice(b * AI_BATCH_SIZE, (b + 1) * AI_BATCH_SIZE);
        statusEl.textContent = "Pass 1 (Batch " + (b + 1) + "/" + totalBatches + "): Grounding " + batch.length + " URLs via " + modelId + "...";
        const p1Raw = await callGeminiGrounded(
          ramOnlyGeminiKey, modelId,
          'Use Google Search to identify each URL below. Return ONLY a valid JSON array of objects with keys: "canon", "status" ("indexed" or "unindexed"), "title", "community", and "summary".\n\nLinks:\n' + JSON.stringify(batch),
          signal
        );
        parseBalancedJsonArray(p1Raw).forEach((item) => {
          if (item && typeof item.canon === "string") {
            const k = canonicalizeUrl(item.canon) || item.canon;
            linkIndex[k] = { canon: k, status: item.status === "indexed" ? "indexed" : "unindexed", title: String(item.title || k), community: String(item.community || "General"), summary: String(item.summary || "") };
          }
        });

        const unresolved = batch.filter((x) => !linkIndex[x.canon] || linkIndex[x.canon].status !== "indexed");
        if (unresolved.length > 0) {
          statusEl.textContent = "Pass 2 (Batch " + (b + 1) + "/" + totalBatches + "): Fallback search on " + unresolved.length + " unresolved URLs...";
          const p2Raw = await callGeminiGrounded(
            ramOnlyGeminiKey, modelId,
            'Perform a fallback search using domain, slug, or video ID clues for these unresolved URLs. Return ONLY a valid JSON array with keys: "canon", "status" ("indexed" or "unindexed"), "title", "community", "summary".\n\nUnresolved:\n' + JSON.stringify(unresolved),
            signal
          );
          parseBalancedJsonArray(p2Raw).forEach((item) => {
            if (item && typeof item.canon === "string") {
              const k = canonicalizeUrl(item.canon) || item.canon;
              linkIndex[k] = { canon: k, status: item.status === "indexed" ? "indexed" : "unindexed", title: String(item.title || k), community: String(item.community || "General"), summary: String(item.summary || "") };
            }
          });
        }

        batch.forEach((x) => {
          if (!linkIndex[x.canon]) {
            linkIndex[x.canon] = { canon: x.canon, status: "unindexed", title: "Unindexed / Private Link", community: "Private / Unverified", summary: "Inferred from chat context: " + x.context };
          }
        });

        completedBatches++;
        renderAiResults();
      }
      statusEl.textContent = "Completed 2-pass Google Search indexing across " + allItems.length + " unique URLs (" + completedBatches + "/" + totalBatches + " batches).";
      if (rules.some((r) => r.kind === "topic")) applyRules();
    } catch (err) {
      if (err && err.name === "AbortError") {
        statusEl.textContent = "Scan cancelled by user. Preserved " + completedBatches + "/" + totalBatches + " completed batch(es).";
      } else {
        statusEl.textContent = "Stopped after " + completedBatches + "/" + totalBatches + " batch(es): " + (err && err.message ? String(err.message) : "API error.");
      }
      renderAiResults();
    } finally {
      activeScanAbortController = null;
      scanBtn.disabled = false;
      cancelBtn.disabled = true;
    }
  }

  function renderAiResults() {
    const entries = Object.values(linkIndex);
    if (!entries.length) return;
    const indexed = entries.filter((e) => e.status === "indexed");
    const priv = entries.filter((e) => e.status !== "indexed");
    document.getElementById("aiResultsGrid").style.display = "grid";
    document.getElementById("indexedCount").textContent = String(indexed.length);
    document.getElementById("privateCount").textContent = String(priv.length);

    const idxEl = document.getElementById("indexedLinksList");
    const privEl = document.getElementById("privateLinksList");
    clearChildren(idxEl);
    clearChildren(privEl);

    const fillList = (target, arr, isPriv) => {
      if (!arr.length) { target.appendChild(makeEl("span", "", "None")); return; }
      arr.forEach((e) => {
        const row = makeEl("div", "link-item");
        row.appendChild(makeEl("span", isPriv ? "badge-tag badge-priv" : "badge-tag", isPriv ? "Unindexed / Private" : (e.community || "General")));
        row.appendChild(makeEl("strong", "", e.title || e.canon));
        const urlWrap = makeEl("div", "");
        urlWrap.appendChild(createSafeLinkNode(e.canon));
        row.appendChild(urlWrap);
        const sum = makeEl("div", "", e.summary || "");
        sum.style.color = "var(--muted)";
        sum.style.marginTop = "0.25rem";
        row.appendChild(sum);
        target.appendChild(row);
      });
    };
    fillList(idxEl, indexed, false);
    fillList(privEl, priv, true);
  }

  function renderBundles() {
    const counts = computeStateCounts();
    document.getElementById("sieveStats").textContent =
      "Parsed " + counts.total + " messages into " + bundles.length + " conversational sections • " +
      "Include: " + counts.include + " | Archive: " + counts.archive + " | Exclude: " + counts.exclude +
      " (Sum = " + (counts.include + counts.archive + counts.exclude) + " / " + counts.total +
      (parseMeta.systemCount ? ", including " + parseMeta.systemCount + " system notice(s)" : "") + ").";

    const container = document.getElementById("bundlesContainer");
    clearChildren(container);

    bundles.forEach((b, displayIdx) => {
      const first = messages[b.msgIds[0]];
      const last = messages[b.msgIds[b.msgIds.length - 1]];
      const bundleEl = makeEl("div", "bundle");
      const head = makeEl("div", "bundle-head");
      head.appendChild(makeEl("span", "bundle-title", "Section #" + (displayIdx + 1) + " (" + b.msgIds.length + " msgs • " + first.date + " " + first.time + " -> " + last.time + ")"));

      const controls = makeEl("div", "row");
      controls.style.margin = "0";
      [["include", "Include Section", "btn-include"], ["archive", "Archive Section", "btn-archive"], ["exclude", "Exclude Section", "btn-exclude"]].forEach(([st, lbl, cls]) => {
        const btn = makeEl("button", "btn " + cls + " btn-sm", lbl);
        btn.type = "button";
        btn.addEventListener("click", () => setBundleState(b.id, st));
        controls.appendChild(btn);
      });
      if (displayIdx < bundles.length - 1) {
        const btnMerge = makeEl("button", "btn btn-secondary btn-sm", "Merge ↓");
        btnMerge.type = "button";
        btnMerge.addEventListener("click", () => mergeBundleDown(b.id));
        controls.appendChild(btnMerge);
      }
      head.appendChild(controls);
      bundleEl.appendChild(head);

      b.msgIds.forEach((id) => {
        const m = messages[id];
        const msgRow = makeEl("div", "msg state-" + m.state);
        const meta = makeEl("div", "msg-meta");
        const whoWrap = makeEl("div", "");
        if (m.role === "system") whoWrap.appendChild(makeEl("span", "badge-tag badge-sys", "SYSTEM"));
        whoWrap.appendChild(makeEl("strong", "", m.sender + " • " + m.date + " " + m.time));
        meta.appendChild(whoWrap);

        const stateBar = makeEl("div", "row");
        stateBar.style.margin = "0";
        [["include", "Include", "btn-include"], ["archive", "Archive", "btn-archive"], ["exclude", "Exclude", "btn-exclude"]].forEach(([stKey, stLabel, stCls]) => {
          const bState = makeEl("button", "btn " + stCls + " btn-sm" + (m.state === stKey ? " active-state" : ""), stLabel);
          bState.type = "button";
          bState.addEventListener("click", (ev) => { ev.stopPropagation(); setMsgState(m.id, stKey); });
          stateBar.appendChild(bState);
        });
        meta.appendChild(stateBar);
        msgRow.appendChild(meta);

        const textDiv = makeEl("div", "msg-text", m.text);
        textDiv.style.cursor = "pointer";
        textDiv.addEventListener("click", () => cycleMsgState(m.id));
        msgRow.appendChild(textDiv);
        bundleEl.appendChild(msgRow);
      });
      container.appendChild(bundleEl);
    });
  }

  function addCustomLabel() {
    const input = document.getElementById("newLabelInput");
    const val = input.value.trim();
    if (val && !customLabels.includes(val)) {
      customLabels.push(val);
      input.value = "";
      renderReview();
    }
  }

  function setMsgLabel(msgId, label) {
    if (!messages[msgId]) return;
    messages[msgId].label = messages[msgId].label === label ? "" : label;
    renderReview();
  }

  function setBundleLabel(bundleId, label) {
    const b = findBundleById(bundleId);
    if (!b) return;
    b.msgIds.forEach((id) => {
      if (messages[id] && messages[id].state === "include") messages[id].label = label;
    });
    renderReview();
  }

  function renderReview() {
    const labelsEl = document.getElementById("labelsDisplay");
    clearChildren(labelsEl);
    customLabels.forEach((l) => labelsEl.appendChild(makeEl("span", "pill inc", l)));
    labelsEl.appendChild(makeEl("span", "pill arc", "No Comment (Built-in)"));

    const container = document.getElementById("reviewContainer");
    clearChildren(container);
    const activeBundles = bundles.filter((b) => b.msgIds.some((id) => messages[id].state === "include"));
    if (!activeBundles.length) {
      const card = makeEl("div", "card");
      card.appendChild(makeEl("p", "", "No messages are currently in the Include state. Go to Stage 1 to include sections, keywords, or links."));
      container.appendChild(card);
      return;
    }

    activeBundles.forEach((b, idx) => {
      const incIds = b.msgIds.filter((id) => messages[id].state === "include");
      const bundleEl = makeEl("div", "bundle");
      const head = makeEl("div", "bundle-head");
      head.appendChild(makeEl("span", "bundle-title", "Curated Section #" + (idx + 1) + " (" + incIds.length + " included)"));

      const tagRow = makeEl("div", "row");
      tagRow.style.margin = "0";
      customLabels.concat(["No Comment"]).forEach((l) => {
        const btn = makeEl("button", "btn btn-secondary btn-sm", "Tag All: " + l);
        btn.type = "button";
        btn.addEventListener("click", () => setBundleLabel(b.id, l));
        tagRow.appendChild(btn);
      });
      head.appendChild(tagRow);
      bundleEl.appendChild(head);

      incIds.forEach((id) => {
        const m = messages[id];
        const msgEl = makeEl("div", "msg state-include");
        const meta = makeEl("div", "msg-meta");
        meta.appendChild(makeEl("strong", "", m.sender + " • " + m.date + " " + m.time));
        msgEl.appendChild(meta);
        msgEl.appendChild(makeEl("div", "msg-text", m.text));

        const chipBar = makeEl("div", "tag-bar");
        customLabels.forEach((l) => {
          const chip = makeEl("button", "chip" + (m.label === l ? " selected" : ""), l);
          chip.type = "button";
          chip.addEventListener("click", () => setMsgLabel(m.id, l));
          chipBar.appendChild(chip);
        });
        const ncChip = makeEl("button", "chip nocomment" + (m.label === "No Comment" ? " selected" : ""), "No Comment");
        ncChip.type = "button";
        ncChip.addEventListener("click", () => setMsgLabel(m.id, "No Comment"));
        chipBar.appendChild(ncChip);
        msgEl.appendChild(chipBar);

        const noteInput = document.createElement("input");
        noteInput.type = "text";
        noteInput.placeholder = "Optional note or commentary...";
        noteInput.value = m.note || "";
        noteInput.addEventListener("input", () => { m.note = noteInput.value; });
        msgEl.appendChild(noteInput);
        bundleEl.appendChild(msgEl);
      });
      container.appendChild(bundleEl);
    });
  }

  function renderExport() {
    const fmt = document.getElementById("exportFormat").value;
    const includeArchive = document.getElementById("includeArchiveExportCheck").checked;
    const includedSections = bundles
      .map((b, i) => ({ section: i + 1, items: b.msgIds.map((id) => messages[id]).filter((m) => m.state === "include") }))
      .filter((g) => g.items.length > 0);
    const archivedMessages = includeArchive ? messages.filter((m) => m.state === "archive") : [];

    const allowedCanonUrls = new Set();
    messages.forEach((m) => {
      if (m.state === "include" || (includeArchive && m.state === "archive")) {
        m.urls.forEach((u) => allowedCanonUrls.add(u.canon));
      }
    });
    const exportedLinks = Object.values(linkIndex).filter((entry) => allowedCanonUrls.has(entry.canon));
    const counts = computeStateCounts();
    let out = "";

    if (fmt === "json") {
      const payload = {
        schema: "chatcurate.export/2.1",
        counts,
        sections: includedSections.map((g) => ({
          section: g.section,
          messages: g.items.map((m) => ({ role: m.role, timestamp: m.date + " " + m.time, sender: m.sender, text: m.text, state: m.state, label: m.label || null, note: m.note || null }))
        })),
        linkIntelligence: exportedLinks
      };
      if (includeArchive) {
        payload.archivedMessages = archivedMessages.map((m) => ({ role: m.role, timestamp: m.date + " " + m.time, sender: m.sender, text: m.text, state: m.state, label: m.label || null, note: m.note || null }));
      }
      out = JSON.stringify(payload, null, 2);
    } else if (fmt === "md") {
      const parts = ["# Curated WhatsApp Export (v2.1)"];
      includedSections.forEach((g) => {
        const body = g.items.map((m) => {
          const tag = m.label && m.label !== "No Comment" ? " **[" + m.label + "]**" : "";
          const note = m.note ? "\n  > *Note:* " + m.note : "";
          return "- **" + m.sender + "** (" + m.date + " " + m.time + ")" + tag + ": " + m.text + note;
        }).join("\n");
        parts.push("## Section " + g.section + "\n\n" + body);
      });
      if (includeArchive && archivedMessages.length > 0) {
        parts.push("## Archived Appendix\n\n" + archivedMessages.map((m) => "- *[" + m.role.toUpperCase() + " • Archived]* **" + m.sender + "** (" + m.date + " " + m.time + "): " + m.text).join("\n"));
      }
      out = parts.join("\n\n---\n\n");
    } else {
      const parts = includedSections.map((g) => {
        const body = g.items.map((m) => {
          const tag = m.label && m.label !== "No Comment" ? " [" + m.label + "]" : "";
          const note = m.note ? "\n  Note: " + m.note : "";
          return "[" + m.date + " " + m.time + "] " + m.sender + tag + ": " + m.text + note;
        }).join("\n");
        return "=== Section " + g.section + " ===\n" + body;
      });
      if (includeArchive && archivedMessages.length > 0) {
        parts.push("=== Archived Appendix ===\n" + archivedMessages.map((m) => "[" + m.date + " " + m.time + "] (" + m.role + "/archived) " + m.sender + ": " + m.text).join("\n"));
      }
      out = parts.join("\n\n");
    }
    document.getElementById("exportPreview").textContent = out;
  }

  function downloadExport() {
    const fmt = document.getElementById("exportFormat").value;
    const blob = new Blob([document.getElementById("exportPreview").textContent], { type: "text/plain;charset=utf-8" });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = "chatcurate-v2.1-export." + fmt;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(objUrl), 0);
  }

  function loadSample() {
    document.getElementById("rawInput").value = [
      "[12/05/26, 09:13:55] Messages and calls are end-to-end encrypted. Only people in this chat can read, listen to, or share them.",
      "[12/05/26, 09:14:02] Aarav: Check this Bing wallpaper dump https://www.bing.com/spotlight?utm_source=edge",
      "[12/05/26, 09:15:10] Meera: Skip Bing, watch this calisthenics front lever progression https://youtu.be/dQw4w9WgXcQ?si=abc123xyz&t=42",
      "[12/05/26, 09:16:45] Aarav: Reference wiki https://en.wikipedia.org/wiki/Calisthenics_(exercise) and private draft https://docs.google.com/document/d/1A2B3C4D5E_private_notes/edit",
      "[12/05/26, 14:40:12] Kabir: Pushing the hackathon repo update https://github.com/Mr2007Virk/ChatCurate"
    ].join("\n");
    parseRawText();
  }

  function wireEvents() {
    document.querySelectorAll("#mainTabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
        document.querySelectorAll("#mainTabs .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.getElementById(btn.dataset.tab).classList.add("active");
        if (btn.dataset.tab === "stage2") renderReview();
        if (btn.dataset.tab === "stage3") renderExport();
      });
    });
    document.querySelectorAll("#sieveSubTabs .subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".subpanel").forEach((p) => p.classList.remove("active"));
        document.querySelectorAll("#sieveSubTabs .subtab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.getElementById(btn.dataset.subtab).classList.add("active");
      });
    });
    document.getElementById("fileInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => { document.getElementById("rawInput").value = String(ev.target.result || ""); parseRawText(); };
      reader.readAsText(file);
    });
    document.getElementById("btnLoadSample").addEventListener("click", loadSample);
    document.getElementById("btnClearOverrides").addEventListener("click", resetManualOverrides);
    document.getElementById("btnParse").addEventListener("click", parseRawText);
    document.getElementById("dateOrderSelect").addEventListener("change", reparseTimestampsAndRebundle);
    document.getElementById("gapSelect").addEventListener("change", () => { if (messages.length) { rebuildBundles(); applyRules(); } });
    document.getElementById("maxBundleSelect").addEventListener("change", () => { if (messages.length) { rebuildBundles(); applyRules(); } });
    document.getElementById("ctxSelect").addEventListener("change", () => { if (rules.length) applyRules(); });
    document.getElementById("btnKwInclude").addEventListener("click", () => addKeywordRule("include"));
    document.getElementById("btnKwArchive").addEventListener("click", () => addKeywordRule("archive"));
    document.getElementById("btnKwExclude").addEventListener("click", () => addKeywordRule("exclude"));
    document.getElementById("btnExtractLinks").addEventListener("click", extractAndMatchLinks);
    document.getElementById("btnBatchInclude").addEventListener("click", () => applyLinkBatch("include"));
    document.getElementById("btnBatchArchive").addEventListener("click", () => applyLinkBatch("archive"));
    document.getElementById("btnBatchExclude").addEventListener("click", () => applyLinkBatch("exclude"));
    document.getElementById("btnInvertSelection").addEventListener("click", invertSelection);
    document.getElementById("aiScanBtn").addEventListener("click", runAiLinkIntelligence);
    document.getElementById("aiCancelBtn").addEventListener("click", () => { if (activeScanAbortController) activeScanAbortController.abort(); });
    document.getElementById("btnTopicInclude").addEventListener("click", () => addTopicRule("include"));
    document.getElementById("btnTopicArchive").addEventListener("click", () => addTopicRule("archive"));
    document.getElementById("btnTopicExclude").addEventListener("click", () => addTopicRule("exclude"));
    document.getElementById("btnAddLabel").addEventListener("click", addCustomLabel);
    document.getElementById("exportFormat").addEventListener("change", renderExport);
    document.getElementById("includeArchiveExportCheck").addEventListener("change", renderExport);
    document.getElementById("btnCopyExport").addEventListener("click", () => {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(document.getElementById("exportPreview").textContent);
    });
    document.getElementById("btnDownloadExport").addEventListener("click", downloadExport);
  }

  wireEvents();

  const api = {
    canonicalizeUrl, extractUrlsFromText, detectDateOrder, parseTimestamp, parseBalancedJsonArray,
    isSafeHttpUrl, parseRawText, rebuildBundles, mergeBundleDown, applyRules, setMsgState,
    setBundleState, invertSelection, resetManualOverrides, computeStateCounts, addCustomLabel,
    setMsgLabel, setBundleLabel, runAiLinkIntelligence, renderExport,
    _getState: () => ({ messages, bundles, rules, linkIndex, parseMeta })
  };
  window.ChatCurate = api;
  globalThis.ChatCurate = api;
})();

  // Progressive Web App offline shell registration (GitHub Pages / HTTPS only; skipped in file://, JSDOM, and MV3 extension)
  if (typeof navigator !== "undefined" && navigator.serviceWorker && typeof window !== "undefined" && window.location && (window.location.protocol === "https:" || window.location.hostname === "localhost") && window.location.hostname !== "chatcurate.local") {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
