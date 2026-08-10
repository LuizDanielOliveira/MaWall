import assert from 'node:assert/strict';
import test from 'node:test';
import { injectStorefrontMeta } from './serve.mjs';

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
