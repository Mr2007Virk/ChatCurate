const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const HTML_SRC = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const JS_SRC = HTML_SRC.split("<script>")[1].split("</script>")[0];

function bootStudio() {
  const fetchCalls = [];
  const dom = new JSDOM(HTML_SRC, { url: "https://chatcurate.local/", runScripts: "dangerously" });
  dom.window.fetch = async (url, opts) => {
    fetchCalls.push({ url: String(url), opts });
    throw new Error("UNEXPECTED_NETWORK_CALL");
  };
  const CC = dom.window.ChatCurate || dom.window.eval("ChatCurate");
  return { dom, win: dom.window, doc: dom.window.document, CC, fetchCalls };
}

test("CC-02 & Static Guard: zero innerHTML, inline on*=, storage persistence, ?key= query, or sequence operators", () => {
  assert.equal(/\.innerHTML\b|\.outerHTML\b|\beval\s*\(|localStorage|sessionStorage|indexedDB|\?key=/.test(HTML_SRC), false);
  const markupOnly = HTML_SRC.slice(0, HTML_SRC.indexOf("<script>"));
  assert.equal(/\bon[a-z]+\s*=/i.test(markupOnly), false);
  const { scanTopLevelSequenceCommas } = require("../scripts/check.js");
  assert.deepEqual(scanTopLevelSequenceCommas(JS_SRC), []);
  assert.equal(scanTopLevelSequenceCommas("function bug(p){ if (p === 'a', 'b') return 'x', 'y'; }").length, 2);

  const { doc, CC, fetchCalls } = bootStudio();
  assert.equal(fetchCalls.length, 0);
  doc.getElementById("btnLoadSample").click();
  doc.getElementById("newLabelInput").value = "Don't Skip ', alert(1), '";
  doc.getElementById("btnAddLabel").click();
  assert.equal(CC.isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(CC.isSafeHttpUrl("data:text/html,alert(1)"), false);
  assert.equal(CC.isSafeHttpUrl("vbscript:msgbox(1)"), false);
  assert.equal(CC.isSafeHttpUrl("https://youtube.com/watch?v=dQw4w9WgXcQ"), true);
});

test("CC-03 & Tri-State Invariants: mergeBundleDown + Stage 2 Tag All never crashes; include+archive+exclude===total; invert involution", () => {
  const { doc, CC } = bootStudio();
  doc.getElementById("rawInput").value = [
    "[12/05/26, 08:00:00] Messages and calls are end-to-end encrypted.",
    "[12/05/26, 08:05:00] A: Section 1 msg",
    "[12/05/26, 12:00:00] B: Section 2 msg",
    "[12/05/26, 18:00:00] C: Section 3 msg"
  ].join("\n");
  CC.parseRawText();

  let st = CC._getState();
  assert.equal(st.bundles.length, 3);
  const c0 = CC.computeStateCounts();
  assert.equal(c0.include + c0.archive + c0.exclude, c0.total);
  assert.equal(c0.archive, 1);

  CC.mergeBundleDown(st.bundles[0].id);
  st = CC._getState();
  assert.equal(st.bundles.length, 2);
  assert.doesNotThrow(() => CC.setBundleLabel(st.bundles[1].id, "Key Insight"));
  assert.equal(st.messages[3].label, "Key Insight");

  const before = st.messages.map((m) => m.state);
  CC.invertSelection();
  assert.equal(st.messages[0].state, "archive");
  CC.invertSelection();
  assert.deepEqual(st.messages.map((m) => m.state), before);
});

test("CC-04: 20,000-iteration canonicalizeUrl idempotency, case-preservation, functional params & balanced parens", () => {
  const { CC } = bootStudio();
  assert.equal(CC.canonicalizeUrl("https://youtu.be/dQw4w9WgXcQ?si=abc&t=42"), "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42");
  assert.equal(CC.canonicalizeUrl("https://www.youtube.com/shorts/AbCdEfGh_99?feature=share"), "https://youtube.com/watch?v=AbCdEfGh_99");
  assert.equal(CC.canonicalizeUrl("https://www.youtube.com/watch?v=Vid1&list=PL_CaseList&index=3&utm_source=wa"), "https://youtube.com/watch?v=Vid1&list=PL_CaseList&index=3");
  assert.equal(CC.canonicalizeUrl("https://docs.google.com/document/d/1A2B3C4D5E_private_notes/edit/"), "https://docs.google.com/document/d/1A2B3C4D5E_private_notes/edit");
  assert.equal(CC.canonicalizeUrl("https://en.wikipedia.org/wiki/Calisthenics_(exercise))."), "https://en.wikipedia.org/wiki/Calisthenics_(exercise)");
  assert.equal(CC.canonicalizeUrl("/relative/only"), "");
  assert.equal(CC.canonicalizeUrl("javascript:alert(1)"), "");

  const samples = [
    "HTTPS://WWW.YouTube.COM/watch?v=AbC_123&t=10s&utm_campaign=x).",
    "https://en.wikipedia.org/wiki/Planche_(exercise)]",
    "https://github.com/Mr2007Virk/ChatCurate/?ref=share",
    "https://google.com/search?q=Front+Lever&si=drop"
  ];
  for (let i = 0; i < 20000; i++) {
    const u = samples[i % samples.length];
    const c1 = CC.canonicalizeUrl(u);
    assert.equal(CC.canonicalizeUrl(c1), c1);
  }
});

test("CC-05 & CC-06: Auto MM/DD vs DD/MM detection, system-line isolation, and annotation survival across rebundling", () => {
  const { doc, CC } = bootStudio();
  doc.getElementById("rawInput").value = [
    "[05/25/26, 09:00:00] System group created",
    "[05/25/26, 09:05:00] Alex: Morning link https://example.com/a",
    "[05/25/26, 13:30:00] Sam: Afternoon reply"
  ].join("\n");
  CC.parseRawText();
  const st = CC._getState();
  assert.equal(st.parseMeta.dateOrderUsed, "mdy");
  assert.equal(st.messages[0].role, "system");
  assert.equal(st.messages[1].sender, "Alex");

  CC.setMsgLabel(1, "Action Item");
  st.messages[1].note = "Important note";
  CC.setMsgState(2, "archive");

  doc.getElementById("gapSelect").value = "1440";
  doc.getElementById("gapSelect").dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
  assert.equal(st.messages[1].label, "Action Item");
  assert.equal(st.messages[1].note, "Important note");
  assert.equal(st.messages[2].state, "archive");
});

test("CC-01, CC-07 & CC-08: RAM-only header key, per-run consent, 20-URL batching, partial recovery on 429, and scoped export", async () => {
  const { win, doc, CC } = bootStudio();
  const lines = [];
  for (let i = 1; i <= 25; i++) {
    lines.push("[18/05/26, 10:" + String(i).padStart(2, "0") + ":00] U" + i + ": Link https://example.org/item_" + i);
  }
  doc.getElementById("rawInput").value = lines.join("\n");
  CC.parseRawText();

  let calls = [];
  win.fetch = async (url, opts) => {
    calls.push({ url, opts });
    if (calls.length === 1) {
      const batch1 = Array.from({ length: 20 }, (_, k) => ({
        canon: "https://example.org/item_" + (k + 1),
        status: "indexed",
        title: "Title " + (k + 1),
        community: "Programming",
        summary: "Indexed ok"
      }));
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: "Result:\n" + JSON.stringify(batch1) + "\nNote: {done}" }] } }] })
      };
    }
    return { ok: false, status: 429, json: async () => ({}) };
  };

  doc.getElementById("geminiApiKey").value = "TEST_RAM_KEY_123";
  await CC.runAiLinkIntelligence();
  assert.equal(calls.length, 0);
  assert.equal(doc.getElementById("geminiApiKey").value, "");

  doc.getElementById("aiConsentCheck").checked = true;
  await CC.runAiLinkIntelligence();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.includes("key="), false);
  assert.equal(calls[0].opts.headers["x-goog-api-key"], "TEST_RAM_KEY_123");
  assert.equal(doc.getElementById("aiScanBtn").disabled, false);
  assert.match(doc.getElementById("aiStatus").textContent, /Stopped after 1\/2/);

  CC.setMsgState(1, "exclude");
  CC.setMsgState(2, "archive");
  doc.getElementById("exportFormat").value = "json";
  doc.getElementById("includeArchiveExportCheck").checked = false;
  CC.renderExport();
  const outDefault = JSON.parse(doc.getElementById("exportPreview").textContent);
  const urlsDefault = outDefault.linkIntelligence.map((x) => x.canon);
  assert.equal(urlsDefault.includes("https://example.org/item_1"), true);
  assert.equal(urlsDefault.includes("https://example.org/item_2"), false);
  assert.equal(urlsDefault.includes("https://example.org/item_3"), false);

  doc.getElementById("includeArchiveExportCheck").checked = true;
  CC.renderExport();
  const outWithArchive = JSON.parse(doc.getElementById("exportPreview").textContent);
  const urlsWithArchive = outWithArchive.linkIntelligence.map((x) => x.canon);
  assert.equal(urlsWithArchive.includes("https://example.org/item_3"), true);
  assert.equal(urlsWithArchive.includes("https://example.org/item_2"), false);
});
