# Triangul8 cleaned-up static snapshot (preview only)

Private static preview of [https://www.triangul8.ai](https://www.triangul8.ai) with a clean, best-practice document `<head>`. Built for Josh to show Jesse Farley. **Do not treat this as the live site.**

Related audit pin: [SulusPins rpt_564371a8a00140d787e2e946c6f31ec2](https://pins.sulus.ai/admin/reports/rpt_564371a8a00140d787e2e946c6f31ec2).

## Rules

- Read-only HTTP GETs against the live origin while regenerating.
- Never submit CRM forms (they create real contacts).
- Never deploy to the live custom domain.
- Snapshot is `noindex, nofollow` via meta, `X-Robots-Tag`, and `robots.txt` `Disallow: /`.

## What you get

Committed output lives in `public/` so you can deploy without re-crawling:

| Path | Purpose |
|---|---|
| `public/**/index.html` | Cleaned HTML for each canonical 200 page |
| `public/assets/site.*.css` | Tokens, platform CSS, pruned `@font-face`, pin-patch CSS |
| `public/assets/brand.*.css` | Shared theme + brand stylesheet |
| `public/_fonts/`, `public/media/` | Fonts and images actually referenced |
| `public/favicon*.png`, `favicon.ico`, `apple-touch-icon.png` | Derived from the live triangle mark asset |
| `public/_redirects` | Cloudflare Pages 301s for legacy paths |
| `public/vercel.json` | Vercel-equivalent redirects + robots header |
| `public/_headers` | Cloudflare `X-Robots-Tag` + long cache for hashed assets |
| `public/robots.txt` | `Disallow: /` |

## Regenerate

```bash
cd site-snapshot
npm install
npx playwright install chromium   # only needed for verify screenshots
npm run build                     # crawls live site, writes public/
npm run verify                    # local serve + link crawl + screenshots
```

`npm run build` reads `fixtures/sitemap.xml`, classifies each URL without following redirects (200 = page, 301 = redirect-only), downloads used assets, and rewrites HTML.

## Deploy as a private preview

Pick any static host. Examples:

### Cloudflare Pages

- Upload / connect the `public/` directory (or this folder with publish directory `public`).
- `_redirects` and `_headers` are picked up automatically.
- Do **not** attach `triangul8.ai` or `www.triangul8.ai`.
- Keep the preview URL unlisted; indexing is already blocked.

### Vercel

- Root directory: `site-snapshot` (or set output to `public`).
- `public/vercel.json` already lists permanent redirects and `X-Robots-Tag: noindex, nofollow`.
- If the project root is `public/` itself, move/copy `vercel.json` next to the HTML or point Vercel at the parent with `outputDirectory: public`.
- Do **not** add the live custom domain.

### Any other static host

Serve `public/` as the web root. Replicate the 301 list from `_redirects` (or `vercel.json`) and send `X-Robots-Tag: noindex, nofollow` on all paths.

## Head contract (every page)

Order in the raw HTML `<head>`:

1. charset  
2. viewport  
3. title  
4. meta description  
5. canonical (`https://www.triangul8.ai...`)  
6. robots `noindex, nofollow`  
7. `google-site-verification` (server-rendered; content unchanged)  
8. favicon / apple-touch-icon  
9. OG / Twitter tags (values kept from live)  
10. single JSON-LD `@graph` (URLs on `.ai`; email left as live value)  
11. font preloads for above-the-fold fonts only  
12. external stylesheets (`site.*.css`, `brand.*.css`)  
13. optional tiny page-scoped inline CSS only when clearly justified  

## Removed vs preserved

See `build-manifest.json` after a build for the machine-readable list. Summary:

**Removed:** GTM, GA4, SulusPins widget, `ws-*-scripts` templates, platform template-mover runtime, client JS redirect for `/persona-driven-content-automation-platform` (replaced by `_redirects` 301), ~81 KB inline head CSS, non-latin `@font-face` subsets.

**Preserved:** Visible layout CSS (including former pin patches), menus / reveals / form-embed behavior, CRM iframe endpoints pointing at live `crm.sulus.ai`, image assets, OG/Twitter text, JSON-LD facts (including `info@triangul8.com` as on live).

## Verification artifacts

`npm run verify` writes:

- `/opt/cursor/artifacts/triangul8-snapshot/*.png` live vs snapshot screenshots  
- `/opt/cursor/artifacts/triangul8-snapshot-verify.json`  
- `verify-report.json` in this folder  

## Note on sitemap duplicates

The live sitemap lists legacy and hyphenated paths. URLs that HTTP 301 become redirect entries only. URLs that still HTTP 200 (including some hyphen duplicates with their own canonical) are snapshotted as pages.
