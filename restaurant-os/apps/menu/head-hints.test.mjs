import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  fontPreloadTags,
  injectHeadHints,
  preconnectTag,
} from './html-head-hints.mjs';

/**
 * O que estes testes protegem: a primeira tela descobre as fontes e a API
 * ANTES de baixar e parsear o CSS e o JS.
 *
 * Achado (PERF-004/PERF-010, auditoria de 02/09/2026): o `<head>` da loja nao
 * tinha `preload` de fonte nem `preconnect` para a origem da API. Os dois
 * woff2 so eram descobertos depois do parse do CSS, e `fontsSettled()` segurava
 * a troca esqueleto->conteudo por ate 350 ms esperando por eles — no caminho
 * critico do LCP de todo visitante. O admin (`apps/web/vite.config.ts`) ja
 * tinha exatamente esse plugin; a loja publica, que e a superficie sensivel a
 * LCP, nao recebeu.
 */

const DIST_INDEX = fileURLToPath(new URL('./dist/index.html', import.meta.url));

const BUNDLE = [
  'assets/hanken-grotesk-latin-wght-normal-CaVRRdDk.woff2',
  'assets/hanken-grotesk-latin-ext-wght-normal-Dg-wlmqe.woff2',
  'assets/hanken-grotesk-vietnamese-wght-normal-CHiFlh_0.woff2',
  'assets/space-grotesk-latin-wght-normal-BhU9QXUp.woff2',
  'assets/space-grotesk-latin-ext-wght-normal-D9tNdqV9.woff2',
  'assets/index-CPgSr4nD.js',
  'assets/style-DdZnrfj5.css',
];

test('pre-carrega os DOIS subsets latin — e so eles', () => {
  const tags = fontPreloadTags(BUNDLE);
  assert.equal(tags.length, 2);
  assert.match(
    tags[0],
    /^<link rel="preload" as="font" type="font\/woff2" crossorigin href="\/assets\/hanken-grotesk-latin-wght-normal-CaVRRdDk\.woff2" \/>$/,
  );
  assert.match(
    tags[1],
    /href="\/assets\/space-grotesk-latin-wght-normal-BhU9QXUp\.woff2"/,
  );
  // latin-ext e vietnamese continuam sob demanda, via unicode-range.
  assert.ok(!tags.join('').includes('latin-ext'));
  assert.ok(!tags.join('').includes('vietnamese'));
});

test('falha ALTO quando o nome do asset muda de padrao', () => {
  // Renomear (troca de versao do @fontsource) nao pode apagar o preload em
  // silencio — o gate de navegador nao mede "fonte descoberta tarde".
  assert.throws(
    () => fontPreloadTags(BUNDLE.filter((name) => !name.includes('space'))),
    /FONT_PRELOAD_ASSETS_NOT_FOUND/,
  );
  assert.throws(
    () => fontPreloadTags([...BUNDLE, 'assets/space-grotesk-latin-wght-normal-Outro.woff2']),
    /FONT_PRELOAD_ASSETS_NOT_FOUND/,
  );
});

test('preconnect so para origem ABSOLUTA da API; relativa nao emite nada', () => {
  assert.equal(
    preconnectTag('https://api.mawall.com.br/api'),
    '<link rel="preconnect" href="https://api.mawall.com.br" crossorigin />',
  );
  // O caminho some: preconnect e por origem.
  assert.equal(
    preconnectTag('https://API.Exemplo.com:443/api/'),
    '<link rel="preconnect" href="https://api.exemplo.com" crossorigin />',
  );
  assert.equal(preconnectTag('/api'), '');
  assert.equal(preconnectTag(''), '');
  assert.equal(preconnectTag(undefined), '');
});

test('injeta depois do <title>, uma vez, sem mexer no resto', () => {
  const html = '<head>\n    <title>Peça online</title>\n  </head>';
  const out = injectHeadHints(html, {
    bundleFileNames: BUNDLE,
    apiUrl: 'https://api.exemplo.com/api',
  });
  assert.equal(out.split('<title>').length - 1, 1);
  const titleAt = out.indexOf('</title>');
  const preconnectAt = out.indexOf('rel="preconnect"');
  const preloadAt = out.indexOf('rel="preload"');
  assert.ok(titleAt < preconnectAt && preconnectAt < preloadAt);
  assert.equal(out.match(/rel="preload"/g)?.length, 2);
});

test('o artefato construido carrega os dois preloads, apontando para arquivos que existem', (context) => {
  if (!existsSync(DIST_INDEX)) {
    if (process.env.MENU_ARTIFACT_REQUIRED === '1') {
      assert.fail('dist ausente depois da fase build-storefront');
    }
    context.skip('dist ausente; o gate de build mede o artefato gerado');
    return;
  }
  const html = readFileSync(DIST_INDEX, 'utf8');
  const preloads = [
    ...html.matchAll(
      /<link rel="preload" as="font" type="font\/woff2" crossorigin href="\/(assets\/[^"]+)" \/>/g,
    ),
  ].map((match) => match[1]);
  assert.equal(preloads.length, 2, `esperava 2 preloads de fonte no dist, achei ${preloads.length}`);
  assert.ok(preloads.some((name) => /hanken-grotesk-latin-wght-normal-/.test(name)));
  assert.ok(preloads.some((name) => /space-grotesk-latin-wght-normal-/.test(name)));
  for (const name of preloads) {
    assert.ok(
      existsSync(fileURLToPath(new URL(`./dist/${name}`, import.meta.url))),
      `${name} nao existe no dist`,
    );
  }
});
