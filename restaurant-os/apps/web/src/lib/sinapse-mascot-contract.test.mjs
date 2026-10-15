import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const contract = read('../components/brain/sinapse-mascot-contract.ts');
const runtime = read('../components/brain/sinapse-mascot-runtime.ts');
const mascot = read('../components/brain/SinapseMascot.tsx');
const navIcon = read('../components/brain/SinapseNavIcon.tsx');
const statusStore = read('../components/brain/sinapse-mascot-status.ts');
const home = read('../components/brain/SinapseHome.tsx');
const chat = read('../components/brain/BrainChat.tsx');
const css = read('../components/brain/sinapse-mascot.css');

test('native artwork is the five original layers, unchanged and content-versioned', () => {
  for (const name of ['body', 'lobe-big', 'lobe-small', 'eye-left', 'eye-right']) {
    const original = readFileSync(new URL(`../../../../../art/sinapse-mascot/layers/riv/${name}.webp`, import.meta.url));
    const shipped = readFileSync(new URL(`../../public/assets/sinapse/native/${name}.webp`, import.meta.url));
    assert.deepEqual(shipped, original, `${name} must preserve the authored texture`);
    const version = createHash('sha256').update(shipped).digest('hex').slice(0, 16);
    assert.ok(contract.includes(`/assets/sinapse/native/${name}.webp?v=${version}`));
  }
  assert.deepEqual(
    readFileSync(new URL('../../public/assets/sinapse/sinapse-mascot-still.webp', import.meta.url)),
    readFileSync(new URL('../../../../../art/sinapse-mascot/preview/sinapse-mascot-still.webp', import.meta.url)),
  );
});

test('native mascot has no Rive runtime, binary, splash or external asset dependency', () => {
  const pkg = JSON.parse(read('../../package.json'));
  assert.equal(pkg.dependencies['@rive-app/canvas'], undefined);
  assert.equal(existsSync(new URL('../../public/assets/sinapse/sinapse-mascot.riv', import.meta.url)), false);
  for (const source of [runtime, contract, mascot]) {
    assert.doesNotMatch(source, /@rive-app|\.wasm|\.riv\b|is-rive-splash|https?:\/\//);
  }
  assert.match(mascot, /import\("\.\/sinapse-mascot-runtime"\)/);
  assert.match(navIcon, /import\("\.\/SinapseNavMascot"\)/);
  assert.doesNotMatch(navIcon, /sinapse-mascot-status|from "\.\/SinapseMascot"/);
});

test('the mascot stays decorative and its original still survives load failures', () => {
  assert.match(mascot, /"aria-hidden": "true"/);
  assert.match(mascot, /alt: ""/);
  assert.match(mascot, /SINAPSE_MASCOT_STILL_URL/);
  assert.match(mascot, /\.catch\(\(\) => \{/);
  assert.match(navIcon, /\.catch\(\(\) => \(\{ default: StaticNavIcon \}\)\)/);
  assert.match(chat, /aria-live="polite"/);
});

test('no animation download for historical answers, reduced motion or hidden documents; lite remains animated', () => {
  assert.match(mascot, /prefersReducedMotion/);
  assert.match(mascot, /useSyncExternalStore\(\s*subscribePowerMode,\s*isLowPowerMode,/);
  assert.match(mascot, /const mayAnimate = !policy\.prefersReducedMotion;/);
  assert.match(mascot, /setLowPowerMode\(lowPowerMode\)/);
  assert.match(mascot, /const wanted = animated && mayAnimate && inView && !paused && policy\.isDocumentVisible;/);
  assert.match(mascot, /IntersectionObserver/);
  assert.match(mascot, /setPaused\(resting\)/);
  assert.doesNotMatch(css, /@keyframes|animation:/);
});

test('real application state outranks decorative reactions', () => {
  for (const status of ['idle', 'focused', 'thinking', 'searching', 'responding', 'success', 'error']) {
    assert.match(contract, new RegExp(`\\| "${status}"`));
  }
  assert.match(chat, /if \(!controller\.signal\.aborted\) \{\s*setMascotTurnId\(pendingId\);\s*mascot\.mark\("error"/);
  assert.match(chat, /onDone=\{\(\) => \{[\s\S]{0,240}if \(!activeRequestIdRef\.current\)[\s\S]{0,100}mascot\.mark\("success"/);
  assert.equal((chat.match(/mascot\.mark\("success"/g) ?? []).length, 1);
  assert.match(chat, /mascot\.reset\(\);/);
  assert.match(statusStore, /base === "thinking" \|\| base === "searching" \|\| base === "responding"\s+\? base/);
  assert.match(chat, /turns\.find\(\(turn\) => turn\.requestId === activeRequestId && turn\.pending\)/);
  assert.match(chat, /activeTurn\?\.streamClaims\?\.length\s+\? "responding"/);
  assert.match(chat, /searchingWeb\(activeTurn\?\.steps \?\? \[\]\)\s+\? "searching"/);
});

test('home and response use the same character with bounded compact geometry', () => {
  assert.match(home, /<SinapseMascot\s+ref=\{orbRef\}/);
  assert.match(home, /data-sinapse-mascot-zone/);
  assert.match(chat, /<SinapseMascot\s+variant="sidebar"\s+className="bchat-response-mascot"/);
  assert.doesNotMatch(chat, /<SinapseOrb|useSinapseGaze\(/);
  assert.match(css, /\.bchat-mascot\.is-sidebar \{[^}]*overflow: hidden/);
});
