import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importRuntimeExport, inspectRuntimeExport } from '../../../../../art/sinapse-mascot/scripts/import-runtime-export.mjs';

// Intentionally not a playable .riv: these cases exercise the static import
// boundary. A passing byte scan must never be described as runtime validation.
const fixture = Buffer.from('RIVE\0Mascot\0SinapseMascot\0status\0idle\0focused\0thinking\0searching\0responding\0success\0error\0variant\0hero\0sidebar\0lookX\0lookY\0hovered\0pressed\0motionIntensity\0reducedMotion\0greet\0blink\0tap\0celebrate\0');
const flag = 'export const SINAPSE_MASCOT_ENABLED = false;\n';
const contract = 'export const SINAPSE_MASCOT_RIV_URL = "/assets/sinapse/sinapse-mascot.riv?v=1";\n';

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'sinapse-import-'));
  const brain = join(root, 'restaurant-os/apps/web/src/components/brain');
  const asset = join(root, 'restaurant-os/apps/web/public/assets/sinapse/sinapse-mascot.riv');
  mkdirSync(brain, { recursive: true });
  writeFileSync(join(brain, 'sinapse-mascot-enabled.ts'), flag);
  writeFileSync(join(brain, 'sinapse-mascot-contract.ts'), contract);
  const source = join(root, 'export.riv');
  writeFileSync(source, fixture);
  return { root, brain, asset, source, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('import rejects HTML, unrelated exports, and all known splash markers', () => {
  assert.throws(() => inspectRuntimeExport(Buffer.from('<html>SPA fallback</html>')), /Not a Rive/);
  assert.throws(() => inspectRuntimeExport(Buffer.from('RIVE\0unrelated')), /contract name missing/);
  for (const marker of ['Watermark', 'NuRiveBrandmark', 'NuRiveWordmark']) {
    assert.throws(() => inspectRuntimeExport(Buffer.concat([fixture, Buffer.from(marker)])), /Watermarked export/);
  }
  const original = readFileSync(new URL('../../../../../art/sinapse-mascot/rive/sinapse-mascot.riv', import.meta.url));
  assert.throws(() => inspectRuntimeExport(original), /Watermarked export/);
});

test('inspection never copies or enables the file and does not claim runtime validation', () => {
  const w = workspace();
  try {
    const receipt = importRuntimeExport(w.source, { root: w.root });
    assert.equal(receipt.staticChecks, 'PASS');
    assert.equal(receipt.runtimeValidation, 'NOT_RUN');
    assert.equal(receipt.installed, false);
    assert.equal(existsSync(w.asset), false);
    assert.equal(readFileSync(join(w.brain, 'sinapse-mascot-contract.ts'), 'utf8'), contract);
    assert.equal(readFileSync(join(w.brain, 'sinapse-mascot-enabled.ts'), 'utf8'), flag);
  } finally { w.cleanup(); }
});

test('install copies bytes unchanged, versions the URL by content and leaves activation off', () => {
  const w = workspace();
  try {
    const first = importRuntimeExport(w.source, { root: w.root, install: true });
    assert.ok(readFileSync(w.asset).equals(fixture));
    assert.ok(readFileSync(w.source).equals(fixture));
    assert.equal(first.mascotEnabled, false);
    assert.equal(first.runtimeValidation, 'NOT_RUN');
    assert.equal(readFileSync(join(w.brain, 'sinapse-mascot-enabled.ts'), 'utf8'), flag);
    assert.ok(readFileSync(join(w.brain, 'sinapse-mascot-contract.ts'), 'utf8').includes(`?v=${first.cacheVersion}`));
    assert.deepEqual(importRuntimeExport(w.source, { root: w.root, install: true }), first);
    writeFileSync(w.source, Buffer.concat([fixture, Buffer.from('new-art')]));
    const second = importRuntimeExport(w.source, { root: w.root, install: true });
    assert.notEqual(second.cacheVersion, first.cacheVersion);
  } finally { w.cleanup(); }
});

test('invalid replacement cannot touch a staged asset or the runtime URL', () => {
  const w = workspace();
  try {
    importRuntimeExport(w.source, { root: w.root, install: true });
    const before = readFileSync(join(w.brain, 'sinapse-mascot-contract.ts'), 'utf8');
    writeFileSync(w.source, Buffer.concat([fixture, Buffer.from('Watermark')]));
    assert.throws(() => importRuntimeExport(w.source, { root: w.root, install: true }), /Watermarked/);
    assert.ok(readFileSync(w.asset).equals(fixture));
    assert.equal(readFileSync(join(w.brain, 'sinapse-mascot-contract.ts'), 'utf8'), before);
    writeFileSync(w.source, fixture);
    writeFileSync(join(w.brain, 'sinapse-mascot-enabled.ts'), flag.replace('false', 'true'));
    assert.throws(() => importRuntimeExport(w.source, { root: w.root, install: true }), /Disable SINAPSE_MASCOT_ENABLED/);
    assert.equal(readFileSync(join(w.brain, 'sinapse-mascot-contract.ts'), 'utf8'), before);
  } finally { w.cleanup(); }
});
