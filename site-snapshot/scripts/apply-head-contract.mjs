#!/usr/bin/env node
/**
 * Rewrite committed snapshot HTML to the head contract.
 * Does not crawl the live site. Does not submit forms.
 * Production analytics stay off unless TRIANGUL8_PRODUCTION=1.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, unlink } from "node:fs/promises";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allowIndex,
  analyticsBodyHtml,
  isProduction,
  renderHead,
} from "./head-contract.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
// TRIANGUL8_PUBLIC_DIR lets the production build run in its own folder so the
// committed noindex preview in public/ stays untouched.
const PUBLIC = join(ROOT, process.env.TRIANGUL8_PUBLIC_DIR || "public");

function shortHash(s) {
  return createHash("sha1").update(s).digest("hex").slice(0, 10);
}

async function walkHtml(dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) await walkHtml(p, out);
    else if (ent.name === "index.html") out.push(p);
  }
  return out;
}

function attr(tag, name) {
  const re = new RegExp(
    name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '="([^"]*)"',
    "i"
  );
  const m = tag.match(re);
  return m ? decodeBasic(m[1]) : "";
}

function decodeBasic(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function collectStyleBlocks(html) {
  const blocks = [];
  const re = /<style([^>]*)>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || "";
    const css = m[2].trim();
    const inNoscript = /<noscript[^>]*>[\s\S]*$/i.test(html.slice(0, m.index));
    const keep =
      /data-critical-page/.test(attrs) ||
      /is:global/.test(attrs) ||
      (/^#[a-z0-9-]+-page\{/i.test(css) && !inNoscript);
    if (keep && css) blocks.push(css);
  }
  return blocks;
}

function stripMovedStyles(html) {
  return html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (full, attrs, css, offset) => {
    const before = html.slice(Math.max(0, offset - 48), offset);
    if (/<noscript[^>]*>\s*$/i.test(before)) return full;
    const body = css.trim();
    if (
      /data-critical-page/.test(attrs) ||
      /is:global/.test(attrs) ||
      /^#[a-z0-9-]+-page\{/i.test(body)
    ) {
      return "";
    }
    return full;
  });
}

function fixDecorativeAlts(html) {
  let cleared = 0;
  let kept = 0;
  const next = html.replace(/<img\b[^>]*alt="Triangul8"[^>]*>/g, (tag, offset) => {
    const pre = html.slice(Math.max(0, offset - 220), offset);
    if (/class="wordmark"/.test(pre)) {
      kept += 1;
      return tag;
    }
    const post = html.slice(offset + tag.length, offset + tag.length + 280);
    const labeled =
      /mnio-logo|io-logo/.test(pre) ||
      /<h[1-6]\b/.test(post) ||
      /<strong>/.test(post) ||
      /class="mnio-n"/.test(post);
    if (!labeled) {
      kept += 1;
      return tag;
    }
    cleared += 1;
    return tag.replace('alt="Triangul8"', 'alt=""');
  });
  return { html: next, cleared, kept };
}

function ensurePageTitle(html) {
  if (/<h1\b/i.test(html)) return html;
  const title = (html.match(/<title>([^<]*)<\/title>/i) || [, ""])[1];
  const stem = title.replace(/\s*\|\s*Triangul8\s*$/i, "").trim();
  if (!stem) return html;
  if (!/<main id="main"[^>]*>\s*<\/main>/i.test(html)) return html;
  const safe = stem
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return html.replace(
    /<main id="main"([^>]*)>\s*<\/main>/i,
    `<main id="main"$1><h1 class="t8-page-title">${safe}</h1></main>`
  );
}

const CANONICAL_OVERRIDES = {
  "https://www.triangul8.ai/solutions-aeo-seo":
    "https://www.triangul8.ai/solutions/aeo-seo",
  "https://www.triangul8.ai/solutions-persona-engine":
    "https://www.triangul8.ai/solutions/persona-engine",
};

function parseHead(headInner) {
  const title = decodeBasic((headInner.match(/<title>([^<]*)<\/title>/i) || [, "Triangul8"])[1]);
  const description = attr(
    (headInner.match(/<meta name="description"[^>]*>/i) || [""])[0],
    "content"
  );
  const canonical = attr(
    (headInner.match(/<link rel="canonical"[^>]*>/i) || [""])[0],
    "href"
  );
  const themeColor =
    attr((headInner.match(/<meta name="theme-color"[^>]*>/i) || [""])[0], "content") ||
    "#000C1B";
  const fontPreloads = [
    ...headInner.matchAll(
      /<link rel="preload"[^>]*href="([^"]+)"[^>]*>/gi
    ),
  ]
    .map((m) => m[1])
    .filter((href) => href.includes("/_fonts/"));
  const cssHrefs = [...headInner.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/gi)].map(
    (m) => m[1]
  );
  const og = {
    type: attr((headInner.match(/<meta property="og:type"[^>]*>/i) || [""])[0], "content"),
    url: attr((headInner.match(/<meta property="og:url"[^>]*>/i) || [""])[0], "content"),
    title: attr((headInner.match(/<meta property="og:title"[^>]*>/i) || [""])[0], "content"),
    description: attr(
      (headInner.match(/<meta property="og:description"[^>]*>/i) || [""])[0],
      "content"
    ),
    site_name: attr(
      (headInner.match(/<meta property="og:site_name"[^>]*>/i) || [""])[0],
      "content"
    ),
    locale: attr((headInner.match(/<meta property="og:locale"[^>]*>/i) || [""])[0], "content"),
    image: attr((headInner.match(/<meta property="og:image"[^>]*>/i) || [""])[0], "content"),
  };
  const twitter = {
    card: attr((headInner.match(/<meta name="twitter:card"[^>]*>/i) || [""])[0], "content"),
    title: attr((headInner.match(/<meta name="twitter:title"[^>]*>/i) || [""])[0], "content"),
    description: attr(
      (headInner.match(/<meta name="twitter:description"[^>]*>/i) || [""])[0],
      "content"
    ),
    image: attr((headInner.match(/<meta name="twitter:image"[^>]*>/i) || [""])[0], "content"),
  };
  const jsonLdRaw = (headInner.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i
  ) || [, ""])[1];
  const rssTag = (headInner.match(/<link rel="alternate"[^>]*rss\+xml[^>]*>/i) || [""])[0];
  const rss = rssTag
    ? { title: attr(rssTag, "title"), href: attr(rssTag, "href") }
    : null;
  return {
    title,
    description,
    canonical,
    themeColor,
    fontPreloads,
    cssHrefs,
    og,
    twitter,
    jsonLdRaw,
    rss,
  };
}

const FOCUS_AND_TITLE_CSS = `
/* Keyboard focus. Resting colors and layout are unchanged. */
a:focus-visible,
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
summary:focus-visible,
.nav-mega-trigger:focus-visible,
.btn:focus-visible {
  outline: 2px solid #0674FB !important;
  outline-offset: 2px !important;
}
#main:focus-visible {
  outline: 2px solid #0674FB !important;
  outline-offset: 2px !important;
}
main > h1.t8-page-title {
  font-size: 2.25rem;
  line-height: 1.15;
  font-weight: 700;
  margin: 3rem auto 2rem;
  max-width: 720px;
  padding: 0 1.5rem;
  color: #14161F;
}
`;

async function rewriteCss(pageCssBlocks) {
  const assetsDir = join(PUBLIC, "assets");
  const names = (await readdir(assetsDir)).filter((n) => n.startsWith("site.") && n.endsWith(".css"));
  if (names.length !== 1) throw new Error(`expected one site css, found ${names.join(",")}`);
  const oldName = names[0];
  let css = await readFile(join(assetsDir, oldName), "utf8");
  const existingPage = css.match(
    /\/\* page-rules:start \*\/([\s\S]*?)\/\* page-rules:end \*\//
  );
  css = css.replace(
    /\n?\/\* t8-review-additions:start \*\/[\s\S]*?\/\* t8-review-additions:end \*\/\n?/g,
    "\n"
  );
  const unique = [...new Set(pageCssBlocks.map((b) => b.trim()).filter(Boolean))];
  const pageSource = unique.length
    ? unique.join("\n")
    : existingPage
      ? existingPage[1].trim()
      : "";
  const additions = `
/* t8-review-additions:start */
/* page-rules:start */
${pageSource}
/* page-rules:end */
${FOCUS_AND_TITLE_CSS}
/* t8-review-additions:end */
`;
  css = css.trimEnd() + "\n" + additions;
  const hash = shortHash(css);
  const newName = `site.${hash}.css`;
  await writeFile(join(assetsDir, newName), css);
  if (newName !== oldName) await unlink(join(assetsDir, oldName));
  return { oldHref: `/assets/${oldName}`, newHref: `/assets/${newName}`, bytes: Buffer.byteLength(css) };
}

function headOrderOk(head) {
  const needles = [
    "charset",
    'name="viewport"',
    "<title>",
    'rel="canonical"',
    'name="robots"',
    'rel="preload"',
    'rel="stylesheet"',
    'property="og:type"',
    'name="twitter:card"',
    "application/ld+json",
  ];
  let at = -1;
  for (const n of needles) {
    const i = head.indexOf(n);
    if (i < 0 || i < at) return false;
    at = i;
  }
  if (head.includes("<style")) return false;
  if (head.includes("google-site-verification") && !isProduction()) return false;
  if (head.includes("googletagmanager") && !isProduction()) return false;
  if (allowIndex()) {
    if (head.includes("noindex")) return false;
    if (!head.includes('content="index, follow"')) return false;
  } else if (!head.includes('content="noindex, nofollow"')) return false;
  return true;
}

function pagePathFromIndex(rel) {
  const norm = rel.split(sep).join("/");
  if (norm === "index.html") return "/";
  if (!norm.endsWith("/index.html")) return null;
  return "/" + norm.slice(0, -"/index.html".length);
}

function redirectRows(live, pagePaths) {
  const rows = [];
  const seen = new Set();
  const add = (from, to) => {
    if (!from.startsWith("/") || from === to || seen.has(from)) return;
    seen.add(from);
    rows.push({ from, to });
  };
  for (const r of live) add(r.from, r.to);
  for (const r of live) {
    if (r.from.endsWith("/")) continue;
    add(r.from + "/", r.to);
    if (!r.from.includes(".")) add(r.from + ".html", r.to);
  }
  add("/index.html", "/");
  for (const p of pagePaths) {
    if (p === "/") continue;
    add(p + "/", p);
    add(p + ".html", p);
  }
  return rows;
}

export async function writeRedirectsAndHeaders() {
  const live = JSON.parse(await readFile(join(ROOT, "redirects.live.json"), "utf8"));
  const pagePaths = [];
  async function walk(dir) {
    for (const ent of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) await walk(full);
      else if (ent.name === "index.html") {
        const p = pagePathFromIndex(relative(PUBLIC, full));
        if (p) pagePaths.push(p);
      }
    }
  }
  await walk(PUBLIC);
  pagePaths.sort();
  const rows = redirectRows(live, pagePaths);
  const lines = [
    "# Cloudflare Pages redirects. Sources must be relative paths.",
    "# An absolute https://triangul8.ai/* source is skipped by Pages and wrangler.",
    "# Apex to www is in vercel.json. On Cloudflare it needs a Redirect Rule. Josh decides.",
    "# Each target is the final HTTP 200 on https://www.triangul8.ai on 2026-12-14.",
    "# Slash and .html variants go straight to that final URL so they do not chain.",
    ...rows.map((r) => `${r.from}  ${r.to}  301`),
  ];
  await writeFile(join(PUBLIC, "_redirects"), lines.join("\n") + "\n");

  const vercel = {
    redirects: [
      ...rows.map((r) => ({
        source: r.from,
        has: [{ type: "host", value: "triangul8.ai" }],
        destination: "https://www.triangul8.ai" + r.to,
        statusCode: 301,
      })),
      {
        source: "/",
        has: [{ type: "host", value: "triangul8.ai" }],
        destination: "https://www.triangul8.ai/",
        statusCode: 301,
      },
      {
        source: "/:path+",
        has: [{ type: "host", value: "triangul8.ai" }],
        destination: "https://www.triangul8.ai/:path+",
        statusCode: 301,
      },
      ...rows.map((r) => ({
        source: r.from,
        destination: r.to,
        statusCode: 301,
      })),
    ],
    headers: [
      {
        source: "/(.*)",
        headers: [
          ...(allowIndex() ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow" }]),
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "geolocation=(), microphone=(), camera=()" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        ],
      },
      {
        source: "/assets/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/_fonts/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/media/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ],
  };
  await writeFile(join(PUBLIC, "vercel.json"), JSON.stringify(vercel, null, 2) + "\n");

  const headers = `/*
${allowIndex() ? "" : "  X-Robots-Tag: noindex, nofollow\n"}  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: geolocation=(), microphone=(), camera=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Cache-Control: public, max-age=0, must-revalidate

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/_fonts/*
  Cache-Control: public, max-age=31536000, immutable

/media/*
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
    allowIndex()
      ? `# triangul8.ai production robots.
User-agent: *
Allow: /

Sitemap: https://www.triangul8.ai/sitemap.xml
`
      : `# Preview snapshot of triangul8.ai. Do not index.
# Production robots live in site-snapshot/production/robots.txt and are not served.
User-agent: *
Disallow: /

`
  );
}

async function writeSitemap(pages) {
  const locs = [];
  for (const file of pages) {
    const html = await readFile(file, "utf8");
    const m = html.match(/rel="canonical" href="([^"]+)"/);
    if (m) locs.push(m[1]);
  }
  const unique = [...new Set(locs)].sort();
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...unique.map((loc) => `  <url><loc>${loc}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
  await writeFile(join(PUBLIC, "sitemap.xml"), body);
  return unique.length;
}

export async function applyHeadContract() {
  const files = await walkHtml(PUBLIC);
  const pageCss = [];
  const parsed = [];
  for (const file of files) {
    const html = await readFile(file, "utf8");
    pageCss.push(...collectStyleBlocks(html));
    parsed.push({ file, html });
  }
  const cssInfo = await rewriteCss(pageCss);
  let bad = 0;
  let titlesAdded = 0;
  let altsCleared = 0;
  let missingDesc = 0;
  const dupCanon = [];
  for (const { file, html } of parsed) {
    let next = stripMovedStyles(html);
    const headMatch = next.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
    if (!headMatch) throw new Error("no head " + file);
    const fields = parseHead(headMatch[1]);
    const preferred = CANONICAL_OVERRIDES[fields.canonical];
    if (preferred && preferred !== fields.canonical) {
      fields.jsonLdRaw = fields.jsonLdRaw.split(fields.canonical).join(preferred);
      fields.og.url = preferred;
      fields.canonical = preferred;
    }
    fields.cssHrefs = fields.cssHrefs.map((href) =>
      href === cssInfo.oldHref || /\/assets\/site\.[a-f0-9]+\.css$/.test(href)
        ? cssInfo.newHref
        : href
    );
    if (!fields.description) missingDesc += 1;
    const head = renderHead(fields);
    next = next.replace(/<head[^>]*>[\s\S]*?<\/head>/i, `<head>\n  ${head}\n</head>`);
    const beforeH1 = /<h1\b/i.test(next);
    next = ensurePageTitle(next);
    if (!beforeH1 && /<h1\b/i.test(next)) titlesAdded += 1;
    const alt = fixDecorativeAlts(next);
    next = alt.html;
    altsCleared += alt.cleared;
    if (isProduction()) {
      const body = analyticsBodyHtml();
      if (body && !next.includes("gtm-noscript")) {
        next = next.replace(/<body([^>]*)>/i, `<body$1>\n${body}`);
      }
    } else {
      next = next.replace(/\s*<noscript data-t8-analytics="gtm-noscript">[\s\S]*?<\/noscript>/g, "");
    }
    const newHead = next.match(/<head[^>]*>[\s\S]*?<\/head>/i)[0];
    if (!headOrderOk(newHead)) {
      bad += 1;
      console.error("HEAD ORDER FAIL", file);
    }
    if (fields.canonical && /solutions-(aeo-seo|persona-engine)/.test(fields.canonical)) {
      dupCanon.push(fields.canonical);
    }
    await writeFile(file, next);
  }
  await writeRedirectsAndHeaders();
  const sitemapCount = await writeSitemap(files);
  console.log(
    JSON.stringify(
      {
        pages: files.length,
        production: isProduction(),
        css: cssInfo,
        badHeads: bad,
        titlesAdded,
        altsCleared,
        missingDesc,
        dupCanon,
        sitemapCount,
        pageCssBlocks: new Set(pageCss).size,
      },
      null,
      2
    )
  );
  if (bad) process.exit(1);
}

const invokedDirectly =
  process.argv[1] && process.argv[1].endsWith("apply-head-contract.mjs");
if (invokedDirectly) {
  applyHeadContract().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
