#!/usr/bin/env node
/**
 * Copy public/ to pages-dist/ with a GitHub Pages project base path.
 * Root-relative URLs are prefixed. Absolute https://www.triangul8.ai URLs stay.
 * Meta robots noindex in the HTML is unchanged. This does not attach a domain.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");
const DIST = join(ROOT, "pages-dist");
const BASE = "/triangul8-solutions-html";

function prefixHtml(html) {
  let out = html.replace(
    /(\s(?:href|src|action|poster)=")\/(?!\/)/gi,
    `$1${BASE}/`
  );
  out = out.replace(/(\ssrcset=")([^"]*)"/gi, (full, start, value) => {
    const next = value
      .split(",")
      .map((part) => {
        const trimmed = part.trim();
        if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
          return part.replace("/", `${BASE}/`);
        }
        return part;
      })
      .join(",");
    return `${start}${next}"`;
  });
  out = out.replace(/url\(\s*(['"]?)\/(?!\/)/gi, `url($1${BASE}/`);
  return out;
}

function prefixCss(css) {
  return css.replace(/url\(\s*(['"]?)\/(?!\/)/gi, `url($1${BASE}/`);
}

async function walk(dir, files = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) await walk(p, files);
    else files.push(p);
  }
  return files;
}

async function main() {
  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });
  await cp(PUBLIC, DIST, { recursive: true });
  const files = await walk(DIST);
  for (const file of files) {
    if (file.endsWith(".html")) {
      const html = await readFile(file, "utf8");
      if (!html.includes('content="noindex, nofollow"')) {
        throw new Error(`missing noindex: ${file}`);
      }
      await writeFile(file, prefixHtml(html));
    } else if (file.endsWith(".css")) {
      const css = await readFile(file, "utf8");
      await writeFile(file, prefixCss(css));
    }
  }
  console.log(`Wrote ${DIST} with base ${BASE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
