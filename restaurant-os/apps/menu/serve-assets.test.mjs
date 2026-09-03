import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import {
  compressWith,
  createAssetEncoder,
  negotiateEncoding,
} from './serve-assets.mjs';

/**
 * O que estes testes protegem: o servidor da loja comprime cada asset UMA vez.
 *
 * Ate 02/09/2026 (PERF-002) `serve.mjs` chamava `brotliCompressSync` sobre o
 * buffer lido do disco A CADA requisicao, sem memoizacao nenhuma e num
 * processo unico: o chunk de entrada (350 KB crus) bloqueava o event loop a
 * cada visitante, e o TTFB de TODOS os assets degradava com a concorrencia.
 * Os assets tem hash no nome e sao imutaveis — comprimir duas vezes o mesmo
 * byte e trabalho puro.
 */

/** Um "chunk" grande o bastante para comprimir e pequeno para o teste. */
const CHUNK = Buffer.from('export const preco = 1290;\n'.repeat(2_000));
const KEY = '/dist/assets/index-abc123.js:1725000000000:54000';

function encoderQueConta() {
  const compressions = [];
  const encoder = createAssetEncoder({
    compress: (encoding, raw, quality) => {
      compressions.push({ encoding, quality });
      return compressWith(encoding, raw, quality);
    },
  });
  return { encoder, compressions };
}

test('negociacao de encoding: brotli primeiro, gzip depois, nada por ultimo', () => {
  assert.equal(negotiateEncoding('gzip, deflate, br'), 'br');
  assert.equal(negotiateEncoding('br;q=1.0, gzip;q=0.8'), 'br');
  assert.equal(negotiateEncoding('gzip, deflate'), 'gzip');
  assert.equal(negotiateEncoding('identity'), null);
  assert.equal(negotiateEncoding(''), null);
  // "brotli" nao e "br": o token da RFC e exato.
  assert.equal(negotiateEncoding('brotli'), null);
  // q=0 e recusa explicita (RFC 9110 §12.4.2): quem recusa br recebe gzip; quem
  // recusa os dois recebe cru. `*` cobre o nao listado, e `*;q=0` fecha o resto.
  assert.equal(negotiateEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(negotiateEncoding('br;q=0, gzip;q=0'), null);
  assert.equal(negotiateEncoding('br; q=0.0, gzip; q=0.5'), 'gzip');
  assert.equal(negotiateEncoding('*'), 'br');
  assert.equal(negotiateEncoding('gzip, *;q=0'), 'gzip');
  assert.equal(negotiateEncoding('BR;Q=1'), 'br');
});

test('o mesmo asset imutavel e comprimido UMA vez por encoding, nunca por requisicao', async () => {
  const { encoder, compressions } = encoderQueConta();
  const ask = () =>
    encoder.encode({
      key: KEY,
      raw: CHUNK,
      extension: '.js',
      acceptEncoding: 'gzip, deflate, br',
    });

  const first = await ask();
  const second = await ask();
  await encoder.idle();
  const third = await ask();

  for (const response of [first, second, third]) {
    assert.equal(response.encoding, 'br');
    assert.equal(
      brotliDecompressSync(response.body).toString(),
      CHUNK.toString(),
    );
  }
  const brotli = compressions.filter((entry) => entry.encoding === 'br');
  // No maximo DUAS: a rapida, que responde enquanto a definitiva nao chegou,
  // e a definitiva (qualidade maxima), que e a unica a partir dai.
  assert.ok(
    brotli.length <= 2,
    `brotli rodou ${brotli.length} vezes para 3 requisicoes do mesmo asset`,
  );
  assert.ok(brotli.some((entry) => entry.quality === 11), 'sem a definitiva');
  // E a terceira, depois de tudo assentar, saiu com a definitiva — menor.
  assert.ok(third.body.byteLength <= first.body.byteLength);
});

test('gzip tambem e memoizado, e identidade nao comprime nada', async () => {
  const { encoder, compressions } = encoderQueConta();
  const gz = () =>
    encoder.encode({
      key: KEY,
      raw: CHUNK,
      extension: '.js',
      acceptEncoding: 'gzip, deflate',
    });

  const first = await gz();
  const second = await gz();
  assert.equal(first.encoding, 'gzip');
  assert.equal(gunzipSync(second.body).toString(), CHUNK.toString());
  assert.equal(compressions.filter((c) => c.encoding === 'gzip').length, 1);

  const plain = await encoder.encode({
    key: KEY,
    raw: CHUNK,
    extension: '.js',
    acceptEncoding: '',
  });
  assert.equal(plain.encoding, null);
  assert.equal(plain.body, CHUNK);
});

test('sem chave (o HTML por slug e nonce) nada entra no cache', async () => {
  const { encoder, compressions } = encoderQueConta();
  const html = Buffer.from(`<!doctype html>${'<p>x</p>'.repeat(300)}`);
  for (let index = 0; index < 3; index += 1) {
    const response = await encoder.encode({
      key: null,
      raw: html,
      extension: '.html',
      acceptEncoding: 'br',
    });
    assert.equal(response.encoding, 'br');
  }
  assert.equal(compressions.length, 3, 'uma compressao por resposta dinamica');
  assert.equal(encoder.stats().entries, 0);
});

test('abaixo de 1 KiB e tipo nao comprimivel passam crus', async () => {
  const { encoder, compressions } = encoderQueConta();
  const small = await encoder.encode({
    key: KEY,
    raw: Buffer.from('ok'),
    extension: '.js',
    acceptEncoding: 'br',
  });
  const font = await encoder.encode({
    key: `${KEY}.woff2`,
    raw: CHUNK,
    extension: '.woff2',
    acceptEncoding: 'br',
  });
  assert.equal(small.encoding, null);
  assert.equal(font.encoding, null);
  assert.equal(compressions.length, 0);
});

test('warm() pre-comprime os assets do dist no boot, e a primeira requisicao ja sai do cache', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'storefront-assets-'));
  try {
    await mkdir(join(dist, 'assets'));
    await writeFile(join(dist, 'assets', 'index-abc.js'), CHUNK);
    await writeFile(join(dist, 'assets', 'style-def.css'), CHUNK);
    await writeFile(join(dist, 'assets', 'fonte-ghi.woff2'), CHUNK);
    await writeFile(join(dist, 'index.html'), '<!doctype html>');

    const { encoder, compressions } = encoderQueConta();
    const warmed = await encoder.warm(dist);
    await encoder.idle();

    // So os comprimiveis: a fonte ja e comprimida por natureza.
    assert.deepEqual(warmed.sort(), ['index-abc.js', 'style-def.css']);
    assert.equal(encoder.stats().entries, 2);
    const before = compressions.length;

    const key = await encoder.keyFor(join(dist, 'assets', 'index-abc.js'));
    assert.ok(key, 'a chave nasce do caminho, mtime e tamanho');
    assert.equal(encoder.rawOf(key)?.toString(), CHUNK.toString());
    const response = await encoder.encode({
      key,
      raw: CHUNK,
      extension: '.js',
      acceptEncoding: 'br',
    });
    assert.equal(response.encoding, 'br');
    assert.equal(
      compressions.length,
      before,
      'a requisicao depois do aquecimento nao comprime nada',
    );
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

/**
 * O FIO, e nao o `fetch`.
 *
 * `fetch` do Node descomprime sozinho e apaga `Content-Encoding` do objeto de
 * resposta — medir por ele provaria que o undici funciona, nao que o servidor
 * comprimiu. Aqui a requisicao e `node:http` cru: o corpo que chega e o corpo
 * que saiu pelo socket, e e ele que passa pelo descompressor do teste.
 */
function askRaw(port, path, headers, method = 'GET') {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { host: '127.0.0.1', port, path, method, headers },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    request.on('error', reject);
    request.end();
  });
}

test('servidor de producao: duas requisicoes ao mesmo asset, um corpo brotli coerente', async () => {
  const { createSpaServer } = await import('./serve.mjs');
  const dist = await mkdtemp(join(tmpdir(), 'storefront-serve-'));
  await mkdir(join(dist, 'assets'));
  await writeFile(join(dist, 'assets', 'index-abc.js'), CHUNK);
  await writeFile(
    join(dist, 'index.html'),
    '<!doctype html><title>Peca online</title>',
  );

  const server = createSpaServer(dist);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const ask = (encoding, method) =>
      askRaw(port, '/assets/index-abc.js', { 'accept-encoding': encoding }, method);

    const first = await ask('br');
    const second = await ask('br');
    assert.equal(first.status, 200);
    assert.equal(first.headers['content-encoding'], 'br');
    assert.equal(second.headers['content-encoding'], 'br');
    assert.equal(first.headers.vary, 'Accept-Encoding');
    assert.equal(
      first.headers['cache-control'],
      'public, max-age=31536000, immutable',
    );
    assert.equal(brotliDecompressSync(first.body).toString(), CHUNK.toString());
    assert.equal(brotliDecompressSync(second.body).toString(), CHUNK.toString());
    assert.equal(
      Number(first.headers['content-length']),
      first.body.byteLength,
      'Content-Length e o do corpo comprimido',
    );
    // Comprimido de verdade: o chunk repetitivo cabe numa fracao do original.
    assert.ok(first.body.byteLength < CHUNK.byteLength / 4);

    const gz = await ask('gzip');
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.equal(gunzipSync(gz.body).toString(), CHUNK.toString());

    const plain = await ask('identity');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.body.toString(), CHUNK.toString());

    const head = await ask('br', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers['content-encoding'], 'br');
    assert.equal(head.body.byteLength, 0);

    // O aquecimento do boot troca o corpo pelo definitivo, e nada quebra.
    const warmed = await server.warmAssets();
    assert.deepEqual(warmed, ['index-abc.js']);
    const afterWarm = await ask('br');
    assert.equal(
      brotliDecompressSync(afterWarm.body).toString(),
      CHUNK.toString(),
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await rm(dist, { recursive: true, force: true });
  }
});
