import { canonicalizeCommand } from './canonical-command-fingerprint';

const RECEIPT_KIND = 'mawall.idempotency-command-receipt';

export type StoredIdempotencyCommandReceipt = {
  kind: typeof RECEIPT_KIND;
  commandId: string;
  version: number;
  result: unknown;
};

/** Serializa antes do commit: falha de recibo precisa desfazer o efeito. */
export function encodeIdempotencyCommandReceipt(
  commandId: string,
  version: number,
  result: unknown,
): StoredIdempotencyCommandReceipt {
  if (!commandId.trim()) throw new TypeError('Command id vazio no recibo.');
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new TypeError('Versao de recibo idempotente invalida.');
  }

  const normalizedResult = JSON.parse(canonicalizeCommand(result)) as unknown;
  const serialized = JSON.stringify({
    kind: RECEIPT_KIND,
    commandId,
    version,
    result: normalizedResult,
  });
  if (serialized === undefined) {
    throw new TypeError('Resultado idempotente nao e serializavel em JSON.');
  }

  return JSON.parse(serialized) as StoredIdempotencyCommandReceipt;
}

/** Valida identidade e schema antes de devolver um replay persistido. */
export function decodeIdempotencyCommandReceipt(
  stored: unknown,
  expected: { commandId: string; version: number },
): unknown {
  if (
    !stored ||
    typeof stored !== 'object' ||
    Array.isArray(stored) ||
    (stored as Partial<StoredIdempotencyCommandReceipt>).kind !==
      RECEIPT_KIND ||
    (stored as Partial<StoredIdempotencyCommandReceipt>).commandId !==
      expected.commandId ||
    (stored as Partial<StoredIdempotencyCommandReceipt>).version !==
      expected.version ||
    !Object.prototype.hasOwnProperty.call(stored, 'result')
  ) {
    throw new Error('IDEMPOTENCY_RECEIPT_INVALID');
  }

  return (stored as StoredIdempotencyCommandReceipt).result;
}
