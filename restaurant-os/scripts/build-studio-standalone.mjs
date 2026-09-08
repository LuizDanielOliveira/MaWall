import { spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Build the isolated demonstration as one offline HTML file. It contains no
// authentication, API configuration, credentials or production restaurant data.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = resolve(root, 'apps/web');
const dist = resolve(web, 'dist-studio');
const destination = resolve(process.argv[2] ?? resolve(dist, 'Mawall-Salao-Vivo.html'));
const build = spawnSync('pnpm', ['exec', 'vite', 'build', '--config', 'vite.studio.config.ts'], { cwd: web, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

// Fail before publishing an apparently complete HTML whose later actions
// would request a missing lazy chunk from the local filesystem.
const scripts = (await readdir(resolve(dist, 'assets'))).filter((name) => /\.m?js$/.test(name));
if (scripts.length !== 1) throw new Error('Standalone export requires exactly one JavaScript bundle. Keep output.codeSplitting disabled in vite.studio.config.ts.');

function assetPath(url) {
  const path = resolve(dist, url.replace(/^\//, ''));
  if (!path.startsWith(`${dist}${sep}`)) throw new Error('Unexpected build asset path.');
  return path;
}
async function dataUrl(url) {
  const path = assetPath(url);
  const mime = { '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' }[extname(path)] ?? 'application/octet-stream';
  return `data:${mime};base64,${(await readFile(path)).toString('base64')}`;
}
let html = await readFile(resolve(dist, 'salon-studio.html'), 'utf8');
for (const [tag, src] of [...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g)]) {
  const source = await readFile(assetPath(src), 'utf8');
  html = html.replace(tag, () => `<script type="module">${source.replace(/<\/script/gi, '<\\/script')}</script>`);
}
for (const [tag, href] of [...html.matchAll(/<link\b[^>]*href="([^"]+)"[^>]*>/g)]) {
  if (tag.includes('stylesheet')) {
    let css = await readFile(assetPath(href), 'utf8');
    for (const [url, path] of [...css.matchAll(/url\(["']?(\/assets\/[^)'"\s]+)["']?\)/g)]) css = css.replace(url, `url("${await dataUrl(path)}")`);
    html = html.replace(tag, () => `<style>${css}</style>`);
  } else if (tag.includes('icon')) html = html.replace(tag, `<link rel="icon" href="${await dataUrl(href)}">`);
  else if (tag.includes('modulepreload')) throw new Error('Standalone build requires one JavaScript entry; configure chunk inlining first.');
}
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, html);
console.log(`Standalone demonstration: ${destination}`);
