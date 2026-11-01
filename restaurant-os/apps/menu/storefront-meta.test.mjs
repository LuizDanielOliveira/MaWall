import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  cspNonce,
  hardenTrackingHtml,
  injectStorefrontMeta,
  menuJsonLd,
  resolvePublicOrigin,
  storeCanonicalUrl,
  withDeviceProfile,
} from './serve.mjs';

/** Onde mora o servidor, para as provas que precisam de uma cópia NOVA dele. */
const SERVE_URL = new URL('./serve.mjs', import.meta.url).href;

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

/**
 * A ORIGEM PUBLICA — a variavel que decide se o canonical existe de verdade.
 *
 * Sem ela, `og:url` e `<link rel="canonical">` saem relativos: o robo do
 * WhatsApp resolve contra o host que ele buscou (funciona por acidente) e o
 * buscador aceita, mas nada declara qual dos dominios e o oficial. Com ela
 * TORTA e pior que sem: `https://pedir.mawall.com.br/loja` vira
 * `https://pedir.mawall.com.br/loja/pedir/<slug>`, uma URL que nao existe,
 * declarada como a versao canonica da pagina — e o buscador obedece em
 * silencio. Por isso o valor e validado no boot, e nao no primeiro
 * compartilhamento.
 */
test('a origem publica valida e normalizada', () => {
  assert.equal(
    resolvePublicOrigin('https://pedir.mawall.com.br'),
    'https://pedir.mawall.com.br',
  );
  // O dono cola do painel: espaco em volta e barra no fim sao o caso comum.
  assert.equal(
    resolvePublicOrigin('  https://pedir.mawall.com.br//  '),
    'https://pedir.mawall.com.br',
  );
  // Maiuscula no host e porta padrao explicita produziriam uma origem que nao
  // bate com a real em cada tag.
  assert.equal(
    resolvePublicOrigin('https://PEDIR.MaWall.com.BR:443'),
    'https://pedir.mawall.com.br',
  );
  // Ausente e um estado LEGITIMO: `vite preview` e qualquer ambiente sem
  // dominio proprio continuam servindo canonical relativo, como antes.
  assert.equal(resolvePublicOrigin(''), '');
  assert.equal(resolvePublicOrigin('   '), '');
  assert.equal(resolvePublicOrigin(undefined), '');
  assert.equal(resolvePublicOrigin(null), '');
  // Excecao unica: o desenvolvimento roda sem TLS.
  assert.equal(
    resolvePublicOrigin('http://localhost:8080'),
    'http://localhost:8080',
  );
  assert.equal(
    resolvePublicOrigin('http://127.0.0.1:4174'),
    'http://127.0.0.1:4174',
  );
});

test('origem torta e recusada com o motivo, nao aceita em silencio', () => {
  for (const [valor, motivo] of [
    ['pedir.mawall.com.br', 'not_a_url'],
    ['https://', 'not_a_url'],
    ['isto nao e uma url', 'not_a_url'],
    // `http://` publico: o card do link passaria a apontar para uma origem que
    // o navegador marca como nao segura e que o servico nem atende.
    ['http://pedir.mawall.com.br', 'scheme_must_be_https'],
    ['javascript:alert(1)', 'scheme_must_be_https'],
    ['ftp://pedir.mawall.com.br', 'scheme_must_be_https'],
    ['https://pedir.mawall.com.br/pedir', 'path_not_allowed'],
    ['https://pedir.mawall.com.br/loja/', 'path_not_allowed'],
    ['https://pedir.mawall.com.br/?utm_source=x', 'query_not_allowed'],
    ['https://pedir.mawall.com.br/#topo', 'fragment_not_allowed'],
    ['https://dono:senha@pedir.mawall.com.br', 'credentials_not_allowed'],
  ]) {
    // `assert.throws` casa a expressao contra `String(erro)`, entao o `$` no
    // fim e o que garante que o motivo e EXATAMENTE este, e nao um prefixo.
    assert.throws(
      () => resolvePublicOrigin(valor),
      new RegExp(`STOREFRONT_PUBLIC_ORIGIN_INVALID:${motivo}$`),
      valor,
    );
  }
});

test('a URL canonica da loja sai de um lugar so', () => {
  // Tres caminhos a produzem — identidade, endurecimento do comprovante e o
  // cabecalho `Link`. Dois canonicals diferentes devolvem ao robo a escolha
  // que o canonical existe para tirar dele.
  assert.equal(
    storeCanonicalUrl('cantina-do-ze', 'https://pedir.mawall.com.br'),
    'https://pedir.mawall.com.br/pedir/cantina-do-ze',
  );
  // Sem origem declarada continua relativo, que e o estado de hoje.
  assert.equal(storeCanonicalUrl('cantina-do-ze', ''), '/pedir/cantina-do-ze');
  // O prefixo `/pedir/` e literal: ele esta impresso em QR code.
  assert.match(
    storeCanonicalUrl('padaria-aurora', 'https://pedir.mawall.com.br'),
    /^https:\/\/pedir\.mawall\.com\.br\/pedir\//,
  );
});

function definirEnv(nome, valor) {
  if (valor === undefined) delete process.env[nome];
  else process.env[nome] = valor;
}

let copiaDoServidor = 0;

test('origem torta derruba o boot em vez de servir a tag errada', async () => {
  // O criterio e o mesmo do `/healthz` que responde 503 com
  // `version_manifest_unreadable`: falhar alto. Aqui o container morre no
  // arranque, o healthcheck da Railway barra a troca e o deploy anterior — com
  // a origem que funcionava — continua no ar. A linha de erro no log do deploy
  // e esperada; ela e a prova.
  const anterior = process.env.STOREFRONT_PUBLIC_ORIGIN;
  definirEnv('STOREFRONT_PUBLIC_ORIGIN', 'https://pedir.mawall.com.br/pedir');
  try {
    await assert.rejects(
      () => import(`${SERVE_URL}?boot=${++copiaDoServidor}`),
      /STOREFRONT_PUBLIC_ORIGIN_INVALID:path_not_allowed/,
    );
  } finally {
    definirEnv('STOREFRONT_PUBLIC_ORIGIN', anterior);
  }
});

const LOJA_PUBLICADA = Object.freeze({
  name: 'Cantina do Zé',
  slug: 'cantina-do-ze',
  logoUrl: 'https://cdn.exemplo.com/logo.png',
  coverUrl: 'https://cdn.exemplo.com/capa.jpg',
  description: 'Massas frescas desde 1978.',
  addressLabel: 'Rua das Palmeiras, 120 — Centro',
  contactPhone: '(11) 4002-8922',
  currency: 'BRL',
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  accentColor: '#0f766e',
});

/**
 * Sobe a loja INTEIRA: uma API falsa, uma copia nova do servidor (para que as
 * duas variaveis sejam lidas de verdade) e o SPA em cima de um dist proprio.
 *
 * Testar `injectStorefrontMeta` direto prova o formato da tag; so isto prova a
 * costura — variavel de ambiente, consulta por slug e resposta HTTP.
 */
async function comLojaServida(
  { origem, loja = LOJA_PUBLICADA, cardapio = null },
  executar,
) {
  const { createServer } = await import('node:http');
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const api = createServer((request, response) => {
    if (request.url === `/public/v1/s/${loja.slug}`) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(loja));
      return;
    }
    // O cardapio so existe quando o caso pede: sem ele a rota cai no 404
    // uniforme abaixo, que e o cenario de "a leitura do menu falhou" — e a
    // ficha tem de continuar valida sem cardapio nenhum.
    if (cardapio && request.url === `/public/v1/s/${loja.slug}/menu`) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(cardapio));
      return;
    }
    // A rota publica responde 404 UNIFORME para slug inexistente e para loja
    // despublicada; a API falsa imita isso.
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{"statusCode":404}');
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));

  const anterior = {
    api: process.env.STOREFRONT_API_URL,
    origem: process.env.STOREFRONT_PUBLIC_ORIGIN,
  };
  definirEnv('STOREFRONT_API_URL', `http://127.0.0.1:${api.address().port}`);
  definirEnv('STOREFRONT_PUBLIC_ORIGIN', origem);

  const dist = await mkdtemp(join(tmpdir(), 'storefront-origem-'));
  await writeFile(join(dist, 'index.html'), HTML, 'utf8');

  let server;
  try {
    const servidor = await import(`${SERVE_URL}?copia=${++copiaDoServidor}`);
    server = servidor.createSpaServer(dist);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return await executar({ base: `http://127.0.0.1:${server.address().port}` });
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    api.closeAllConnections?.();
    await new Promise((resolve) => api.close(resolve));
    await rm(dist, { recursive: true, force: true });
    definirEnv('STOREFRONT_API_URL', anterior.api);
    definirEnv('STOREFRONT_PUBLIC_ORIGIN', anterior.origem);
  }
}

function fichaDe(html) {
  const bloco = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(
    html,
  );
  return bloco ? JSON.parse(bloco[1]) : null;
}

test('com a origem declarada, og:url e canonical viram absolutos', async () => {
  await comLojaServida(
    { origem: 'https://pedir.mawall.com.br' },
    async ({ base }) => {
      const html = await (await fetch(`${base}/pedir/cantina-do-ze`)).text();

      assert.match(
        html,
        /property="og:url" content="https:\/\/pedir\.mawall\.com\.br\/pedir\/cantina-do-ze"/,
      );
      assert.match(
        html,
        /rel="canonical" href="https:\/\/pedir\.mawall\.com\.br\/pedir\/cantina-do-ze"/,
      );
      // UM canonical: dois deixam a escolha com o robo.
      assert.equal(html.split('rel="canonical"').length - 1, 1);
      assert.match(html, /<title>Cantina do Zé · Peça online<\/title>/);
      assert.equal(
        fichaDe(html).url,
        'https://pedir.mawall.com.br/pedir/cantina-do-ze',
      );
    },
  );
});

test('sem a origem declarada, as mesmas tags saem relativas', async () => {
  // O estado de HOJE em producao, afirmado para que a troca seja visivel.
  await comLojaServida({ origem: '' }, async ({ base }) => {
    const html = await (await fetch(`${base}/pedir/cantina-do-ze`)).text();

    assert.match(html, /property="og:url" content="\/pedir\/cantina-do-ze"/);
    assert.match(html, /rel="canonical" href="\/pedir\/cantina-do-ze"/);
    assert.ok(
      !html.includes('https://pedir.mawall.com.br'),
      'sem a variavel nenhum dominio pode ser inventado',
    );
    assert.equal(fichaDe(html).url, '/pedir/cantina-do-ze');
  });
});

test('slug desconhecido sai byte a byte igual, com origem ou sem', async () => {
  // O servidor NAO pode virar oraculo de existencia de slug: a diferenca entre
  // "nunca existiu" e "foi despublicada" e uma decisao da API, que responde 404
  // uniforme. Por isso a ficha JSON-LD entra pelo MESMO caminho de injecao das
  // meta tags — um segundo caminho reabriria o vazamento por outra porta.
  for (const origem of ['https://pedir.mawall.com.br', '']) {
    await comLojaServida({ origem }, async ({ base }) => {
      const html = await (await fetch(`${base}/pedir/loja-que-nao-existe`)).text();
      assert.equal(html, HTML, origem);
      assert.ok(!html.includes('ld+json'));
    });
  }
});

/**
 * A FICHA DO BUSCADOR.
 *
 * O card do WhatsApp le `og:*`; o buscador le JSON-LD. Sem a ficha, a loja
 * aparece na busca como "uma pagina" — nao como um restaurante com telefone,
 * endereco e link para pedir.
 */
test('a ficha JSON-LD leva o que a API devolve, e so isso', async () => {
  await comLojaServida(
    { origem: 'https://pedir.mawall.com.br' },
    async ({ base }) => {
      const html = await (await fetch(`${base}/pedir/cantina-do-ze`)).text();
      const ficha = fichaDe(html);

      assert.deepEqual(ficha, {
        '@context': 'https://schema.org',
        '@type': 'Restaurant',
        name: 'Cantina do Zé',
        description: 'Massas frescas desde 1978.',
        url: 'https://pedir.mawall.com.br/pedir/cantina-do-ze',
        // A capa vence o logo, igual ao `og:image`.
        image: 'https://cdn.exemplo.com/capa.jpg',
        telephone: '(11) 4002-8922',
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'Rua das Palmeiras, 120 — Centro',
        },
        currenciesAccepted: 'BRL',
      });
      // UMA ficha por documento.
      assert.equal(html.split('application/ld+json').length - 1, 1);
    },
  );
});

test('campo que a API nao mandou fica FORA da ficha, nunca como null', () => {
  // `"telephone": null` e uma afirmacao de que a loja nao tem telefone, e nao
  // um silencio. E `currency` invalida nao vira moeda inventada.
  const html = injectStorefrontMeta(HTML, {
    name: 'Bar do Beco',
    slug: 'bar-do-beco',
    currency: 'reais',
  });
  assert.deepEqual(fichaDe(html), {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: 'Bar do Beco',
    description: 'Peça online no Bar do Beco.',
  });
});

test('sem loja nao existe ficha — o HTML sai intacto', () => {
  for (const desconhecida of [null, undefined, {}]) {
    const html = injectStorefrontMeta(HTML, desconhecida);
    assert.equal(html, HTML);
    assert.equal(fichaDe(html), null);
  }
});

test('nome com </script> nao consegue fechar a ficha e abrir um script', () => {
  // JSON dentro de `<script>` e TEXTO CRU: entidade HTML nao e decodificada
  // ali, entao `&lt;` nao protege — o que fecha o elemento e a sequencia
  // `</script` no fluxo de bytes. O nome do restaurante e texto que o dono
  // digita, e um dono que cole isso de um site qualquer viraria XSS na loja.
  const nome = `Bar </script><script>alert(document.domain)</script>`;
  const html = injectStorefrontMeta(HTML, {
    name: nome,
    slug: 'bar-do-beco',
    contactPhone: '</script><img src=x onerror=alert(1)>',
  });

  // UM unico `</script>` no documento: o que fecha a ficha.
  assert.equal(html.split('</script>').length - 1, 1);
  assert.ok(!html.includes('<script>alert'), 'o script do nome nao pode nascer');
  // O telefone tambem e texto do dono, e entra na ficha pelo mesmo escape:
  // dentro do bloco `ld+json` `onerror=` e so texto, mas o `<img` que o
  // ativaria nao pode existir como markup em lugar nenhum do documento.
  assert.ok(!html.includes('<img'), 'nem pelo telefone');
  // O `<` do nome viaja escapado, e volta inteiro na leitura do buscador.
  assert.ok(html.includes('\\u003c/script\\u003e'));
  const ficha = fichaDe(html);
  assert.equal(ficha.name, nome);
  assert.equal(ficha.telephone, '</script><img src=x onerror=alert(1)>');
});

/* ──────────────────  O PERFIL DE DISPOSITIVO E O NONCE  ────────────────── */

/**
 * O ANTIFRAUDE DO PROVEDOR SEM `'unsafe-inline'`.
 *
 * A primeira cobranca real desta loja voltou `cc_rejected_high_risk` — o
 * antifraude do Mercado Pago recusando, e nao o banco emissor. O perfil de
 * dispositivo e uma das entradas que mais pesam naquela decisao, e nao estava
 * indo nenhuma: a coleta automatica do SDK injeta um `<script>` INLINE, e nos a
 * desligamos de proposito para nao precisar de `'unsafe-inline'` na tela que
 * recebe cartao.
 *
 * O `security.js` resolve isso porque propaga o `nonce` da propria tag para o
 * widget que injeta. Estes testes protegem as tres coisas que fazem esse
 * arranjo valer: o nonce e NOVO a cada resposta, a politica passa a
 * autoriza-lo, e um build de forma inesperada nao ganha uma tag que a politica
 * dele nao permite.
 */

const CSP_DO_BUILD =
  "default-src 'self'; script-src 'self' https://sdk.mercadopago.com https://challenges.cloudflare.com; base-uri 'none'";
const PAGINA = `<html><head><meta http-equiv="Content-Security-Policy" content="${CSP_DO_BUILD}"></head><body></body></html>`;

test('o nonce autoriza o script do provedor, e so ele — sem tag na pagina (m5, 02/10/2026)', () => {
  const html = withDeviceProfile(PAGINA, 'NONCE-DE-TESTE');
  assert.match(html, /https:\/\/www\.mercadopago\.com https:\/\/challenges\.cloudflare\.com;/u);
  assert.match(
    html,
    /script-src 'nonce-NONCE-DE-TESTE' 'self' https:\/\/sdk\.mercadopago\.com https:\/\/www\.mercadopago\.com/u,
  );
  // A TAG SAIU DO HTML (achado m5): o `security.js` rodava na Home de todo
  // visitante. Agora quem cria a tag, com o nonce lido desta mesma politica, e
  // o fechamento de uma loja com cartao online (`src/state/device-session.ts`).
  // A politica e a mesma de antes — so o momento da tag mudou.
  assert.equal(html.includes('security.js'), false);
  assert.equal(html.includes('<script'), false);
  // `'unsafe-inline'` NUNCA entra. Se um dia entrar, o arranjo inteiro perdeu o
  // sentido: o nonce existe justamente para nao precisar dele.
  assert.equal(html.includes("'unsafe-inline'"), false);
});

test('cada resposta recebe um nonce novo e imprevisivel', () => {
  /*
   * O PONTO INTEIRO DO MECANISMO. Um valor fixo no HTML construido seria
   * `'unsafe-inline'` com cerimonia: qualquer injecao leria o nonce do proprio
   * DOM e o carimbaria em si mesma. So um valor novo por resposta separa
   * "script que a loja mandou" de "script que alguem enfiou".
   */
  const amostra = new Set(Array.from({ length: 200 }, () => cspNonce()));
  assert.equal(amostra.size, 200);
  for (const nonce of amostra) {
    // 16 bytes em base64. Adivinhar nao e um caminho de ataque.
    assert.match(nonce, /^[A-Za-z0-9+/]{22}==$/u);
  }
});

test('build de forma inesperada fica INTOCADO, sem tag e sem nonce', () => {
  /*
   * Uma politica que mudou de forma nao pode receber uma tag que ela nao
   * autoriza: o resultado seria um erro de CSP no console de todo cliente,
   * sobre um script que nao ia rodar mesmo. Falhar quieto e deixar a loja como
   * estava e o unico desfecho que nao piora nada.
   */
  const outraPolitica = '<html><head><meta content="script-src \'self\'"></head></html>';
  assert.equal(withDeviceProfile(outraPolitica, 'X'), outraPolitica);
  const semHead = `<html><body>${CSP_DO_BUILD}</body></html>`;
  assert.equal(withDeviceProfile(semHead, 'X'), semHead);
});

test('CONTRATO: o script-src que o servidor procura e o que o build escreve', () => {
  /*
   * ACOPLAMENTO NOVO, E ELE E DE TEXTO. `serve.mjs` reescreve a politica
   * procurando uma string exata; `vite.config.ts` e quem a escreve. Divergir
   * nao quebra nada visivelmente — a loja continua abrindo, o `withDeviceProfile`
   * devolve o HTML intocado, e o perfil de dispositivo simplesmente para de ser
   * coletado. Uma piora silenciosa na aprovacao de cartao, sem nenhum sintoma
   * ate alguem comparar duas taxas.
   */
  const vite = readFileSync(new URL('./vite.config.ts', import.meta.url), 'utf8');
  assert.ok(
    // O SDK do PagBank vem DEPOIS: o prefixo que serve.mjs troca nao muda.
    vite.includes("`script-src 'self' ${CARD_SDK_ORIGIN} https://challenges.cloudflare.com ${PAGBANK_SDK_ORIGIN}`"),
    'vite.config.ts mudou a forma do script-src; ajuste BUILT_SCRIPT_SRC em serve.mjs',
  );
  assert.ok(
    vite.includes("const CARD_SDK_ORIGIN = 'https://sdk.mercadopago.com'"),
    'a origem do SDK mudou; ajuste BUILT_SCRIPT_SRC em serve.mjs',
  );
  const serve = readFileSync(new URL('./serve.mjs', import.meta.url), 'utf8');
  assert.ok(
    serve.includes(
      `const BUILT_SCRIPT_SRC = "script-src 'self' https://sdk.mercadopago.com"`,
    ),
    'serve.mjs precisa procurar exatamente o script-src que o build escreve',
  );
});

/**
 * O CARDAPIO NO DADO ESTRUTURADO (29/08/2026).
 *
 * O defeito era de descoberta e nao de tela: os pratos so existiam depois de o
 * JS rodar e buscar `/menu`, entao quem procura por comida — "marguerita perto
 * de mim", que e como as pessoas procuram restaurante — nunca encontrava a
 * loja. A ficha ja tinha nome, telefone e endereco; faltava a comida.
 */
const CARDAPIO = Object.freeze({
  etag: 'abc123',
  categories: [
    {
      id: 'cat-1',
      name: 'Pizzas',
      featured: true,
      items: [
        {
          id: 'p-1',
          name: 'Marguerita',
          description: 'Molho de tomate, muçarela e manjericão.',
          priceCents: 5_900,
          priceFromCents: 5_900,
          available: true,
          popularity: 1,
        },
        {
          id: 'p-2',
          name: 'Calabresa',
          description: null,
          priceCents: 6_200,
          priceFromCents: 6_200,
          // ESGOTADA de propósito: a ficha não pode afirmar disponibilidade.
          available: false,
          popularity: null,
        },
      ],
    },
    {
      id: 'cat-2',
      name: 'Bebidas',
      featured: false,
      items: [
        {
          id: 'b-1',
          name: 'Guaraná',
          description: null,
          priceCents: 800,
          priceFromCents: 800,
          available: true,
          popularity: null,
        },
      ],
    },
  ],
});

test('a ficha publica o cardapio — secoes e pratos, sem preco e sem estoque', () => {
  const ficha = menuJsonLd(CARDAPIO);

  assert.deepEqual(ficha, {
    '@type': 'Menu',
    hasMenuSection: [
      {
        '@type': 'MenuSection',
        name: 'Pizzas',
        hasMenuItem: [
          {
            '@type': 'MenuItem',
            name: 'Marguerita',
            description: 'Molho de tomate, muçarela e manjericão.',
          },
          // Sem `description`: campo ausente e OMITIDO, nunca `null` — dizer
          // `"description": null` afirma que o prato nao tem descricao.
          { '@type': 'MenuItem', name: 'Calabresa' },
        ],
      },
      {
        '@type': 'MenuSection',
        name: 'Bebidas',
        hasMenuItem: [{ '@type': 'MenuItem', name: 'Guaraná' }],
      },
    ],
  });

  /*
   * O CONTRAPESO DESTE TESTE, e o motivo de ele existir separado do deepEqual
   * acima: o que NAO pode viajar.
   *
   * Preco e disponibilidade sao os dois campos que mudam durante o servico, e
   * este HTML fica cacheado 60s (o buscador guarda por muito mais). Preco
   * errado anunciado com a cara do restaurante e problema de CDC, nao de SEO; e
   * "esgotado" e o estado mais volatil que existe aqui. O `deepEqual` ja
   * provaria isso hoje — esta varredura continua provando depois de alguem
   * acrescentar um campo novo qualquer a ficha.
   */
  const cru = JSON.stringify(ficha);
  for (const proibido of [
    '5900',
    '6200',
    '800',
    'price',
    'availab',
    'cat-1',
    'p-1',
    'popularity',
  ]) {
    assert.equal(
      cru.includes(proibido),
      false,
      `a ficha vazou "${proibido}" — preco, estoque e id interno nao viajam`,
    );
  }
});

test('cardapio ausente, vazio ou torto nao vira ficha mentirosa', () => {
  // Falha de leitura: `null` = "ficha sem cardapio", nunca ficha quebrada.
  for (const nada of [null, undefined, {}, { categories: null }]) {
    assert.equal(menuJsonLd(nada), null, JSON.stringify(nada) ?? 'undefined');
  }
  // Secao sem item nenhum nao entra: `hasMenuSection` sem `hasMenuItem` diz ao
  // robo que a loja tem uma secao sem comida.
  assert.equal(
    menuJsonLd({ categories: [{ name: 'Sobremesas', items: [] }] }),
    null,
  );
  // Item sem nome nao vira prato anonimo, e a secao que so tinha ele some.
  assert.equal(
    menuJsonLd({ categories: [{ name: 'X', items: [{ priceCents: 100 }] }] }),
    null,
  );
});

test('o cardapio no <head> tem teto — 150 pratos, e nao o cardapio inteiro', () => {
  // Uma loja com 30 secoes de 60 itens: sem teto seriam 1800 pratos no HTML de
  // TODA visita, antes do primeiro byte da pagina sair.
  const enorme = {
    categories: Array.from({ length: 30 }, (_, secao) => ({
      name: `Secao ${secao}`,
      items: Array.from({ length: 60 }, (_, item) => ({
        name: `Prato ${secao}-${item}`,
      })),
    })),
  };
  const ficha = menuJsonLd(enorme);
  const pratos = ficha.hasMenuSection.reduce(
    (total, secao) => total + secao.hasMenuItem.length,
    0,
  );
  assert.ok(ficha.hasMenuSection.length <= 20, 'teto de secoes');
  assert.equal(pratos, 150);
  // O corte e no FIM: a ordem do payload ja e a da vitrine (destaques
  // primeiro), entao o que sai e o que a propria loja pos por ultimo.
  assert.equal(ficha.hasMenuSection[0].name, 'Secao 0');
  assert.equal(ficha.hasMenuSection[0].hasMenuItem[0].name, 'Prato 0-0');

  // Nome e descricao tem teto proprio: um texto de dois mil caracteres colado
  // pelo dono viraria parede de bytes no `<head>` de toda visita.
  const comprido = menuJsonLd({
    categories: [
      {
        name: 'S',
        items: [{ name: 'x'.repeat(500), description: 'y'.repeat(2_000) }],
      },
    ],
  });
  assert.equal(comprido.hasMenuSection[0].hasMenuItem[0].name.length, 120);
  assert.equal(
    comprido.hasMenuSection[0].hasMenuItem[0].description.length,
    300,
  );
});

test('servida de verdade, a loja leva o cardapio na ficha — e o </script> nao escapa', async () => {
  await comLojaServida(
    {
      origem: 'https://pedir.mawall.com.br',
      cardapio: {
        etag: 'e1',
        categories: [
          {
            name: 'Pizzas</script><script>alert(1)</script>',
            items: [{ name: 'Marguerita', description: null }],
          },
        ],
      },
    },
    async ({ base }) => {
      const html = await (await fetch(`${base}/pedir/cantina-do-ze`)).text();
      const ficha = fichaDe(html);

      assert.deepEqual(ficha.hasMenu, {
        '@type': 'Menu',
        hasMenuSection: [
          {
            '@type': 'MenuSection',
            name: 'Pizzas</script><script>alert(1)</script>',
            hasMenuItem: [{ '@type': 'MenuItem', name: 'Marguerita' }],
          },
        ],
      });
      // O nome da secao volta INTEIRO do JSON (nada foi corrompido) e mesmo
      // assim nao existe um segundo elemento de script no documento: o escape
      // unicode do `<` fecha essa porta. Uma ficha por documento, como sempre.
      assert.equal(html.split('application/ld+json').length - 1, 1);
      assert.equal(html.includes('<script>alert(1)</script>'), false);
      // E o resto da ficha continua igual: o cardapio e um campo a mais, e nao
      // uma ficha nova.
      assert.equal(ficha.name, 'Cantina do Zé');
      assert.equal(ficha['@type'], 'Restaurant');
    },
  );
});

test('cardapio fora do ar nao tira a loja da ficha nem do ar', async () => {
  // A API falsa responde 404 na rota do menu (nenhum `cardapio` neste caso). A
  // pagina precisa sair igual ao que saia antes de o cardapio existir na ficha:
  // enriquecer a busca nunca pode custar a pagina de quem esta com fome.
  await comLojaServida(
    { origem: 'https://pedir.mawall.com.br' },
    async ({ base }) => {
      const resposta = await fetch(`${base}/pedir/cantina-do-ze`);
      assert.equal(resposta.status, 200);
      const ficha = fichaDe(await resposta.text());
      assert.equal(ficha.name, 'Cantina do Zé');
      assert.equal('hasMenu' in ficha, false);
    },
  );
});

test('slug desconhecido continua byte a byte igual, mesmo com cardapio no ar', async () => {
  /*
   * O ORACULO DE EXISTENCIA DE SLUG, agora com DUAS leituras por slug.
   *
   * A segunda chamada e a chance nova de este servidor responder diferente para
   * um slug que existe e um que nao existe. A guarda continua sendo o
   * CABECALHO — sem loja o HTML sai de fabrica, com ou sem cardapio em maos —,
   * e e isto que prova que a leitura nova nao abriu a porta.
   */
  await comLojaServida(
    { origem: 'https://pedir.mawall.com.br', cardapio: CARDAPIO },
    async ({ base }) => {
      const inventada = await (
        await fetch(`${base}/pedir/loja-que-nao-existe`)
      ).text();
      assert.equal(inventada, HTML);
      assert.equal(fichaDe(inventada), null);
    },
  );
});
