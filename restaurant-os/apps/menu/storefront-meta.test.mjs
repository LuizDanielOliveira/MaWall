import assert from 'node:assert/strict';
import test from 'node:test';
import { hardenTrackingHtml, injectStorefrontMeta } from './serve.mjs';

/**
 * O que estes testes protegem: o link da loja circula com o nome, a foto e a
 * cor DELA — e sem virar uma porta de injecao de HTML.
 *
 * Dois modos de quebrar, os dois silenciosos. O primeiro e o `<title>`: um
 * segundo `<title>` no documento e IGNORADO pelo navegador, entao acrescentar
 * em vez de substituir daria "Peca online" para sempre e ninguem notaria, ja
 * que o JS corrige o titulo depois — mas o robo de previa do WhatsApp le o HTML
 * e vai embora antes disso. O segundo e o escape: nome de restaurante e texto
 * que o dono digita, e ele passa a viajar dentro de um atributo.
 */

/** O `<head>` real, reduzido ao que a injecao toca. */
const HTML = [
  '<!doctype html>',
  '<html lang="pt-BR">',
  '  <head>',
  '    <meta name="robots" content="index, follow" />',
  '    <!--STOREFRONT-META-->',
  '    <meta name="theme-color" content="#f3efe7" media="(prefers-color-scheme: light)" />',
  '    <meta name="theme-color" content="#171719" media="(prefers-color-scheme: dark)" />',
  '    <title>Peça online</title>',
  '  </head>',
  '</html>',
].join('\n');

const CANTINA = {
  name: 'Cantina do Zé',
  slug: 'cantina-do-ze',
  logoUrl: 'https://cdn.exemplo.com/logo.png',
  accentColor: '#0f766e',
};

test('a loja aparece no titulo, no og:title e no favicon', () => {
  const html = injectStorefrontMeta(HTML, CANTINA);

  assert.match(html, /<title>Cantina do Zé · Peça online<\/title>/);
  assert.match(
    html,
    /property="og:title" content="Cantina do Zé · Peça online"/,
  );
  assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/);
  // Um `<title>` so: o navegador honra o PRIMEIRO e ignora o resto.
  assert.equal(html.split('<title>').length - 1, 1);
  assert.ok(
    !html.includes('<!--STOREFRONT-META-->'),
    'a marca tem de ser consumida',
  );
});

test('canonical aponta para a loja e nunca inclui bearer de tracking', () => {
  const html = injectStorefrontMeta(
    HTML,
    CANTINA,
    'https://pedidos.exemplo.com/pedir/cantina-do-ze',
  );
  assert.match(
    html,
    /rel="canonical" href="https:\/\/pedidos\.exemplo\.com\/pedir\/cantina-do-ze"/,
  );
  assert.ok(!html.includes('/p/token-secreto'));
});

test('duas lojas diferentes produzem HTML diferente', () => {
  const primeira = injectStorefrontMeta(HTML, CANTINA);
  const segunda = injectStorefrontMeta(HTML, {
    name: 'Padaria Aurora',
    slug: 'padaria-aurora',
    accentColor: '#c68410',
  });

  assert.notEqual(primeira, segunda);
  assert.match(
    segunda,
    /property="og:title" content="Padaria Aurora · Peça online"/,
  );
  assert.match(segunda, /name="theme-color" content="#c68410"/);
});

test('o theme-color da filial vem ANTES dos dois padrao', () => {
  const html = injectStorefrontMeta(HTML, CANTINA);
  // O navegador usa o PRIMEIRO `theme-color` cujo `media` casa. Injetado
  // depois dos padrao, o accent da filial nunca apareceria na barra.
  const injetado = html.indexOf('content="#0f766e"');
  const padrao = html.indexOf('content="#f3efe7"');
  assert.ok(injetado > -1 && padrao > -1);
  assert.ok(injetado < padrao, 'o accent da filial precisa vir primeiro');
});

test('a capa vence o logo, e sem imagem o card e o compacto', () => {
  const comCapa = injectStorefrontMeta(HTML, {
    ...CANTINA,
    coverUrl: 'https://cdn.exemplo.com/capa.jpg',
  });
  assert.match(
    comCapa,
    /property="og:image" content="https:\/\/cdn\.exemplo\.com\/capa\.jpg"/,
  );
  assert.match(comCapa, /name="twitter:card" content="summary_large_image"/);

  const semImagem = injectStorefrontMeta(HTML, {
    name: 'Bar do Beco',
    slug: 'bar-do-beco',
  });
  assert.ok(
    !semImagem.includes('og:image'),
    'sem imagem nao se declara og:image',
  );
  // Card grande sem imagem e um retangulo vazio — pior que o card de texto.
  assert.match(semImagem, /name="twitter:card" content="summary"/);
});

test('campos que a API ainda pode nao ter nao quebram nada', () => {
  // `coverUrl` e `description` chegaram ao payload publico numa frente
  // paralela. Uma API mais antiga no ar nao pode deixar a loja sem identidade.
  const html = injectStorefrontMeta(HTML, {
    name: 'Bar do Beco',
    slug: 'bar-do-beco',
  });

  assert.match(html, /<title>Bar do Beco · Peça online<\/title>/);
  assert.match(
    html,
    /name="description" content="Peça online no Bar do Beco\."/,
  );
  assert.ok(
    !html.includes('undefined'),
    'campo ausente nao pode vazar como texto',
  );
  assert.ok(!html.includes('null'));
});

test('a descricao da loja e usada quando existe, e cortada quando e longa', () => {
  const html = injectStorefrontMeta(HTML, {
    ...CANTINA,
    description: `Massas frescas desde 1978. ${'x'.repeat(400)}`,
  });
  const conteudo = /name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';
  assert.ok(conteudo.startsWith('Massas frescas desde 1978.'));
  assert.equal(conteudo.length, 200);
});

test('nome de restaurante nao consegue escapar do atributo', () => {
  const html = injectStorefrontMeta(HTML, {
    name: '"><script>alert(1)</script>',
    slug: 'x',
  });

  assert.ok(!html.includes('<script>'), 'markup do nome nao pode virar markup');
  assert.match(html, /&quot;&gt;&lt;script&gt;/);
});

test('URL de imagem que nao seja https e descartada', () => {
  for (const suja of [
    'javascript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'http://sem-tls.exemplo.com/capa.jpg',
    'https://cdn.exemplo.com/capa.jpg" onload="alert(1)',
  ]) {
    const html = injectStorefrontMeta(HTML, {
      ...CANTINA,
      coverUrl: suja,
      logoUrl: null,
    });
    assert.ok(!html.includes('og:image'), `${suja} nao pode virar og:image`);
  }
});

test('accent invalido nao vira theme-color nem pinta o favicon', () => {
  const html = injectStorefrontMeta(HTML, {
    ...CANTINA,
    accentColor: 'red; }',
  });
  assert.ok(!html.includes('red; }'));
  // Sobra o par padrao do proprio HTML, que e o comportamento de antes.
  assert.equal(html.split('name="theme-color"').length - 1, 2);
});

test('sem loja o HTML sai intacto — e e o mesmo de um slug que nao existe', () => {
  // A rota publica da API responde 404 UNIFORME para slug inexistente e para
  // loja despublicada. Este servidor nao pode ser o lugar onde a diferenca
  // vaza: os dois desfechos chegam aqui como `null` e saem como o mesmo HTML.
  assert.equal(injectStorefrontMeta(HTML, null), HTML);
  assert.equal(injectStorefrontMeta(HTML, undefined), HTML);
  assert.equal(injectStorefrontMeta(HTML, {}), HTML);
});

/**
 * O COMPROVANTE NAO ENTRA EM INDICE — a meta do documento, nao so o header.
 *
 * O `index.html` manda indexar (`index, follow`) porque a LOJA e para ser
 * achavel. A rota com token e o oposto: a URL e um bearer. O header
 * `X-Robots-Tag` ja dizia isso, mas header se perde em cache/proxy e robo que
 * so le corpo nao o ve — o criterio do stop-ship pede a meta tambem.
 */
test('a rota com token troca a meta robots por noindex e mantem o canonical da loja', () => {
  const token = 'aB3dEf7hJ9kMnPqRsTuVwXyZ0123456789';
  const html = hardenTrackingHtml(HTML, `/pedir/cantina-do-ze/p/${token}`, '');

  assert.match(
    html,
    /<meta name="robots" content="noindex, nofollow, noarchive" \/>/,
  );
  assert.ok(!html.includes('index, follow'), 'a meta permissiva tem de sumir');
  // UMA meta robots: duas em conflito deixam o robo escolher.
  assert.equal(html.split('name="robots"').length - 1, 1);
  // O canonical aponta para a LOJA — nunca para o caminho com o bearer.
  assert.match(html, /rel="canonical" href="\/pedir\/cantina-do-ze"/);
  assert.ok(!html.includes(token), 'o token nao pode vazar para o corpo');
});

test('a origem publica entra no canonical do tracking quando declarada', () => {
  const html = hardenTrackingHtml(
    HTML,
    '/pedir/cantina-do-ze/p/aB3dEf7hJ9kMnPqRsTuVwXyZ0123456789',
    'https://pedidos.exemplo.com',
  );
  assert.match(
    html,
    /rel="canonical" href="https:\/\/pedidos\.exemplo\.com\/pedir\/cantina-do-ze"/,
  );
});

test('o endurecimento nao duplica o canonical injetado pela identidade', () => {
  // Quando a API respondeu, `injectStorefrontMeta` ja colocou o canonical da
  // loja. O endurecimento troca a meta robots e NAO acrescenta um segundo
  // canonical — dois canonicals tambem viram escolha do robo.
  const comIdentidade = injectStorefrontMeta(
    HTML,
    CANTINA,
    'https://pedidos.exemplo.com/pedir/cantina-do-ze',
  );
  const html = hardenTrackingHtml(
    comIdentidade,
    '/pedir/cantina-do-ze/p/aB3dEf7hJ9kMnPqRsTuVwXyZ0123456789',
    'https://pedidos.exemplo.com',
  );
  assert.equal(html.split('rel="canonical"').length - 1, 1);
  assert.match(
    html,
    /<meta name="robots" content="noindex, nofollow, noarchive" \/>/,
  );
});

test('as rotas SEM token continuam indexaveis', () => {
  // O cardapio e a razao de a loja existir na busca. O endurecimento e do
  // comprovante, nao do site.
  for (const pathname of [
    '/pedir/cantina-do-ze',
    '/pedir/cantina-do-ze/fechar',
    '/pedir/cantina-do-ze/enviado',
  ]) {
    assert.equal(hardenTrackingHtml(HTML, pathname, ''), HTML, pathname);
  }
});

/**
 * O COMPROVANTE QUE SOBREVIVE AO F5 — a metade que e do SERVIDOR.
 *
 * O gate de navegador do repositorio sobe `apps/web/dist` e navega rotas
 * `/app/...`: ele nao enxerga esta loja, entao a prova de "recarregar a pagina
 * e ver o acompanhamento" nao existe por clique (docs/plano-link-publico.md
 * §8.4). Ela e feita em duas metades que se encaixam:
 *
 *   1. AQUI: recarregar `/pedir/:slug/p/:token` devolve o app (200 + HTML), em
 *      vez do 404 que um servidor estatico normal daria para um caminho que nao
 *      existe em disco;
 *   2. em `src/state/steps.test.ts`: esse mesmo caminho abre o passo de
 *      acompanhamento com o token, e nao o cardapio.
 *
 * Sem a primeira, o link com token e um 404 e nada do resto importa.
 */
test('recarregar o link com token devolve o app, e nao 404', async () => {
  const { createSpaServer } = await import('./serve.mjs');
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  // Diretorio proprio: a suite roda sem `build`, e depender de `dist` faria
  // este teste passar ou falhar conforme o que sobrou da ultima compilacao.
  const dist = await mkdtemp(join(tmpdir(), 'storefront-spa-'));
  await writeFile(join(dist, 'index.html'), HTML, 'utf8');
  await writeFile(join(dist, 'assets-existe.js'), 'export default 1;', 'utf8');

  const server = createSpaServer(dist);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const token = 'aB3dEf7hJ9kMnPqRsTuVwXyZ0123456789';
    const resposta = await fetch(`${base}/pedir/cantina-do-ze/p/${token}`);
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type') ?? '', /text\/html/);
    // HTML de entrada nunca e cacheado: um comprovante servido de cache
    // mostraria o pedido de ontem.
    assert.equal(resposta.headers.get('cache-control'), 'no-store');
    // O bearer na URL nao viaja em referer nem entra em indice/cache de busca.
    assert.equal(
      resposta.headers.get('referrer-policy'),
      'no-referrer',
    );
    assert.equal(
      resposta.headers.get('x-robots-tag'),
      'noindex, nofollow, noarchive',
    );
    assert.equal(
      resposta.headers.get('link'),
      '</pedir/cantina-do-ze>; rel="canonical"',
    );
    const html = await resposta.text();
    assert.match(html, /<html/);
    assert.ok(!html.includes(token));
    // O criterio do stop-ship: a meta do DOCUMENTO diz noindex, nao so o
    // header — e o canonical do corpo aponta para a loja, sem o bearer.
    assert.match(
      html,
      /<meta name="robots" content="noindex, nofollow, noarchive" \/>/,
    );
    assert.ok(!html.includes('index, follow'));
    assert.match(html, /rel="canonical" href="\/pedir\/cantina-do-ze"/);

    // Contraprova: o cardapio continua com a meta permissiva de fabrica.
    const cardapio = await fetch(`${base}/pedir/cantina-do-ze`);
    const cardapioHtml = await cardapio.text();
    assert.match(cardapioHtml, /<meta name="robots" content="index, follow" \/>/);
    assert.ok(!cardapioHtml.includes('noindex'));

    const head = await fetch(`${base}/pedir/cantina-do-ze/p/${token}`, {
      method: 'HEAD',
    });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(
      head.headers.get('x-robots-tag'),
      'noindex, nofollow, noarchive',
    );
    assert.equal(
      head.headers.get('link'),
      '</pedir/cantina-do-ze>; rel="canonical"',
    );
    assert.equal(await head.text(), '');

    // Contraprova: asset ausente continua 404. Entregar HTML com content-type
    // de JS quebraria o carregamento de chunk em silencio.
    const chunk = await fetch(`${base}/assets/nao-existe.js`);
    assert.equal(chunk.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dist, { recursive: true, force: true });
  }
});

const VERSION_MANIFEST = Object.freeze({
  service: 'restaurant-os-menu',
  commit: '0123456789abcdef0123456789abcdef01234567',
  builtAt: '2026-08-12T00:00:00.000Z',
  configFingerprint: 'sha256:fedcba9876543210',
});

async function withHealthServer(run) {
  const { createSpaServer } = await import('./serve.mjs');
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dist = await mkdtemp(join(tmpdir(), 'storefront-health-'));
  await writeFile(
    join(dist, 'index.html'),
    '<!doctype html><title>SPA fallback</title>',
    'utf8',
  );
  const server = createSpaServer(dist);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    return await run({ base, dist, writeFile });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dist, { recursive: true, force: true });
  }
}

test('healthz do storefront prova o manifesto local em GET e HEAD', async () => {
  await withHealthServer(async ({ base, dist, writeFile }) => {
    const { join } = await import('node:path');
    await writeFile(
      join(dist, 'version.json'),
      JSON.stringify(VERSION_MANIFEST),
      'utf8',
    );

    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    assert.match(
      health.headers.get('content-type') ?? '',
      /^application\/json\b/,
    );
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.deepEqual(await health.json(), VERSION_MANIFEST);

    const head = await fetch(`${base}/healthz`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('cache-control'), 'no-store');
    assert.equal(await head.text(), '');
  });
});

test('healthz do storefront responde 503 sem manifesto legivel', async () => {
  await withHealthServer(async ({ base, dist, writeFile }) => {
    const { join } = await import('node:path');
    const missing = await fetch(`${base}/healthz`);
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), {
      status: 'unavailable',
      reason: 'version_manifest_unreadable',
    });

    for (const invalid of [
      '<html>erro</html>',
      JSON.stringify({}),
      JSON.stringify({ ...VERSION_MANIFEST, service: 'restaurant-os-web' }),
      JSON.stringify({ ...VERSION_MANIFEST, commit: null }),
      JSON.stringify({ ...VERSION_MANIFEST, commit: '01234567' }),
      JSON.stringify({
        ...VERSION_MANIFEST,
        commit: [VERSION_MANIFEST.commit],
      }),
      JSON.stringify({
        ...VERSION_MANIFEST,
        builtAt: '2026-99-99T00:00:00.000Z',
      }),
      JSON.stringify({
        ...VERSION_MANIFEST,
        configFingerprint: 'sha256:curto',
      }),
      JSON.stringify({
        ...VERSION_MANIFEST,
        configFingerprint: [VERSION_MANIFEST.configFingerprint],
      }),
      JSON.stringify({
        ...VERSION_MANIFEST,
        secret: 'nao pode ampliar o contrato',
      }),
    ]) {
      await writeFile(join(dist, 'version.json'), invalid, 'utf8');
      const response = await fetch(`${base}/healthz`);
      assert.equal(response.status, 503, invalid);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), {
        status: 'unavailable',
        reason: 'version_manifest_unreadable',
      });
    }
  });
});

test('version preserva version.json e oferece alias no-store', async () => {
  await withHealthServer(async ({ base, dist, writeFile }) => {
    const { join } = await import('node:path');
    await writeFile(
      join(dist, 'version.json'),
      JSON.stringify(VERSION_MANIFEST),
      'utf8',
    );

    for (const pathname of ['/version', '/version.json']) {
      const response = await fetch(`${base}${pathname}`);
      assert.equal(response.status, 200, pathname);
      assert.match(
        response.headers.get('content-type') ?? '',
        /^application\/json\b/,
      );
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), VERSION_MANIFEST);
    }

    const head = await fetch(`${base}/version`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('cache-control'), 'no-store');
    assert.equal(await head.text(), '');
  });
});
