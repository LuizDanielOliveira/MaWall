'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Color blends of any kind are forbidden in the desktop visuals (CSS functions, SVG elements, masks).
const BLENDS = /(?:repeating-)?(?:linear|radial|conic)-[a-z]+\s*\(|<(?:linear|radial)[A-Z]|mask-image|-webkit-mask|-webkit-gr/i;

/** Every file under a folder, subfolders included, as paths relative to the app root. */
function walk(root, dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? walk(root, `${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
}

test('local pages, brand art and the asset script carry no color blends', () => {
  const root = path.join(__dirname, '..');
  const files = [...fs.readdirSync(path.join(root, 'src/ui')).filter((name) => /\.(css|html|js)$/.test(name)).map((name) => `src/ui/${name}`),
    ...fs.readdirSync(path.join(root, 'assets')).filter((name) => name.endsWith('.svg')).map((name) => `assets/${name}`),
    ...walk(root, 'scripts')];
  assert.ok(files.includes('src/ui/titlebar.css') && files.includes('scripts/render-brand-assets.mjs'));
  assert.ok(files.includes('scripts/lib/sigv4.mjs'), 'scripts in subfolders are read too');
  for (const file of files) assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), BLENDS, file);
});
