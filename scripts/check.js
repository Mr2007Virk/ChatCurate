const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function scanTopLevelSequenceCommas(jsSrc) {
  // Strip comments and string literals safely while preserving parentheses/brackets/braces
  const BS = String.fromCharCode(92);
  let clean = "";
  let i = 0;
  const n = jsSrc.length;
  while (i < n) {
    const ch = jsSrc[i];
    if (ch === "/" && jsSrc[i + 1] === "/") {
      while (i < n && jsSrc[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && jsSrc[i + 1] === "*") {
      i += 2;
      while (i < n && !(jsSrc[i] === "*" && jsSrc[i + 1] === "/")) {
        if (jsSrc[i] === "\n") clean += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      clean += "S";
      i++;
      while (i < n) {
        if (jsSrc[i] === BS) { i += 2; continue; }
        if (jsSrc[i] === "\n") clean += "\n";
        if (jsSrc[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    clean += ch;
    i++;
  }

  const hits = [];
  // Check `return <expr>;` at depth 0 for stray commas
  const retRe = /\breturn\b([^;\n{}]*);/g;
  let m;
  while ((m = retRe.exec(clean)) !== null) {
    const expr = m[1];
    let depth = 0;
    for (let k = 0; k < expr.length; k++) {
      const c = expr[k];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
      else if (c === "," && depth === 0) hits.push("return-sequence-comma");
    }
  }
  // Check `if (...)` condition at depth 0 for stray commas
  const ifRe = /\bif\s*\(/g;
  while ((m = ifRe.exec(clean)) !== null) {
    let depth = 0;
    for (let k = m.index + m[0].length; k < clean.length; k++) {
      const c = clean[k];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") {
        if (depth === 0 && c === ")") break;
        depth = Math.max(0, depth - 1);
      } else if (c === "," && depth === 0) {
        hits.push("if-condition-sequence-comma");
      }
    }
  }
  return hits;
}

if (require.main === module) {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  if (!m) { console.error("Missing <script> in index.html"); process.exit(1); }
  const tmpJs = path.join(os.tmpdir(), "chatcurate-extracted-check.js");
  fs.writeFileSync(tmpJs, m[1], "utf8");
  execFileSync(process.execPath, ["--check", tmpJs], { stdio: "inherit" });
  fs.unlinkSync(tmpJs);
  if (/\.innerHTML\b|\.outerHTML\b|\beval\s*\(|localStorage|sessionStorage|indexedDB|\?key=/.test(html)) {
    console.error("Forbidden DOM/storage/query pattern detected!");
    process.exit(1);
  }
  const seqHits = scanTopLevelSequenceCommas(m[1]);
  if (seqHits.length > 0) {
    console.error("Forbidden comma-sequence operator detected:", seqHits);
    process.exit(1);
  }
  console.log("Verified syntax, zero-innerHTML/storage guards, and 0 comma-sequence operators across index.html.");
}

module.exports = { scanTopLevelSequenceCommas };
