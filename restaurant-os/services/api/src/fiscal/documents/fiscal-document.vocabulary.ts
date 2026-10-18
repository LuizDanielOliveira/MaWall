/**
 * O VOCABULARIO DO DOCUMENTO FISCAL (nota fiscal, passo F2).
 *
 * As palavras que o banco aceita (CHECKs da migracao 20261016170000) e a
 * maquina de estados que o passo F3 segue para muda-las. Fica aqui, em
 * funcoes puras, para que a tela, o job e o teste leiam a MESMA lista: uma
 * situacao nova entra na migracao e aqui, e o spec compara as duas.
 */

/**
 * A situacao da nota:
 *   PENDING      criada, ainda nao enviada ao provedor;
 *   PROCESSING   enviada, sem resposta final;
 *   AUTHORIZED   autorizada pela SEFAZ;
 *   CONTINGENCY  emitida com a SEFAZ fora do ar, esperando a efetivacao;
 *   REJECTED     recusada (o codigo explica);
 *   DENIED       denegada (emitente ou destinatario irregular);
 *   CANCELLED    autorizada e depois cancelada dentro do prazo;
 *   DISCARDED    a rejeitada abandonada: nao deve mais sair (conta estornada
 *                antes de autorizar, filial que desligou a nota, recusa que o
 *                reenvio do mesmo `ref` nao conserta). Guarda o codigo da
 *                recusa, nunca foi autorizada, e libera a conta.
 */
export const FISCAL_DOCUMENT_STATUSES = [
  'PENDING',
  'PROCESSING',
  'AUTHORIZED',
  'CONTINGENCY',
  'REJECTED',
  'DENIED',
  'CANCELLED',
  'DISCARDED',
] as const;

export type FiscalDocumentStatus = (typeof FISCAL_DOCUMENT_STATUSES)[number];

/**
 * VIVA e a nota que existe, ou pode vir a existir, na SEFAZ: criada,
 * enviada, autorizada ou emitida em contingencia.
 */
export const LIVE_FISCAL_DOCUMENT_STATUSES = [
  'PENDING',
  'PROCESSING',
  'AUTHORIZED',
  'CONTINGENCY',
] as const satisfies readonly FiscalDocumentStatus[];

/**
 * ABERTA e a nota que segura a conta: a viva e a REJEITADA. E so uma por
 * conta (D6, indice parcial `FiscalDocument_one_open_per_bill`).
 *
 * O MODELO DA REEMISSAO, um so: a recusa nao gasta o numero na SEFAZ, e a
 * Focus aceita reenviar o MESMO `ref` depois de `erro_autorizacao`. Entao a
 * rejeitada nao abre nota nova: e ela que volta a ser enviada (REJECTED ->
 * PROCESSING), com o mesmo `ref` e o mesmo numero, e nao sobra numero a
 * inutilizar. `openDocument` devolve a rejeitada da conta para o reenvio.
 * So a DENEGADA (o numero foi gasto), a CANCELADA e a DESCARTADA liberam a
 * conta para uma nota nova, com `ref` novo e numero novo.
 *
 * A DESCARTADA e a saida da rejeitada que nao deve mais sair: sem ela, a
 * rejeitada seguraria a conta para sempre e ficaria pendente na lista do dia
 * e no alerta de recusa (F5). O descarte e uma decisao (de alguem ou do
 * sistema, quando a conta e estornada ou a filial desliga a nota): o F3
 * grava o evento `DISCARDED` com o motivo em `detail` e o ator. A rejeitada
 * que veio da contingencia ja tem chave e numero impressos para o cliente;
 * descarta-la e decidir o que fazer com esse numero, e isso e do F3.
 */
export const OPEN_FISCAL_DOCUMENT_STATUSES = [
  ...LIVE_FISCAL_DOCUMENT_STATUSES,
  'REJECTED',
] as const satisfies readonly FiscalDocumentStatus[];

/**
 * As mudancas de situacao que o F3 pode fazer. Tudo que nao esta aqui e
 * recusado: a cancelada e a denegada nao voltam, a autorizada nao vira
 * rejeitada, e a rejeitada so volta a ser enviada (o reenvio da MESMA nota,
 * ver `OPEN_FISCAL_DOCUMENT_STATUSES`) ou e descartada. Nenhuma outra
 * situacao chega a descartada: so a recusa nao gasta o numero.
 *
 * CONTINGENCY -> REJECTED existe: a nota emitida fora do ar pode ser
 * recusada na efetivacao, e entao e reenviada como qualquer rejeitada.
 */
export const FISCAL_DOCUMENT_TRANSITIONS: Readonly<
  Record<FiscalDocumentStatus, readonly FiscalDocumentStatus[]>
> = {
  PENDING: ['PROCESSING', 'AUTHORIZED', 'CONTINGENCY', 'REJECTED', 'DENIED'],
  PROCESSING: ['AUTHORIZED', 'CONTINGENCY', 'REJECTED', 'DENIED'],
  AUTHORIZED: ['CANCELLED'],
  CONTINGENCY: ['AUTHORIZED', 'REJECTED', 'DENIED'],
  REJECTED: ['PROCESSING', 'DISCARDED'],
  DENIED: [],
  CANCELLED: [],
  DISCARDED: [],
};

export function isFiscalDocumentStatus(
  value: unknown,
): value is FiscalDocumentStatus {
  return (
    typeof value === 'string' &&
    (FISCAL_DOCUMENT_STATUSES as readonly string[]).includes(value)
  );
}

export function isLiveFiscalDocumentStatus(
  status: FiscalDocumentStatus,
): boolean {
  return (LIVE_FISCAL_DOCUMENT_STATUSES as readonly string[]).includes(status);
}

/** A nota segura a conta (viva ou rejeitada a reenviar)? */
export function isOpenFiscalDocumentStatus(
  status: FiscalDocumentStatus,
): boolean {
  return (OPEN_FISCAL_DOCUMENT_STATUSES as readonly string[]).includes(status);
}

export function canTransitionFiscalDocument(
  from: FiscalDocumentStatus,
  to: FiscalDocumentStatus,
): boolean {
  return FISCAL_DOCUMENT_TRANSITIONS[from].includes(to);
}

/**
 * O emissor da nota. O banco confere so a FORMA da palavra
 * (`FiscalDocument_shape_check`); a lista fechada e esta, e hoje e so a
 * Focus (D2). A Nuvem Fiscal acabou em 31/07/2026 e nao volta para a lista.
 * Trocar de emissor (D2, riscos) e mudar esta lista e o adaptador, sem
 * migracao.
 */
export const FISCAL_ISSUER_PROVIDERS = ['FOCUS_NFE'] as const;
export type FiscalIssuerProvider = (typeof FISCAL_ISSUER_PROVIDERS)[number];

/** O emissor de toda nota nova. */
export const DEFAULT_FISCAL_ISSUER_PROVIDER: FiscalIssuerProvider = 'FOCUS_NFE';

export function isFiscalIssuerProvider(
  value: unknown,
): value is FiscalIssuerProvider {
  return (
    typeof value === 'string' &&
    (FISCAL_ISSUER_PROVIDERS as readonly string[]).includes(value)
  );
}

/** O que a tentativa faz no provedor. */
export const FISCAL_ATTEMPT_KINDS = ['ISSUE', 'CANCEL'] as const;
export type FiscalAttemptKind = (typeof FISCAL_ATTEMPT_KINDS)[number];

/**
 * A tentativa: PENDING (aberta, nada enviado), SENDING (a chamada saiu),
 * SUCCEEDED ou FAILED (terminada, com a hora do fim). Uma viva por conta.
 */
export const FISCAL_ATTEMPT_STATUSES = [
  'PENDING',
  'SENDING',
  'SUCCEEDED',
  'FAILED',
] as const;
export type FiscalAttemptStatus = (typeof FISCAL_ATTEMPT_STATUSES)[number];

export const LIVE_FISCAL_ATTEMPT_STATUSES = [
  'PENDING',
  'SENDING',
] as const satisfies readonly FiscalAttemptStatus[];

/** O diario da nota. */
export const FISCAL_DOCUMENT_EVENT_TYPES = [
  'CREATED',
  'SUBMITTED',
  'AUTHORIZED',
  'REJECTED',
  'DENIED',
  'DISCARDED',
  'CONTINGENCY_ISSUED',
  'CONTINGENCY_CONFIRMED',
  'CANCEL_REQUESTED',
  'CANCELLED',
  'CANCEL_REJECTED',
  'XML_STORED',
  'DANFE_SENT',
  'RECONCILED',
] as const;
export type FiscalDocumentEventType =
  (typeof FISCAL_DOCUMENT_EVENT_TYPES)[number];

/** O ambiente da SEFAZ, com as palavras do emitente (`BranchFiscalProfile`). */
export const FISCAL_SEFAZ_ENVIRONMENTS = ['HOMOLOGACAO', 'PRODUCAO'] as const;
export type FiscalSefazEnvironment = (typeof FISCAL_SEFAZ_ENVIRONMENTS)[number];

/**
 * indPres da NFC-e: 1 presencial (mesa e balcao), 4 entrega em domicilio
 * (delivery, que pede destinatario e endereco), 5 presencial fora do
 * estabelecimento (feira, evento).
 */
export const FISCAL_PRESENCE_INDICATORS = [1, 4, 5] as const;
export type FiscalPresenceIndicator =
  (typeof FISCAL_PRESENCE_INDICATORS)[number];

/** Prazo geral de cancelamento da NFC-e (a UF pode reduzir). */
export const NFCE_CANCELLATION_WINDOW_MINUTES = 30;
