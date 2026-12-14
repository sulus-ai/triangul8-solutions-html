/**
 * Shared document head for the Triangul8 snapshot.
 *
 * Preview and this branch stay noindex. Analytics and the Search Console
 * verification meta render only when TRIANGUL8_PRODUCTION=1.
 * Indexing stays off unless TRIANGUL8_ALLOW_INDEX=1 as well. Do not set that
 * until Josh approves turning indexing on.
 *
 * GA4 G-EEQWX2B5QG is not inside the published GTM-KJ499P4L container
 * (gtm.js checked 2026-12-14: the measurement id is absent). The direct
 * gtag config is what the live site uses, so production emits both. Adding
 * the same measurement id inside GTM later would double-count.
 */
export const GTM_ID = "GTM-KJ499P4L";
export const GA4_ID = "G-EEQWX2B5QG";
export const GOOGLE_SITE_VERIFICATION =
  "XRKNC6mhKozAALRMZ7EAgXk_JNZLxb7WT52ZWQf8fbg";

export function isProduction() {
  return process.env.TRIANGUL8_PRODUCTION === "1";
}

export function allowIndex() {
  return isProduction() && process.env.TRIANGUL8_ALLOW_INDEX === "1";
}

function escAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function analyticsHeadHtml() {
  if (!isProduction()) return "";
  return [
    `<script data-t8-analytics="gtm">(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':`,
    `new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],`,
    `j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=`,
    `'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);`,
    `})(window,document,'script','dataLayer','${GTM_ID}');</script>`,
    `<script async src="https://www.googletagmanager.com/gtag/js?id=${GA4_ID}" data-t8-analytics="ga4"></script>`,
    `<script data-t8-analytics="ga4-config">`,
    `window.dataLayer = window.dataLayer || [];`,
    `function gtag(){dataLayer.push(arguments);}`,
    `gtag('js', new Date());`,
    `gtag('config', '${GA4_ID}');`,
    `</script>`,
  ].join("\n  ");
}

export function analyticsBodyHtml() {
  if (!isProduction()) return "";
  return `<noscript data-t8-analytics="gtm-noscript"><iframe src="https://www.googletagmanager.com/ns.html?id=${GTM_ID}" height="0" width="0" style="display:none;visibility:hidden" title="Google Tag Manager"></iframe></noscript>`;
}

/**
 * Jesse's order: charset, viewport, title, description, canonical,
 * verification (production only), preloads, stylesheets, OG/Twitter, JSON-LD.
 * Robots sits after canonical so preview stays noindex.
 * GTM and GA4, when enabled, sit after viewport (as high as a valid head allows).
 * Icons, theme-color, and the RSS alternate follow JSON-LD.
 */
export function renderHead(fields) {
  const lines = [];
  lines.push('<meta charset="utf-8">');
  lines.push(
    '<meta name="viewport" content="width=device-width, initial-scale=1">'
  );
  const analytics = analyticsHeadHtml();
  if (analytics) lines.push(analytics);
  lines.push(`<title>${escHtml(fields.title || "Triangul8")}</title>`);
  const description = (fields.description || "").trim();
  if (description) {
    lines.push(
      `<meta name="description" content="${escAttr(description)}">`
    );
  }
  lines.push(
    `<link rel="canonical" href="${escAttr(fields.canonical)}">`
  );
  lines.push(
    `<meta name="robots" content="${allowIndex() ? "index, follow" : "noindex, nofollow"}">`
  );
  if (isProduction()) {
    lines.push(
      `<meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION}">`
    );
  }
  for (const href of fields.fontPreloads || []) {
    lines.push(
      `<link rel="preload" as="font" type="font/woff2" href="${escAttr(href)}" crossorigin>`
    );
  }
  for (const href of fields.cssHrefs || []) {
    lines.push(`<link rel="stylesheet" href="${escAttr(href)}">`);
  }

  const og = fields.og || {};
  lines.push(`<meta property="og:type" content="${escAttr(og.type || "website")}">`);
  lines.push(`<meta property="og:url" content="${escAttr(og.url || fields.canonical)}">`);
  lines.push(
    `<meta property="og:title" content="${escAttr(og.title || fields.title || "Triangul8")}">`
  );
  const ogDesc = (og.description || description || "").trim();
  if (ogDesc) {
    lines.push(
      `<meta property="og:description" content="${escAttr(ogDesc)}">`
    );
  }
  lines.push(
    `<meta property="og:site_name" content="${escAttr(og.site_name || "Triangul8")}">`
  );
  lines.push(
    `<meta property="og:locale" content="${escAttr(og.locale || "en_US")}">`
  );
  if (og.image) {
    lines.push(`<meta property="og:image" content="${escAttr(og.image)}">`);
  }

  const tw = fields.twitter || {};
  lines.push(
    `<meta name="twitter:card" content="${escAttr(tw.card || "summary")}">`
  );
  lines.push(
    `<meta name="twitter:title" content="${escAttr(tw.title || fields.title || "Triangul8")}">`
  );
  const twDesc = (tw.description || description || "").trim();
  if (twDesc) {
    lines.push(
      `<meta name="twitter:description" content="${escAttr(twDesc)}">`
    );
  }
  if (tw.image) {
    lines.push(`<meta name="twitter:image" content="${escAttr(tw.image)}">`);
  }

  const json = fields.jsonLdRaw
    ? fields.jsonLdRaw
    : JSON.stringify(fields.jsonLd || {});
  lines.push(`<script type="application/ld+json">${json}</script>`);

  if (fields.themeColor) {
    lines.push(
      `<meta name="theme-color" content="${escAttr(fields.themeColor)}">`
    );
  }
  lines.push('<link rel="icon" href="/favicon.ico" sizes="any">');
  lines.push(
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">'
  );
  lines.push(
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">'
  );
  lines.push(
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">'
  );
  if (fields.rss) {
    lines.push(
      `<link rel="alternate" type="application/rss+xml" title="${escAttr(fields.rss.title || "Triangul8 Blog")}" href="${escAttr(fields.rss.href || "/feed.xml")}">`
    );
  }
  return lines.join("\n  ");
}
