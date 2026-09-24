import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createBrowserColorTools } from '../lib/browser-color-tools.mjs';

const { parseColor, composite } = createBrowserColorTools();
test('computed srgb and legacy/modern RGB produce the same channels', () => {
  const expected = { red: 255, green: 127.5, blue: 0, alpha: 0.5 };
  for (const value of ['color(srgb 1 0.5 0 / .5)', 'color(srgb 100% 50% 0% / 50%)',
    'rgba(255, 127.5, 0, .5)', 'rgb(255 127.5 0 / 50%)']) {
    assert.deepEqual(parseColor(value), expected, value);
  }
  assert.deepEqual(parseColor('rgb(0, 0, 0)'), { red: 0, green: 0, blue: 0, alpha: 1 });
  assert.equal(parseColor('color(srgb -0.1 1.1 1e-1)').blue, 25.5);
});
test('unsupported or malformed colors cannot silently become transparent', () => {
  for (const value of ['color(display-p3 1 0 0)', 'rgb(1 2)', 'rgb(1 2 NaN)',
    'prefix rgb(1,2,3)', 'color(srgb 1 0 0 / .5 / .5)', 'rgb(1 2 3 / 1e999)']) {
    assert.equal(parseColor(value), null, value);
  }
});
test('translucent child backgrounds are composed before their opaque parent', () => {
  const parent = parseColor('rgb(255,255,255)');
  const child = parseColor('color(srgb 0 0 0 / .5)');
  assert.deepEqual(composite(child, parent), { red: 127.5, green: 127.5, blue: 127.5, alpha: 1 });
  assert.deepEqual(composite(parseColor('transparent'), parent), parent);
});
test('the CDP-serialized factory has no module closure dependency', () => {
  const tools = runInNewContext(`(${createBrowserColorTools.toString()})()`);
  assert.equal(tools.parseColor('color(srgb 1 0 0)').red, 255);
  assert.equal(tools.composite(tools.parseColor('transparent'), tools.parseColor('rgb(0 0 0)')).alpha, 1);
});
test('other computed color spaces use the browser conversion without bypassing RGB validation', () => {
  const calls = [];
  const white = { red: 255, green: 255, blue: 255, alpha: 1 };
  const tools = createBrowserColorTools((value) => {
    calls.push(value);
    return value === 'oklab(1 0 0)' ? white : null;
  });
  assert.deepEqual(tools.parseColor('oklab(1 0 0)'), white);
  assert.equal(tools.parseColor('unsupported'), null);
  assert.equal(tools.parseColor('rgb(1 2 NaN)'), null);
  assert.deepEqual(calls, ['oklab(1 0 0)', 'unsupported']);
});
