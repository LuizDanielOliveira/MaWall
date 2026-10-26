import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import * as money from '@restaurant-os/money-core';
import * as direct from './src/public-response-schemas.ts';

const ts = createRequire(import.meta.url)('typescript');
const sourceUrl = new URL('./src/public-response-schemas.ts', import.meta.url);
const source = readFileSync(sourceUrl, 'utf8');

// Substitute only Vite's environment, then execute the actual module with its
// real dependencies. No copied validators and no production validation stubs.
async function compile(dev) {
  const text = source.replaceAll('import.meta.env', JSON.stringify({ DEV: dev }));
  const output = ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    // The temporary module lives outside the project: preserve real dependency
    // resolution by making emitted runtime imports absolute, never mocking them.
    transformers: { after: [(context) => (root) => ts.visitNode(root, function visit(node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const name = node.moduleSpecifier.text;
        const url = name.startsWith('.') ? new URL(name, sourceUrl).href : import.meta.resolve(name);
        return context.factory.updateImportDeclaration(node, node.modifiers, node.importClause,
          context.factory.createStringLiteral(url), node.attributes);
      }
      return ts.visitEachChild(node, visit, context);
    })] },
  }).outputText;
  const directory = await mkdtemp(join(tmpdir(), 'mawall-schema-diagnostics-'));
  try {
    const file = join(directory, 'schemas.mjs');
    await writeFile(file, output, 'utf8');
    return await import(pathToFileURL(file).href);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}

const development = await compile(true);
const production = await compile(false);
const now = '2026-10-26T12:00:00.000Z';
const fixtures = {
  sessionResponseV1: { cartSession: 'fixture' },
  storeResponseV1: {
    name: 'Fixture', slug: 'fixture', logoUrl: null, currency: 'BRL', locale: 'pt-BR',
    timezone: 'America/Sao_Paulo', accentColor: null, prepMinutes: { min: 20, max: 40 },
    notice: null, minOrderCents: 0, maxChangeCents: 10_000,
    fulfillment: { pickup: true, delivery: false },
    capabilities: { coupon: true, addressMap: false, marketingAttribution: true },
    coverFocal: { x: 50, y: 50 },
  },
  menuResponseV1: { etag: 'fixture', categories: [{ id: 'c', name: 'Categoria', featured: true,
    items: [{ id: 'p', name: 'Produto', description: null, imageUrl: null,
      galleryImageUrls: ['https://example.com/image.png'], priceCents: 1500, available: true,
      prepMinutes: 20, tags: ['Novo'], isNew: true, builderKind: 'BURGER',
      modifierGroups: [{ id: 'g', name: 'Grupo', description: null, minSelected: 0,
        maxSelected: 1, required: false, rule: 'Escolha', builderRole: 'STANDARD',
        options: [{ id: 'o', name: 'Opcao', priceCents: 100, available: true, priceMultiplierBps: 10000 }] }],
    }] }] },
  statusResponseV1: { open: true, reason: null, nextOpenAt: null, serverNow: now, staleAfter: now },
  quoteResponseV1: {
    quoteToken: 'fixture', address: { street: '', district: '', city: '', state: '', postalCode: '' },
    coordinate: { latitude: -23.5, longitude: -46.6 },
    precision: { source: 'CEP_CENTROID', meters: 0, preciseEnough: false },
    delivery: { withinRange: true, feeCents: 0, distanceMeters: 0, etaMinutes: null, estimated: false },
    coupon: { applied: false, code: null, discountCents: 0, minSubtotalCents: 0,
      rule: { type: 'FIXED', percentOff: null, amountOffCents: 100, minSubtotalCents: 0 } },
    totals: { subtotalCents: 1500, feeCents: 0, discountCents: 0, totalCents: 1500 },
  },
  orderResponseV1: { trackingToken: 'fixture', status: 'PENDING_REVIEW', totalCents: 1500,
    scheduledFor: now, payment: { chargeId: 'fixture', qrCodeText: 'fixture', qrCodeImageUrl: null, expiresAt: now } },
  cancelResponseV1: { status: 'CANCELADO' },
  trackedOrderResponseV1: { journeyStep: 'PENDING_REVIEW', fulfillment: 'PICKUP', promisedWindow: null,
    totalCents: 1500, placedAt: now, serverNow: now, rejectReason: null, paymentStatus: null },
  branchesResponseV1: { branches: [{ slug: 'fixture', label: 'Fixture', name: 'Fixture', addressLabel: null,
    latitude: -23.5, longitude: -46.6, open: true, reason: null, nextOpenAt: null, closesAt: now,
    prepMinutes: { min: 20, max: 40 } }] },
};

function outcome(schema, input) {
  try {
    return { accepted: true, value: schema.parse(structuredClone(input)) };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { accepted: false };
  }
}

function pathsOf(value, prefix = []) {
  const paths = [prefix];
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) paths.push(...pathsOf(value[key], [...prefix, key]));
  }
  return paths;
}

function replacing(input, path, value, remove = false) {
  if (!path.length) return value;
  const result = structuredClone(input);
  const parent = path.slice(0, -1).reduce((current, key) => current[key], result);
  if (remove) delete parent[path.at(-1)];
  else parent[path.at(-1)] = value;
  return result;
}

test('production shortens only diagnostics; all public projections retain identical validation and normalization', (t) => {
  assert.deepEqual(Object.keys(fixtures).sort(), Object.keys(direct).sort());
  const replacements = [undefined, null, false, true, 0, -1, 0.5, NaN, Infinity,
    Number.MAX_SAFE_INTEGER + 1, money.MAX_PUBLIC_ORDER_CENTS + 1, '', 'invalid', [], {}];
  let compared = 0;
  let rejected = 0;
  for (const [name, fixture] of Object.entries(fixtures)) {
    for (const schemas of [direct, development, production]) {
      assert.equal(schemas[name].id, direct[name].id);
      assert.equal(outcome(schemas[name], fixture).accepted, true, `${name}: valid projection`);
    }
    const verify = (candidate, label) => {
      const expected = outcome(direct[name], candidate);
      assert.deepEqual(outcome(development[name], candidate), expected, `${name}: development ${label}`);
      assert.deepEqual(outcome(production[name], candidate), expected, `${name}: production ${label}`);
      compared++;
      if (!expected.accepted) rejected++;
    };
    for (const path of pathsOf(fixture)) {
      for (const value of replacements) verify(replacing(fixture, path, value), path.join('.'));
      if (path.length) verify(replacing(fixture, path, undefined, true), `delete ${path.join('.')}`);
    }
    verify({ ...fixture, unexpectedSecret: 'fixture' }, 'extra envelope key');
  }
  assert.ok(compared > 2000);
  assert.ok(rejected > 1000);
  t.diagnostic(`${compared} differential inputs, ${rejected} rejected identically`);
});

test('direct Node/development retain field diagnostics; production keeps the validator code', () => {
  for (const schemas of [direct, development]) {
    assert.throws(() => schemas.sessionResponseV1.parse({}), { message: 'session:keys' });
    const badPrice = structuredClone(fixtures.menuResponseV1);
    badPrice.categories[0].items[0].priceCents = -1;
    assert.throws(() => schemas.menuResponseV1.parse(badPrice), {
      message: 'categories[0].items[0].priceCents:non-negative-integer',
    });
  }
  assert.throws(() => production.sessionResponseV1.parse({}), { message: 'keys' });
  const badPrice = structuredClone(fixtures.menuResponseV1);
  badPrice.categories[0].items[0].priceCents = -1;
  assert.throws(() => production.menuResponseV1.parse(badPrice), { message: 'non-negative-integer' });
});
