# Triangul8 go-live plan

This plan is not executed here. Nothing in this branch changes DNS, the live site, SulusCRM, or the Sulus Sites platform. Do not merge it as a cutover.

Audit pin: https://pins.sulus.ai/admin/reports/rpt_564371a8a00140d787e2e946c6f31ec2

A plain GET of that URL on 2026-12-14 returned HTTP 200 and a page titled SulusPin Admin, with no readable report body. This plan does not invent pin contents.

## What this branch is

`site-snapshot/public` is a static copy of https://www.triangul8.ai. Preview stays `noindex`. GTM, GA4, and the Google verification meta are implemented behind `TRIANGUL8_PRODUCTION` and that flag is off in the committed HTML.

Canonical host on every page is already `https://www.triangul8.ai`.

## Host choice

Use `www.triangul8.ai` as the only public host.

Checked on 2026-12-14:

| Request | Result |
|---|---|
| `https://www.triangul8.ai/` | 200 |
| `https://triangul8.ai/` | 200, no redirect to www |
| `http://www.triangul8.ai/` | 301 to `https://www.triangul8.ai/` |
| `http://triangul8.ai/` | 301 to `https://triangul8.ai/` (stays on the apex) |
| `https://triangul8.com/` and `https://www.triangul8.com/` | 404 |

Recommended 301, only after Josh approves the DNS cutover:

`https://triangul8.ai/*` and `http://triangul8.ai/*` to `https://www.triangul8.ai/:splat` (301), in one hop.

Cloudflare Pages ignores an absolute source in `_redirects` (wrangler logs "Only relative URLs are allowed" and skips it). That line was removed. `public/vercel.json` has the apex map, including legacy paths sent straight to the final www URL so they do not chain. On Cloudflare this is a Redirect Rule Josh has to add. It is not live today. The rule has to run as one hop, including from `http://`, or Always Use HTTPS turns `http://triangul8.ai/blog` into `https://triangul8.ai/blog` and then a second 301.

`triangul8.com` website URLs in the live JSON-LD 404. The snapshot graph already uses `https://www.triangul8.ai` for those website URLs. The email `info@triangul8.com` is unchanged because that is the live value, not a website host.

## Analytics and verification

Live pages do not put GTM or GA4 in the raw `<head>`. They sit in a `<template id="ws-head-scripts">` in the body, which a platform script moves into the head. That template contains:

- `google-site-verification` content `XRKNC6mhKozAALRMZ7EAgXk_JNZLxb7WT52ZWQf8fbg` (already public on the live HTML)
- `https://www.googletagmanager.com/gtm.js?id=GTM-KJ499P4L`
- `https://www.googletagmanager.com/gtag/js?id=G-EEQWX2B5QG` and `gtag('config', 'G-EEQWX2B5QG')`

The published container `https://www.googletagmanager.com/gtm.js?id=GTM-KJ499P4L` was fetched on 2026-12-14. The measurement id `G-EEQWX2B5QG` is not in that file. GA4 does not fire through the container. Shipping only GTM would drop GA4. Shipping GTM plus the direct `gtag('config')` matches live and does not double-count, unless someone later adds the same measurement id inside the container. Do not add it in both places.

When `TRIANGUL8_PRODUCTION=1`, the head gets the official GTM snippet (as high as a valid head allows, after charset and viewport) and the GA4 config. The GTM noscript iframe is the first node in `<body>`. Verification meta sits after the canonical, before font preloads.

This branch does not set the flag. Indexing is a second switch, `TRIANGUL8_ALLOW_INDEX=1`, and it is also off. `public/robots.txt` is `Disallow: /`. The production file `site-snapshot/production/robots.txt` is not served.

## SulusPins widget

Live also loads `https://pins.sulus.ai/widget.js` from `ws-body-scripts`. This branch does not load it. Josh decides whether production should. Do not turn it on as part of the head cleanup.

## Redirects

Live sitemap: 85 URLs (`https://www.triangul8.ai/sitemap.xml`).

HTTP GET with redirects not followed, on 2026-12-14:

- 63 URLs returned 200
- 56 unique paths returned 301, and each chain ended on a 200 page

The Sulus Sites redirect list for tenant `triangul8-launch` reported total 60. The API page size is 50 and the available read did not accept a second page. The HTTP count of 56 is the one carried in `_redirects`. The earlier snapshot had 38 of those 56. The 38 matched the live final URL. The missing 18 are now included. Disabled platform rows were not copied.

These two URLs still return 200 and their HTML matches the nested pages:

- `/solutions-aeo-seo` same as `/solutions/aeo-seo`
- `/solutions-persona-engine` same as `/solutions/persona-engine`

They are not 301s on the live site, so this branch does not 301 them. Their canonical and `og:url` point at the nested URL. `sitemap.xml` lists 61 canonical URLs (63 pages, with those two folded in).

GitHub Pages will not apply `_redirects`. Cloudflare Pages and Vercel will.

## Forms

CRM iframes stay on `https://crm.sulus.ai`. Fourteen distinct form URLs in the snapshot all returned HTTP 200. The HTML shell is a Next.js app titled Triangul8. The form markup is client-rendered, so the POST URL is not in the first response. No form was submitted.

Checked against live HTML (ids only) for `/`, `/pricing`, `/about`, `/demo`, and `/platform`. The snapshot iframe URLs match.

## Performance

Lighthouse 13.8.0 on 2026-12-14, local `python3 -m http.server` (no gzip, no CDN), mobile default:

| Page | Performance | Accessibility | Best practices | SEO |
|---|---:|---:|---:|---:|
| home | 87 | 91 | 100 | 69 |
| pricing | 75 | 94 | 100 | 69 |
| about | 90 | 95 | 100 | 69 |
| platform | 89 | 95 | 100 | 69 |

The SEO score is 69 because every page is `noindex`. The only failing SEO audit on these four pages was "Page is blocked from indexing". That is intentional on this branch.

Largest Contentful Paint was 3.2s home, 5.0s pricing, 2.9s about, 3.0s platform. Unused CSS estimated by Lighthouse: about 200 KB of `brand.css` and about 41 KB of `site.css` on the home page. `brand.css` is 226,661 bytes raw and 36,556 bytes gzip. `site.css` is 93,848 bytes raw and 15,956 bytes gzip after the inline rules were moved in and the template-nav rules were restored. Those unused rules were not deleted. Class names are toggled from page scripts, and a purge could change layout. Fonts use `font-display: swap`. Four woff2 files are preloaded.

A production host that gzips and caches `/assets/*` for a year will beat these local numbers. Do not treat them as the live CDN score.

## Security headers

`_headers` and `vercel.json` set, for hosts that honor them:

- `X-Robots-Tag: noindex, nofollow`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Frame-Options: SAMEORIGIN` (same as live; this stops other sites framing us, it does not block our iframes)
- `Permissions-Policy: geolocation=(), microphone=(), camera=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` (live already sends this)
- short cache on HTML, one-year immutable cache on `/assets/*`, `/_fonts/*`, and `/media/*`

No Content-Security-Policy is shipped. A CSP tight enough to matter would need `script-src` and `style-src` allowances for the inline behavior scripts and the many `style=""` attributes, plus `frame-src https://crm.sulus.ai`, plus `https://www.googletagmanager.com` and `https://www.google-analytics.com` when production analytics are on. The form iframe has its own document, so parent CSP does not govern the form's scripts, but a bad `frame-src` would blank the forms. Leave CSP off until someone can test every form iframe in a browser without submitting.

No secrets were added. The Pins widget key on the live site was not copied into this plan.

## Preview

GitHub Actions workflow `.github/workflows/preview-pages.yml` deploys this branch to GitHub Pages. The site is already a public repo. Pages will be a public URL with `noindex` in each page. No custom domain is attached.

Josh must set the repository Pages source if it is not already GitHub Actions:

Settings, Pages, Build and deployment, Source: GitHub Actions.

Do not add a custom domain.

Expected URL shape: `https://sulus-ai.github.io/triangul8-solutions-html/`

The workflow rewrites root-relative asset and page links for that path. Canonicals stay on `https://www.triangul8.ai`. Legacy 301s will not work on that preview.

## Paths

### (a) Move triangul8.ai to this static snapshot

Point DNS at static hosting (Cloudflare Pages or Vercel) using `site-snapshot/public` as the web root, with `TRIANGUL8_PRODUCTION=1` baked into that build.

What keeps working:

- Forms: same `https://crm.sulus.ai` iframe URLs. Leads still land in the CRM. Nobody has to re-point the form endpoints.
- Redirects: `_redirects` (legacy paths, plus slash and `.html` forms, each one 301 to the final page) or `vercel.json` (the same list, plus apex host rules). See `URL-AUDIT.md`.
- Analytics: production flag emits GTM and the direct GA4 config.
- Search Console: verification meta is in the head when the flag is on. Also add the DNS TXT record below so verification does not depend on the meta tag surviving a template change.

What Triangul8 loses:

- Editing pages in the SulusCRM / Sulus Sites builder. The public HTML is whatever was last exported into this repo.
- Builder-managed features that are not in the snapshot: the Pins widget (left off on purpose), the body-template head mover, in-builder redirects (the 301 list is now a file), in-builder tracking scripts, and any A/B or template behavior the platform injected and this snapshot dropped.
- Instant publish. A content change is a new crawl or a hand edit, then a deploy.

### (b) Stay on SulusCRM / Sulus Sites and fix the renderer

The live site keeps the builder, the 301s, the forms, and the current DNS. The platform owner changes the renderer so the raw `<head>` matches the contract in `README.md`: charset, viewport, title, description, canonical, verification, preloads, stylesheets, OG/Twitter, JSON-LD. No inline CSS blob. No scripts parked in a body template to be moved into the head.

An earlier estimate of 34 to 86 hours was not re-measured here. Treat it as unverified. This review did not open the renderer source to size the work.

Until that ships, the live head stays about 85 KB, with verification and analytics outside the raw head.

### (c) Hybrid, recommended

Ship the public site from this static snapshot (path a) and leave lead capture on the existing CRM iframes. Do not try to rebuild the marketing pages inside the renderer first.

Use path (b) only if Josh will not give up builder editing. Head quality on the live origin does not change until the renderer does.

Do not split the domain (some paths on Sulus, some on the snapshot). Two origins for one host is how the apex-versus-www problem already behaves.

## Pre-cutover checklist

1. Josh approves path (a)/(c) or path (b). This file does not choose for him beyond the recommendation above.
2. Rebuild with `TRIANGUL8_PRODUCTION=1` and confirm the raw head contains verification, the GTM snippet, and one `gtag('config', 'G-EEQWX2B5QG')`. Confirm the container still does not also send that id.
3. Leave `TRIANGUL8_ALLOW_INDEX` unset. `robots.txt` stays `Disallow: /` until the indexing gate.
4. Confirm `_redirects` still has the legacy 301s and the slash and `.html` variants. Confirm the host uses `wrangler.jsonc` (`drop-trailing-slash`, `404-page`). Apex to www is a Cloudflare Redirect Rule or the `vercel.json` host rules, not a line in `_redirects`.
5. Open home, pricing, about, platform, and demo. Confirm each CRM iframe loads and the title attribute is present. Do not submit.
6. Confirm `sitemap.xml` uses only `https://www.triangul8.ai` URLs.
7. Confirm no Pins widget request.
8. Attach the domain only after the preview looks right. Prefer a host that honors `_redirects` or `vercel.json`. GitHub Pages is the preview, not the production host, because it drops 301s and `_headers`.

## DNS Google verification

Recommended in addition to the meta tag, because the meta tag is easy to lose in a template.

Josh approves this before anyone creates the record:

1. In Google Search Console, choose the domain property `triangul8.ai` (covers www and apex) if it is not already verified.
2. Add the TXT record Google shows, on the DNS host that is authoritative for `triangul8.ai`.
3. Do not invent the TXT value here. Copy it from Search Console at the time of the change.
4. Leave the existing meta tag in the production build as a second method for the URL-prefix property.

This plan does not create that record.

## Rollback

If the static host is wrong after cutover:

1. Point `www` and apex DNS back to the current Sulus / Cloudflare origin that serves today's site. The live site is still the renderer until DNS moves, so rollback is a DNS revert, not a code revert.
2. Keep TTL low (300 seconds) from the day before cutover until a day after.
3. Do not delete the Sulus tenant `triangul8-launch` as part of cutover. It remains the rollback origin and the CRM form host.
4. If only analytics is wrong, rebuild without `TRIANGUL8_PRODUCTION` or remove the GA4 tag from one of the two places. DNS does not need to move for that.
5. If a redirect is wrong, edit `_redirects` and redeploy. The previous file is in git.

## Post-launch smoke tests

Run these after DNS, still without submitting forms:

1. `https://www.triangul8.ai/` returns 200 and the raw head order matches the contract, including verification and GTM.
2. `https://triangul8.ai/` returns 301 to `https://www.triangul8.ai/`.
3. `http://triangul8.ai/` ends on `https://www.triangul8.ai/`.
4. One legacy path, `/blog` and `/persona-driven-content-automation-platform`, returns 301 to the final 200.
5. View source on home: no `ws-head-scripts`, no inline `<style>` in `<head>`, no Pins script.
6. Network: one GA4 collect to `G-EEQWX2B5QG`, and a GTM request. Not two GA4 configs.
7. Home, pricing, and demo iframes load from `https://crm.sulus.ai`.
8. `robots.txt` is still `Disallow: /` until the indexing gate. After that gate, it is the production file and `sitemap.xml` returns 200.
9. Search Console shows the domain property verified.

## Approval gates for Josh

Do not do these without an explicit yes:

1. Live publish: deploy this snapshot onto the public host.
2. DNS changes: www, apex, and the Search Console TXT record.
3. Turning indexing on: `TRIANGUL8_ALLOW_INDEX=1` and replacing `public/robots.txt` with `site-snapshot/production/robots.txt`.
4. Enabling the SulusPins widget.
5. Adding the GA4 measurement id inside container `GTM-KJ499P4L` while the direct `gtag` config is also on the page.
