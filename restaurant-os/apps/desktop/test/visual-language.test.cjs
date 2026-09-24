'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Color blends of any kind are forbidden in the desktop visuals (CSS functions, SVG elements, masks).
const BLENDS = /(?:repeating-)?(?:linear|radial|conic)-[a-z]+\s*\(|<(?:linear|radial)[A-Z]|mask-image|-webkit-mask|-webkit-gr/i;

test('local pages, brand art and the asset script carry no color blends', () => {
  const root = path.join(__dirname, '..');
  const files = [...fs.readdirSync(path.join(root, 'src/ui')).filter((name) => /\.(css|html|js)$/.test(name)).map((name) => `src/ui/${name}`),
    ...fs.readdirSync(path.join(root, 'assets')).filter((name) => name.endsWith('.svg')).map((name) => `assets/${name}`),
    ...fs.readdirSync(path.join(root, 'scripts')).map((name) => `scripts/${name}`)];
  assert.ok(files.includes('src/ui/titlebar.css') && files.includes('scripts/render-brand-assets.mjs'));
  for (const file of files) assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), BLENDS, file);
});
