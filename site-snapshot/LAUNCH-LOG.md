# Triangul8 production launch log

Launched 2026-12-14 around 13:35 CT (Josh's yes in his chat with Paige). Audit pin: https://pins.sulus.ai/admin/reports/rpt_564371a8a00140d787e2e946c6f31ec2

## What is live

- Worker `triangul8-site` in the Triangul8 Cloudflare account. Config: `wrangler.production.jsonc`. Script: `worker/production.mjs`. Assets: `production-site/` (built by `scripts/build-production.sh`).
- Routes on zone triangul8.ai: `www.triangul8.ai/*` and `triangul8.ai/*`.
- Apex and plain http requests get one 301 to https://www.triangul8.ai with the same path and query. A legacy path goes straight to its final page.
- No DNS record was edited or removed. The www and apex CNAMEs still point at triangul8-launch-site.pages.dev, which stays untouched and is the rollback target.
- DNS TXT added on the apex: google-site-verification=XRKNC6mhKozAALRMZ7EAgXk_JNZLxb7WT52ZWQf8fbg (the older verification TXT stays).
- Production build: GTM-KJ499P4L plus one direct gtag config for G-EEQWX2B5QG, meta robots index follow, no X-Robots-Tag, robots.txt allows crawl with the sitemap, sitemap lists 61 canonical URLs. The Pins widget is not loaded.

## Rebuild and redeploy

```
cd site-snapshot
bash scripts/build-production.sh
export CLOUDFLARE_ACCOUNT_ID=bf887e485cd9658bffd0d7f8bd5a45f2
npx -y wrangler@latest deploy -c wrangler.production.jsonc
node scripts/post-launch-audit.mjs
```

The audit's 872 plain http rows cannot be fetched from the build box (port 80 is blocked there), so those rows report a fetch error. Run it from a normal machine to cover them.

## Roll back

Remove the two routes so traffic falls back to the Pages project (no DNS change needed):

- Dashboard: Workers & Pages, triangul8-site, Settings, Domains & Routes, delete both routes.
- Or Cloudflare API: delete the two worker routes on zone triangul8.ai whose script is triangul8-site.
- Or redeploy with `"routes": []` and `--keep-vars` in a copy of the config.

To undo a bad Worker version instead: `npx wrangler@latest rollback --name triangul8-site`.
