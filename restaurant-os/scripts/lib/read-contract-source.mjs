import { readFileSync as readBytesSync } from 'node:fs';
import { readFile as readBytes } from 'node:fs/promises';

// Contratos de texto medem a fonte, não a conversão de checkout do Git.
// Não usar para checksums, fixtures binários ou artefatos de publicação.
export function normalizeSource(text) {
  return text.replace(/\r\n/g, '\n');
}

export function readFileSync(path, encoding = 'utf8') {
  if (encoding !== 'utf8') throw new Error('CONTRACT_SOURCE_REQUIRES_UTF8');
  return normalizeSource(readBytesSync(path, encoding));
}

export async function readFile(path, encoding = 'utf8') {
  if (encoding !== 'utf8') throw new Error('CONTRACT_SOURCE_REQUIRES_UTF8');
  return normalizeSource(await readBytes(path, encoding));
}
