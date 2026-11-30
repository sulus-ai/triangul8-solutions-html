#!/usr/bin/env node
/**
 * Crawl https://www.triangul8.ai (read-only GETs) and write a cleaned static
 * snapshot under public/. Never submits forms. Never mutates the live site.
 */
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  writeFile,
  rm,
  cp,
  readdir,
  stat,
} from "node:fs/promises";
import { dirname, join, extname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import * as cheerio from "cheerio";
import sharp from "sharp";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PUBLIC = join(ROOT, "public");
const CACHE = join(ROOT, ".cache");
const SITEMAP = join(ROOT, "fixtures", "sitemap.xml");
const ORIGIN = "https://www.triangul8.ai";
const UA = "triangul8-site-snapshot/1.0 (+private-preview; read-only)";
const VERIFICATION =
  "XRKNC6mhKozAALRMZ7EAgXk_JNZLxb7WT52ZWQf8fbg";
const MARK_PATH =
  "/media/triangul8-mark-triangle-b7d39f82092c6416-3448d7060a7ff226.webp";

const CONCURRENCY = 6;

function sha1(s) {
  return createHash("sha1").update(s).digest("hex");
}
function shortHash(s) {
  return sha1(s).slice(0, 10);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchRaw(url, { method = "GET", redirect = "manual" } = {}) {
  const res = await fetch(url, {
    method,
    redirect,
    headers: { "User-Agent": UA, Accept: "*/*" },
  });
  return res;
}

async function fetchText(url) {
  const res = await fetchRaw(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return { status: res.status, url: res.url, text: await res.text(), headers: res.headers };
}

async function fetchBuffer(url) {
  const res = await fetchRaw(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function parseSitemap(xml) {
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].trim());
  return [...new Set(locs)];
}

function pathFromUrl(u) {
  const url = new URL(u, ORIGIN);
  let p = url.pathname || "/";
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p || "/";
}

function htmlOutPath(pathname) {
  if (pathname === "/" || pathname === "") return join(PUBLIC, "index.html");
  return join(PUBLIC, pathname.replace(/^\//, ""), "index.html");
}

function assetLocalPath(pathname) {
  return join(PUBLIC, pathname.replace(/^\//, ""));
}

function absolutizeAi(url) {
  if (!url) return url;
  let s = String(url).trim();
  s = s.replace(/https?:\/\/(www\.)?triangul8\.com/gi, ORIGIN);
  if (s.startsWith("/")) return ORIGIN + s;
  return s;
}

/** Resolve redirect Location to an absolute path on ORIGIN. */
function resolveLocation(fromUrl, location) {
  const abs = new URL(location, fromUrl);
  if (abs.origin !== ORIGIN && abs.host !== "www.triangul8.ai") {
    return abs.href;
  }
  let p = abs.pathname;
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p + abs.search + abs.hash;
}

async function classifyUrls(urls) {
  const pages = [];
  const redirects = [];
  await mapPool(urls, CONCURRENCY, async (u) => {
    const res = await fetchRaw(u, { method: "GET", redirect: "manual" });
    const code = res.status;
    if (code >= 300 && code < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        console.warn("redirect without location", u, code);
        return;
      }
      redirects.push({ from: pathFromUrl(u), to: resolveLocation(u, loc), status: code });
      // drain body
      await res.arrayBuffer();
      return;
    }
    if (code === 200) {
      const text = await res.text();
      pages.push({ url: u, path: pathFromUrl(u), html: text, bytes: Buffer.byteLength(text) });
      return;
    }
    console.warn("skip non-200", code, u);
    await res.arrayBuffer().catch(() => {});
  });
  return { pages, redirects };
}

/** Follow redirect chains so _redirects points at a final 200 path when possible. */
function finalizeRedirects(redirects, pagePaths) {
  const map = new Map(redirects.map((r) => [r.from, r.to]));
  const out = [];
  for (const r of redirects) {
    let dest = r.to;
    const seen = new Set([r.from]);
    for (let i = 0; i < 5; i++) {
      if (!dest.startsWith("/")) break;
      const destPath = dest.split(/[?#]/)[0];
      if (map.has(destPath) && !seen.has(destPath)) {
        seen.add(destPath);
        dest = map.get(destPath);
        continue;
      }
      break;
    }
    out.push({ from: r.from, to: dest, status: 301 });
  }
  const uniq = new Map();
  for (const r of out) uniq.set(r.from, r);
  return [...uniq.values()].sort((a, b) => a.from.localeCompare(b.from));
}

/** Extra live 301s linked from page HTML but absent from the sitemap. */
const EXTRA_REDIRECTS = [
  ["/about-company", "/about/our-story"],
  ["/about-jesse-farley", "/about/jesse-farley"],
  ["/blog", "/resources-blog"],
  [
    "/blog/content-bloat-is-a-visibility-problem",
    "/resources-blog-content-bloat-is-a-visibility-problem",
  ],
  ["/industries-agencies", "/industries/agencies"],
  ["/industries-b2b", "/industries/b2b"],
  ["/industries-ecommerce", "/industries/ecommerce"],
  ["/industries-enterprise", "/industries/enterprise"],
  ["/industries-manufacturer-dtc", "/industries/manufacturer-dtc"],
  ["/integrations-amazon-seller-central", "/integrations/amazon-seller-central"],
  ["/integrations-google-ads", "/integrations/google-ads"],
  [
    "/integrations-google-search-console",
    "/integrations/google-search-console",
  ],
  ["/integrations-klaviyo", "/integrations/klaviyo"],
  ["/integrations-meta-ads", "/integrations/meta-ads"],
  ["/integrations-salesforce", "/integrations/salesforce"],
  ["/integrations-shopify", "/integrations/shopify"],
];

function rewriteLegacyHrefs(html, redirectMap) {
  return html.replace(
    /\b(href|action)=(["'])(\/[^"'#?]*)([^"']*)\2/gi,
    (full, attr, quote, path, rest) => {
      const dest = redirectMap.get(path);
      if (!dest) return full;
      return `${attr}=${quote}${dest}${rest}${quote}`;
    }
  );
}

function extractStyleBlocks(html) {
  const blocks = [];
  const re = /<style([^>]*)>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(html))) {
    blocks.push({
      attrs: m[1] || "",
      css: m[2],
      index: m.index,
      full: m[0],
    });
  }
  return blocks;
}

function pruneFontFaces(css) {
  // Keep latin + latin-ext only (site is en-US). Drop other unicode subsets.
  const kept = [];
  const dropped = [];
  const re = /\/\*\s*([^*]+?)\s*\*\/\s*@font-face\s*\{[\s\S]*?\}/g;
  let out = css;
  let m;
  const keepLabels = new Set(["latin", "latin-ext"]);
  while ((m = re.exec(css))) {
    const label = m[1].trim().toLowerCase();
    if (!keepLabels.has(label)) {
      dropped.push(label);
      out = out.replace(m[0], `/* pruned @font-face (${label}) */`);
    } else {
      kept.push(label);
    }
  }
  // Also drop any @font-face without a preceding comment if weight unused? All
  // Inter/Manrope weights 400-800 appear used; keep remaining faces.
  return { css: out, kept, dropped };
}

function extractPatchCssAndBehavior(html) {
  const patchCss = [];
  const behaviorScripts = [];
  const $ = cheerio.load(html, { xml: false });

  const headTpl = $("#ws-head-scripts").html() || "";
  const bodyTpl = $("#ws-body-scripts").html() || "";

  // Parse body template scripts with regex (cheerio may not expose template contents consistently)
  const bodyTplMatch = html.match(
    /<template[^>]*id=["']ws-body-scripts["'][^>]*>([\s\S]*?)<\/template>/i
  );
  const tpl = bodyTplMatch ? bodyTplMatch[1] : bodyTpl;

  const scriptRe = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = scriptRe.exec(tpl))) {
    const attrs = sm[1] || "";
    const code = sm[2] || "";
    const src = (attrs.match(/src=["']([^"']+)["']/) || [])[1];
    if (src) {
      // drop pins widget, analytics
      continue;
    }
    if (!code.trim()) continue;

    // Extract backtick or array CSS blobs
    let cssChunks = [];
    const bt = code.match(/const\s+css\s*=\s*`([\s\S]*?)`/);
    if (bt) cssChunks.push(bt[1].replace(/\\"/g, '"').replace(/\\`/g, "`"));
    const arr = code.match(/var\s+css\s*=\s*\[([\s\S]*?)\];/);
    if (arr) {
      const parts = [...arr[1].matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)].map(
        (x) => x[1] || x[2] || x[3] || ""
      );
      cssChunks.push(parts.join(""));
    }
    for (const c of cssChunks) if (c.trim()) patchCss.push(c);

    // Strip CSS injection; keep remaining behavioral JS if it does real work
    let cleaned = code
      .replace(/const\s+css\s*=\s*`[\s\S]*?`\s*;?/g, "/* css moved to site.css */")
      .replace(/var\s+css\s*=\s*\[[\s\S]*?\];?/g, "/* css moved to site.css */")
      .replace(
        /const\s+style\s*=\s*document\.createElement\(['"]style['"]\);[\s\S]*?appendChild\(style\);/g,
        "/* style inject removed */"
      )
      .replace(
        /var\s+style\s*=\s*document\.createElement\(['"]style['"]\);[\s\S]*?appendChild\(style\);/g,
        "/* style inject removed */"
      );

    const hasBehavior =
      /addEventListener|querySelector|replaceWith|setAttribute|classList/.test(
        cleaned
      );
    if (hasBehavior) {
      behaviorScripts.push(cleaned);
    }
  }

  return { patchCss, behaviorScripts, headTpl };
}

function collectJsonLd($, originPath) {
  const nodes = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html() || "";
    try {
      const data = JSON.parse(raw);
      if (data && data["@graph"] && Array.isArray(data["@graph"])) {
        nodes.push(...data["@graph"]);
      } else if (data) {
        nodes.push(data);
      }
    } catch {
      /* skip invalid */
    }
  });

  function rewrite(value) {
    if (typeof value === "string") {
      let s = value.replace(/https?:\/\/(www\.)?triangul8\.com\/?/gi, ORIGIN + "/");
      if (s === ORIGIN + "/") s = ORIGIN;
      // absolutize known relative site paths in schema
      if (s.startsWith("/") && !s.startsWith("//")) s = ORIGIN + s;
      // founder legacy path
      if (s.endsWith("/about-jesse-farley")) s = ORIGIN + "/about/jesse-farley";
      return s;
    }
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === "object") {
      const o = {};
      for (const [k, v] of Object.entries(value)) o[k] = rewrite(v);
      return o;
    }
    return value;
  }

  const rewritten = nodes.map(rewrite).map((n) => {
    // Drop @context from graph members
    if (n && typeof n === "object") {
      const { ["@context"]: _c, ...rest } = n;
      return rest;
    }
    return n;
  });

  // Deduplicate by @id + @type + name
  const seen = new Set();
  const graph = [];
  for (const n of rewritten) {
    const key = JSON.stringify({
      id: n["@id"],
      type: n["@type"],
      name: n.name,
      url: n.url,
    });
    if (seen.has(key)) continue;
    seen.add(key);
    graph.push(n);
  }

  // Prefer Organization over bare LocalBusiness when both describe the company
  // Keep existing email as-is (do not invent). Leave types as found.
  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}

function metaContent($, sel) {
  const el = $(sel).first();
  return el.length ? el.attr("content") || "" : "";
}

function buildCleanHead($, {
  canonicalPath,
  cssHrefs,
  fontPreloads,
  jsonLd,
}) {
  const title = $("head > title").first().text() || "Triangul8";
  const description =
    metaContent($, 'meta[name="description"]') ||
    metaContent($, 'meta[property="og:description"]');
  const themeColor = metaContent($, 'meta[name="theme-color"]') || "#000C1B";
  const canonical = ORIGIN + (canonicalPath === "/" ? "" : canonicalPath);

  const og = {
    type: metaContent($, 'meta[property="og:type"]') || "website",
    url: metaContent($, 'meta[property="og:url"]') || canonical,
    title: metaContent($, 'meta[property="og:title"]') || title,
    description:
      metaContent($, 'meta[property="og:description"]') || description,
    site_name: metaContent($, 'meta[property="og:site_name"]') || "Triangul8",
    locale: metaContent($, 'meta[property="og:locale"]') || "en_US",
    image: metaContent($, 'meta[property="og:image"]'),
  };
  // Fix .com host in og:url if present
  og.url = absolutizeAi(og.url).replace(/\/$/, (og.url.endsWith("/") ? "/" : "")) || canonical;
  if (og.url === ORIGIN + "/") og.url = ORIGIN;

  const tw = {
    card: metaContent($, 'meta[name="twitter:card"]') || "summary",
    title: metaContent($, 'meta[name="twitter:title"]') || title,
    description:
      metaContent($, 'meta[name="twitter:description"]') || description,
    image: metaContent($, 'meta[name="twitter:image"]'),
  };

  const lines = [];
  lines.push('<meta charset="utf-8">');
  lines.push(
    '<meta name="viewport" content="width=device-width, initial-scale=1">'
  );
  lines.push(`<title>${escapeHtml(title)}</title>`);
  if (description) {
    lines.push(
      `<meta name="description" content="${escapeAttr(description)}">`
    );
  }
  lines.push(`<link rel="canonical" href="${escapeAttr(canonical)}">`);
  lines.push('<meta name="robots" content="noindex, nofollow">');
  lines.push(
    `<meta name="google-site-verification" content="${VERIFICATION}">`
  );
  lines.push(`<meta name="theme-color" content="${escapeAttr(themeColor)}">`);
  lines.push('<link rel="icon" href="/favicon.ico" sizes="any">');
  lines.push('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">');
  lines.push('<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">');
  lines.push(
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">'
  );

  lines.push(`<meta property="og:type" content="${escapeAttr(og.type)}">`);
  lines.push(`<meta property="og:url" content="${escapeAttr(og.url)}">`);
  lines.push(`<meta property="og:title" content="${escapeAttr(og.title)}">`);
  lines.push(
    `<meta property="og:description" content="${escapeAttr(og.description)}">`
  );
  lines.push(
    `<meta property="og:site_name" content="${escapeAttr(og.site_name)}">`
  );
  lines.push(`<meta property="og:locale" content="${escapeAttr(og.locale)}">`);
  if (og.image) {
    lines.push(`<meta property="og:image" content="${escapeAttr(absolutizeAi(og.image))}">`);
  }

  lines.push(`<meta name="twitter:card" content="${escapeAttr(tw.card)}">`);
  lines.push(`<meta name="twitter:title" content="${escapeAttr(tw.title)}">`);
  lines.push(
    `<meta name="twitter:description" content="${escapeAttr(tw.description)}">`
  );
  if (tw.image) {
    lines.push(
      `<meta name="twitter:image" content="${escapeAttr(absolutizeAi(tw.image))}">`
    );
  }

  lines.push(
    `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`
  );

  // RSS if present originally
  const rss = $('link[rel="alternate"][type="application/rss+xml"]').first();
  if (rss.length) {
    const href = rss.attr("href") || "/feed.xml";
    const t = rss.attr("title") || "Triangul8 Blog";
    lines.push(
      `<link rel="alternate" type="application/rss+xml" title="${escapeAttr(t)}" href="${escapeAttr(href)}">`
    );
  }

  for (const href of fontPreloads) {
    lines.push(
      `<link rel="preload" as="font" type="font/woff2" href="${escapeAttr(href)}" crossorigin>`
    );
  }

  for (const href of cssHrefs) {
    lines.push(`<link rel="stylesheet" href="${escapeAttr(href)}">`);
  }

  return lines.join("\n  ");
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function escapeAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

function shouldDropScript(src, code) {
  if (src) {
    if (/googletagmanager\.com|google-analytics\.com|gtag\/js/i.test(src))
      return true;
    if (/pins\.sulus\.ai\/widget/i.test(src)) return true;
    return false;
  }
  if (!code) return false;
  if (/tenantSlug\s*=\s*["']triangul8-launch["']/.test(code)) return true;
  if (/ws-head-scripts|ws-body-scripts/.test(code) && /function\s+tplHtml/.test(code))
    return true;
  if (/dataLayer|gtag\s*\(|GTM-|G-EEQWX2B5QG|GTM-KJ499P4L/.test(code))
    return true;
  if (/persona-driven-content-automation-platform/.test(code) && /location\.replace/.test(code))
    return true;
  if (/pins\.sulus\.ai/.test(code)) return true;
  return false;
}

function collectAssetRefs(html, cssTexts) {
  const refs = new Set();
  const add = (u) => {
    if (!u) return;
    let s = u.trim().replace(/^['"]|['"]$/g, "");
    if (!s || s.startsWith("data:") || s.startsWith("blob:") || s.startsWith("#"))
      return;
    if (s.startsWith("http://") || s.startsWith("https://")) {
      if (!s.startsWith(ORIGIN)) return; // only same-origin assets
      s = s.slice(ORIGIN.length) || "/";
    }
    if (!s.startsWith("/")) return;
    // strip query
    s = s.split("?")[0].split("#")[0];
    refs.add(s);
  };

  const $ = cheerio.load(html);
  $("img[src], source[src], video[src], audio[src], embed[src], use[href]").each(
    (_, el) => {
      add($(el).attr("src") || $(el).attr("href"));
    }
  );
  $("img[srcset], source[srcset]").each((_, el) => {
    const ss = $(el).attr("srcset") || "";
    for (const part of ss.split(",")) add(part.trim().split(/\s+/)[0]);
  });
  $("[style]").each((_, el) => {
    const st = $(el).attr("style") || "";
    for (const m of st.matchAll(/url\(([^)]+)\)/g)) add(m[1]);
  });
  // link icons already handled; preload fonts
  $('link[rel="preload"][as="font"]').each((_, el) => add($(el).attr("href")));

  for (const css of cssTexts) {
    for (const m of css.matchAll(/url\(([^)]+)\)/g)) add(m[1]);
  }

  // common media path patterns in HTML text
  for (const m of html.matchAll(/(?:src|href)=["'](\/_fonts\/[^"']+|\/media\/[^"']+)["']/g)) {
    add(m[1]);
  }

  return [...refs];
}

function pageSpecificInlineCss(styleBlocks, headEndApprox) {
  // Keep tiny page-scoped rules inline (justified critical). Large shared blocks
  // are extracted. Heuristic: blocks under 2 KB that look page-scoped.
  const keep = [];
  for (const b of styleBlocks) {
    if (b.css.includes("@font-face") || b.css.includes("@property")) continue;
    if (b.attrs.includes("ws-fonts")) continue;
    if (b.css.length > 2048) continue;
    if (/#home-page|#about-page|#pricing|#platform|padding:0!important/.test(b.css)) {
      keep.push(b.css.trim());
    } else if (
      b.css.length < 400 &&
      /data-ws-animate/.test(b.css)
    ) {
      // noscript animate fallback - keep as noscript in body, not head
    }
  }
  return keep;
}

async function writeFileEnsure(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

async function downloadAsset(pathname) {
  const dest = assetLocalPath(pathname);
  if (existsSync(dest)) return { pathname, status: "cached" };
  const url = ORIGIN + pathname;
  try {
    const buf = await fetchBuffer(url);
    await writeFileEnsure(dest, buf);
    return { pathname, status: "ok", bytes: buf.length };
  } catch (e) {
    return { pathname, status: "error", error: String(e.message || e) };
  }
}

async function buildFavicons() {
  const markUrl = ORIGIN + MARK_PATH;
  const webp = await fetchBuffer(markUrl);
  await writeFileEnsure(join(PUBLIC, "media", basename(MARK_PATH)), webp);

  const png180 = await sharp(webp).resize(180, 180, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const png32 = await sharp(webp).resize(32, 32, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const png16 = await sharp(webp).resize(16, 16, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  await writeFileEnsure(join(PUBLIC, "apple-touch-icon.png"), png180);
  await writeFileEnsure(join(PUBLIC, "favicon-32x32.png"), png32);
  await writeFileEnsure(join(PUBLIC, "favicon-16x16.png"), png16);
  // ICO: write PNG-based favicon.ico as 32x32 png bytes with .ico name is not ideal;
  // emit a real multi-size ICO via sharp not available - use 32x32 PNG copied as favicon.ico
  // and also keep PNG icons. Prefer packing a simple ICO manually.
  const ico = await encodeSimpleIco([
    { size: 16, png: png16 },
    { size: 32, png: png32 },
  ]);
  await writeFileEnsure(join(PUBLIC, "favicon.ico"), ico);
  return {
    source: MARK_PATH,
    note: "Derived from live triangul8-mark-triangle media asset (not a placeholder).",
  };
}

/** Minimal ICO encoder for PNG-compressed images (Vista+). */
async function encodeSimpleIco(images) {
  const count = images.length;
  const headerSize = 6 + count * 16;
  const pngs = images.map((i) => i.png);
  let offset = headerSize;
  const offsets = [];
  for (const p of pngs) {
    offsets.push(offset);
    offset += p.length;
  }
  const buf = Buffer.alloc(offset);
  buf.writeUInt16LE(0, 0);
  buf.writeUInt16LE(1, 2);
  buf.writeUInt16LE(count, 4);
  for (let i = 0; i < count; i++) {
    const size = images[i].size;
    const o = 6 + i * 16;
    buf.writeUInt8(size >= 256 ? 0 : size, o);
    buf.writeUInt8(size >= 256 ? 0 : size, o + 1);
    buf.writeUInt8(0, o + 2);
    buf.writeUInt8(0, o + 3);
    buf.writeUInt16LE(1, o + 4);
    buf.writeUInt16LE(32, o + 6);
    buf.writeUInt32LE(pngs[i].length, o + 8);
    buf.writeUInt32LE(offsets[i], o + 12);
  }
  for (let i = 0; i < count; i++) pngs[i].copy(buf, offsets[i]);
  return buf;
}

function cleanPageHtml(rawHtml, { path, cssHrefs, fontPreloads, sharedBehavior, redirectMap }) {
  const beforeHeadBytes = (() => {
    const i = rawHtml.indexOf("<head");
    const j = rawHtml.indexOf("</head>");
    if (i < 0 || j < 0) return 0;
    return Buffer.byteLength(rawHtml.slice(i, j + 7));
  })();

  // Rewrite legacy internal hrefs before parse so local static hosts without
  // _redirects support still resolve navigation.
  const preHtml = rewriteLegacyHrefs(rawHtml, redirectMap || new Map());
  const $ = cheerio.load(preHtml, { decodeEntities: false });

  // Apply home form iframe replacement statically (same as live patch)
  $("form.lead-form[data-form='home-demo']").each((_, el) => {
    const iframe = `
<div class="lead-form lead-form-embed" data-form="home-demo-crm">
<iframe title="Book a Demo - Triangul8" src="https://crm.sulus.ai/f/z17d2n9thb6ntje6xnnyzw7nhd8g2wqs" loading="lazy" referrerpolicy="no-referrer-when-downgrade" style="width:100%;min-height:560px;border:0;display:block;background:transparent;"></iframe>
</div>`;
    $(el).replaceWith(iframe);
  });

  $('a[href="https://www.triangul8.com/"], a[href="https://triangul8.com/"]').each(
    (_, el) => {
      $(el).attr("href", ORIGIN + "/");
    }
  );

  // Cloudflare email-protection assets are host-specific; drop them.
  $('script[src*="/cdn-cgi/"]').remove();
  $('a[href^="/cdn-cgi/"]').each((_, el) => {
    const $el = $(el);
    $el.replaceWith($el.text());
  });

  const jsonLd = collectJsonLd($, path);

  // Remove all JSON-LD from body/head; we re-emit one graph in head
  $('script[type="application/ld+json"]').remove();

  // Remove templates
  $("template#ws-head-scripts, template#ws-body-scripts").remove();
  $("template").each((_, el) => {
    const id = $(el).attr("id") || "";
    if (id.startsWith("ws-")) $(el).remove();
  });

  // Remove scripts to drop
  $("script").each((_, el) => {
    const src = $(el).attr("src") || "";
    const type = ($(el).attr("type") || "").toLowerCase();
    if (type === "application/ld+json") return;
    const code = $(el).html() || "";
    if (shouldDropScript(src, code)) $(el).remove();
  });

  // Extract page-specific tiny CSS before stripping styles
  const styleBlocks = extractStyleBlocks($.root().html() || rawHtml);
  const inlineKeep = pageSpecificInlineCss(styleBlocks);

  // Remove all style tags from head and large body styles; keep noscript animate
  $("style").each((_, el) => {
    const css = $(el).html() || "";
    const id = $(el).attr("id") || "";
    if (id === "ws-fonts") {
      $(el).remove();
      return;
    }
    if (css.length > 2048) {
      $(el).remove();
      return;
    }
    if (/:root\s*\{[^}]*--app-color-primary/.test(css)) {
      $(el).remove();
      return;
    }
    if (/@property|--tw-/.test(css) && css.length > 1000) {
      $(el).remove();
      return;
    }
    if (/--t8-navy|--bg-0/.test(css) && css.length > 1000) {
      $(el).remove();
      return;
    }
    // keep tiny page rules and animate fallbacks elsewhere
    if (!/#\w+-page|data-ws-animate|lead-form-embed/.test(css) && css.length > 500) {
      $(el).remove();
    }
  });

  // Rebuild head
  const headInner = buildCleanHead($, {
    canonicalPath: path,
    cssHrefs,
    fontPreloads,
    jsonLd,
  });
  // Add justified tiny inline critical/page CSS after stylesheets
  let headExtra = "";
  if (inlineKeep.length) {
    headExtra =
      "\n  <style data-critical-page>" +
      inlineKeep.join("\n") +
      "</style>";
  }
  $("head").html("\n  " + headInner + headExtra + "\n");

  // Append shared behavior scripts once at end of body (idempotent flags inside)
  for (const code of sharedBehavior) {
    $("body").append(`\n<script>\n${code}\n</script>\n`);
  }

  // Ensure lang
  if (!$("html").attr("lang")) $("html").attr("lang", "en-US");

  let out = $.html();
  // Cheerio may encode things; ensure doctype
  if (!/^<!DOCTYPE/i.test(out)) out = "<!DOCTYPE html>\n" + out;

  const afterHeadBytes = (() => {
    const i = out.indexOf("<head");
    const j = out.indexOf("</head>");
    if (i < 0 || j < 0) return 0;
    return Buffer.byteLength(out.slice(i, j + 7));
  })();

  return {
    html: out,
    beforeHeadBytes,
    afterHeadBytes,
    jsonLd,
  };
}

async function main() {
  console.log("Building Triangul8 cleaned snapshot (read-only crawl)...");
  await mkdir(CACHE, { recursive: true });
  await rm(PUBLIC, { recursive: true, force: true });
  await mkdir(PUBLIC, { recursive: true });
  await mkdir(join(PUBLIC, "assets"), { recursive: true });

  const sitemapXml = await readFile(SITEMAP, "utf8");
  const urls = parseSitemap(sitemapXml);
  console.log(`Sitemap URLs: ${urls.length}`);

  console.log("Classifying 200 vs redirects...");
  const { pages, redirects } = await classifyUrls(urls);
  console.log(`Pages (200): ${pages.length}; Redirects: ${redirects.length}`);

  const pagePaths = pages.map((p) => p.path);
  const mergedRedirects = [
    ...redirects,
    ...EXTRA_REDIRECTS.map(([from, to]) => ({ from, to, status: 301 })),
  ];
  const finalRedirects = finalizeRedirects(mergedRedirects, pagePaths);
  const redirectMap = new Map(finalRedirects.map((r) => [r.from, r.to]));

  // Use first page (home) as CSS source; hashes already confirmed shared
  const home = pages.find((p) => p.path === "/") || pages[0];
  const styles = extractStyleBlocks(home.html);
  // Head styles: 0 tokens, 1 platform, 2 fonts. Body: 3 theme, 4 brand, tiny page
  const tokensCss = styles[0]?.css || "";
  const platformCss = styles[1]?.css || "";
  const fontsRaw = styles.find((s) => s.attrs.includes("ws-fonts"))?.css || styles[2]?.css || "";
  const themeCss = styles[3]?.css || "";
  const brandCss = styles[4]?.css || "";

  const { css: fontsCss, kept, dropped } = pruneFontFaces(fontsRaw);
  console.log(
    `Font-face prune: kept ${kept.length} latin(+ext) comments, dropped ${dropped.length} subset faces`
  );

  const { patchCss, behaviorScripts } = extractPatchCssAndBehavior(home.html);
  const patchCombined = patchCss.join("\n\n");

  // @property: all 65 referenced in platform CSS via var()/assignment; keep.
  const siteCss = [
    "/* Triangul8 snapshot: theme tokens + platform + fonts + pin patches */",
    "/* Generated from live site; private preview only. */",
    tokensCss,
    platformCss,
    fontsCss,
    "\n/* --- pin patch CSS (was JS-injected) --- */\n",
    patchCombined,
  ].join("\n\n");

  const brandFileCss = [
    "/* Triangul8 snapshot: page theme + brand stylesheet */",
    themeCss,
    brandCss,
  ].join("\n\n");

  const siteHash = shortHash(siteCss);
  const brandHash = shortHash(brandFileCss);
  const siteHref = `/assets/site.${siteHash}.css`;
  const brandHref = `/assets/brand.${brandHash}.css`;
  await writeFile(join(PUBLIC, "assets", `site.${siteHash}.css`), siteCss);
  await writeFile(join(PUBLIC, "assets", `brand.${brandHash}.css`), brandFileCss);

  // Above-fold font preloads from original head (filter to files we still ship)
  const preloadFonts = [
    ...home.html.matchAll(
      /rel="preload"[^>]*href="(\/_fonts\/[^"]+\.woff2)"[^>]*as="font"/g
    ),
  ].map((m) => m[1]);
  // Also match href-first order
  const preloadFonts2 = [
    ...home.html
      .slice(0, home.html.indexOf("</head>"))
      .matchAll(/href="(\/_fonts\/[^"]+\.woff2)"/g),
  ].map((m) => m[1]);
  const fontPreloads = [...new Set([...preloadFonts, ...preloadFonts2])].filter(
    (href) => siteCss.includes(href)
  );
  console.log("Font preloads:", fontPreloads);

  console.log("Building favicons from logo mark...");
  const faviconInfo = await buildFavicons();

  // Collect assets across all pages
  const allAssets = new Set([MARK_PATH, ...fontPreloads]);
  for (const href of [...siteCss.matchAll(/url\(([^)]+)\)/g)].map((m) =>
    m[1].replace(/['"]/g, "").split("?")[0]
  )) {
    if (href.startsWith("/")) allAssets.add(href);
  }
  for (const href of [...brandFileCss.matchAll(/url\(([^)]+)\)/g)].map((m) =>
    m[1].replace(/['"]/g, "").split("?")[0]
  )) {
    if (href.startsWith("/")) allAssets.add(href);
  }

  const pageReports = [];
  console.log("Cleaning pages...");
  for (const page of pages.sort((a, b) => a.path.localeCompare(b.path))) {
    const refs = collectAssetRefs(page.html, [siteCss, brandFileCss]);
    for (const r of refs) allAssets.add(r);

    const cleaned = cleanPageHtml(page.html, {
      path: page.path,
      cssHrefs: [siteHref, brandHref],
      fontPreloads,
      sharedBehavior: behaviorScripts,
      redirectMap,
    });
    const outPath = htmlOutPath(page.path);
    await writeFileEnsure(outPath, cleaned.html);
    pageReports.push({
      path: page.path,
      beforeHeadBytes: cleaned.beforeHeadBytes,
      afterHeadBytes: cleaned.afterHeadBytes,
      beforeHtmlBytes: page.bytes,
      afterHtmlBytes: Buffer.byteLength(cleaned.html),
    });
    process.stdout.write(".");
  }
  console.log(`\nWrote ${pageReports.length} pages`);

  console.log(`Downloading ${allAssets.size} assets...`);
  const assetResults = await mapPool([...allAssets], CONCURRENCY, downloadAsset);
  const assetErrors = assetResults.filter((a) => a.status === "error");
  console.log(
    `Assets ok=${assetResults.filter((a) => a.status !== "error").length} err=${assetErrors.length}`
  );
  if (assetErrors.length) {
    console.warn(
      "Missing assets:",
      assetErrors.slice(0, 20).map((e) => e.pathname)
    );
  }

  // feed.xml (linked from head alternate)
  try {
    const feed = await fetchBuffer(ORIGIN + "/feed.xml");
    await writeFile(join(PUBLIC, "feed.xml"), feed);
    console.log(`Wrote feed.xml (${feed.length} bytes)`);
  } catch (e) {
    console.warn("feed.xml fetch failed:", e.message || e);
  }

  // _redirects (Cloudflare Pages)
  const redirLines = [
    "# Cloudflare Pages redirects for legacy Triangul8 paths",
    "# Vercel equivalent: vercel.json redirects array with permanent:true",
    "# (also see public/vercel.json)",
    ...finalRedirects.map((r) => `${r.from}  ${r.to}  301`),
  ];
  await writeFile(join(PUBLIC, "_redirects"), redirLines.join("\n") + "\n");

  // vercel.json companion for the same redirects
  const vercel = {
    redirects: finalRedirects.map((r) => ({
      source: r.from,
      destination: r.to,
      permanent: true,
    })),
    headers: [
      {
        source: "/(.*)",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/assets/(.*)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ],
  };
  await writeFile(
    join(PUBLIC, "vercel.json"),
    JSON.stringify(vercel, null, 2) + "\n"
  );

  // _headers (Cloudflare Pages)
  const headers = `/*
  X-Robots-Tag: noindex, nofollow
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/favicon.ico
  Cache-Control: public, max-age=86400

/favicon-*.png
  Cache-Control: public, max-age=86400

/apple-touch-icon.png
  Cache-Control: public, max-age=86400
`;
  await writeFile(join(PUBLIC, "_headers"), headers);

  await writeFile(
    join(PUBLIC, "robots.txt"),
    `# Private preview snapshot of triangul8.ai - do not index
User-agent: *
Disallow: /
`
  );

  // Manifest for verify / README
  const manifest = {
    generatedAt: new Date().toISOString(),
    origin: ORIGIN,
    pageCount: pages.length,
    redirectCount: finalRedirects.length,
    css: {
      site: { href: siteHref, bytes: Buffer.byteLength(siteCss) },
      brand: { href: brandHref, bytes: Buffer.byteLength(brandFileCss) },
    },
    fontPreloads,
    favicon: faviconInfo,
    fontPrune: { keptLabels: [...new Set(kept)], droppedCount: dropped.length },
    propertyRules: "All 65 @property rules are referenced in platform CSS; none removed.",
    pages: pageReports,
    redirects: finalRedirects,
    assetErrors: assetErrors.map((e) => e.pathname),
    removed: [
      "GTM (GTM-KJ499P4L)",
      "GA4 (G-EEQWX2B5QG)",
      "SulusPins widget.js",
      "ws-head-scripts / ws-body-scripts templates",
      "Platform tenantSlug runtime (template mover / analytics / A-B)",
      "JS client redirect for /persona-driven-content-automation-platform",
      "Inline head CSS (~81 KB) moved external",
      "Non-latin @font-face subsets",
      "robots index,follow (replaced with noindex,nofollow)",
    ],
    preserved: [
      "Titles, meta descriptions, OG/Twitter tags (values kept)",
      "Visual CSS (platform + brand + pin patches)",
      "Behavioral JS (nav, accordions/reveal, forms embed activator, animations, pin DOM fixes)",
      "CRM form iframe endpoints (live crm.sulus.ai; never submitted by this tool)",
      "Images and latin font files actually referenced",
      "JSON-LD facts (email left as info@triangul8.com); URLs rewritten .com -> .ai",
      "google-site-verification content value",
    ],
  };
  await writeFile(
    join(ROOT, "build-manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n"
  );
  await writeFile(
    join(PUBLIC, "snapshot-manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n"
  );

  console.log("Done.");
  console.log(
    `CSS site=${manifest.css.site.bytes}B brand=${manifest.css.brand.bytes}B`
  );
  const avgBefore =
    pageReports.reduce((a, p) => a + p.beforeHeadBytes, 0) / pageReports.length;
  const avgAfter =
    pageReports.reduce((a, p) => a + p.afterHeadBytes, 0) / pageReports.length;
  console.log(
    `Avg head bytes before=${avgBefore.toFixed(0)} after=${avgAfter.toFixed(0)}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
