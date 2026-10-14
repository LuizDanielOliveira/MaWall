// Import a legitimate runtime export locally. Never signs, publishes, removes a
// splash screen, contacts Rive, or enables the mascot before visual validation.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const requiredNames = [
  'Mascot', 'SinapseMascot', 'status', 'idle', 'focused', 'thinking', 'searching',
  'responding', 'success', 'error', 'variant', 'hero', 'sidebar', 'lookX', 'lookY',
  'hovered', 'pressed', 'motionIntensity', 'reducedMotion', 'greet', 'blink', 'tap',
  'celebrate',
];
const watermarkNames = ['Watermark', 'NuRiveBrandmark', 'NuRiveWordmark'];

export function inspectRuntimeExport(bytes, { approvedSplashSha256 = null } = {}) {
  if (bytes.subarray(0, 4).toString('latin1') !== 'RIVE') {
    throw new Error('Not a Rive runtime export. Select the original .riv exported by Rive.');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const splashMarker = watermarkNames.find((marker) => bytes.includes(Buffer.from(marker)));
  if (splashMarker && sha256 !== approvedSplashSha256) {
    throw new Error(`Watermarked export (${splashMarker}) without approval for these bytes. Use the explicitly approved export or export again from a workspace entitled to remove the splash screen; the original file was not modified.`);
  }
  for (const name of requiredNames) {
    if (!bytes.includes(Buffer.from(name))) {
      throw new Error(`Sinapse contract name missing: ${name}. Select the mascot export, not another Rive file.`);
    }
  }
  return {
    sha256,
    bytes: bytes.length,
    staticChecks: 'PASS',
    // Byte checks cannot prove the state machine, renderer or export entitlement.
    runtimeValidation: 'NOT_RUN',
    officialRiveSplash: Boolean(splashMarker),
  };
}

export function importRuntimeExport(source, { install = false, root = repositoryRoot } = {}) {
  const sourcePath = resolve(source);
  if (!statSync(sourcePath).isFile()) throw new Error('Select a .riv file.');
  const bytes = readFileSync(sourcePath);
  const policyPath = resolve(root, 'restaurant-os/apps/web/src/components/brain/sinapse-mascot-asset-policy.ts');
  const policy = existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : '';
  const approvedSplashSha256 = /SINAPSE_MASCOT_APPROVED_SPLASH_SHA256: string \| null =\s*"([a-f0-9]{64})"/.exec(policy)?.[1] ?? null;
  const receipt = inspectRuntimeExport(bytes, { approvedSplashSha256 });
  if (!install) return { ...receipt, installed: false };

  const brain = resolve(root, 'restaurant-os/apps/web/src/components/brain');
  const flag = readFileSync(resolve(brain, 'sinapse-mascot-enabled.ts'), 'utf8');
  if (!/^export const SINAPSE_MASCOT_ENABLED = false;$/m.test(flag)) {
    throw new Error('Disable SINAPSE_MASCOT_ENABLED before importing a replacement; preview the new export before activation.');
  }
  const contractPath = resolve(brain, 'sinapse-mascot-contract.ts');
  const contract = readFileSync(contractPath, 'utf8');
  const urlPattern = /export const SINAPSE_MASCOT_RIV_URL = "\/assets\/sinapse\/sinapse-mascot\.riv\?v=[a-zA-Z0-9-]+";/g;
  if ([...contract.matchAll(urlPattern)].length !== 1) {
    throw new Error('Runtime URL contract changed; review the integration before importing.');
  }
  const cacheVersion = receipt.sha256.slice(0, 16);
  const updatedContract = contract.replace(urlPattern,
    `export const SINAPSE_MASCOT_RIV_URL = "/assets/sinapse/sinapse-mascot.riv?v=${cacheVersion}";`);
  const destination = resolve(root, 'restaurant-os/apps/web/public/assets/sinapse/sinapse-mascot.riv');
  mkdirSync(dirname(destination), { recursive: true });
  if (!existsSync(destination) || !readFileSync(destination).equals(bytes)) writeFileSync(destination, bytes);
  if (contract !== updatedContract) writeFileSync(contractPath, updatedContract);
  return {
    ...receipt,
    installed: true,
    cacheVersion,
    mascotEnabled: false,
    nextStep: 'Preview the app using ros:sinapse-mascot=1, verify both variants and real states, then enable the global flag and run the release checks.',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    const inputs = args.filter((arg) => !arg.startsWith('--'));
    if (inputs.length !== 1 || args.some((arg) => arg.startsWith('--') && arg !== '--install')) {
      throw new Error('Usage: node scripts/import-runtime-export.mjs <export.riv> [--install]. Without --install, no files are changed.');
    }
    console.log(JSON.stringify(importRuntimeExport(inputs[0], { install: args.includes('--install') }), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
