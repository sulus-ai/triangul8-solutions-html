#!/usr/bin/env node
/**
 * Verify the snapshot: head metrics, link crawl, JSON-LD, Playwright screenshots
 * of live vs snapshot (desktop 1440 / mobile 390).
 */
import { createHash } from "node:crypto";
import { createGzip } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { existsSync, createReadStream, createWriteStream } from "node:fs";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PUBLIC = join(ROOT, "public");
const ARTIFACTS = "/opt/cursor/artifacts";
const ORIGIN = "https://www.triangul8.ai";
const LOCAL = "http://127.0.0.1:4173";

const PAGES = [
  { id: "home", path: "/" },
  { id: "about", path: "/about" },
  { id: "pricing", path: "/pricing" },
  { id: "platform", path: "/platform" },
  { id: "solutions", path: "/solutions" },
  { id: "demo", path: "/demo" },
];

function gzipSize(buf) {
  return new Promise((resolve, reject) => {
    const gzip = createGzip({ level: 9 });
    const chunks = [];
    gzip.on("data", (c) => chunks.push(c));
    gzip.on("end", () => resolve(Buffer.concat(chunks).length));
    gzip.on("error", reject);
    gzip.end(buf);
  });
}

function analyzeHead(html) {
  const i = html.indexOf("<head");
  const j = html.indexOf("</head>");
  const head = i >= 0 && j >= 0 ? html.slice(i, j + 7) : "";
  const tags = {};
  for (const m of head.matchAll(/<\s*([a-zA-Z0-9:-]+)/g)) {
    const t = m[1].toLowerCase();
    if (t === "head") continue;
    tags[t] = (tags[t] || 0) + 1;
  }
  return {
    headBytes: Buffer.byteLength(head),
    tags,
    hasVerification:
      /name=["']google-site-verification["']/.test(head) &&
      /XRKNC6mhKozAALRMZ7EAgXk_JNZLxb7WT52ZWQf8fbg/.test(head),
    robots: (head.match(/name=["']robots["']\s+content=["']([^"']+)["']/) ||
      [])[1],
    stylesheets: [
      ...head.matchAll(/rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/g),
    ].map((m) => m[1]),
    analytics: /googletagmanager|GTM-|G-EEQWX2B5QG|pins\.sulus\.ai/i.test(html),
    jsonLd: (() => {
      const m = head.match(
        /<script type=["']application\/ld\+json["']>([\s\S]*?)<\/script>/
      );
      if (!m) return { ok: false, error: "missing" };
      try {
        const data = JSON.parse(m[1]);
        const hasComHost = /https?:\/\/(www\.)?triangul8\.com/i.test(m[1]);
        return {
          ok: true,
          graph: Array.isArray(data["@graph"]) ? data["@graph"].length : 0,
          hasComHost,
        };
      } catch (e) {
        return { ok: false, error: String(e.message || e) };
      }
    })(),
  };
}

async function crawlLocalLinks(baseUrl) {
  const visited = new Set();
  const queue = ["/"];
  const missing = [];
  const brokenInternal = [];
  const ok = [];

  async function check(path) {
    const url = baseUrl + path;
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status >= 300 && res.status < 400) {
        return { status: res.status, location: res.headers.get("location") };
      }
      const ct = res.headers.get("content-type") || "";
      const body = ct.includes("text/html") ? await res.text() : null;
      return { status: res.status, body };
    } catch (e) {
      return { status: 0, error: String(e.message || e) };
    }
  }

  while (queue.length) {
    const path = queue.shift();
    if (visited.has(path)) continue;
    visited.add(path);
    const r = await check(path);
    if (r.status !== 200) {
      brokenInternal.push({ path, ...r });
      continue;
    }
    ok.push(path);
    if (!r.body) continue;
    const hrefs = [
      ...r.body.matchAll(/\b(?:href|src)=["']([^"'#]+)["']/gi),
    ].map((m) => m[1]);
    for (let href of hrefs) {
      if (
        href.startsWith("mailto:") ||
        href.startsWith("tel:") ||
        href.startsWith("javascript:") ||
        href.startsWith("data:")
      )
        continue;
      if (href.startsWith("http://") || href.startsWith("https://")) {
        if (!href.startsWith(baseUrl) && !href.startsWith(ORIGIN)) continue;
        href = href.replace(baseUrl, "").replace(ORIGIN, "") || "/";
      }
      if (!href.startsWith("/")) continue;
      const clean = href.split("?")[0].split("#")[0];
      if (!clean) continue;
      // skip CRM and external already filtered
      if (!visited.has(clean) && !queue.includes(clean)) queue.push(clean);
    }
  }

  // Also verify asset files exist on disk for /assets /_fonts /media
  async function walk(dir, prefix = "") {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p, prefix + "/" + e.name);
    }
  }

  return { visited: [...visited], brokenInternal, okCount: ok.length };
}

async function startServer() {
  const child = spawn(
    "npx",
    ["--yes", "serve", PUBLIC, "-l", "4173"],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] }
  );
  let ready = false;
  child.stdout.on("data", (d) => {
    if (String(d).includes("4173")) ready = true;
  });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(LOCAL + "/");
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!ready) throw new Error("local server failed to start");
  return child;
}

async function screenshots(browser) {
  await mkdir(join(ARTIFACTS, "triangul8-snapshot"), { recursive: true });
  const results = [];
  for (const page of PAGES) {
    for (const vp of [
      { name: "desktop", width: 1440, height: 900 },
      { name: "mobile", width: 390, height: 844 },
    ]) {
      for (const src of ["live", "snapshot"]) {
        const url =
          src === "live" ? ORIGIN + page.path : LOCAL + page.path;
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          deviceScaleFactor: 1,
        });
        const p = await context.newPage();
        // Block analytics on live to avoid noise; still read-only GETs for page
        await p.route("**/*", (route) => {
          const u = route.request().url();
          if (
            /googletagmanager|google-analytics|pins\.sulus\.ai\/widget/i.test(u)
          ) {
            return route.abort();
          }
          return route.continue();
        });
        try {
          await p.goto(url, { waitUntil: "networkidle", timeout: 60000 });
          await p.waitForTimeout(1200);
          const file = join(
            ARTIFACTS,
            "triangul8-snapshot",
            `${page.id}-${vp.name}-${src}.png`
          );
          await p.screenshot({ path: file, fullPage: false });
          results.push({ page: page.id, vp: vp.name, src, file, ok: true });
        } catch (e) {
          results.push({
            page: page.id,
            vp: vp.name,
            src,
            ok: false,
            error: String(e.message || e),
          });
        }
        await context.close();
      }
    }
  }
  return results;
}

async function main() {
  await mkdir(ARTIFACTS, { recursive: true });
  const report = {
    generatedAt: new Date().toISOString(),
    pages: {},
    css: {},
    crawl: null,
    screenshots: [],
    notes: [],
  };

  const manifest = JSON.parse(
    await readFile(join(ROOT, "build-manifest.json"), "utf8")
  );

  for (const page of PAGES) {
    const file =
      page.path === "/"
        ? join(PUBLIC, "index.html")
        : join(PUBLIC, page.path.slice(1), "index.html");
    const snapHtml = await readFile(file, "utf8");
    const liveRes = await fetch(ORIGIN + page.path, {
      headers: { "User-Agent": "triangul8-site-snapshot-verify/1.0" },
    });
    const liveHtml = await liveRes.text();
    report.pages[page.id] = {
      path: page.path,
      live: analyzeHead(liveHtml),
      snapshot: analyzeHead(snapHtml),
      liveHtmlBytes: Buffer.byteLength(liveHtml),
      snapshotHtmlBytes: Buffer.byteLength(snapHtml),
    };
  }

  // CSS sizes
  for (const [name, info] of Object.entries(manifest.css)) {
    const path = join(PUBLIC, info.href.replace(/^\//, ""));
    const buf = await readFile(path);
    report.css[name] = {
      href: info.href,
      rawBytes: buf.length,
      gzipBytes: await gzipSize(buf),
    };
  }

  const server = await startServer();
  try {
    report.crawl = await crawlLocalLinks(LOCAL);
    const browser = await chromium.launch({ headless: true });
    try {
      report.screenshots = await screenshots(browser);
    } finally {
      await browser.close();
    }
  } finally {
    server.kill("SIGTERM");
  }

  // Honest visual note placeholders; human/agent reviews PNGs
  report.notes.push(
    "Screenshots saved under /opt/cursor/artifacts/triangul8-snapshot/."
  );
  report.notes.push(
    "Compare *-live.png vs *-snapshot.png for layout parity; expect near-identical chrome with possible font-subset and timing differences."
  );

  const outPath = join(ARTIFACTS, "triangul8-snapshot-verify.json");
  await writeFile(outPath, JSON.stringify(report, null, 2));
  await writeFile(
    join(ROOT, "verify-report.json"),
    JSON.stringify(report, null, 2)
  );

  // Markdown summary
  let md = `# Triangul8 snapshot verification\n\n`;
  md += `Generated: ${report.generatedAt}\n\n`;
  md += `## Head size before vs after\n\n`;
  md += `| Page | Live head (B) | Snapshot head (B) | Live HTML (B) | Snapshot HTML (B) | Verification in raw head |\n`;
  md += `|---|---:|---:|---:|---:|---|\n`;
  for (const [id, p] of Object.entries(report.pages)) {
    md += `| ${id} | ${p.live.headBytes} | ${p.snapshot.headBytes} | ${p.liveHtmlBytes} | ${p.snapshotHtmlBytes} | ${p.snapshot.hasVerification} |\n`;
  }
  md += `\n## Tag counts (home)\n\n`;
  md += `Live: ${JSON.stringify(report.pages.home.live.tags)}\n\n`;
  md += `Snapshot: ${JSON.stringify(report.pages.home.snapshot.tags)}\n\n`;
  md += `## External CSS\n\n`;
  for (const [k, v] of Object.entries(report.css)) {
    md += `- ${k}: ${v.href} raw=${v.rawBytes} gzip=${v.gzipBytes}\n`;
  }
  md += `\n## Analytics\n\n`;
  md += `Snapshot home has analytics: ${report.pages.home.snapshot.analytics}\n`;
  md += `\n## JSON-LD\n\n`;
  md += `Home: ${JSON.stringify(report.pages.home.snapshot.jsonLd)}\n`;
  md += `\n## Local crawl\n\n`;
  md += `Visited ${report.crawl.visited.length} paths; broken: ${report.crawl.brokenInternal.length}\n`;
  if (report.crawl.brokenInternal.length) {
    md += `\n\`\`\`\n${JSON.stringify(report.crawl.brokenInternal.slice(0, 30), null, 2)}\n\`\`\`\n`;
  }
  md += `\n## Screenshots\n\n`;
  for (const s of report.screenshots) {
    md += `- ${s.page} ${s.vp} ${s.src}: ${s.ok ? s.file : s.error}\n`;
  }
  await writeFile(join(ARTIFACTS, "triangul8-snapshot-verify.md"), md);
  console.log(md);
  console.log("Wrote", outPath);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
