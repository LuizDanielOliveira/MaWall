import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { COURIER_PATH, courierHeaders, createSpaServer } from './serve.mjs';

/*
 * A ROTA DO PORTAL DO MOTOBOY NO SERVIDOR DE PRODUCAO.
 *
 * `/pedir/e/<token>` entrega `courier.html` — outro documento, com os
 * cabecalhos de uma pagina que carrega credencial e dado de cliente — e nada
 * mais entrega esse documento: nem o nome dele, nem um token curto demais.
 */

const TOKEN = '3fV9kQzR8wL2aB7cD9eF1gH3jK5mN7pQ9rS1tU3vW5xY7zA';
const STORE_HTML = '<!doctype html><html><head><title>Peça online</title></head><body>loja</body></html>';
const COURIER_HTML = '<!doctype html><html data-theme="auto"><head><title>Portal do entregador</title></head><body>portal</body></html>';

async function withServer(files, run) {
  const dist = await mkdtemp(join(tmpdir(), 'storefront-courier-'));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dist, name), content, 'utf8');
  }
  const server = createSpaServer(dist);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dist, { recursive: true, force: true });
  }
}

const both = { 'index.html': STORE_HTML, 'courier.html': COURIER_HTML };

test('a rota com token entrega o documento do portal com os cabecalhos da credencial', async () => {
  await withServer(both, async (base) => {
    const response = await fetch(`${base}/pedir/e/${TOKEN}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), COURIER_HTML);
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(
      response.headers.get('permissions-policy'),
      'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
    );
    // O que vale para toda a origem continua valendo aqui.
    assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('link'), null, 'sem canonical: nao ha pagina publica equivalente');
  });
});

test('HEAD responde o mesmo, sem corpo', async () => {
  await withServer(both, async (base) => {
    const response = await fetch(`${base}/pedir/e/${TOKEN}`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.equal(await response.text(), '');
  });
});

test('o documento nao existe pelo proprio nome: /courier.html e 404', async () => {
  await withServer(both, async (base) => {
    const response = await fetch(`${base}/courier.html`);
    assert.equal(response.status, 404);
  });
});

test('token curto demais ou com caractere estranho nao e a rota: cai na loja, sem os cabecalhos do portal', async () => {
  await withServer(both, async (base) => {
    for (const pathname of ['/pedir/e/curto', `/pedir/e/${TOKEN}!`, `/pedir/e/${TOKEN}/mais`]) {
      const response = await fetch(`${base}${pathname}`);
      assert.equal(response.status, 200, pathname);
      assert.equal(await response.text(), STORE_HTML, pathname);
      assert.equal(response.headers.get('x-robots-tag'), null, pathname);
      assert.equal(response.headers.get('referrer-policy'), 'origin-when-cross-origin', pathname);
    }
  });
});

test('a caixa do token e preservada e a rota e a MESMA do app e da API', () => {
  const match = COURIER_PATH.exec(`/pedir/e/${TOKEN}`);
  assert.equal(match?.[1], TOKEN);
  assert.equal(COURIER_PATH.test('/pedir/e/abc'), false);
  assert.equal(COURIER_PATH.test('/pedir/cantina/p/abcdefghijklmnop'), false);
  assert.deepEqual(courierHeaders('/pedir/cantina'), {});
  assert.deepEqual(Object.keys(courierHeaders(`/pedir/e/${TOKEN}`)).sort(), [
    'Cache-Control',
    'Permissions-Policy',
    'Referrer-Policy',
    'X-Robots-Tag',
  ]);
});

test('dist construido sem o portal responde 404 na rota — nunca a loja com o token na barra', async () => {
  await withServer({ 'index.html': STORE_HTML }, async (base) => {
    const response = await fetch(`${base}/pedir/e/${TOKEN}`);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  });
});

test('nenhum robots.txt nem sitemap e servido — nada lista a rota', async () => {
  await withServer(both, async (base) => {
    for (const pathname of ['/robots.txt', '/sitemap.xml']) {
      const response = await fetch(`${base}${pathname}`);
      assert.equal(response.status, 404, pathname);
    }
  });
});
