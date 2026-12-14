# URL audit

Checked 2026-12-14 against live `https://www.triangul8.ai` and a local Workers static-assets server (`wrangler dev` on `http://127.0.0.1:8788`, config `site-snapshot/wrangler.jsonc`). The server reads `public/_redirects` and `public/_headers`. `html_handling` is `drop-trailing-slash`. `not_found_handling` is `404-page`, so an unknown path is 404 and is not the homepage.

The Google Search Console indexed-pages export is the authoritative list of indexed URLs. It was not available here. Public web search for `site:triangul8.ai` is only a sample.

No form was submitted. Indexing stayed off. `TRIANGUL8_PRODUCTION` stayed off.

## Inventory

| Source | What was included |
|---|---|
| Live sitemap | `https://www.triangul8.ai/sitemap.xml` (85 `<loc>` values, not a sitemap index). `sitemap_index.xml`, `sitemap-index.xml`, and `sitemap.xml.gz` are 404 on live. |
| robots.txt | Live file allows crawling and points at the sitemap. The snapshot file is `Disallow: /` until Josh turns indexing on. `production/robots.txt` is the cutover file and is not served. |
| Crawl | Every internal path linked from the live site (pages, feed, llms.txt, assets). `www` and apex, `http` and `https`, were requested for each of those paths. |
| `_redirects` | Every source path, including slash and `.html` variants. |
| Public search | 14 `https://www.triangul8.ai` URLs returned for `site:triangul8.ai` (home, platform, solutions, persona engine, pricing and its four packages, integrations, about, three resources posts). |
| Variants | Trailing slash, `.html`, `?ref=1`, and uppercase, for each content path. |

`...` paths (`/about/...` and similar) come from the literal string `...` in the HTML. They are not links. Live and the copy both return 404.

## Result

2,544 URLs are in `url-audit.csv` (columns: URL, source, live status, copy status, target).

| Set | Count |
|---|---|
| Total rows | 2,544 |
| `https://www` paths and variants | 1,236 |
| `http://www`, `https://triangul8.ai`, `http://triangul8.ai` | 436 each (1,308) |

On `https://www`, every URL that live answers with 200, 301, or 308 is 200 or a single 301 on the copy. None of those are 404. None of the copy 301s chain (the next hop is 200). None land on a different page.

| `https://www` copy status | Count |
|---|---|
| 200 | 278 |
| 301 | 586 |
| 404 | 372 |

The 372 copy 404s match live 404s: uppercase paths, the `...` paths, `/cdn-cgi/l/email-protection` with no hash, and the three extra sitemap names.

HTML 200s were compared by `<title>`. One post differs only in the source encoding of an apostrophe: live has `&#39;` and the snapshot has the character. The visible title is the same page. Asset 200s matched live `Content-Length`, including `/vendor/web-vitals-4.2.4.iife.js` and `/llms.txt` after those files were copied from live. `/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js` was copied the same way. The snapshot pages do not use it. Mailtos are already real `mailto:` links.

All 14 search hits return 200 on the copy with the same path.

## Fixes in this pass

- Removed `https://triangul8.ai/*` from `_redirects`. Wrangler skips it: "Only relative URLs are allowed."
- Added slash and `.html` 301s so `/blog/`, `/blog.html`, `/pricing/`, and `/pricing.html` go to the final URL in one hop. Live 308s `/blog/` to `/blog`, then 301s to `/resources-blog`. The copy 301s `/blog/` straight to `/resources-blog`.
- Legacy slash and `.html` forms that live currently 404s (for example `/about-company/`) 301 to the same final page. A shape live does not serve cannot 404 after cutover.
- `vercel.json` uses `statusCode` 301. Apex host rules send each known path to the final `https://www` URL in one hop, then a catch-all sends any other apex path to the same path on www.
- `wrangler.jsonc` stops the default dev server from 308ing `/pricing` to `/pricing/` and from serving the homepage for `/PRICING`.

`/favicon.ico` is 404 on live and 200 in the snapshot. That does not break a live URL.

`/robots.txt` and `/sitemap.xml` are 200 on both. The bodies differ on purpose. The snapshot robots file blocks indexing. The snapshot sitemap lists the 61 canonical 200 URLs. The live sitemap lists 85 locs, including URLs that 301. Keep the canonical sitemap at cutover.

`/solutions-aeo-seo` and `/solutions-persona-engine` stay 200 on both, which matches live. They are not redirected.

## Needs a human decision

1. Apex to www cannot be done in `_redirects`. On Vercel, `vercel.json` already 301s `https://triangul8.ai` to `https://www.triangul8.ai`, including legacy paths in one hop. On Cloudflare, Josh has to add a Redirect Rule. `http://triangul8.ai/` today 301s to `https://triangul8.ai/` and stays on the apex. If Always Use HTTPS runs first, `http://triangul8.ai/blog` becomes two hops. The rule has to send both schemes to `https://www` in one 301.
2. `http://www.triangul8.ai/` is one 301 to `https://www`. `http://www` plus a legacy path is two hops on live today (HTTPS, then the path 301). Combining those is an edge rule. The path file itself is already one hop.
3. The static host must use `drop-trailing-slash` and must not fall back to the homepage. Default `wrangler pages dev` does the opposite and will loop with these slash rules.
4. Do not turn indexing on, and do not set `TRIANGUL8_PRODUCTION`, until Josh says so. Swap in `production/robots.txt` at that point.
5. Search Console's indexed-pages export was not available. Re-run this list against that export before DNS moves.
