import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FINGERPRINT_KEYS } from './build-identity';
import { RELEASE_CAPABILITY_KEYS } from './release-capabilities';

const catalogKeys = [...RELEASE_CAPABILITY_KEYS].sort();

function keysFromClosedWebMap(source: string): string[] {
  const match = source.match(
    /releaseCapabilities:\s*Object\.freeze\(\{([\s\S]*?)\n\s{2}\}\),/u,
  );
  if (!match)
    throw new Error('mapa fechado de capabilities do web nao encontrado');
  return [...match[1].matchAll(/^\s{4}([A-Z][A-Z0-9_]+):/gmu)]
    .map((entry) => entry[1])
    .sort();
}

function keysFromWebNormalizer(source: string): string[] {
  const match = source.match(/const booleanReleaseKeys = \[([\s\S]*?)\];/u);
  if (!match)
    throw new Error('normalizador de capabilities do web nao encontrado');
  return [
    ...[...match[1].matchAll(/["']([A-Z][A-Z0-9_]+)["']/gu)].map(
      (entry) => entry[1],
    ),
    'AI_MODE',
  ].sort();
}

describe('release capability catalog coverage', () => {
  it('inclui toda capability canonica no fingerprint nao secreto', () => {
    const fingerprintKeys = new Set(CONFIG_FINGERPRINT_KEYS);
    expect(
      RELEASE_CAPABILITY_KEYS.filter((key) => !fingerprintKeys.has(key)),
    ).toEqual([]);
  });

  it('mantem .env.example e os dois mapas web em paridade com o backend', () => {
    const apiRoot = join(__dirname, '..', '..');
    const envSource = readFileSync(join(apiRoot, '.env.example'), 'utf8');
    const envKeys = new Set(
      [...envSource.matchAll(/^([A-Z][A-Z0-9_]*)=/gmu)].map(
        (entry) => entry[1],
      ),
    );
    expect(RELEASE_CAPABILITY_KEYS.filter((key) => !envKeys.has(key))).toEqual(
      [],
    );

    const webSource = readFileSync(
      join(
        apiRoot,
        '..',
        '..',
        'apps',
        'web',
        'src',
        'lib',
        'effective-feature-flags.js',
      ),
      'utf8',
    );
    expect(keysFromClosedWebMap(webSource)).toEqual(catalogKeys);
    expect(keysFromWebNormalizer(webSource)).toEqual(catalogKeys);
  });
});
