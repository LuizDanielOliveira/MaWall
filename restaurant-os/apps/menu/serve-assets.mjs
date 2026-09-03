/**
 * COMPRESSAO DOS ASSETS DA LOJA — uma vez por byte, nunca por visitante.
 *
 * Ate 02/09/2026 (PERF-002) o `serve.mjs` chamava `brotliCompressSync` sobre o
 * buffer lido do disco A CADA requisicao, sem memoizacao nenhuma e num processo
 * unico. Comprimir o chunk de entrada (350 KB crus) e trabalho de CPU medido em
 * centenas de milissegundos, e `...Sync` o faz DENTRO do event loop: com dois
 * visitantes ao mesmo tempo, o segundo espera o primeiro terminar antes de o
 * servidor sequer ler o proprio arquivo. O TTFB de todo asset degradava com a
 * concorrencia — exatamente na hora em que a loja recebe gente.
 *
 * O que este modulo troca, e por que cada peca existe:
 *
 *   1. MEMOIZACAO POR ASSET. Os arquivos do `dist` tem hash no nome e sao
 *      imutaveis por construcao; a chave carrega tambem mtime e tamanho, entao
 *      um `dist` trocado embaixo do processo nao serve byte velho.
 *   2. FORA DO EVENT LOOP. A compressao default e a assincrona do `zlib`, que
 *      roda no pool de threads do libuv. O event loop continua aceitando
 *      conexoes enquanto o CPU trabalha.
 *   3. DUAS QUALIDADES PARA BROTLI. A primeira requisicao de um asset frio
 *      responde com qualidade 5 (rapida) e agenda a definitiva (11, ~15% menor)
 *      em segundo plano; da proxima em diante todo mundo recebe a definitiva.
 *      Ninguem espera a compressao maxima para ver o cardapio.
 *   4. AQUECIMENTO NO BOOT. `warm()` percorre o `dist` uma vez e ja deixa tudo
 *      na qualidade definitiva — em producao a etapa (3) quase nunca acontece.
 *
 * O QUE NAO ENTRA NO CACHE: resposta cujo corpo muda por requisicao. O HTML da
 * loja recebe a identidade do slug pedido e um nonce de CSP novo a cada
 * resposta; memoiza-lo por caminho serviria o nonce de outro visitante, que e
 * uma falha de seguranca e nao uma economia. Por isso `encode` so consulta o
 * cache quando o chamador entrega uma `key` — e o HTML nao entrega.
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import {
  brotliCompress,
  brotliCompressSync,
  constants as zlibConstants,
  gzip,
  gzipSync,
} from 'node:zlib';

/**
 * Extensoes que valem compressao. Fonte (`woff2`), imagem e video ja chegam
 * comprimidos: passa-los por brotli gasta CPU para crescer alguns bytes.
 */
export const COMPRESSIBLE = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.svg',
  '.txt',
  '.webmanifest',
]);

/**
 * Abaixo disto o cabecalho `Content-Encoding` custa mais que o que economiza,
 * e o custo de CPU nao se paga. Mesmo piso que o servidor usava antes.
 */
const MIN_COMPRESS_BYTES = 1024;

/**
 * As duas qualidades de cada codificacao.
 *
 * Brotli tem `fast` e `best` diferentes porque a distancia entre eles e enorme
 * nos dois eixos: a 5 comprime em milissegundos, a 11 leva ordens de grandeza
 * mais e devolve ~15% a menos de bytes. Como o asset e imutavel, a conta fecha:
 * paga-se a compressao maxima UMA vez, em segundo plano.
 *
 * Gzip tem um numero so (6, o default do zlib): a diferenca entre 6 e 9 e de
 * poucos por cento de tamanho, e uma segunda passada por causa disso seria
 * trabalho sem retorno. Gzip aqui e o caminho de compatibilidade — todo
 * navegador da `browserslist` desta loja fala brotli.
 */
const QUALITY = Object.freeze({
  br: { fast: 5, best: 11 },
  gzip: { fast: 6, best: 6 },
});

/**
 * Teto de entradas do cache.
 *
 * O `dist` da loja tem algumas dezenas de arquivos; o teto existe para o caso
 * patologico (um diretorio servido com muitos arquivos, ou um `dist` trocado
 * varias vezes sob o mesmo processo) nao virar vazamento de memoria. Descarta a
 * entrada mais ANTIGA a entrar, que e a heuristica certa aqui: o que importa e
 * o `dist` atual, e ele foi o ultimo a entrar.
 */
const MAX_ENTRIES = 256;

/**
 * O token da RFC 9110 e `br`, exato. `brotli` nao e `br`, e `gzip2` nao e
 * `gzip` — casar por substring mandaria um corpo que o cliente nao sabe abrir,
 * que e uma pagina em branco sem erro nenhum no console.
 *
 * E `br;q=0` NAO e aceite: em HTTP, `q=0` significa exatamente "nao me mande
 * isso". Ate 03/09/2026 a regex casava o token e ignorava o peso, entao um
 * cliente que RECUSAVA brotli recebia brotli. Cosmetico na pratica (todo
 * navegador da browserslist fala br), mas e violacao de protocolo, e a
 * violacao mora justamente no unico caso em que o cliente foi explicito.
 *
 * Por isso o cabecalho e lido token a token, com o `q` de cada um: aceito e
 * o que tem peso maior que zero. `*` vale para qualquer token nao listado, com
 * o peso que vier — `*;q=0` fecha a porta para todo o resto.
 */
function acceptedEncodings(header) {
  const accepted = new Map();
  for (const part of header.split(',')) {
    const [rawToken, ...params] = part.split(';');
    const token = rawToken.trim().toLowerCase();
    if (!token) continue;
    let weight = 1;
    for (const param of params) {
      const [name, value] = param.split('=').map((piece) => piece.trim().toLowerCase());
      if (name !== 'q') continue;
      const parsed = Number(value);
      weight = Number.isFinite(parsed) ? parsed : 0;
    }
    accepted.set(token, weight);
  }
  return accepted;
}

/**
 * A codificacao que este cliente aceita, na ordem em que queremos servir.
 * `null` = servir cru.
 */
export function negotiateEncoding(acceptEncoding = '') {
  const header = typeof acceptEncoding === 'string' ? acceptEncoding : '';
  const accepted = acceptedEncodings(header);
  const weightOf = (token) =>
    accepted.has(token) ? accepted.get(token) : (accepted.get('*') ?? 0);
  if (weightOf('br') > 0) return 'br';
  if (weightOf('gzip') > 0) return 'gzip';
  return null;
}

/** Compressao SINCRONA — usada pelos testes e como plano B do chamador. */
export function compressWith(encoding, raw, quality) {
  if (encoding === 'br') {
    return brotliCompressSync(raw, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: quality,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
      },
    });
  }
  return gzipSync(raw, { level: quality });
}

/**
 * Compressao no POOL DE THREADS — o default do encoder.
 *
 * E a diferenca entre "o servidor esta ocupado comprimindo" e "o servidor esta
 * atendendo enquanto uma thread comprime". Num processo unico, que e como esta
 * loja roda, isso e a diferenca inteira.
 */
function compressOffThread(encoding, raw, quality) {
  return new Promise((resolve, reject) => {
    const done = (error, output) => (error ? reject(error) : resolve(output));
    if (encoding === 'br') {
      brotliCompress(
        raw,
        {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: quality,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
          },
        },
        done,
      );
      return;
    }
    gzip(raw, { level: quality }, done);
  });
}

/**
 * O cache de compressao de um servidor.
 *
 * Instancia (e nao estado de modulo) para os testes poderem contar compressoes
 * sem que uma rodada suje a seguinte.
 */
export function createAssetEncoder(options = {}) {
  const compress = options.compress ?? compressOffThread;
  /** key -> { raw, bodies: Map<encoding, {body, quality}>, pending: Map } */
  const entries = new Map();
  /** Promessas das melhorias em segundo plano, para `idle()` esperar. */
  const upgrades = new Set();

  const entryFor = (key, raw) => {
    const existing = entries.get(key);
    if (existing) {
      // Mesma chave = mesmo mtime e mesmo tamanho: o conteudo e o mesmo.
      return existing;
    }
    if (entries.size >= MAX_ENTRIES) {
      const oldest = entries.keys().next();
      if (!oldest.done) entries.delete(oldest.value);
    }
    const fresh = { raw, bodies: new Map(), pending: new Map() };
    entries.set(key, fresh);
    return fresh;
  };

  const scheduleUpgrade = (entry, encoding) => {
    const best = QUALITY[encoding].best;
    if (best === QUALITY[encoding].fast) return;
    const upgrade = Promise.resolve(compress(encoding, entry.raw, best))
      .then((body) => {
        const current = entry.bodies.get(encoding);
        // So substitui se de fato ficou menor: qualidade maior devolvendo
        // corpo maior seria um caso impossivel no zlib, e mesmo assim nao ha
        // motivo para servir o pior dos dois.
        if (!current || body.byteLength <= current.body.byteLength) {
          entry.bodies.set(encoding, { body, quality: best });
        }
      })
      .catch(() => {
        // A melhoria e um bonus: falhar nela deixa a versao rapida servindo.
      })
      .finally(() => upgrades.delete(upgrade));
    upgrades.add(upgrade);
  };

  return {
    /**
     * O corpo a servir e a codificacao a declarar.
     *
     * `key` nula = resposta dinamica (o HTML por slug, com nonce proprio):
     * comprime e esquece.
     */
    async encode({ key, raw, extension, acceptEncoding }) {
      const encoding = negotiateEncoding(acceptEncoding);
      if (
        !encoding ||
        !COMPRESSIBLE.has(extension) ||
        raw.byteLength < MIN_COMPRESS_BYTES
      ) {
        return { body: raw, encoding: null };
      }
      if (!key) {
        const body = await compress(encoding, raw, QUALITY[encoding].fast);
        return { body, encoding };
      }

      const entry = entryFor(key, raw);
      const cached = entry.bodies.get(encoding);
      if (cached) return { body: cached.body, encoding };

      // Dois visitantes no mesmo asset frio compartilham UMA compressao — sem
      // isso a rajada do primeiro segundo depois do deploy comprimiria o mesmo
      // arquivo tantas vezes quantas fossem as conexoes.
      const inflight = entry.pending.get(encoding);
      if (inflight) return { body: await inflight, encoding };

      const fast = QUALITY[encoding].fast;
      const work = Promise.resolve(compress(encoding, raw, fast))
        .then((body) => {
          if (!entry.bodies.has(encoding)) {
            entry.bodies.set(encoding, { body, quality: fast });
          }
          scheduleUpgrade(entry, encoding);
          return body;
        })
        .finally(() => entry.pending.delete(encoding));
      entry.pending.set(encoding, work);
      return { body: await work, encoding };
    },

    /**
     * Pre-comprime o `dist` inteiro na qualidade definitiva.
     *
     * Chamado no boot, DEPOIS de o servidor comecar a escutar: aquecer antes
     * atrasaria a prontidao do processo por um trabalho que existe para
     * melhorar a resposta, nao para autoriza-la. Devolve os nomes aquecidos.
     */
    async warm(distribution) {
      const warmed = [];
      const files = await filesUnder(distribution);
      for (const file of files) {
        const extension = extname(file).toLowerCase();
        if (!COMPRESSIBLE.has(extension)) continue;
        // O HTML nunca e servido como esta em disco (identidade da loja +
        // nonce), entao aquece-lo seria comprimir bytes que ninguem recebe.
        if (extension === '.html') continue;
        const key = await this.keyFor(file);
        if (!key) continue;
        const raw = await readFile(file);
        if (raw.byteLength < MIN_COMPRESS_BYTES) continue;
        const entry = entryFor(key, raw);
        for (const encoding of ['br', 'gzip']) {
          if (entry.bodies.has(encoding)) continue;
          const body = await compress(encoding, raw, QUALITY[encoding].best);
          entry.bodies.set(encoding, { body, quality: QUALITY[encoding].best });
        }
        warmed.push(basename(file));
      }
      return warmed;
    },

    /**
     * A chave de um arquivo: caminho, mtime e tamanho.
     *
     * O hash no nome ja tornaria o caminho suficiente, mas `dist` reconstruido
     * sob o mesmo processo (dev, preview, teste) reusaria nome com conteudo
     * novo. mtime e tamanho custam um `stat` que o servidor ja faz.
     */
    async keyFor(file) {
      const metadata = await stat(file).catch(() => null);
      if (!metadata?.isFile()) return null;
      return `${file}:${Math.trunc(metadata.mtimeMs)}:${metadata.size}`;
    },

    /** O conteudo cru ja lido para esta chave — evita reler o disco. */
    rawOf(key) {
      return entries.get(key)?.raw;
    },

    /** Espera as melhorias em segundo plano. Existe para teste e shutdown. */
    async idle() {
      while (upgrades.size > 0) {
        await Promise.allSettled([...upgrades]);
      }
    },

    stats() {
      let bytes = 0;
      for (const entry of entries.values()) {
        for (const variant of entry.bodies.values()) bytes += variant.body.byteLength;
      }
      return { entries: entries.size, bytes };
    },
  };
}

async function filesUnder(directory) {
  const found = [];
  const stack = [directory];
  while (stack.length > 0) {
    const current = stack.pop();
    const children = await readdir(current, { withFileTypes: true }).catch(
      () => [],
    );
    for (const child of children) {
      const path = join(current, child.name);
      if (child.isDirectory()) stack.push(path);
      else if (child.isFile()) found.push(path);
    }
  }
  return found;
}
