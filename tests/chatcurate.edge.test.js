const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { JSDOM } = require("jsdom");
const { scanTopLevelSequenceCommas } = require("../scripts/check.js");

const ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(ROOT, "extension");

test("PWA manifest.webmanifest & sw.js are valid and reference existing icons", () => {
  const webmanifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));
  assert.equal(webmanifest.display, "standalone");
  assert.equal(webmanifest.start_url, "./");
  assert.ok(Array.isArray(webmanifest.icons) && webmanifest.icons.length >= 2);
  for (const icon of webmanifest.icons) {
    assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `Missing PWA icon ${icon.src}`);
  }
  const swSrc = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  execFileSync(process.execPath, ["--check", path.join(ROOT, "sw.js")], { stdio: "pipe" });
  assert.ok(swSrc.includes("caches.open"));
});

test("MV3 extension manifest.json is least-privilege (sidePanel only, zero host permissions, crisp icons)", () => {
  const mf = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
  assert.equal(mf.manifest_version, 3);
  assert.deepEqual(mf.permissions, ["sidePanel"]);
  assert.equal(mf.host_permissions, undefined);
  assert.equal(mf.optional_host_permissions, undefined);
  assert.equal(mf.side_panel && mf.side_panel.default_path, "studio.html");
  assert.equal(mf.background && mf.background.service_worker, "background.js");
  assert.ok(mf.description.length <= 132, "MV3 description <= 132 chars");

  for (const sz of ["16", "32", "48", "128"]) {
    assert.ok(fs.existsSync(path.join(EXT_DIR, mf.icons[sz])), `Missing extension icon ${sz}`);
    assert.ok(fs.existsSync(path.join(EXT_DIR, mf.action.default_icon[sz])), `Missing action icon ${sz}`);
  }
  execFileSync(process.execPath, ["--check", path.join(EXT_DIR, "background.js")], { stdio: "pipe" });
});

test("MV3 extension/studio.html + extension/app.js are CSP-safe, zero-innerHTML, and boot cleanly offline", () => {
  const studioHtml = fs.readFileSync(path.join(EXT_DIR, "studio.html"), "utf8");
  const appJs = fs.readFileSync(path.join(EXT_DIR, "app.js"), "utf8");

  assert.equal(/<script(?:\s[^>]*)?>[\s\S]*?\S[\s\S]*?<\/script>/i.test(studioHtml), false, "No inline scripts in MV3 studio.html");
  assert.ok(studioHtml.includes('<script src="app.js" defer></script>'), "Loads external app.js");
  assert.equal(/\.innerHTML\b|\.outerHTML\b|\beval\s*\(|localStorage|sessionStorage|indexedDB|\?key=/.test(studioHtml + appJs), false);
  assert.equal(/\bon[a-z]+\s*=/i.test(studioHtml), false, "Zero inline event handlers");

  execFileSync(process.execPath, ["--check", path.join(EXT_DIR, "app.js")], { stdio: "pipe" });
  assert.deepEqual(scanTopLevelSequenceCommas(appJs), []);

  // Boot studio.html + app.js in JSDOM as an external script
  const dom = new JSDOM(studioHtml, { url: "https://chatcurate.local/", runScripts: "outside-only" });
  const fetchCalls = [];
  dom.window.fetch = async (u) => {
    fetchCalls.push(String(u));
    throw new Error("UNEXPECTED_NETWORK_CALL");
  };
  dom.window.eval(appJs);
  const CC = dom.window.ChatCurate || dom.window.eval("ChatCurate");
  assert.ok(CC, "ChatCurate API exposed");
  assert.equal(fetchCalls.length, 0, "Zero network calls on boot");

  dom.window.document.getElementById("btnLoadSample").click();
  const counts = CC.computeStateCounts();
  assert.equal(counts.include + counts.archive + counts.exclude, counts.total);
  assert.equal(counts.total, 5);
  assert.equal(counts.archive, 1);
});

test("Edge Store policy, listing, and certification docs exist", () => {
  for (const rel of ["docs/PRIVACY_POLICY.md", "docs/STORE_LISTING.md", "docs/SUBMISSION_NOTES.md"]) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(content.length > 400, `${rel} should be populated`);
  }
});
