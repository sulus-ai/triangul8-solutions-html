#!/usr/bin/env node
/**
 * Re-run the URL audit (url-audit.csv) against a deployed host.
 * Read-only GETs, redirects not followed. Never submits a form.
 *
 * usage: node scripts/post-launch-audit.mjs [--www-base=https://www.triangul8.ai] [--www-only]
 *
 * Rules, per CSV row (columns: URL, source, live status, copy status, target):
 * - live 200/301/308: final answer must be 200 on the intended target path, reached
 *   with at most 1 redirect (2 for http:// rows, where https is forced first).
 * - live 404 and copy 404: must still be 404.
 * - live 404 but the copy answers 301/200 (extra slash and .html variants the copy
 *   adds): must meet the same rule as the live-200 case against the CSV target.
 * Any failure is retried 3 times before it counts.
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => (process.argv.find((a) => a.startsWith("--" + k + "=")) || "").split("=")[1] || d;
const WWW_BASE = arg("www-base", "https://www.triangul8.ai");
const WWW_ONLY = process.argv.includes("--www-only");
const REAL = "https://www.triangul8.ai";

function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const out = [];
    let cur = "", q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === "," && !q) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    rows.push(out);
  }
  return rows;
}

async function hop(url) {
  const res = await fetch(url, { redirect: "manual", headers: { "user-agent": "t8-audit/1.0" } });
  const loc = res.headers.get("location");
  await res.arrayBuffer().catch(() => {});
  return { status: res.status, loc: loc ? new URL(loc, url).toString() : null };
}

async function chain(startUrl, remap) {
  const hops = [];
  let url = startUrl;
  for (let i = 0; i < 6; i++) {
    const target = remap(url);
    const r = await hop(target);
    hops.push({ url, status: r.status });
    if ((r.status === 301 || r.status === 302 || r.status === 307 || r.status === 308) && r.loc) {
      url = r.loc;
      continue;
    }
    return { hops, final: r.status, finalUrl: url };
  }
  return { hops, final: -1, finalUrl: url };
}

// Map any triangul8 URL to where we actually send the request.
// Real run: no remap. Pre-flight against workers.dev: only https://www rows.
const remap = (u) => (WWW_BASE === REAL ? u : u.replace(REAL, WWW_BASE));

function evaluate(row, c) {
  const [url, , live, , target] = row;
  const u = new URL(url);
  const isHttp = u.protocol === "http:";
  const maxHops = isHttp ? 2 : 1;
  const nRedirects = c.hops.length - 1;
  const expectedPath = target || u.pathname + u.search;
  const fin = new URL(c.finalUrl);
  const finalPath = fin.pathname + fin.search;
  const wwwOk = fin.host === "www.triangul8.ai" || (WWW_BASE !== REAL && c.finalUrl.startsWith(WWW_BASE));
  const copy = row[3];
  if (live === "404" && copy === "404") {
    if (c.final !== 404) return "expected 404, got " + c.final;
    return null;
  }
  if (c.final !== 200) return "final status " + c.final;
  if (!wwwOk) return "final host " + fin.host;
  if (nRedirects > maxHops) return "too many redirects: " + nRedirects;
  if (finalPath !== expectedPath) return "landed on " + finalPath + " expected " + expectedPath;
  if (c.hops.slice(0, -1).some((h) => h.status !== 301)) return "non-301 redirect in chain";
  return null;
}

const rows = parseCsv(await readFile(join(ROOT, "url-audit.csv"), "utf8")).slice(1);
let work = rows;
if (WWW_BASE !== REAL || WWW_ONLY) work = rows.filter((r) => r[0].startsWith(REAL + "/") || r[0] === REAL);
const results = [];
let idx = 0;
async function worker() {
  while (idx < work.length) {
    const row = work[idx++];
    let err = null, c = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        c = await chain(row[0], remap);
        err = evaluate(row, c);
      } catch (e) {
        err = "fetch error " + e.message;
      }
      if (!err) break;
      await new Promise((r) => setTimeout(r, 800));
    }
    results.push({ url: row[0], live: row[2], err, final: c && c.final, redirects: c ? c.hops.length - 1 : null, finalUrl: c && c.finalUrl });
  }
}
await Promise.all(Array.from({ length: 12 }, worker));
const fails = results.filter((r) => r.err);
const tally = {};
for (const r of results) {
  const k = (r.url.startsWith("http://") ? "http" : new URL(r.url).host) + " final " + r.final + " via " + r.redirects + " redirect(s)";
  tally[k] = (tally[k] || 0) + 1;
}
console.log(JSON.stringify({ checked: results.length, pass: results.length - fails.length, fail: fails.length, base: WWW_BASE, tally }, null, 2));
for (const f of fails.slice(0, 40)) console.log("FAIL", f.url, "|", f.err);
await writeFile(join(ROOT, "post-launch-audit-result.json"), JSON.stringify({ at: new Date().toISOString(), base: WWW_BASE, checked: results.length, fail: fails.length, failures: fails }, null, 2));
process.exit(fails.length ? 1 : 0);
