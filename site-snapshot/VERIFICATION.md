# Verification report (Triangul8 snapshot)

Private preview only. Live site was read with HTTP GETs; no forms submitted; nothing deployed.

## 2026-12-14 review pass

Later edits on this branch (see `GO-LIVE-PLAN.md`) changed the head contract: verification meta and analytics are off unless `TRIANGUL8_PRODUCTION=1`, inline head CSS moved into `site.*.css`, and `_redirects` lists 56 HTTP-checked legacy 301s plus an apex-to-www rule that does not apply until the domain is attached. The tables below describe the original snapshot build, not that later pass.

## Head size before vs after

| Page | Live head (B) | Snapshot head (B) | Live HTML (B) | Snapshot HTML (B) | Verification meta in raw `<head>` |
|---|---:|---:|---:|---:|---|
| home | 85583 | 8212 | 455264 | ~117KB | yes |
| about | 85828 | 3694 | 389282 | ~53KB | yes |
| pricing | 85743 | 7302 | 412919 | ~76KB | yes |
| platform | 85786 | 9039 | 427497 | ~91KB | yes |
| solutions | 85811 | 3697 | 404484 | ~68KB | yes |
| demo | 85722 | 3583 | 387496 | ~51KB | yes |

Home/pricing/platform heads are a few KB larger than about/demo because of justified page-scoped inline CSS kept after the stylesheets.

## Tag counts (home)

- Live head tags (tokenized): meta 14, title 1, link 6, script 1, style 3, plus false-positive tokens from `@property` syntax (`color`, `length-percentage`, etc.).
- Snapshot head tags: meta 15, title 1, link 12 (canonical, icons, preloads, stylesheets, RSS), script 1 (JSON-LD), style 0-1 (tiny page CSS).

## External CSS

| File | Raw bytes | Gzip bytes |
|---|---:|---:|
| `/assets/site.*.css` (tokens + platform + latin fonts + pin patches) | 75909 | 13666 |
| `/assets/brand.*.css` (theme + brand) | 226661 | 36600 |

All 65 `@property` rules remain: each is referenced in platform CSS. Non-latin `@font-face` subsets were removed (45 faces); latin + latin-ext kept.

## Analytics / templates

- No GTM, GA4, `dataLayer`, or SulusPins widget in snapshot HTML.
- No `ws-head-scripts` / `ws-body-scripts` templates.
- No platform `tenantSlug` mover runtime.

## JSON-LD

- Single `@graph` in `<head>`, parses as valid JSON.
- Hosts rewritten from `triangul8.com` to `https://www.triangul8.ai`.
- Email left as live value `info@triangul8.com` (not invented / not changed).
- Founder URL normalized to `/about/jesse-farley`.

## Favicon

Derived from live mark `/media/triangul8-mark-triangle-...webp` into `favicon.ico`, `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png`. Not a placeholder.

## Redirects / robots

- `_redirects`: Cloudflare Pages 301s for sitemap 301s plus extra legacy hrefs found in HTML (`/blog`, `/about-company`, hyphenated integrations/industries, etc.). Chains resolved to final paths.
- `vercel.json`: same redirects + `X-Robots-Tag`.
- `_headers`: `X-Robots-Tag: noindex, nofollow` for all paths; long cache for `/assets/*`.
- `robots.txt`: `Disallow: /`.

## Local crawl notes

Plain `serve` does not apply Cloudflare `_redirects`. After rewriting legacy `href`s in HTML to canonical targets, in-page navigation resolves. Remaining non-page paths such as `/cdn-cgi/*` (Cloudflare email protection) were stripped. `feed.xml` is included.

## Screenshots

Saved under `/opt/cursor/artifacts/triangul8-snapshot/`:

- home, about, pricing, platform, solutions, demo
- desktop 1440 and mobile 390
- `*-live.png` vs `*-snapshot.png`

### Visual diff summary (honest)

- Home and pricing desktop pairs are visually near-identical (layout, nav, hero, pricing cards, gradients).
- File sizes of paired PNGs differ by tens of bytes to ~100 bytes, consistent with minor antialiasing / font subset timing, not layout shifts.
- Expected minor differences: latin-only font subsets (non-latin glyphs would fall back if present; site copy is English), animation start frames may differ because the platform runtime was removed while page animation scripts remain, CRM iframes may paint differently depending on network.
- No missing hero art or broken CSS observed on the sampled pages.

Machine-readable copy: `verify-report.json` and `/opt/cursor/artifacts/triangul8-snapshot-verify.json`.
