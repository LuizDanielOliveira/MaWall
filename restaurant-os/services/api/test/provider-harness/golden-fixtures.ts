import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Goldens versionados de provider (test/fixtures/providers).
 *
 * Um golden e um payload REAL de contrato — corpo de evento, detalhe de
 * pedido, registro canonico — gravado em arquivo e versionado por sha256 no
 * manifest.json ao lado. O loader confere o hash em TODA leitura: editar um
 * payload sem regravar o manifesto derruba o teste com instrucao clara, em vez
 * de deixar o contrato "andar" em silencio dentro de um spec.
 *
 * Para versionar uma mudanca deliberada:
 *   node ./scripts/check-provider-goldens.mjs --write   (cwd: services/api)
 *
 * O hash normaliza CRLF para LF antes de calcular — o autocrlf do git em
 * Windows nao pode mudar a identidade de um golden.
 */
const PROVIDERS_ROOT = join(__dirname, '..', 'fixtures', 'providers');
const MANIFEST_PATH = join(PROVIDERS_ROOT, 'manifest.json');
const UPDATE_HINT =
  'Se a mudanca e intencional, rode "node ./scripts/check-provider-goldens.mjs --write" em services/api.';

let manifestCache: Record<string, string> | null = null;

function manifest(): Record<string, string> {
  if (manifestCache) return manifestCache;
  let raw: string;
  try {
    raw = readFileSync(MANIFEST_PATH, 'utf8');
  } catch {
    throw new Error(
      `Manifesto de goldens ausente em ${MANIFEST_PATH}. ${UPDATE_HINT}`,
    );
  }
  manifestCache = JSON.parse(raw) as Record<string, string>;
  return manifestCache;
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function goldenSha256(text: string): string {
  return createHash('sha256').update(normalize(text)).digest('hex');
}

/**
 * Conteudo cru de um golden, com o hash conferido contra o manifesto.
 * `provider` e o diretorio (ex.: 'ifood'), `name` o arquivo (ex.:
 * 'events-placed.json').
 */
export function goldenText(provider: string, name: string): string {
  const key = `${provider}/${name}`;
  let raw: string;
  try {
    raw = readFileSync(join(PROVIDERS_ROOT, provider, name), 'utf8');
  } catch {
    throw new Error(
      `Golden inexistente: ${key}. Crie o arquivo em test/fixtures/providers e rode o check-provider-goldens.`,
    );
  }
  const expected = manifest()[key];
  if (!expected) {
    throw new Error(`Golden fora do manifesto: ${key}. ${UPDATE_HINT}`);
  }
  const actual = goldenSha256(raw);
  if (actual !== expected) {
    throw new Error(
      `Golden alterado sem versionar: ${key} (manifesto ${expected}, arquivo ${actual}). ${UPDATE_HINT}`,
    );
  }
  return normalize(raw);
}

/**
 * Golden decodificado como JSON. Cada chamada parseia de novo: o chamador pode
 * mutar o resultado a vontade sem contaminar outros testes.
 */
export function goldenJson<T = unknown>(provider: string, name: string): T {
  return JSON.parse(goldenText(provider, name)) as T;
}

/** Chaves `provider/arquivo` de todos os goldens presentes no disco. */
export function listGoldenKeys(): string[] {
  const keys: string[] = [];
  for (const provider of readdirSync(PROVIDERS_ROOT, {
    withFileTypes: true,
  })) {
    if (!provider.isDirectory()) continue;
    for (const file of readdirSync(join(PROVIDERS_ROOT, provider.name), {
      withFileTypes: true,
    })) {
      if (file.isFile()) keys.push(`${provider.name}/${file.name}`);
    }
  }
  return keys.sort();
}

/** Copia do manifesto — para o teste de integridade bidirecional. */
export function goldenManifestKeys(): string[] {
  return Object.keys(manifest()).sort();
}
