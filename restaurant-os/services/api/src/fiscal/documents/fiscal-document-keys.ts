import type { FiscalAttemptKind } from './fiscal-document.vocabulary';

/**
 * AS CHAVES DO DOCUMENTO FISCAL (nota fiscal, passo F2), em funcoes puras.
 *
 * Duas chaves, com papeis diferentes:
 *
 *   - a CHAVE IDEMPOTENTE da tentativa, POR CONTA: `nfce-issue:<conta>:<n>`
 *     ou `nfce-cancel:<conta>:<n>`. O fechamento da conta e o despacho do
 *     delivery disparam o mesmo job `fiscal.issue`; os dois chegam na mesma
 *     chave e viram UMA tentativa. A CHECK da migracao exige exatamente esta
 *     forma, derivada das colunas, entao a chave nunca serve a outra conta.
 *
 *   - o `ref` da nota na Focus NFe: o id do documento, sem hifens, com o
 *     prefixo `mw`. E unico na conta do MaWall inteira (uma conta Focus para
 *     todos os restaurantes, D2) porque o id e um uuid; reenviar a mesma nota
 *     reenvia o mesmo `ref`, e a Focus responde a nota que ja existe.
 */

/** Teto de tentativas por conta e por tipo (CHECK `sequence` 1..100). */
export const FISCAL_ATTEMPT_MAX_SEQUENCE = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY =
  /^nfce-(issue|cancel):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([1-9][0-9]{0,2})$/;
const FOCUS_REF = /^mw[0-9a-f]{32}$/;

export class FiscalKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FiscalKeyError';
  }
}

export function fiscalAttemptKey(input: {
  kind: FiscalAttemptKind;
  billId: string;
  sequence: number;
}): string {
  if (!UUID.test(input.billId)) {
    throw new FiscalKeyError('A conta da tentativa precisa ser um uuid.');
  }
  if (
    !Number.isInteger(input.sequence) ||
    input.sequence < 1 ||
    input.sequence > FISCAL_ATTEMPT_MAX_SEQUENCE
  ) {
    throw new FiscalKeyError(
      `A tentativa precisa estar entre 1 e ${FISCAL_ATTEMPT_MAX_SEQUENCE}.`,
    );
  }
  if (input.kind !== 'ISSUE' && input.kind !== 'CANCEL') {
    throw new FiscalKeyError('Tipo de tentativa desconhecido.');
  }
  return `nfce-${input.kind.toLowerCase()}:${input.billId}:${input.sequence}`;
}

/** Le de volta a chave; `null` quando ela nao tem a forma da casa. */
export function parseFiscalAttemptKey(
  key: string,
): { kind: FiscalAttemptKind; billId: string; sequence: number } | null {
  const match = KEY.exec(key);
  if (!match) return null;
  const sequence = Number(match[3]);
  if (sequence > FISCAL_ATTEMPT_MAX_SEQUENCE) return null;
  return {
    kind: match[1] === 'issue' ? 'ISSUE' : 'CANCEL',
    billId: match[2],
    sequence,
  };
}

/** O `ref` da nota na Focus, a partir do id do documento. */
export function focusRefForDocument(documentId: string): string {
  if (!UUID.test(documentId)) {
    throw new FiscalKeyError('O documento fiscal precisa ser um uuid.');
  }
  return `mw${documentId.replaceAll('-', '')}`;
}

export function isFocusRef(value: string): boolean {
  return FOCUS_REF.test(value);
}
