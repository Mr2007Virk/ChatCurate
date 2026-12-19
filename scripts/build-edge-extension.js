#!/usr/bin/env node
// Deterministic builder: derives MV3 CSP-safe extension/studio.html + extension/app.js
// directly from the canonical single-file index.html so Web/PWA and Edge Extension stay 1:1.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(ROOT, "extension");
const EXT_ICONS = path.join(EXT_DIR, "icons");

const htmlSrc = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const match = htmlSrc.match(/<script>([\s\S]*)<\/script>/);
if (!match) {
  throw new Error("Could not find inline <script> block in index.html");
}

const jsSrc = match[1].trim() + "\n";
let extHtml = htmlSrc.replace(/<script>[\s\S]*<\/script>/, '<script src="app.js" defer></script>');
extHtml = extHtml.replace(/\s*<link rel="manifest" href="manifest\.webmanifest">\n?/g, "\n");
extHtml = extHtml.replace(/\s*<link rel="apple-touch-icon" href="icons\/icon-192\.png">\n?/g, "\n");

fs.mkdirSync(EXT_ICONS, { recursive: true });
fs.writeFileSync(path.join(EXT_DIR, "app.js"), jsSrc, "utf8");
fs.writeFileSync(path.join(EXT_DIR, "studio.html"), extHtml, "utf8");

for (const sz of [16, 32, 48, 128]) {
  const name = `icon-${sz}.png`;
  fs.copyFileSync(path.join(ROOT, "icons", name), path.join(EXT_ICONS, name));
}

console.log(`Built Edge MV3 extension assets in ${EXT_DIR} (studio.html + app.js + 4 PNG icons).`);
