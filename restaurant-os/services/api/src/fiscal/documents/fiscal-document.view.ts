import type { FiscalDocument } from '@prisma/client';
import {
  isFiscalDocumentStatus,
  isLiveFiscalDocumentStatus,
  type FiscalDocumentStatus,
  type FiscalSefazEnvironment,
} from './fiscal-document.vocabulary';

/**
 * O QUE A TELA VE DE UMA NOTA (nota fiscal, passo F2), em funcao pura.
 *
 * Minimizacao: a nota guarda o CPF inteiro (obrigacao legal, vai no XML), mas
 * quem ve a conta ve o CPF MASCARADO do jeito que o proprio DANFE da NFC-e o
 * imprime (`***.456.789-**`). CNPJ e de empresa e sai inteiro, formatado.
 * A chave do XML no armazenamento privado e o SHA-256 nunca saem daqui: a
 * tela so precisa saber que o XML esta guardado.
 */
export type FiscalDocumentView = {
  id: string;
  billId: string;
  status: FiscalDocumentStatus;
  live: boolean;
  environment: FiscalSefazEnvironment;
  series: number | null;
  number: number | null;
  accessKey: string | null;
  authorizationProtocol: string | null;
  totalCents: number;
  recipient: { kind: 'CPF' | 'CNPJ'; display: string } | null;
  presenceIndicator: number;
  statusCode: string | null;
  statusMessage: string | null;
  authorizedAt: string | null;
  cancellableUntil: string | null;
  /** Segundos que faltam para o prazo de cancelamento; 0 fora do prazo. */
  cancelSecondsLeft: number;
  cancelledAt: string | null;
  xmlStored: boolean;
  danfeUrl: string | null;
  qrCodeUrl: string | null;
  createdAt: string;
};

export type FiscalDocumentRow = Pick<
  FiscalDocument,
  | 'id'
  | 'billId'
  | 'status'
  | 'sefazEnvironment'
  | 'series'
  | 'number'
  | 'accessKey'
  | 'authorizationProtocol'
  | 'totalCents'
  | 'recipientTaxId'
  | 'presenceIndicator'
  | 'statusCode'
  | 'statusMessage'
  | 'authorizedAt'
  | 'cancellableUntil'
  | 'cancelledAt'
  | 'xmlStorageKey'
  | 'danfeUrl'
  | 'qrCodeUrl'
  | 'createdAt'
>;

export class FiscalDocumentShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FiscalDocumentShapeError';
  }
}

/**
 * `***.456.789-**` para CPF (os digitos do meio, como no DANFE da NFC-e) e
 * `12.ABC.345/01DE-35` para CNPJ. Fora do formato devolve `null`: nada
 * desconhecido vai para a tela.
 */
export function displayRecipientTaxId(
  value: string | null,
): { kind: 'CPF' | 'CNPJ'; display: string } | null {
  if (value === null) return null;
  if (/^[0-9]{11}$/.test(value)) {
    return {
      kind: 'CPF',
      display: `***.${value.slice(3, 6)}.${value.slice(6, 9)}-**`,
    };
  }
  if (/^[0-9A-Z]{12}[0-9]{2}$/.test(value)) {
    return {
      kind: 'CNPJ',
      display: `${value.slice(0, 2)}.${value.slice(2, 5)}.${value.slice(5, 8)}/${value.slice(8, 12)}-${value.slice(12)}`,
    };
  }
  return null;
}

/** Segundos inteiros ate o fim do prazo de cancelamento, so na autorizada. */
export function cancelSecondsLeft(
  row: Pick<FiscalDocumentRow, 'status' | 'cancellableUntil'>,
  now: Date,
): number {
  if (row.status !== 'AUTHORIZED' || row.cancellableUntil === null) return 0;
  const left = Math.floor(
    (row.cancellableUntil.getTime() - now.getTime()) / 1000,
  );
  return left > 0 ? left : 0;
}

export function toFiscalDocumentView(
  row: FiscalDocumentRow,
  now: Date,
): FiscalDocumentView {
  // O banco ja recusa situacao e ambiente fora da lista; ler algo diferente
  // aqui e defeito de deploy (binario velho, banco novo), e falha alto.
  if (!isFiscalDocumentStatus(row.status)) {
    throw new FiscalDocumentShapeError(
      `Situacao de nota desconhecida: ${row.status}`,
    );
  }
  if (
    row.sefazEnvironment !== 'HOMOLOGACAO' &&
    row.sefazEnvironment !== 'PRODUCAO'
  ) {
    throw new FiscalDocumentShapeError(
      `Ambiente da SEFAZ desconhecido: ${row.sefazEnvironment}`,
    );
  }
  return {
    id: row.id,
    billId: row.billId,
    status: row.status,
    live: isLiveFiscalDocumentStatus(row.status),
    environment: row.sefazEnvironment,
    series: row.series,
    number: row.number,
    accessKey: row.accessKey,
    authorizationProtocol: row.authorizationProtocol,
    totalCents: row.totalCents,
    recipient: displayRecipientTaxId(row.recipientTaxId),
    presenceIndicator: row.presenceIndicator,
    statusCode: row.statusCode,
    statusMessage: row.statusMessage,
    authorizedAt: row.authorizedAt?.toISOString() ?? null,
    cancellableUntil: row.cancellableUntil?.toISOString() ?? null,
    cancelSecondsLeft: cancelSecondsLeft(row, now),
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    xmlStored: row.xmlStorageKey !== null,
    danfeUrl: row.danfeUrl,
    qrCodeUrl: row.qrCodeUrl,
    createdAt: row.createdAt.toISOString(),
  };
}
