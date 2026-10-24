import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import {
  Prisma,
  type BranchFiscalProfile,
  type FiscalDocument,
  type FiscalDocumentAttempt,
  type FiscalCalculationRevision,
} from '@prisma/client';
import { BackgroundJobsService } from '../../background-jobs/background-jobs.service';
import { BackgroundJobName } from '../../background-jobs/background-jobs.types';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import {
  lockBillForUpdate,
  lockRestaurantTableForUpdate,
} from '../../database/transaction-locks';
import {
  lockFiscalConfiguration,
  resolveFiscalConfiguration,
} from '../fiscal-configuration';
import { fiscalTaxRuleDay } from '../fiscal-tax-period';
import { fiscalTaxRulesValidity } from '../fiscal-tax-rules';
import { resolveFiscalDocumentCredential } from './fiscal-document-identity';
import {
  assertFiscalCalculationCurrent,
  assertFiscalDispatchFresh,
  canonicalFiscalJson,
  createFiscalCalculation,
  fiscalCommercialFactsHash,
  FiscalSnapshotError,
  isFiscalSnapshotReviewCode,
  isFiscalSnapshotRecalculable,
  fiscalSnapshotReviewMessage,
  materializeFiscalDispatch,
  readFiscalCalculation,
  type FiscalCalculationContent,
} from './fiscal-calculation-snapshot';
import { requestNeverDispatched } from '../../integrations/contracts/integration-adapter';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { FiscalDocumentRepository } from '../documents/fiscal-document.repository';
import { validateCancellationXml } from '../documents/fiscal-cancellation-xml';
import { validateAuthorizationXml } from '../documents/fiscal-authorization-xml';
import { validateStoredAuthorization } from '../documents/fiscal-xml-recovery';
import {
  isOpenFiscalDocumentStatus,
  NFCE_CANCELLATION_WINDOW_MINUTES,
  type FiscalDocumentStatus,
  type FiscalSefazEnvironment,
} from '../documents/fiscal-document.vocabulary';
import {
  buildFiscalXmlKey,
  fiscalXmlSha256,
  type FiscalXmlStore,
} from '../documents/fiscal-xml-storage';
import { readFiscalIssuanceCeiling } from '../fiscal-issuance-ceiling';
import { fiscalDeliveryDueStates } from './fiscal-delivery-queries';
import { fiscalIfoodBillQueries } from './fiscal-ifood-queries';
import type { FiscalProfileFields } from '../fiscal-profile-rules';
import {
  fiscalResumeDue,
  FISCAL_RESUME_MIN_MS,
} from './fiscal-emission-timing';
import {
  FISCAL_ISSUER_CREDENTIALS,
  type FiscalIssuerCredentials,
} from './fiscal-issuer-credentials';
import {
  explainAttemptsExhausted,
  explainBuildError,
  explainIfoodFiscalBlocker,
  FISCAL_ATTEMPTS_EXHAUSTED as FISCAL_ATTEMPTS_EXHAUSTED_CODE,
  explainFocusError,
  explainMissingCredential,
  explainSefazRefusal,
  explainWithdrawnSale,
  FISCAL_CREDENTIAL_MISSING,
  rejectionDetail,
  type FiscalRejection,
  type FiscalWithdrawnSale,
} from './fiscal-rejection';
import {
  decideFiscalSale,
  loadFiscalBillFacts,
  type FiscalSaleDecision,
  type FiscalSaleEmitter,
  type FiscalScope,
} from './fiscal-sale';
import {
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusNfceSnapshot,
  type FocusNfceCancelSnapshot,
  type FocusNfeCredential,
} from './focus-nfe.port';
import {
  buildNfceBody,
  NfceBuildError,
  recipientTaxId as parseRecipientTaxId,
  type NfceBuildResult,
  type NfceSale,
  type FocusNfceBody,
} from './nfce-payload';

/** Uma ida anterior pode ter cancelado; consultar nunca reenvia o evento. */
export function uncertainCancellationWhere(
  now: Date,
): Prisma.FiscalDocumentAttemptWhereInput {
  return {
    kind: 'CANCEL',
    startedAt: { not: null },
    OR: [
      {
        status: 'SENDING',
        startedAt: { lte: new Date(now.getTime() - 2 * 60_000) },
      },
      {
        status: 'FAILED',
        outcomeCode: {
          in: [
            'FOCUS_NFE_UNKNOWN_OUTCOME',
            'FOCUS_NFE_TRANSIENT',
            'FOCUS_NFE_ALREADY_PROCESSED',
            'FOCUS_NFE_PENDING_OPERATION',
            'INTERNAL_ERROR',
            'STALE_SENDING',
          ],
        },
      },
    ],
  };
}

/**
 * A EMISSAO DA NOTA (nota fiscal, passo F3): do fechamento da conta e do
 * despacho do delivery ate a nota autorizada, com o XML no armazenamento
 * privado, ou a recusa explicada em portugues simples.
 *
 * O CAMINHO DE UMA CONTA (`issueBill`):
 *   1. o FREIO (D9): o teto global `NFCE_ISSUANCE_*` aberto, a filial ligada
 *      (`issuanceEnabledAt`) e, para a SEFAZ de producao, o teto aberto para
 *      producao. Qualquer um fechado e "nada sai", sem escrever nada. O
 *      ambiente que conta e o da NOTA quando ela ja existe: a enviada para
 *      producao nao anda sem o teto de producao, e a enviada num ambiente
 *      que nao e mais o do perfil so e consultada, nunca reenviada;
 *   2. a NOTA da conta (F2, uma aberta por conta, D6): a autorizada ou a
 *      rejeitada nao voltam sozinhas; a criada ou a enviada sem resposta
 *      seguem;
 *   3. a nota que JA SAIU (enviada, sem desfecho) e CONSULTADA antes de
 *      olhar a venda e antes de qualquer reenvio, sem gastar tentativa: a
 *      Focus diz se ela existe (autorizada, rejeitada, denegada, ainda
 *      processando) ou se nunca chegou. A consulta nao depende da venda: a
 *      autorizada e reconhecida mesmo que a conta tenha sido cancelada
 *      depois (para o cancelamento do F4 ter a nota). So a que nunca chegou,
 *      ou a rejeitada que se resolve sozinha (SEFAZ fora, hora vencida),
 *      segue para a venda;
 *   4. a VENDA (`decideFiscalSale`): mesa e balcao no fechamento, delivery no
 *      despacho e so com o CPF dado (sem CPF a entrega espera, sem nota
 *      rejeitada); iFood exige evidencia e autoridade fiscal; venda anterior ao dia em que a filial ligou a
 *      nota tambem nao. A nota aberta cuja venda ainda nao e devida ESPERA
 *      (`WAITING`, com o respiro tocado); a que nao deve mais sair (conta
 *      cancelada, sem valor fiscal, venda de antes de ligar) e DESCARTADA
 *      (REJECTED -> DISCARDED, F2), e libera a fila da passada. A recusa do
 *      montador (codigo que falta) vira nota REJEITADA com o codigo e a
 *      frase, sem ir ao provedor. Sem o token da empresa na Focus (falha de
 *      configuracao do MaWall, nao da venda) nada abre: a conta espera o
 *      token (`CREDENTIAL_MISSING`);
 *   5. a TENTATIVA com a chave idempotente POR CONTA (`nfce-issue:<conta>:<n>`,
 *      no maximo 100, CHECK do F2): o fechamento e a varredura que chegam
 *      juntos caem na mesma chave, e so quem vence o CAS PENDING -> SENDING
 *      fala com a Focus. O pedido que nem saiu (disjuntor aberto, prazo
 *      vencido antes do fio) devolve a tentativa, sem gastar a sequencia;
 *   6. o ENVIO com o `ref` da nota e a hora do proprio envio (`data_emissao`
 *      so ate 5 min do agora, 704);
 *   7. o DESFECHO: autorizada (chave, protocolo, prazo de cancelamento),
 *      em contingencia, rejeitada ou denegada (codigo `SEFAZ_<cStat>` e a
 *      frase), ou "tenta de novo" (provedor fora, resposta que nao veio, a
 *      rejeicao que o MaWall reenvia sozinho). A recusa da CONTA DA FILIAL
 *      no provedor (token recusado, certificado vencido, empresa nao
 *      configurada) nao rejeita a venda: a nota fica enviada com o motivo e
 *      sai sozinha quando a configuracao e consertada;
 *   8. o XML autorizado no armazenamento privado, com hash (F2), e a hora da
 *      autorizacao corrigida pelo protocolo do XML. Falhou? A nota continua
 *      autorizada, e a varredura guarda depois.
 *
 * QUEM CHAMA: o job `fiscal.issue`. O efeito do evento `bill.closed` poe a
 * conta na fila na hora; a passada agendada (`sweep`, sob lease por nome) e a
 * rede: acha a conta fechada que a fila perdeu, o delivery despachado com
 * CPF, a nota que ficou no meio (com respiro que cresce) e o XML que nao foi
 * guardado.
 *
 * NADA AQUI VIRA 500: este servico nao tem rota. A recusa do provedor vira
 * codigo na nota; o defeito inesperado fica na tentativa e no log, sem o
 * corpo do provedor e sem dado da conta.
 */

export const FISCAL_ISSUER = Symbol('FISCAL_ISSUER');
export const FISCAL_XML_STORE = Symbol('FISCAL_XML_STORE');

/** Quem pediu a nota. */
export type FiscalIssueTrigger =
  | 'BILL_CLOSED'
  | 'SWEEP'
  /** "Emitir de novo": a rejeitada volta a ser enviada (passo F5). */
  | 'REISSUE';

export type FiscalIssueSkipReason =
  | 'CEILING_CLOSED'
  | 'NOT_ENABLED'
  | 'PRODUCTION_CLOSED'
  | 'BILL_NOT_FOUND'
  | 'OUT_OF_SCOPE'
  | 'NOT_DUE'
  /** Entrega sem o CPF do cliente: espera o "CPF na nota" (D3, E3, E15). */
  | 'AWAITS_RECIPIENT'
  | 'NOTHING_TO_ISSUE'
  | 'BEFORE_ENABLED'
  /**
   * O token da empresa na Focus nao esta nas variaveis (falha de
   * configuracao do MaWall): nada abre, e a conta sai quando o token chegar.
   */
  | 'CREDENTIAL_MISSING'
  /**
   * A nota ja enviada e de um ambiente da SEFAZ que nao e mais o do perfil
   * da filial: ela so e CONSULTADA, nunca reenviada (o F6, que troca o
   * ambiente, decide o que fazer com ela).
   */
  | 'ENVIRONMENT_CHANGED';

export type FiscalIssueResult =
  /**
   * Nada saiu e nenhuma nota mudou (no maximo o respiro da nota criada foi
   * tocado, para ela sair da frente da fila da passada).
   */
  | { outcome: 'SKIPPED'; reason: FiscalIssueSkipReason }
  /**
   * A nota aberta da conta (criada, ou enviada e que a Focus nao tem) espera
   * a venda ficar devida: entrega ainda na loja, Pix estornado, entrega
   * cancelada com a conta aberta. O respiro foi tocado.
   */
  | { outcome: 'WAITING'; documentId: string; reason: FiscalIssueSkipReason }
  /**
   * A nota aberta da conta nao deve mais sair (conta cancelada, total fiscal
   * zero, venda de antes de ligar) e nunca existiu na SEFAZ: descartada.
   */
  | { outcome: 'DISCARDED'; documentId: string; reason: FiscalIssueSkipReason }
  /** A conta ja tem a nota decidida (autorizada, rejeitada a espera...). */
  | {
      outcome: 'ALREADY_DONE';
      documentId: string;
      status: FiscalDocumentStatus;
    }
  /** Outra execucao esta cuidando desta conta agora. */
  | { outcome: 'BUSY' }
  | { outcome: 'AUTHORIZED'; documentId: string; xml: XmlOutcome }
  | { outcome: 'CONTINGENCY'; documentId: string }
  | {
      outcome: 'REJECTED' | 'DENIED';
      documentId: string;
      rejection: FiscalRejection;
    }
  /** O provedor nao deu desfecho; a varredura tenta de novo. */
  | { outcome: 'PENDING_RETRY'; documentId: string; code: string }
  | { outcome: 'REVIEW_REQUIRED'; documentId: string; code: string }
  /**
   * "Emitir de novo" numa conta que ja gastou as 100 tentativas (CHECK do
   * F2): nada foi escrito, a rejeitada continua como estava e a tela manda
   * falar com o suporte.
   */
  | { outcome: 'EXHAUSTED'; documentId: string };

export type XmlOutcome = 'STORED' | 'ALREADY_STORED' | 'SKIPPED' | 'FAILED';

export type FiscalSweepResult = {
  ceiling: 'OPEN' | 'CLOSED';
  branches: number;
  bills: number;
  xml: number;
  /**
   * Filiais ligadas sem o token da empresa na Focus: nenhuma conta delas foi
   * olhada (a equipe do MaWall configura a variavel).
   */
  credentialMissing: number;
  /**
   * Contas fechadas sem nota que ja sairam da janela da passada (24 h): a
   * passada nao as emite mais sozinha (a nota sairia com a data de hoje
   * para uma venda antiga). E a conta que o F5 mostra e alerta.
   */
  outsideLookback: number;
  outcomes: Record<string, number>;
  /** Por que a passada parou: tudo visto, orcamento de contas ou de tempo. */
  stopped: 'DONE' | 'BUDGET' | 'TIME';
};

export type FiscalSweepOptions = {
  /** O instante que escolhe as contas (o teste fixa); o envio usa o relogio. */
  now?: Date;
  /** O sinal da lease do job: lease perdida, a passada para. */
  signal?: AbortSignal;
};

/** O resultado do "CPF na nota" (passo F5 chama). */
export type FiscalRecipientResult =
  | { outcome: 'RECORDED'; documentId: string }
  /** Nao e CPF nem CNPJ valido. */
  | { outcome: 'INVALID' }
  | { outcome: 'SKIPPED'; reason: FiscalIssueSkipReason }
  /** A nota da conta ja saiu (ou acabou): o destinatario nao muda mais. */
  | { outcome: 'LOCKED'; documentId: string; status: FiscalDocumentStatus }
  | { outcome: 'BUSY' };

/** A tentativa SENDING mais velha que isto morreu no meio: e encerrada. */
export const FISCAL_STALE_SENDING_MS = 2 * 60_000;
/** O menor respiro da nota no meio (o resto cresce, `fiscal-emission-timing`). */
export const FISCAL_RESUME_BACKOFF_MS = FISCAL_RESUME_MIN_MS;
/** Ate onde a varredura olha para tras. */
export const FISCAL_SWEEP_LOOKBACK_MS = 24 * 60 * 60_000;
/** Contas por passada (cada uma pode esperar a SEFAZ por ate 30 s). */
export const FISCAL_SWEEP_BATCH = 10;
/** Contas por filial por passada: uma filial nao come a passada inteira. */
export const FISCAL_SWEEP_BRANCH_BATCH = 4;
/**
 * O orcamento de tempo da passada: passou disto, nenhuma conta nova comeca
 * (a que esta no meio termina). A passada roda a cada 30 s na lane critica,
 * que divide a concorrencia com o dinheiro parado.
 */
export const FISCAL_SWEEP_TIME_BUDGET_MS = 20_000;
/** XML pendentes guardados por filial e por passada. */
export const FISCAL_XML_BATCH = 10;
/** Filiais ligadas lidas por passada. */
const SWEEP_BRANCHES_MAX = 500;
/** Quantas notas no meio a passada le para escolher as que ja respiraram. */
const STUCK_WINDOW_FACTOR = 5;
/** O codigo da nota que gastou as tentativas da conta (CHECK 1..100). */
export const FISCAL_ATTEMPTS_EXHAUSTED = FISCAL_ATTEMPTS_EXHAUSTED_CODE;
/** A tentativa devolvida (o pedido nem saiu) que a nota resolveu sem ela. */
export const FISCAL_ATTEMPT_NOT_SENT = 'NOT_SENT';
/**
 * A nota aberta (criada pelo "CPF na nota", ou enviada e que a Focus nao tem)
 * cuja venda nao ficou devida em 7 dias: a conta nunca fechou, ou a entrega
 * foi cancelada e a conta ficou aberta. E descartada (`ABANDONED`), e o CPF
 * nao fica guardado numa nota que nunca vai sair.
 */
export const FISCAL_OPEN_ABANDONED_MS = 7 * 24 * 60 * 60_000;
/**
 * As recusas da Focus que sao da CONTA DA FILIAL no provedor, nao da venda:
 * token recusado ou revogado (401), token que nao responde pelo CNPJ (403),
 * empresa ou ambiente nao configurados, certificado A1 vencido ou recusado.
 * A nota nao fica rejeitada por isso: fica ENVIADA (a Focus provou que nada
 * existe la), com o motivo, e sai sozinha quando a configuracao e consertada.
 */
const FOCUS_SETUP_FAILURES: ReadonlySet<string> = new Set([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_CONFIGURED',
  'CERTIFICATE_REJECTED',
]);
/** A hora do protocolo no XML so corrige o piso dentro desta distancia. */
const XML_AUTHORIZATION_DRIFT_MAX_MS = 24 * 60 * 60_000;
/** A hora do protocolo nunca e depois do agora mais esta folga de relogio. */
const XML_AUTHORIZATION_CLOCK_SKEW_MS = 5 * 60_000;

/** `ref` de forma valida so para a montagem de prova (antes da nota existir). */
const PROBE_REF = `mw${'0'.repeat(32)}`;
// NT 2025.002: SP usa 17 posicoes em producao desde 05/10/2026.
// As autorizacoes legadas de 15 posicoes continuam validas.
const PROTOCOL = /^(?:[0-9]{15}|[0-9]{17})$/u;
const ACCESS_KEY = /^[0-9]{6}[0-9A-Z]{12}[0-9]{2}65[0-9]{22}$/u;
const DECLARED_TRIGGERS: ReadonlySet<string> = new Set([
  'BILL_CLOSED',
  'SWEEP',
  'REISSUE',
]);

class ClaimLost extends Error {}

type Gate =
  | { ok: true; profile: BranchFiscalProfile; productionAllowed: boolean }
  | { ok: false; reason: FiscalIssueSkipReason };

/**
 * Por que a venda nao e devida agora. `withdrawn` nulo: ainda pode ficar
 * devida (a nota aberta espera); preenchido: nunca mais (a nota aberta e
 * descartada).
 */
type Undue = {
  reason: FiscalIssueSkipReason;
  withdrawn: FiscalWithdrawnSale | null;
};

type Claimed = { attempt: FiscalDocumentAttempt; startedAt: Date };

type Claim =
  | ({
      kind: 'CLAIMED';
      body: FocusNfceBody;
      calculation: FiscalCalculationContent;
    } & Claimed)
  | { kind: 'BUSY' }
  | { kind: 'EXHAUSTED' }
  | { kind: 'BLOCKED'; error: FiscalSnapshotError | NfceBuildError };

type ConsultResult =
  | { kind: 'RESOLVED'; result: FiscalIssueResult }
  | { kind: 'ABSENT' }
  | { kind: 'RETRYABLE_REJECTION'; code: string | null };

type Clock = () => Date;

type SnapshotContext = {
  credential: FocusNfeCredential;
  environment: FiscalSefazEnvironment;
  clock: Clock;
  actorId: string | null;
};

export type FiscalIssueOptions = {
  trigger: FiscalIssueTrigger;
  /** Fixa o relogio (so teste); sem ele, cada passo le a hora na hora. */
  now?: Date;
  /** Quem pediu; nulo = o sistema. */
  actorId?: string | null;
};

@Injectable()
export class FiscalEmissionService {
  private readonly logger = new Logger(FiscalEmissionService.name);
  /** De onde a proxima passada comeca (a fila de filiais gira). */
  private sweepCursor = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: FiscalDocumentRepository,
    @Inject(FISCAL_ISSUER) private readonly issuer: FiscalIssuerPort,
    @Inject(FISCAL_XML_STORE) private readonly xmlStore: FiscalXmlStore,
    @Inject(FISCAL_ISSUER_CREDENTIALS)
    private readonly credentials: FiscalIssuerCredentials,
    private readonly tenantContext: TenantContextService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  // -------------------------------------------------------------------------
  // O freio (D9).
  // -------------------------------------------------------------------------

  /** O teto global, a filial ligada e o ambiente liberado. Leitura pura. */
  async gate(scope: FiscalScope): Promise<Gate> {
    const ceiling = readFiscalIssuanceCeiling(this.configService);
    if (!ceiling.open) return { ok: false, reason: 'CEILING_CLOSED' };
    const profile = await this.prisma.branchFiscalProfile.findUnique({
      where: {
        tenantId_branchId: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
      },
    });
    if (!profile?.issuanceEnabledAt) {
      return { ok: false, reason: 'NOT_ENABLED' };
    }
    if (profile.sefazEnvironment === 'PRODUCAO' && !ceiling.productionAllowed) {
      return { ok: false, reason: 'PRODUCTION_CLOSED' };
    }
    return { ok: true, profile, productionAllowed: ceiling.productionAllowed };
  }

  // -------------------------------------------------------------------------
  // A fila: o efeito do `bill.closed` poe a conta no job.
  // -------------------------------------------------------------------------

  /**
   * O EFEITO DO FECHAMENTO: a conta fechada da filial ligada vai para o job
   * `fiscal.issue` agora, com `jobId` por conta (o mesmo evento repetido pelo
   * outbox vira um job so). Nunca lanca: o efeito roda dentro do relay do
   * outbox, e um erro aqui seguraria o evento de todos. Fila fora do ar (ou
   * modo sem fila) e silencio: a passada agendada acha a conta fechada.
   */
  async onBillClosed(event: {
    tenantId: string;
    branchId: string | null;
    payload: unknown;
  }): Promise<'QUEUED' | 'IGNORED' | 'UNAVAILABLE'> {
    try {
      const payload =
        event.payload && typeof event.payload === 'object'
          ? (event.payload as Record<string, unknown>)
          : {};
      const billId = typeof payload.billId === 'string' ? payload.billId : '';
      if (!event.branchId || !billId) return 'IGNORED';
      const scope = { tenantId: event.tenantId, branchId: event.branchId };
      const gate = await this.gate(scope);
      if (!gate.ok) return 'IGNORED';
      return (await this.requestIssue(scope, billId))
        ? 'QUEUED'
        : 'UNAVAILABLE';
    } catch (error) {
      this.logFailure('bill-closed-effect', error);
      return 'UNAVAILABLE';
    }
  }

  /** Poe a conta no job `fiscal.issue` (lane critica). */
  async requestIssue(
    scope: FiscalScope,
    billId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    let jobs: Pick<BackgroundJobsService, 'enqueueCritical'> | undefined;
    try {
      jobs = this.moduleRef?.get(BackgroundJobsService, { strict: false });
    } catch {
      jobs = undefined;
    }
    if (!jobs) return false;
    try {
      await jobs.enqueueCritical(
        BackgroundJobName.FiscalIssue,
        {
          schemaVersion: 2,
          source: 'on-demand',
          scheduledAt: new Date(now.getTime()).toISOString(),
          scope: { tenantId: scope.tenantId, branchId: scope.branchId },
          billId,
        },
        { jobId: `fiscal-issue-${scope.tenantId}-${billId}` },
      );
      return true;
    } catch {
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // O destinatario ("CPF na nota", passo F5 chama).
  // -------------------------------------------------------------------------

  /**
   * O CPF (ou CNPJ) NA NOTA DA CONTA, antes de ela sair: a nota aberta da
   * conta o guarda (D3). Na mesa e no balcao e opcional; na entrega e o que
   * libera a nota (sem ele a NFC-e de entrega e recusada, 787/788, E3 e
   * E15). A nota criada aqui so sai quando a conta for devida (fechamento ou
   * despacho), pelo job.
   *
   * So a nota criada (PENDING) ou rejeitada recebe o destinatario; a enviada
   * ou a autorizada nao mudam mais. Conta que ja teve nota encerrada
   * (denegada, cancelada, descartada) nao ganha nota nova por aqui: isso e
   * "Emitir de novo". O CPF nunca vai para evento nem log.
   *
   * A MESMA TRIAGEM DA EMISSAO antes de abrir a nota: a venda que nunca vira
   * nota (conta cancelada, repasse sem origem fiscal, conta fechada
   * sem valor) e a venda de antes de a filial ligar a nota nao ganham nota
   * aberta. Sem isso, a nota criada ficaria na fila da passada para sempre,
   * ou sairia com a data de hoje para uma venda antiga.
   */
  async recordRecipient(
    scope: FiscalScope,
    billId: string,
    rawTaxId: string,
    actorId: string | null,
  ): Promise<FiscalRecipientResult> {
    const parsed = parseRecipientTaxId(
      typeof rawTaxId === 'string' ? rawTaxId : '',
    );
    if (!parsed) return { outcome: 'INVALID' };
    const gate = await this.gate(scope);
    if (!gate.ok) return { outcome: 'SKIPPED', reason: gate.reason };
    const facts = await loadFiscalBillFacts(this.prisma, scope, billId);
    if (!facts) return { outcome: 'SKIPPED', reason: 'BILL_NOT_FOUND' };
    const bill = facts.bill;
    const decision = decideFiscalSale(
      facts,
      emitterOf(gate.profile),
      parsed.value,
    );
    if (decision.kind === 'OUT_OF_SCOPE') {
      return { outcome: 'SKIPPED', reason: 'OUT_OF_SCOPE' };
    }
    if (decision.kind === 'NOTHING_TO_ISSUE') {
      return { outcome: 'SKIPPED', reason: 'NOTHING_TO_ISSUE' };
    }
    if (
      decision.kind === 'DUE' &&
      soldBeforeEnabled(decision.saleAt, gate.profile)
    ) {
      return { outcome: 'SKIPPED', reason: 'BEFORE_ENABLED' };
    }
    const history = await this.documents.listByBill(scope, billId);
    let open =
      history.find((row) =>
        isOpenFiscalDocumentStatus(row.status as FiscalDocumentStatus),
      ) ?? null;
    if (!open && history.length > 0) {
      const latest = history[0];
      return {
        outcome: 'LOCKED',
        documentId: latest.id,
        status: latest.status as FiscalDocumentStatus,
      };
    }
    if (!open) {
      const opened = await this.documents.openDocument(scope, {
        billId,
        environment: gate.profile.sefazEnvironment as FiscalSefazEnvironment,
        totalCents: Math.max(bill.totalCents, 0),
        presenceIndicator: bill.channel === 'DELIVERY' ? 4 : 1,
        recipientTaxId: parsed.value,
        actorId,
      });
      if (opened.outcome === 'RETRY') return { outcome: 'BUSY' };
      if (opened.outcome === 'CREATED') {
        return { outcome: 'RECORDED', documentId: opened.document.id };
      }
      open = opened.document;
    }
    const status = open.status as FiscalDocumentStatus;
    if (status !== 'PENDING' && status !== 'REJECTED') {
      return { outcome: 'LOCKED', documentId: open.id, status };
    }
    const moved = await this.prisma.fiscalDocument.updateMany({
      where: {
        id: open.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status,
      },
      data: { recipientTaxId: parsed.value },
    });
    if (moved.count !== 1) return { outcome: 'BUSY' };
    return { outcome: 'RECORDED', documentId: open.id };
  }

  // -------------------------------------------------------------------------
  // Uma conta.
  // -------------------------------------------------------------------------

  /** "Emitir de novo" (F5): a rejeitada da conta volta a ser enviada. */
  reissueBill(
    scope: FiscalScope,
    billId: string,
    actorId: string | null,
    now?: Date,
  ): Promise<FiscalIssueResult> {
    return this.issueBill(scope, billId, { trigger: 'REISSUE', actorId, now });
  }

  async issueBill(
    scope: FiscalScope,
    billId: string,
    options: FiscalIssueOptions,
  ): Promise<FiscalIssueResult> {
    if (!DECLARED_TRIGGERS.has(options.trigger)) {
      throw new Error('Gatilho da nota desconhecido.');
    }
    // Cada passo le a hora NA HORA: a `data_emissao` e a do envio, nao a do
    // comeco da passada (a SEFAZ recusa a hora com mais de 5 min, 704).
    const fixed = options.now;
    const clock: Clock = () => fixed ?? new Date();
    const reissue = options.trigger === 'REISSUE';
    const actorId = options.actorId ?? null;
    if (reissue && !actorId)
      throw new BadRequestException({
        code: 'FISCAL_REISSUE_ACTOR_REQUIRED',
        message: 'Entre com sua conta para solicitar uma nova revisao fiscal.',
      });

    const gate = await this.gate(scope);
    if (!gate.ok) return { outcome: 'SKIPPED', reason: gate.reason };
    const profile = gate.profile;

    const facts = await loadFiscalBillFacts(this.prisma, scope, billId);
    if (!facts) return { outcome: 'SKIPPED', reason: 'BILL_NOT_FOUND' };

    const history = await this.documents.listByBill(scope, billId);
    let open =
      history.find((row) =>
        isOpenFiscalDocumentStatus(row.status as FiscalDocumentStatus),
      ) ?? null;
    const done = this.alreadyDone(history, open, reissue);
    if (done) return done;
    const previousRevision = open
      ? await this.latestCalculation(scope, open.id)
      : null;
    let previousCalculation: FiscalCalculationContent | null = null;
    if (previousRevision) {
      try {
        previousCalculation = readFiscalCalculation(
          previousRevision.content,
          previousRevision.contentHash,
          previousRevision.profileRevisionId,
        );
      } catch (error) {
        if (!(error instanceof FiscalSnapshotError)) throw error;
        return this.holdSnapshot(scope, open!, error);
      }
    }
    const legacyUnbound =
      !!open &&
      !previousRevision &&
      (open.status === 'PROCESSING' ||
        !!(await this.prisma.fiscalDocumentEvent.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            documentId: open.id,
            type: 'SUBMITTED',
          },
          select: { id: true },
        })) ||
        !!(await this.prisma.fiscalDocumentAttempt.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            documentId: open.id,
            kind: 'ISSUE',
            OR: [
              { startedAt: { not: null } },
              { httpStatus: { not: null } },
              { status: 'SUCCEEDED' },
              {
                status: 'FAILED',
                OR: [
                  { outcomeCode: null },
                  { outcomeCode: { not: FISCAL_ATTEMPT_NOT_SENT } },
                ],
              },
            ],
          },
          select: { id: true },
        })));

    // A nota CRIADA (nunca saiu) de um ambiente que nao e mais o do perfil
    // segue o perfil de agora: nada dela existe na Focus nem na SEFAZ (CAS na
    // situacao e no ambiente).
    if (
      open?.status === 'PENDING' &&
      open.sefazEnvironment !== profile.sefazEnvironment &&
      !previousRevision &&
      !legacyUnbound
    ) {
      const moved = await this.prisma.fiscalDocument.updateMany({
        where: {
          id: open.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'PENDING',
          sefazEnvironment: open.sefazEnvironment,
        },
        data: { sefazEnvironment: profile.sefazEnvironment },
      });
      if (moved.count !== 1) return { outcome: 'BUSY' };
      open = { ...open, sefazEnvironment: profile.sefazEnvironment };
    }
    // O FREIO PELO AMBIENTE DA NOTA (D9), nao so pelo do perfil: a nota que
    // ja saiu para a SEFAZ de producao nao anda (nem consulta, nem reenvio)
    // sem o teto aberto para producao, mesmo com o perfil de volta em
    // homologacao. O respiro e tocado: ela nao segura a fila da passada.
    if (open?.sefazEnvironment === 'PRODUCAO' && !gate.productionAllowed) {
      await this.touch(scope, open.id, ['PENDING', 'PROCESSING']);
      return { outcome: 'SKIPPED', reason: 'PRODUCTION_CLOSED' };
    }

    // A nota que JA SAIU e consultada ANTES de olhar a venda, sem gastar
    // tentativa: a consulta nao depende da venda. A autorizada e reconhecida
    // mesmo que a conta tenha mudado depois do envio (entrega cancelada, Pix
    // estornado, conta cancelada), e a nota no meio nunca fica de fora da
    // consulta (nem presa na frente da fila da passada). So a que a Focus nao
    // tem, ou a rejeitada que se resolve sozinha, segue para a venda.
    let context: SnapshotContext | null = null;
    let reconciliation: ConsultResult | null = null;
    // Unknown original company: even AUTHORIZED from a different current
    // account would not prove this legacy document. Never consult by fallback.
    if (open && legacyUnbound)
      return this.holdSnapshot(
        scope,
        open,
        new FiscalSnapshotError('FISCAL_SNAPSHOT_LEGACY_REVIEW'),
      );
    if (open?.status === 'PROCESSING') {
      if (!previousCalculation)
        return this.holdSnapshot(
          scope,
          open,
          new FiscalSnapshotError('FISCAL_SNAPSHOT_LEGACY_REVIEW'),
        );
      const environment = open.sefazEnvironment as FiscalSefazEnvironment;
      const credential = await this.credentials.tokenFor({
        companyRef: previousCalculation.issuer.companyRef,
        expectedCnpj: previousCalculation.issuer.cnpj,
        environment,
      });
      if (!credential) {
        // Nao da para consultar: fica no meio, com respiro (o `updatedAt`
        // tocado), sem gastar tentativa.
        await this.touch(scope, open.id);
        return {
          outcome: 'PENDING_RETRY',
          documentId: open.id,
          code: explainMissingCredential().code,
        };
      }
      context = { credential, environment, clock, actorId };
      reconciliation = await this.consult(scope, open, context);
      if (reconciliation.kind === 'RESOLVED') return reconciliation.result;
    }
    // Reconciliation above remains available. An intervention marker never
    // silently becomes permission for the worker to send again.
    if (
      open &&
      isFiscalSnapshotReviewCode(open.statusCode) &&
      (!reissue || !isFiscalSnapshotRecalculable(open.statusCode))
    ) {
      await this.touch(scope, open.id, ['PENDING', 'PROCESSING']);
      return {
        outcome: 'REVIEW_REQUIRED',
        documentId: open.id,
        code: open.statusCode,
      };
    }

    const decision = decideFiscalSale(
      facts,
      emitterOf(profile),
      open?.recipientTaxId ?? facts.ticket?.fiscalRecipientTaxId ?? null,
    );
    if (decision.kind === 'BLOCKED') {
      // Preserve an actionable local rejection, without inventing a sale or
      // sending incomplete marketplace data. PROCESSING was consulted above.
      const saleAt =
        facts.delivery?.dispatchedAt ??
        facts.ifood?.dispatchedAt ??
        facts.bill.closedAt;
      if (
        !saleAt ||
        (facts.bill.status !== 'CLOSED' && facts.bill.channel !== 'DELIVERY')
      ) {
        return this.settleUndue(
          scope,
          open,
          { reason: 'NOT_DUE', withdrawn: null },
          actorId,
          clock(),
        );
      }
      if (!reissue && saleAt && soldBeforeEnabled(saleAt, profile)) {
        return this.settleUndue(
          scope,
          open,
          { reason: 'BEFORE_ENABLED', withdrawn: 'BEFORE_ENABLED' },
          actorId,
          clock(),
        );
      }
      if (open && open.sefazEnvironment !== profile.sefazEnvironment) {
        await this.touch(scope, open.id);
        return {
          outcome: 'WAITING',
          documentId: open.id,
          reason: 'ENVIRONMENT_CHANGED',
        };
      }
      if (!open) {
        const opened = await this.documents.openDocument(scope, {
          billId,
          environment: profile.sefazEnvironment as FiscalSefazEnvironment,
          totalCents: Math.max(facts.bill.totalCents, 0),
          presenceIndicator: facts.bill.channel === 'DELIVERY' ? 4 : 1,
          recipientTaxId: null,
          actorId,
        });
        if (opened.outcome === 'RETRY') return { outcome: 'BUSY' };
        open = opened.document;
        const completed = this.alreadyDone([open], open, reissue);
        if (completed) return completed;
        if (open.status === 'PROCESSING') return { outcome: 'BUSY' };
      }
      return this.rejectLocally(
        scope,
        open,
        explainIfoodFiscalBlocker(decision.reason),
        actorId,
        reissue
          ? ['PENDING', 'PROCESSING', 'REJECTED']
          : ['PENDING', 'PROCESSING'],
      );
    }
    if (decision.kind !== 'DUE') {
      return this.settleUndue(scope, open, undueOf(decision), actorId, clock());
    }
    // A venda de antes do dia em que a filial ligou a nota nao vira nota
    // sozinha, nem pela nota criada (a enviada ja passou por aqui).
    if (
      !reissue &&
      (!open || open.status === 'PENDING') &&
      soldBeforeEnabled(decision.saleAt, profile)
    ) {
      return this.settleUndue(
        scope,
        open,
        { reason: 'BEFORE_ENABLED', withdrawn: 'BEFORE_ENABLED' },
        actorId,
        clock(),
      );
    }
    // A nota ENVIADA (ou rejeitada) de outro ambiente da SEFAZ: a consulta ja
    // foi feita no ambiente DELA; reenviar seria abrir a venda num ambiente
    // por onde ela nao passou. So o F6 (a troca de ambiente) decide.
    if (open && open.sefazEnvironment !== profile.sefazEnvironment) {
      await this.touch(scope, open.id);
      return {
        outcome: 'WAITING',
        documentId: open.id,
        reason: 'ENVIRONMENT_CHANGED',
      };
    }

    // A montagem de PROVA: o total, o indPres e o destinatario da nota, ou a
    // recusa do montador, antes de abrir qualquer coisa.
    const probe =
      previousCalculation && !reissue
        ? {
            body: previousCalculation.body,
            totalCents: previousCalculation.totalCents,
            presenceIndicator: previousCalculation.presenceIndicator,
            recipientTaxId: previousCalculation.recipientTaxId,
            adjustments: previousCalculation.adjustments,
          }
        : tryBuild({
            ...decision.sale,
            ref: open?.providerRef ?? PROBE_REF,
            issuedAt: clock(),
          });

    // A CREDENCIAL da empresa na Focus. Sem ela a falha e de configuracao do
    // MaWall, nao da venda: nenhuma nota abre (nem fica rejeitada sem saida),
    // e a passada acha a conta quando a variavel chegar.
    if (!context) {
      const environment = (open?.sefazEnvironment ??
        profile.sefazEnvironment) as FiscalSefazEnvironment;
      const credential = await this.credentials.tokenFor({
        companyRef: profile.issuerCompanyRef,
        expectedCnpj: profile.cnpj,
        environment,
      });
      if (!credential) {
        if (open) await this.touch(scope, open.id, ['PENDING']);
        this.logger.warn(
          `Nota fiscal sem o token da empresa na Focus (${FISCAL_CREDENTIAL_MISSING}).`,
        );
        return { outcome: 'SKIPPED', reason: 'CREDENTIAL_MISSING' };
      }
      context = { credential, environment, clock, actorId };
    }

    let document = open;
    if (!document) {
      const opened = await this.documents.openDocument(scope, {
        billId,
        environment: profile.sefazEnvironment as FiscalSefazEnvironment,
        totalCents:
          probe instanceof NfceBuildError
            ? Math.max(facts.bill.totalCents, 0)
            : probe.totalCents,
        presenceIndicator:
          probe instanceof NfceBuildError
            ? decision.sale.channel === 'DELIVERY'
              ? 4
              : 1
            : probe.presenceIndicator,
        recipientTaxId:
          probe instanceof NfceBuildError ? null : probe.recipientTaxId,
        actorId,
      });
      if (opened.outcome === 'RETRY') return { outcome: 'BUSY' };
      document = opened.document;
      if (opened.outcome !== 'CREATED') {
        const again = this.alreadyDone([document], document, reissue);
        if (again) return again;
        // Outra execucao abriu e ja enviou a nota agora: a consulta e da
        // proxima vez, nunca um reenvio as cegas.
        if (document.status === 'PROCESSING') return { outcome: 'BUSY' };
      }
    }

    const status = document.status as FiscalDocumentStatus;
    if (
      status !== 'PENDING' &&
      status !== 'PROCESSING' &&
      !(reissue && status === 'REJECTED')
    ) {
      return { outcome: 'ALREADY_DONE', documentId: document.id, status };
    }
    const { credential, environment } = context;

    // Recusa do montador: a nota que nunca saiu (ou que a Focus nao tem) e
    // rejeitada aqui mesmo, sem ir ao provedor.
    if (probe instanceof NfceBuildError) {
      return this.rejectLocally(
        scope,
        document,
        explainBuildError(probe),
        actorId,
        [status],
      );
    }

    const claim = await this.claimAttempt(scope, document, {
      actorId,
      now: clock(),
      reissue,
      trigger: options.trigger,
      clock,
      expectedFactsHash: fiscalCommercialFactsHash(facts),
      previousRevision,
      profile,
      reconciled:
        reconciliation?.kind === 'ABSENT' ||
        reconciliation?.kind === 'RETRYABLE_REJECTION',
    });
    if (claim.kind === 'BUSY') return { outcome: 'BUSY' };
    if (claim.kind === 'BLOCKED') {
      if (claim.error instanceof FiscalSnapshotError)
        return this.holdSnapshot(scope, document, claim.error);
      return this.rejectLocally(
        scope,
        document,
        explainBuildError(claim.error),
        actorId,
        [status],
      );
    }
    if (claim.kind === 'EXHAUSTED') {
      this.logger.warn(
        `Nota fiscal sem tentativas na conta (${FISCAL_ATTEMPTS_EXHAUSTED}).`,
      );
      if (status === 'REJECTED') {
        // "Emitir de novo" numa conta sem tentativas: nada muda, a tela
        // manda falar com o suporte (a rejeitada segue explicada como era).
        return { outcome: 'EXHAUSTED', documentId: document.id };
      }
      // A Focus acabou de dizer que nao tem a nota (ou a recusou): rejeitar
      // aqui e verdade, nenhuma autorizada fica marcada como rejeitada.
      return this.rejectLocally(
        scope,
        document,
        explainAttemptsExhausted(),
        actorId,
        ['PENDING', 'PROCESSING'],
      );
    }

    // A montagem DE VERDADE, com o `ref` da nota e a hora do envio (a Focus
    // aceita `data_emissao` so ate 5 min do agora).
    let snapshot: FocusNfceSnapshot;
    try {
      assertFiscalDispatchFresh(claim.startedAt, clock());
      assertFiscalCalculationCurrent(claim.calculation, {
        now: clock(),
        companyRef: profile.issuerCompanyRef,
        cnpj: profile.cnpj,
        state: profile.state,
        taxRegime: profile.taxRegime,
        environment,
        factsHash: claim.calculation.factsHash,
      });
      snapshot = await this.issuer.issueNfce(
        credential,
        environment,
        document.providerRef,
        claim.body,
      );
    } catch (error) {
      return this.applyError(scope, document.id, claim, error, context);
    }
    return this.applySnapshot(scope, document.id, claim, snapshot, context);
  }

  private latestCalculation(
    scope: FiscalScope,
    documentId: string,
    db: PrismaService | Prisma.TransactionClient = this.prisma,
  ) {
    return db.fiscalCalculationRevision.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, documentId },
      orderBy: { sequence: 'desc' },
    });
  }

  private async holdSnapshot(
    scope: FiscalScope,
    document: Pick<FiscalDocument, 'id'>,
    error: FiscalSnapshotError,
    statuses: FiscalDocumentStatus[] = ['PENDING', 'PROCESSING', 'REJECTED'],
  ): Promise<FiscalIssueResult> {
    await this.prisma.fiscalDocument.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: document.id,
        status: { in: statuses },
      },
      data: {
        statusCode: error.code,
        statusMessage: fiscalSnapshotReviewMessage(error.code),
        updatedAt: new Date(),
      },
    });
    return {
      outcome: 'REVIEW_REQUIRED',
      documentId: document.id,
      code: error.code,
    };
  }

  private alreadyDone(
    history: FiscalDocument[],
    open: FiscalDocument | null,
    reissue: boolean,
  ): FiscalIssueResult | null {
    if (open) {
      const status = open.status as FiscalDocumentStatus;
      if (
        status === 'AUTHORIZED' ||
        status === 'CONTINGENCY' ||
        (status === 'REJECTED' && !reissue)
      ) {
        return { outcome: 'ALREADY_DONE', documentId: open.id, status };
      }
      return null;
    }
    // A conta ja teve nota (denegada, cancelada ou descartada): nota nova so
    // por decisao de alguem ("Emitir de novo"), nunca sozinha.
    if (history.length > 0 && !reissue) {
      const latest = history[0];
      return {
        outcome: 'ALREADY_DONE',
        documentId: latest.id,
        status: latest.status as FiscalDocumentStatus,
      };
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // A consulta da nota que ja saiu.
  // -------------------------------------------------------------------------

  /**
   * A NOTA ENVIADA SEM DESFECHO, consultada pelo `ref` (GET, sem tentativa:
   * ler nao envia nada e pode repetir). Devolve o desfecho quando a Focus
   * conhece a nota, ou um resultado discriminado quando pode haver reenvio: a Focus
   * nunca a recebeu (404), ou a SEFAZ a recusou por um motivo que o reenvio
   * do mesmo `ref` resolve (fora do ar, hora vencida).
   *
   * Uma SENDING viva de outra execucao e respeitada (BUSY); a que passou de
   * 2 min morreu no meio e e encerrada como `STALE_SENDING`.
   */
  private async consult(
    scope: FiscalScope,
    document: FiscalDocument,
    context: SnapshotContext,
  ): Promise<ConsultResult> {
    const sending = await this.prisma.fiscalDocumentAttempt.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        billId: document.billId,
        status: 'SENDING',
      },
    });
    if (sending) {
      if (!(await this.closeStaleSending(scope, sending, context.clock()))) {
        return { kind: 'RESOLVED', result: { outcome: 'BUSY' } };
      }
    }
    let snapshot: FocusNfceSnapshot;
    try {
      snapshot = await this.issuer.getNfce(
        context.credential,
        context.environment,
        document.providerRef,
      );
    } catch (error) {
      if (error instanceof FocusNfeError && error.kind === 'NOT_FOUND') {
        return { kind: 'ABSENT' };
      }
      if (!(error instanceof FocusNfeError)) this.logFailure('consult', error);
      await this.touch(scope, document.id);
      return {
        kind: 'RESOLVED',
        result: {
          outcome: 'PENDING_RETRY',
          documentId: document.id,
          code:
            error instanceof FocusNfeError
              ? `FOCUS_NFE_${error.kind}`
              : 'INTERNAL_ERROR',
        },
      };
    }
    if (snapshot.status === 'REJECTED') {
      const rejection = explainSefazRefusal({
        sefazStatus: snapshot.sefazStatus,
        fields: snapshot.rejectionFields,
      });
      if (rejection.retry === 'AUTOMATIC')
        return { kind: 'RETRYABLE_REJECTION', code: snapshot.sefazStatus };
    }
    return {
      kind: 'RESOLVED',
      result: await this.applySnapshot(
        scope,
        document.id,
        null,
        snapshot,
        context,
      ),
    };
  }

  /**
   * Encerra a SENDING velha (CAS) e diz se a conta ficou livre. A que ainda
   * esta no prazo e de outra execucao viva: `false`.
   */
  private async closeStaleSending(
    scope: FiscalScope,
    live: FiscalDocumentAttempt,
    now: Date,
  ): Promise<boolean> {
    const startedAt = live.startedAt?.getTime() ?? 0;
    if (now.getTime() - startedAt < FISCAL_STALE_SENDING_MS) return false;
    await this.prisma.fiscalDocumentAttempt.updateMany({
      where: {
        id: live.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: 'SENDING',
      },
      data: {
        status: 'FAILED',
        finishedAt: latest(now, live.startedAt),
        outcomeCode: 'STALE_SENDING',
      },
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // A tentativa.
  // -------------------------------------------------------------------------

  /**
   * A TENTATIVA QUE FALA COM A FOCUS. A viva da conta e reaproveitada (a
   * PENDING de quem morreu antes do envio, ou a devolvida por um pedido que
   * nem saiu); a SENDING velha demais e encerrada como `STALE_SENDING`; sem
   * viva, abre a proxima da sequencia. So quem vence o CAS PENDING -> SENDING
   * segue, e na MESMA transacao a nota passa a PROCESSING com o evento
   * `SUBMITTED`.
   */
  private async claimAttempt(
    scope: FiscalScope,
    document: FiscalDocument,
    input: {
      actorId: string | null;
      now: Date;
      reissue: boolean;
      trigger: FiscalIssueTrigger;
      clock: Clock;
      expectedFactsHash: string;
      previousRevision: FiscalCalculationRevision | null;
      profile: BranchFiscalProfile;
      reconciled: boolean;
    },
  ): Promise<Claim> {
    const { now } = input;
    for (let round = 0; round < 3; round += 1) {
      const live = await this.prisma.fiscalDocumentAttempt.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          billId: document.billId,
          status: { in: ['PENDING', 'SENDING'] },
        },
      });
      let attempt: FiscalDocumentAttempt;
      if (live) {
        if (live.documentId !== document.id || live.kind !== 'ISSUE') {
          return { kind: 'BUSY' };
        }
        if (live.status === 'SENDING') {
          if (!(await this.closeStaleSending(scope, live, now))) {
            return { kind: 'BUSY' };
          }
          continue;
        }
        attempt = live;
      } else {
        const last = await this.prisma.fiscalDocumentAttempt.aggregate({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            billId: document.billId,
            kind: 'ISSUE',
          },
          _max: { sequence: true },
        });
        const opened = await this.documents.openAttempt(scope, {
          documentId: document.id,
          kind: 'ISSUE',
          sequence: (last._max.sequence ?? 0) + 1,
          requestedBy: input.actorId,
        });
        if (opened.outcome === 'EXHAUSTED') return { kind: 'EXHAUSTED' };
        if (opened.outcome !== 'OPENED' && opened.outcome !== 'REPLAYED') {
          if (opened.outcome === 'BUSY' || opened.outcome === 'RETRY') continue;
          return { kind: 'BUSY' };
        }
        attempt = opened.attempt;
        if (attempt.status !== 'PENDING') continue;
      }

      const allowed: FiscalDocumentStatus[] = input.reissue
        ? ['PENDING', 'PROCESSING', 'REJECTED']
        : ['PENDING', 'PROCESSING'];
      try {
        const claimed = await this.prisma.$transaction(
          async (tx) => {
            // Use the existing financial aggregate order. No lock spans HTTP.
            if (
              !(await lockBillForUpdate(
                tx,
                scope.tenantId,
                scope.branchId,
                document.billId,
              ))
            )
              throw new ClaimLost();
            const bill = await tx.bill.findFirst({
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                id: document.billId,
              },
              select: { orderId: true, session: { select: { tableId: true } } },
            });
            if (!bill) throw new ClaimLost();
            if (bill.session)
              await lockRestaurantTableForUpdate(
                tx,
                scope.tenantId,
                scope.branchId,
                bill.session.tableId,
              );
            const items = await tx.billItem.findMany({
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                billId: document.billId,
              },
              select: { orderItem: { select: { orderId: true } } },
            });
            const orderIds = [
              ...new Set([
                ...(bill.orderId ? [bill.orderId] : []),
                ...items.flatMap((item) =>
                  item.orderItem ? [item.orderItem.orderId] : [],
                ),
              ]),
            ].sort();
            if (orderIds.length)
              await tx.$queryRaw(Prisma.sql`
                SELECT "id" FROM "Order"
                WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
                  AND "id" IN (${Prisma.join(orderIds)})
                ORDER BY "id" FOR UPDATE
              `);
            if (bill.orderId)
              await tx.$queryRaw`
            SELECT "id" FROM "DeliveryOrder"
            WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
              AND "orderId" = ${bill.orderId}
            FOR UPDATE
          `;
            await lockFiscalConfiguration(tx, scope);
            // A MESMA ORDEM DE TRAVA do descarte: a nota primeiro, a tentativa
            // depois. Na ordem inversa, o descarte (que trava a nota e espera a
            // tentativa) e o envio (que travou a tentativa e espera a nota) se
            // travariam um ao outro (40P01).
            await tx.$queryRaw`
            SELECT "id" FROM "FiscalDocument"
            WHERE "id" = ${document.id}
              AND "tenantId" = ${scope.tenantId}
              AND "branchId" = ${scope.branchId}
            FOR UPDATE
          `;
            const current = await tx.fiscalDocument.findFirst({
              where: {
                id: document.id,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
              },
            });
            const from = current?.status as FiscalDocumentStatus | undefined;
            if (
              !current ||
              !from ||
              !allowed.includes(from) ||
              current.recipientTaxId !== document.recipientTaxId ||
              current.sefazEnvironment !== document.sefazEnvironment
            )
              throw new ClaimLost();
            if (from === 'PROCESSING' && !input.reconciled)
              throw new ClaimLost();
            if (
              isFiscalSnapshotReviewCode(current.statusCode) &&
              (!input.reissue ||
                !isFiscalSnapshotRecalculable(current.statusCode))
            )
              throw new FiscalSnapshotError(current.statusCode);
            const liveProfile = await tx.branchFiscalProfile.findUnique({
              where: {
                tenantId_branchId: {
                  tenantId: scope.tenantId,
                  branchId: scope.branchId,
                },
              },
            });
            if (!liveProfile?.issuanceEnabledAt) throw new ClaimLost();
            if (
              liveProfile.issuerCompanyRef !== input.profile.issuerCompanyRef ||
              liveProfile.cnpj !== input.profile.cnpj ||
              liveProfile.state !== input.profile.state ||
              liveProfile.taxRegime !== input.profile.taxRegime ||
              liveProfile.sefazEnvironment !== input.profile.sefazEnvironment ||
              liveProfile.sefazEnvironment !== current.sefazEnvironment
            )
              throw new FiscalSnapshotError('FISCAL_SNAPSHOT_ISSUER_CHANGED');
            const facts = await loadFiscalBillFacts(tx, scope, document.billId);
            if (!facts) throw new ClaimLost();
            const factsHash = fiscalCommercialFactsHash(facts);
            if (factsHash !== input.expectedFactsHash)
              throw new FiscalSnapshotError('FISCAL_SNAPSHOT_SALE_CHANGED');
            const previous = await this.latestCalculation(
              scope,
              document.id,
              tx,
            );
            if ((previous?.id ?? null) !== (input.previousRevision?.id ?? null))
              throw new ClaimLost();
            const startedAt = input.clock();
            let calculation: FiscalCalculationContent;
            let revision: FiscalCalculationRevision;
            if (previous && !input.reissue) {
              calculation = readFiscalCalculation(
                previous.content,
                previous.contentHash,
                previous.profileRevisionId,
              );
              assertFiscalCalculationCurrent(calculation, {
                now: startedAt,
                companyRef: liveProfile.issuerCompanyRef,
                cnpj: liveProfile.cnpj,
                state: liveProfile.state,
                taxRegime: liveProfile.taxRegime,
                environment: current.sefazEnvironment,
                factsHash,
              });
              const eligibility = decideFiscalSale(
                facts,
                calculation.sale.emitter,
                current.recipientTaxId ??
                  facts.ticket?.fiscalRecipientTaxId ??
                  null,
              );
              if (eligibility.kind !== 'DUE')
                throw new FiscalSnapshotError('FISCAL_SNAPSHOT_SALE_CHANGED');
              revision = previous;
            } else {
              if (!previous) {
                const submitted = await tx.fiscalDocumentEvent.findFirst({
                  where: {
                    tenantId: scope.tenantId,
                    branchId: scope.branchId,
                    documentId: document.id,
                    type: 'SUBMITTED',
                  },
                  select: { id: true },
                });
                const historicallySent =
                  await tx.fiscalDocumentAttempt.findFirst({
                    where: {
                      tenantId: scope.tenantId,
                      branchId: scope.branchId,
                      documentId: document.id,
                      kind: 'ISSUE',
                      OR: [
                        { startedAt: { not: null } },
                        { httpStatus: { not: null } },
                        { status: 'SUCCEEDED' },
                        {
                          status: 'FAILED',
                          OR: [
                            { outcomeCode: null },
                            { outcomeCode: { not: FISCAL_ATTEMPT_NOT_SENT } },
                          ],
                        },
                      ],
                    },
                    select: { id: true },
                  });
                if (from === 'PROCESSING' || submitted || historicallySent)
                  throw new FiscalSnapshotError(
                    'FISCAL_SNAPSHOT_LEGACY_REVIEW',
                  );
              }
              if (previous) {
                const original = readFiscalCalculation(
                  previous.content,
                  previous.contentHash,
                  previous.profileRevisionId,
                );
                // Reissue may revise the sale, never the original issuer or
                // calculation context. Current sale facts were checked above.
                assertFiscalCalculationCurrent(original, {
                  now: startedAt,
                  companyRef: liveProfile.issuerCompanyRef,
                  cnpj: liveProfile.cnpj,
                  state: liveProfile.state,
                  taxRegime: liveProfile.taxRegime,
                  environment: current.sefazEnvironment,
                  factsHash: original.factsHash,
                });
              }
              if (
                fiscalTaxRulesValidity({
                  date: startedAt,
                  state: liveProfile.state,
                  taxRegime: liveProfile.taxRegime,
                }).status === 'BLOCKED'
              )
                throw new FiscalSnapshotError('FISCAL_SNAPSHOT_PERIOD_CHANGED');
              const asOfDay = fiscalTaxRuleDay({
                date: startedAt,
                state: liveProfile.state,
              });
              if (
                !asOfDay ||
                !liveProfile.state ||
                !liveProfile.taxRegime ||
                !liveProfile.issuerCompanyRef
              )
                throw new FiscalSnapshotError('FISCAL_SNAPSHOT_INVALID');
              const configuration = await resolveFiscalConfiguration(
                tx,
                scope,
                {
                  asOfDay,
                  state: liveProfile.state,
                  taxRegime: liveProfile.taxRegime,
                  operation: 'NFC_E_RETAIL',
                },
                {
                  productIds: facts.items.flatMap((item) =>
                    item.productId ? [item.productId] : [],
                  ),
                },
                startedAt,
              );
              const selected = decideFiscalSale(
                { ...facts, catalog: configuration.catalog },
                emitterOf({
                  ...liveProfile,
                  ...configuration.profile,
                }),
                current.recipientTaxId ??
                  facts.ticket?.fiscalRecipientTaxId ??
                  null,
              );
              if (selected.kind !== 'DUE')
                throw new FiscalSnapshotError('FISCAL_SNAPSHOT_SALE_CHANGED');
              const built = buildNfceBody({
                ...selected.sale,
                ref: document.providerRef,
                issuedAt: startedAt,
              });
              const frozen = createFiscalCalculation({
                sale: selected.sale,
                built,
                companyRef: liveProfile.issuerCompanyRef,
                configuration: {
                  profileRevisionId: configuration.profileRevisionId,
                  categoryRevisionIds: configuration.categoryRevisionIds,
                  productRevisionIds: configuration.productRevisionIds,
                  configurationHash: configuration.configurationHash,
                },
                factsHash,
                now: startedAt,
              });
              calculation = frozen.content;
              revision = await tx.fiscalCalculationRevision.create({
                data: {
                  tenantId: scope.tenantId,
                  branchId: scope.branchId,
                  documentId: document.id,
                  sequence: (previous?.sequence ?? 0) + 1,
                  profileRevisionId: configuration.profileRevisionId,
                  content: JSON.parse(
                    canonicalFiscalJson(frozen.content),
                  ) as Prisma.InputJsonObject,
                  contentHash: frozen.contentHash,
                  actorId: input.actorId,
                  createdAt: startedAt,
                },
              });
            }
            const dispatch = materializeFiscalDispatch(calculation, startedAt);
            const won = await tx.fiscalDocumentAttempt.updateMany({
              where: {
                id: attempt.id,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                status: 'PENDING',
              },
              // A devolvida pela recusa da conta da filial (holdForSetup) volta
              // a PENDING com o codigo e o HTTP da recusa: o envio novo comeca
              // limpo, para um desfecho sem envio fechar com NOT_SENT.
              data: {
                status: 'SENDING',
                startedAt,
                outcomeCode: null,
                httpStatus: null,
              },
            });
            if (won.count !== 1) throw new ClaimLost();
            // O destinatario que a montagem leu: o "CPF na nota" gravado entre a
            // leitura e aqui perde o CAS (BUSY), em vez de ser apagado pelo
            // envio. A proxima vez monta com ele.
            const moved = await tx.fiscalDocument.updateMany({
              where: {
                id: document.id,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                status: from,
                recipientTaxId: document.recipientTaxId,
                sefazEnvironment: document.sefazEnvironment,
              },
              data: {
                status: 'PROCESSING',
                // O motivo da ida anterior (recusa, conta da filial no
                // provedor) nao vale para esta: o desfecho dela escreve o seu.
                statusCode: null,
                statusMessage: null,
                totalCents: calculation.totalCents,
                presenceIndicator: calculation.presenceIndicator,
                recipientTaxId: calculation.recipientTaxId,
              },
            });
            if (moved.count !== 1) throw new ClaimLost();
            const receipt = await tx.fiscalEmissionDispatch.create({
              data: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                documentId: document.id,
                attemptId: attempt.id,
                revisionId: revision.id,
                requestedAt: startedAt,
                requestBody: dispatch.requestBody,
                payloadHash: dispatch.payloadHash,
              },
            });
            await this.documents.appendEvent(
              scope,
              {
                documentId: document.id,
                attemptId: attempt.id,
                type: 'SUBMITTED',
                fromStatus: from,
                toStatus: 'PROCESSING',
                actorId: input.actorId,
                detail: {
                  sequence: attempt.sequence,
                  trigger: input.trigger,
                  revisionId: revision.id,
                  revisionHash: revision.contentHash,
                  dispatchId: receipt.id,
                  payloadHash: dispatch.payloadHash,
                },
              },
              tx,
            );
            return { startedAt, calculation, body: dispatch.body };
          },
          { timeout: 15_000 },
        );
        return { kind: 'CLAIMED', attempt, ...claimed };
      } catch (error) {
        if (error instanceof ClaimLost) return { kind: 'BUSY' };
        if (error instanceof ConflictException) {
          const response = error.getResponse();
          if (
            typeof response === 'object' &&
            response !== null &&
            'code' in response &&
            [
              'FISCAL_CONFIGURATION_UNAVAILABLE',
              'FISCAL_CONFIGURATION_CONTEXT_INVALID',
              'FISCAL_CONFIGURATION_INTEGRITY_INVALID',
            ].includes(String(response.code))
          )
            return {
              kind: 'BLOCKED',
              error: new FiscalSnapshotError(
                'FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE',
              ),
            };
        }
        if (
          error instanceof FiscalSnapshotError ||
          error instanceof NfceBuildError
        )
          return { kind: 'BLOCKED', error };
        throw error;
      }
    }
    return { kind: 'BUSY' };
  }

  /** Encerra a tentativa SENDING (CAS; quem a encerrou antes vence). */
  private finishAttempt(
    tx: Prisma.TransactionClient | PrismaService,
    scope: FiscalScope,
    claim: Claimed,
    input: {
      status: 'SUCCEEDED' | 'FAILED';
      outcomeCode: string;
      httpStatus?: number | null;
      now: Date;
    },
  ) {
    return tx.fiscalDocumentAttempt.updateMany({
      where: {
        id: claim.attempt.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: 'SENDING',
        startedAt: claim.startedAt,
      },
      data: {
        status: input.status,
        finishedAt: latest(input.now, claim.startedAt),
        outcomeCode: input.outcomeCode.slice(0, 64),
        httpStatus:
          typeof input.httpStatus === 'number' &&
          input.httpStatus >= 100 &&
          input.httpStatus <= 599
            ? input.httpStatus
            : null,
      },
    });
  }

  /**
   * A tentativa PENDING que sobrou de um pedido que nem saiu, quando a nota
   * chega a um desfecho sem ela (consulta, recusa local): encerrada, para a
   * conta nao ficar com uma tentativa viva para sempre (uma viva por conta
   * seguraria o cancelamento do F4). A devolvida por uma recusa da conta da
   * filial no provedor (401, certificado) guarda o codigo dessa recusa; a
   * que nem saiu ganha `NOT_SENT`.
   */
  private async closeIdleAttempts(
    tx: Prisma.TransactionClient | PrismaService,
    scope: FiscalScope,
    documentId: string,
    now: Date,
  ) {
    // tenantId e branchId literais em cada where (sem espalhamento): o
    // check-tenant-query-scoping so enxerga o escopo escrito na propria query.
    await tx.fiscalDocumentAttempt.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        documentId,
        status: 'PENDING',
        outcomeCode: { not: null },
      },
      data: { status: 'FAILED', finishedAt: now },
    });
    await tx.fiscalDocumentAttempt.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        documentId,
        status: 'PENDING',
        outcomeCode: null,
      },
      data: {
        status: 'FAILED',
        finishedAt: now,
        outcomeCode: FISCAL_ATTEMPT_NOT_SENT,
      },
    });
  }

  /**
   * A nota no meio foi olhada agora: o `updatedAt` e o relogio do respiro
   * (`fiscalResumeDue`) e a ordem da fila da passada. So a enviada (ou a
   * criada, quando pedida); nada mais muda.
   */
  private touch(
    scope: FiscalScope,
    documentId: string,
    statuses: FiscalDocumentStatus[] = ['PROCESSING'],
  ) {
    return this.prisma.fiscalDocument.updateMany({
      where: {
        id: documentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: { in: statuses },
      },
      data: { updatedAt: new Date() },
    });
  }

  /**
   * A NOTA ABERTA CUJA VENDA NAO E DEVIDA (a enviada ja foi consultada e a
   * Focus nao a tem). Sem nota aberta, nada e escrito (`SKIPPED`). A venda que
   * ainda pode ficar devida ESPERA, com o respiro tocado (`WAITING`): a nota
   * vai para o fim da fila da passada e nunca segura as outras. A que nao
   * deve mais sair e DESCARTADA.
   */
  private async settleUndue(
    scope: FiscalScope,
    open: FiscalDocument | null,
    undue: Undue,
    actorId: string | null,
    now: Date,
  ): Promise<FiscalIssueResult> {
    const status = open?.status as FiscalDocumentStatus | undefined;
    if (!open || (status !== 'PENDING' && status !== 'PROCESSING')) {
      return { outcome: 'SKIPPED', reason: undue.reason };
    }
    if (undue.withdrawn) {
      return this.discard(scope, open, undue, actorId);
    }
    // A espera tem fim: a venda que nao ficou devida em 7 dias (conta que
    // nunca fechou, entrega cancelada com a conta aberta) e descartada, e o
    // CPF dado nao fica guardado numa nota que nunca sai.
    if (now.getTime() - open.createdAt.getTime() >= FISCAL_OPEN_ABANDONED_MS) {
      return this.discard(
        scope,
        open,
        { reason: undue.reason, withdrawn: 'ABANDONED' },
        actorId,
      );
    }
    await this.touch(scope, open.id, ['PENDING', 'PROCESSING']);
    return { outcome: 'WAITING', documentId: open.id, reason: undue.reason };
  }

  /**
   * O DESCARTE da nota aberta que nao deve mais sair e que nunca existiu na
   * SEFAZ (a criada nunca saiu; a enviada foi consultada e a Focus nao a tem,
   * ou a SEFAZ a recusou). O F2 so deixa a rejeitada virar descartada, entao
   * sao dois passos na mesma transacao, os dois no diario: REJECTED com o
   * codigo da venda, e DISCARDED com o motivo e o ator (nulo = o sistema).
   *
   * A linha da nota fica travada (FOR UPDATE) antes de olhar a tentativa: uma
   * execucao que enviou a nota agora (SENDING viva) vence, e quem tenta enviar
   * depois perde o CAS na situacao.
   */
  private async discard(
    scope: FiscalScope,
    document: FiscalDocument,
    undue: Undue,
    actorId: string | null,
  ): Promise<FiscalIssueResult> {
    const withdrawn = undue.withdrawn as FiscalWithdrawnSale;
    const rejection = explainWithdrawnSale(withdrawn);
    const changed = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "FiscalDocument"
        WHERE "id" = ${document.id}
          AND "tenantId" = ${scope.tenantId}
          AND "branchId" = ${scope.branchId}
        FOR UPDATE
      `;
      const current = await tx.fiscalDocument.findFirst({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { status: true },
      });
      const from = current?.status as FiscalDocumentStatus | undefined;
      if (from !== 'PENDING' && from !== 'PROCESSING') return false;
      const sending = await tx.fiscalDocumentAttempt.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          documentId: document.id,
          status: 'SENDING',
        },
        select: { id: true },
      });
      if (sending) return false;
      const rejected = await tx.fiscalDocument.updateMany({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: from,
        },
        data: {
          status: 'REJECTED',
          statusCode: rejection.code,
          statusMessage: rejection.message,
        },
      });
      if (rejected.count !== 1) return false;
      await this.closeIdleAttempts(tx, scope, document.id, new Date());
      await this.documents.appendEvent(
        scope,
        {
          documentId: document.id,
          type: 'REJECTED',
          fromStatus: from,
          toStatus: 'REJECTED',
          actorId,
          detail: rejectionDetail(rejection),
        },
        tx,
      );
      await tx.fiscalDocument.updateMany({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'REJECTED',
        },
        data: { status: 'DISCARDED' },
      });
      await this.documents.appendEvent(
        scope,
        {
          documentId: document.id,
          type: 'DISCARDED',
          fromStatus: 'REJECTED',
          toStatus: 'DISCARDED',
          actorId,
          detail: { reason: withdrawn, code: rejection.code },
        },
        tx,
      );
      return true;
    });
    if (!changed) return { outcome: 'BUSY' };
    return {
      outcome: 'DISCARDED',
      documentId: document.id,
      reason: undue.reason,
    };
  }

  // -------------------------------------------------------------------------
  // O desfecho.
  // -------------------------------------------------------------------------

  /**
   * O RETRATO DA FOCUS vira a situacao da nota. `claim` e a tentativa do
   * envio; nulo quando o retrato veio da consulta.
   */
  private async applySnapshot(
    scope: FiscalScope,
    documentId: string,
    claim: Claimed | null,
    snapshot: FocusNfceSnapshot,
    context: SnapshotContext,
  ): Promise<FiscalIssueResult> {
    const now = context.clock();
    // So a nota ainda ENVIADA recebe o desfecho (CAS na situacao).
    const processing = { id: documentId, status: 'PROCESSING' };
    const sefazCode = snapshot.sefazStatus
      ? `SEFAZ_${snapshot.sefazStatus}`
      : null;
    const finish = async (
      tx: Prisma.TransactionClient | PrismaService,
      status: 'SUCCEEDED' | 'FAILED',
      outcomeCode: string,
      terminal: boolean,
    ) => {
      if (terminal) {
        // Match dispatch/claim order even when completing a specific attempt.
        await tx.$queryRaw`
          SELECT "id" FROM "FiscalDocument"
          WHERE "id" = ${documentId}
            AND "tenantId" = ${scope.tenantId}
            AND "branchId" = ${scope.branchId}
          FOR UPDATE
        `;
      }
      if (claim) {
        await this.finishAttempt(tx, scope, claim, {
          status,
          outcomeCode,
          now,
        });
      } else if (terminal) {
        // A MESMA ORDEM DE TRAVA do envio e do descarte: a nota primeiro, a
        // tentativa depois (o desfecho terminal roda sempre numa transacao).
        await this.closeIdleAttempts(tx, scope, documentId, now);
      }
    };
    const pending = async (code: string): Promise<FiscalIssueResult> => {
      await finish(this.prisma, 'FAILED', code, false);
      await this.touch(scope, documentId);
      return { outcome: 'PENDING_RETRY', documentId, code };
    };

    if (snapshot.status === 'AUTHORIZED' || snapshot.status === 'CONTINGENCY') {
      const key = keyFacts(snapshot.accessKey);
      const protocol =
        snapshot.protocol && PROTOCOL.test(snapshot.protocol)
          ? snapshot.protocol
          : null;
      const authorized = snapshot.status === 'AUTHORIZED';
      if (!key || (authorized && !protocol)) {
        // Autorizada sem chave ou sem protocolo legivel: a CHECK recusaria, e
        // inventar seria pior. A nota segue enviada; a consulta completa.
        return pending('AUTHORIZED_INCOMPLETE');
      }
      // A HORA DA AUTORIZACAO: a resposta da Focus nao a traz. O piso e o
      // comeco do envio que autorizou (nunca depois da autorizacao real),
      // entao o prazo de cancelamento nunca fica maior que o da SEFAZ; o XML
      // corrige com o protocolo (`storeXml`).
      const authorizedAt = authorized
        ? (claim?.startedAt ??
          (await this.authorizationFloor(scope, documentId, now)))
        : null;
      await this.prisma.$transaction(async (tx) => {
        await finish(
          tx,
          'SUCCEEDED',
          authorized ? 'AUTHORIZED' : 'CONTINGENCY',
          true,
        );
        const moved = await tx.fiscalDocument.updateMany({
          where: {
            ...processing,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
          },
          data: {
            status: snapshot.status,
            accessKey: key.accessKey,
            series: key.series,
            number: key.number,
            ...(authorized && authorizedAt
              ? {
                  authorizationProtocol: protocol,
                  authorizedAt,
                  cancellableUntil: cancellationDeadline(authorizedAt),
                }
              : {}),
            statusCode: sefazCode,
            statusMessage: snapshot.sefazMessage,
            danfeUrl: httpsOnly(snapshot.danfeUrl),
            qrCodeUrl: snapshot.qrCodeUrl,
          },
        });
        if (moved.count === 1) {
          await this.documents.appendEvent(
            scope,
            {
              documentId,
              attemptId: claim?.attempt.id ?? null,
              type: authorized ? 'AUTHORIZED' : 'CONTINGENCY_ISSUED',
              fromStatus: 'PROCESSING',
              toStatus: snapshot.status,
              actorId: context.actorId,
              detail: {
                ...(snapshot.sefazStatus
                  ? { sefazStatus: snapshot.sefazStatus }
                  : {}),
                series: key.series,
                number: key.number,
                source: claim ? 'ISSUE' : 'CONSULT',
              },
            },
            tx,
          );
        }
      });
      if (!authorized) return { outcome: 'CONTINGENCY', documentId };
      const xml = await this.storeXml(scope, documentId, key.accessKey, {
        xmlUrl: snapshot.xmlUrl,
        credential: context.credential,
        environment: context.environment,
      });
      return { outcome: 'AUTHORIZED', documentId, xml };
    }

    if (snapshot.status === 'REJECTED' || snapshot.status === 'DENIED') {
      const denied = snapshot.status === 'DENIED';
      const rejection = explainSefazRefusal({
        sefazStatus: snapshot.sefazStatus,
        fields: snapshot.rejectionFields,
        denied,
      });
      if (!denied && rejection.retry === 'AUTOMATIC') {
        // SEFAZ fora do ar, hora vencida: a nota fica ENVIADA e o MaWall
        // reenvia o mesmo `ref` sozinho, com hora nova (D4).
        return pending(rejection.code);
      }
      await this.prisma.$transaction(async (tx) => {
        await finish(tx, 'FAILED', rejection.code, true);
        const moved = await tx.fiscalDocument.updateMany({
          where: {
            ...processing,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
          },
          data: {
            status: snapshot.status,
            statusCode: rejection.code,
            statusMessage: rejection.message,
          },
        });
        if (moved.count === 1) {
          await this.documents.appendEvent(
            scope,
            {
              documentId,
              attemptId: claim?.attempt.id ?? null,
              type: denied ? 'DENIED' : 'REJECTED',
              fromStatus: 'PROCESSING',
              toStatus: snapshot.status,
              actorId: context.actorId,
              detail: rejectionDetail(rejection),
            },
            tx,
          );
        }
      });
      return { outcome: denied ? 'DENIED' : 'REJECTED', documentId, rejection };
    }

    // Em processamento (ou um retrato que nao cabe na emissao): sem desfecho.
    return pending(
      snapshot.status === 'PROCESSING' ? 'PROCESSING' : 'UNEXPECTED_STATUS',
    );
  }

  /**
   * O piso da hora da autorizacao recuperada pela consulta: o comeco da
   * ultima tentativa da nota. Depois da consulta, so a ultima tentativa pode
   * ter criado a nota (a anterior ou nunca chegou, ou foi recusada).
   */
  private async authorizationFloor(
    scope: FiscalScope,
    documentId: string,
    now: Date,
  ): Promise<Date> {
    const last = await this.prisma.fiscalDocumentAttempt.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        documentId,
        kind: 'ISSUE',
      },
      orderBy: [{ sequence: 'desc' }],
      select: { startedAt: true, createdAt: true },
    });
    const floor = last?.startedAt ?? last?.createdAt ?? now;
    return floor.getTime() > now.getTime() ? now : floor;
  }

  private async applyError(
    scope: FiscalScope,
    documentId: string,
    claim: Claimed,
    error: unknown,
    context: SnapshotContext,
  ): Promise<FiscalIssueResult> {
    const now = context.clock();
    if (error instanceof FiscalSnapshotError) {
      // These guards execute before the HTTP call. Reuse the attempt, while
      // preserving the immutable dispatch that was prepared but never sent.
      const released = await this.prisma.fiscalDocumentAttempt.updateMany({
        where: {
          id: claim.attempt.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'SENDING',
          startedAt: claim.startedAt,
        },
        data: {
          status: 'PENDING',
          startedAt: null,
          finishedAt: null,
          outcomeCode: error.code,
          httpStatus: null,
        },
      });
      if (released.count !== 1) return { outcome: 'BUSY' };
      if (error.code === 'FISCAL_DISPATCH_EXPIRED')
        return { outcome: 'PENDING_RETRY', documentId, code: error.code };
      return this.holdSnapshot(scope, { id: documentId }, error);
    }
    if (!(error instanceof FocusNfeError)) {
      // Defeito nosso (o montador mudou de ideia entre a prova e o envio, ou
      // algo inesperado): a nota segue como estava, a tentativa diz por que.
      const code =
        error instanceof NfceBuildError ? error.code : 'INTERNAL_ERROR';
      await this.finishAttempt(this.prisma, scope, claim, {
        status: 'FAILED',
        outcomeCode: code,
        now,
      });
      this.logFailure('issue', error);
      return { outcome: 'PENDING_RETRY', documentId, code };
    }
    const code = `FOCUS_NFE_${error.kind}`;
    if (error.retryable && requestNeverDispatched(error)) {
      // O pedido NEM SAIU (disjuntor aberto, prazo vencido antes do fio): a
      // tentativa volta a PENDING e serve a proxima vez, sem gastar a
      // sequencia da conta (o teto e 100 por conta).
      const released = await this.prisma.fiscalDocumentAttempt.updateMany({
        where: {
          id: claim.attempt.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'SENDING',
          startedAt: claim.startedAt,
        },
        data: { status: 'PENDING', startedAt: null },
      });
      if (released.count !== 1) return { outcome: 'BUSY' };
      return { outcome: 'PENDING_RETRY', documentId, code };
    }
    const rejection = explainFocusError(error);
    if (FOCUS_SETUP_FAILURES.has(error.kind)) {
      return this.holdForSetup(scope, documentId, claim, error, rejection);
    }
    await this.finishAttempt(this.prisma, scope, claim, {
      status: 'FAILED',
      outcomeCode: code,
      httpStatus: error.httpStatus ?? null,
      now,
    });
    if (error.retryable) {
      return { outcome: 'PENDING_RETRY', documentId, code: rejection.code };
    }
    const document = await this.documents.findById(scope, documentId);
    if (!document) return { outcome: 'BUSY' };
    return this.rejectLocally(scope, document, rejection, context.actorId, [
      'PROCESSING',
    ]);
  }

  /**
   * A RECUSA DA CONTA DA FILIAL NO PROVEDOR (token recusado ou revogado,
   * CNPJ fora do token, empresa nao configurada, certificado A1 vencido): a
   * falha e da configuracao, nao da venda, como o token que falta. A Focus
   * provou que nada existe la (`retryable = false`), entao:
   *  - a tentativa VOLTA a PENDING (sem gastar a sequencia da conta, o teto
   *    e 100), guardando o codigo e o status HTTP da recusa;
   *  - a nota fica ENVIADA, com o codigo e a frase (a tela diz o que
   *    consertar), e o respiro tocado: a passada a consulta de novo com o
   *    respiro que cresce (ate 1 h) e, quando a Focus disser que nao a tem,
   *    reenvia o MESMO `ref` na mesma tentativa.
   * Nada fica rejeitado: consertado o token ou o certificado, a nota sai
   * sozinha.
   */
  private async holdForSetup(
    scope: FiscalScope,
    documentId: string,
    claim: Claimed,
    error: FocusNfeError,
    rejection: FiscalRejection,
  ): Promise<FiscalIssueResult> {
    const httpStatus =
      typeof error.httpStatus === 'number' &&
      error.httpStatus >= 100 &&
      error.httpStatus <= 599
        ? error.httpStatus
        : null;
    const held = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "FiscalDocument"
        WHERE "id" = ${documentId}
          AND "tenantId" = ${scope.tenantId}
          AND "branchId" = ${scope.branchId}
        FOR UPDATE
      `;
      const released = await tx.fiscalDocumentAttempt.updateMany({
        where: {
          id: claim.attempt.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'SENDING',
          startedAt: claim.startedAt,
        },
        data: {
          status: 'PENDING',
          startedAt: null,
          outcomeCode: rejection.code.slice(0, 64),
          httpStatus,
        },
      });
      if (released.count !== 1) return false;
      await tx.fiscalDocument.updateMany({
        where: {
          id: documentId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'PROCESSING',
        },
        data: {
          statusCode: rejection.code,
          statusMessage: rejection.message,
          updatedAt: new Date(),
        },
      });
      return true;
    });
    if (!held) return { outcome: 'BUSY' };
    this.logger.warn(
      `Nota fiscal parada pela conta da filial no provedor (${rejection.code}).`,
    );
    return { outcome: 'PENDING_RETRY', documentId, code: rejection.code };
  }

  /**
   * A RECUSA SEM SEFAZ: a nota fica REJEITADA com o codigo e a frase (CAS na
   * situacao que ela tinha), e o diario ganha `REJECTED`. A rejeitada espera
   * alguem corrigir e tocar em "Emitir de novo"; o reenvio usa o mesmo `ref`.
   */
  private async rejectLocally(
    scope: FiscalScope,
    document: Pick<FiscalDocument, 'id' | 'status'>,
    rejection: FiscalRejection,
    actorId: string | null,
    from: FiscalDocumentStatus[] = [document.status as FiscalDocumentStatus],
  ): Promise<FiscalIssueResult> {
    const allowed: FiscalDocumentStatus[] = from.filter(
      (status) =>
        status === 'PENDING' ||
        status === 'PROCESSING' ||
        status === 'REJECTED',
    );
    const changed = await this.prisma.$transaction(async (tx) => {
      const current = await tx.fiscalDocument.findFirst({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { status: true },
      });
      const status = current?.status as FiscalDocumentStatus | undefined;
      if (!status || !allowed.includes(status)) return false;
      const moved = await tx.fiscalDocument.updateMany({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status,
        },
        data: {
          status: 'REJECTED',
          statusCode: rejection.code,
          statusMessage: rejection.message,
        },
      });
      if (moved.count !== 1) return false;
      await this.closeIdleAttempts(tx, scope, document.id, new Date());
      await this.documents.appendEvent(
        scope,
        {
          documentId: document.id,
          type: 'REJECTED',
          fromStatus: status,
          toStatus: 'REJECTED',
          actorId,
          detail: rejectionDetail(rejection),
        },
        tx,
      );
      return true;
    });
    if (!changed) return { outcome: 'BUSY' };
    return { outcome: 'REJECTED', documentId: document.id, rejection };
  }

  // -------------------------------------------------------------------------
  // O XML no armazenamento privado.
  // -------------------------------------------------------------------------

  /**
   * O XML do evento e a fonte da justificativa e da hora reais. A consulta
   * pode recuperar uma resposta perdida sem nova operacao fiscal, mesmo
   * depois do prazo. Uma falha de arquivo nao desfaz cancelamento conhecido.
   */
  async reconcileCancellationSnapshot(
    inputScope: FiscalScope,
    documentId: string,
    snapshot: Pick<
      FocusNfceSnapshot | FocusNfceCancelSnapshot,
      'ref' | 'status' | 'cancellationXmlUrl'
    >,
    source: {
      credential: FocusNfeCredential;
      environment: FiscalSefazEnvironment;
    },
    now = new Date(),
  ): Promise<{ cancelled: boolean; xml: XmlOutcome }> {
    const scope = {
      tenantId: inputScope.tenantId,
      branchId: inputScope.branchId,
    };
    const document = await this.prisma.fiscalDocument.findFirst({
      where: {
        id: documentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
    });
    const cancelled = document?.status === 'CANCELLED';
    if (
      !document ||
      !['AUTHORIZED', 'CANCELLED'].includes(document.status) ||
      snapshot.status !== 'CANCELLED' ||
      snapshot.ref !== document.providerRef ||
      source.environment !== document.sefazEnvironment ||
      !document.accessKey ||
      !snapshot.cancellationXmlUrl
    )
      return { cancelled, xml: 'SKIPPED' };
    if (
      source.environment === 'PRODUCAO' &&
      !readFiscalIssuanceCeiling(this.configService).productionAllowed
    )
      return { cancelled, xml: 'SKIPPED' };
    if (
      cancelled &&
      document.cancellationXmlStorageKey &&
      document.cancellationXmlSha256
    )
      return { cancelled: true, xml: 'ALREADY_STORED' };
    try {
      const bytes = await this.issuer.downloadXml(
        source.credential,
        source.environment,
        snapshot.cancellationXmlUrl,
      );
      const event = validateCancellationXml(bytes, {
        accessKey: document.accessKey,
        sefazEnvironment: document.sefazEnvironment,
        authorizationProtocol: document.authorizationProtocol,
      });
      if (
        document.authorizedAt &&
        event.registeredAt.getTime() < document.authorizedAt.getTime()
      )
        throw new Error('FISCAL_CANCELLATION_XML_IDENTITY_INVALID');

      // Gravar o desfecho independe do bucket. Se o PUT falhar, a proxima
      // passada repete somente o arquivo (chave e bytes idempotentes).
      await this.prisma.$transaction(async (tx) => {
        const moved = await tx.fiscalDocument.updateMany({
          where: {
            id: document.id,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            status: document.status,
          },
          data: {
            status: 'CANCELLED',
            cancelledAt: event.registeredAt,
            cancelReason: event.reason,
            statusCode: `SEFAZ_${event.status}`,
            statusMessage: null,
          },
        });
        await tx.fiscalDocumentAttempt.updateMany({
          where: {
            documentId: document.id,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            ...uncertainCancellationWhere(now),
          },
          data: {
            status: 'SUCCEEDED',
            outcomeCode: 'CANCELLED_RECONCILED',
            finishedAt: now,
          },
        });
        if (moved.count === 1 && document.status === 'AUTHORIZED') {
          await this.documents.appendEvent(
            scope,
            {
              documentId: document.id,
              type: 'CANCELLED',
              fromStatus: 'AUTHORIZED',
              toStatus: 'CANCELLED',
              detail: { source: 'XML_EVENT', sefazStatus: event.status },
            },
            tx,
          );
        }
      });
      if (this.xmlStore.driver === 'disabled')
        return { cancelled: true, xml: 'SKIPPED' };
      const key = buildFiscalXmlKey({
        scope,
        accessKey: document.accessKey,
        kind: 'CANCELLATION',
      });
      const stored = await this.xmlStore.put(scope, key, bytes);
      const xml = await this.prisma.$transaction(async (tx) => {
        const written = await tx.fiscalDocument.updateMany({
          where: {
            id: document.id,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            status: 'CANCELLED',
            accessKey: document.accessKey,
            cancellationXmlStorageKey: null,
          },
          data: {
            cancellationXmlStorageKey: stored.key,
            cancellationXmlSha256: stored.sha256,
            cancelledAt: event.registeredAt,
            cancelReason: event.reason,
          },
        });
        if (written.count !== 1) return 'ALREADY_STORED' as const;
        await this.documents.appendEvent(
          scope,
          {
            documentId: document.id,
            type: 'XML_STORED',
            detail: { kind: 'CANCELLATION', byteSize: stored.byteSize },
          },
          tx,
        );
        return 'STORED' as const;
      });
      return { cancelled: true, xml };
    } catch (error) {
      this.logFailure('cancellation-xml', error);
      // A transacao de estado pode ter terminado antes da falha no bucket.
      const current = await this.prisma.fiscalDocument.findFirst({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { status: true },
      });
      return { cancelled: current?.status === 'CANCELLED', xml: 'FAILED' };
    }
  }

  private async storeXml(
    scope: FiscalScope,
    documentId: string,
    accessKey: string,
    source: {
      xmlUrl: string | null;
      credential: FocusNfeCredential;
      environment: FiscalSefazEnvironment;
    },
  ): Promise<XmlOutcome> {
    if (this.xmlStore.driver === 'disabled' || !source.xmlUrl) return 'SKIPPED';
    try {
      const document = await this.prisma.fiscalDocument.findFirst({
        where: {
          id: documentId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          accessKey,
          sefazEnvironment: source.environment,
          status: { in: ['AUTHORIZED', 'CANCELLED'] },
        },
      });
      if (!document) return 'FAILED';
      if (document.xmlStorageKey) return 'ALREADY_STORED';
      const bytes = await this.issuer.downloadXml(
        source.credential,
        source.environment,
        source.xmlUrl,
      );
      const authorization = validateAuthorizationXml(bytes, document);
      const recovery = await this.prisma.fiscalDocumentEvent.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          documentId,
          type: 'RECONCILED',
          detail: { path: ['reason'], equals: 'XML_IDENTITY_INVALID' },
        },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        select: { detail: true },
      });
      const previous = recovery?.detail as
        { previousKey?: unknown; previousSha256?: unknown } | undefined;
      if (previous) {
        if (
          typeof previous.previousKey !== 'string' ||
          typeof previous.previousSha256 !== 'string'
        )
          return 'FAILED';
        const old = await this.xmlStore.get(
          scope,
          previous.previousKey,
          previous.previousSha256,
        );
        let invalidOld = false;
        try {
          validateAuthorizationXml(old, document);
        } catch {
          invalidOld = true;
        }
        if (!invalidOld) return 'FAILED';
      }
      const key = buildFiscalXmlKey({
        scope,
        accessKey,
        kind: 'AUTHORIZATION',
        ...(previous ? { revisionSha256: fiscalXmlSha256(bytes) } : {}),
      });
      const stored = await this.xmlStore.put(scope, key, bytes);
      const receivedAt = new Date(authorization.authorizedAt);
      return await this.prisma.$transaction(async (tx) => {
        const written = await tx.fiscalDocument.updateMany({
          where: {
            id: documentId,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            accessKey,
            sefazEnvironment: document.sefazEnvironment,
            authorizationProtocol: document.authorizationProtocol,
            number: document.number,
            series: document.series,
            totalCents: document.totalCents,
            recipientTaxId: document.recipientTaxId,
            status: { in: ['AUTHORIZED', 'CANCELLED'] },
            xmlStorageKey: null,
          },
          data: { xmlStorageKey: stored.key, xmlSha256: stored.sha256 },
        });
        if (written.count !== 1) return 'ALREADY_STORED' as const;
        const corrected = receivedAt
          ? await this.correctAuthorizationTime(
              tx,
              scope,
              documentId,
              receivedAt,
            )
          : false;
        await this.documents.appendEvent(
          scope,
          {
            documentId,
            type: 'XML_STORED',
            detail: {
              byteSize: stored.byteSize,
              kind: 'AUTHORIZATION',
              xmlIdentityValidated: true,
              ...(previous
                ? { recoveredFromSha256: previous.previousSha256 as string }
                : {}),
              ...(corrected ? { authorizedAtFrom: 'XML_PROTOCOL' } : {}),
            },
          },
          tx,
        );
        return 'STORED' as const;
      });
    } catch (error) {
      this.logFailure('xml', error);
      return 'FAILED';
    }
  }

  /** Bounded one-time validation of legacy STORED objects; no provider call. */
  private async validateLegacyXml(
    scope: FiscalScope,
    now: Date,
    outOfTime: () => boolean,
  ): Promise<void> {
    if (this.xmlStore.driver === 'disabled') return;
    const candidates = await this.prisma.fiscalDocument.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: { in: ['AUTHORIZED', 'CANCELLED'] },
        xmlStorageKey: { not: null },
        updatedAt: { lte: new Date(now.getTime() - FISCAL_RESUME_MIN_MS) },
        events: {
          none: {
            type: { in: ['XML_STORED', 'RECONCILED'] },
            detail: { path: ['xmlIdentityValidated'], equals: true },
          },
        },
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: FISCAL_XML_BATCH,
    });
    for (const document of candidates) {
      if (outOfTime()) break;
      try {
        const validated = await validateStoredAuthorization(
          this.prisma,
          this.xmlStore,
          scope,
          document,
        );
        if (validated)
          await this.documents.appendEvent(scope, {
            documentId: document.id,
            type: 'RECONCILED',
            detail: { xmlIdentityValidated: true, sha256: document.xmlSha256! },
          });
      } catch (error) {
        this.logFailure('xml-legacy-validation', error);
        await this.prisma.fiscalDocument.updateMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: document.id,
            updatedAt: document.updatedAt,
          },
          data: { updatedAt: new Date() },
        });
      }
    }
  }

  /**
   * A hora do protocolo (`dhRecbto`) troca o piso gravado na autorizacao, e o
   * prazo de cancelamento passa a contar dela. So na autorizada, so perto do
   * piso (24 h) e nunca no futuro: um XML estranho nao estica o prazo.
   */
  private async correctAuthorizationTime(
    tx: Prisma.TransactionClient,
    scope: FiscalScope,
    documentId: string,
    receivedAt: Date,
  ): Promise<boolean> {
    const current = await tx.fiscalDocument.findFirst({
      where: {
        id: documentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: 'AUTHORIZED',
      },
      select: { authorizedAt: true },
    });
    const floor = current?.authorizedAt;
    if (!floor) return false;
    const at = receivedAt.getTime();
    if (
      at === floor.getTime() ||
      Math.abs(at - floor.getTime()) > XML_AUTHORIZATION_DRIFT_MAX_MS ||
      at > Date.now() + XML_AUTHORIZATION_CLOCK_SKEW_MS
    ) {
      return false;
    }
    const moved = await tx.fiscalDocument.updateMany({
      where: {
        id: documentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: 'AUTHORIZED',
        authorizedAt: floor,
      },
      data: {
        authorizedAt: receivedAt,
        cancellableUntil: cancellationDeadline(receivedAt),
      },
    });
    return moved.count === 1;
  }

  /**
   * O XML da nota ou do cancelamento que nao foi guardado (bucket fora,
   * Focus lenta), e a tentativa CANCEL sem desfecho: consulta sem reenviar.
   * O XML do evento permite recuperar justificativa e hora reais. Com
   * respiro que cresce desde a autorizacao: o XML que falha de novo nao
   * consulta a Focus a cada tique.
   */
  private async storeMissingXml(
    scope: FiscalScope,
    _profile: Pick<BranchFiscalProfile, 'issuerCompanyRef' | 'cnpj'>,
    limit: number,
    now: Date,
    outOfTime: () => boolean,
  ): Promise<number> {
    const missingXml: Prisma.FiscalDocumentWhereInput = {
      OR: [
        { xmlStorageKey: null },
        { status: 'CANCELLED', cancellationXmlStorageKey: null },
      ],
    };
    const uncertainCancel: Prisma.FiscalDocumentWhereInput = {
      status: 'AUTHORIZED',
      attempts: { some: uncertainCancellationWhere(now) },
    };
    const candidates = await this.prisma.fiscalDocument.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: { in: ['AUTHORIZED', 'CANCELLED'] },
        accessKey: { not: null },
        OR: [
          ...(this.xmlStore.driver === 'disabled' ? [] : [missingXml]),
          uncertainCancel,
        ],
        updatedAt: { lte: new Date(now.getTime() - FISCAL_RESUME_MIN_MS) },
      },
      select: {
        id: true,
        providerRef: true,
        accessKey: true,
        sefazEnvironment: true,
        authorizedAt: true,
        createdAt: true,
        updatedAt: true,
        status: true,
        xmlStorageKey: true,
        cancellationXmlStorageKey: true,
        statusCode: true,
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: limit * STUCK_WINDOW_FACTOR,
    });
    const pending = candidates
      .filter((row) =>
        fiscalResumeDue(
          {
            episodeStart: row.authorizedAt ?? row.createdAt,
            lastTouch: row.updatedAt,
          },
          now,
        ),
      )
      .slice(0, limit);
    let stored = 0;
    for (const row of pending) {
      // Cada XML pode esperar a Focus duas vezes (consulta e download): o
      // orcamento da passada e o sinal da lease valem aqui tambem.
      if (outOfTime()) break;
      const environment = row.sefazEnvironment as FiscalSefazEnvironment;
      if (
        environment === 'PRODUCAO' &&
        !readFiscalIssuanceCeiling(this.configService).productionAllowed
      )
        continue;
      if (!row.accessKey) continue;
      let outcome: XmlOutcome = 'FAILED';
      try {
        const resolution = await resolveFiscalDocumentCredential(
          this.prisma,
          this.credentials,
          this.issuer,
          scope,
          row,
          null,
        );
        if (!resolution) continue;
        const { credential } = resolution;
        const snapshot =
          resolution.snapshot ??
          (await this.issuer.getNfce(credential, environment, row.providerRef));
        if (!row.xmlStorageKey) {
          outcome = await this.storeXml(scope, row.id, row.accessKey, {
            xmlUrl: snapshot.xmlUrl,
            credential,
            environment,
          });
          if (outcome === 'STORED') stored += 1;
        }
        if (snapshot.status === 'CANCELLED' && !outOfTime()) {
          const cancellation = await this.reconcileCancellationSnapshot(
            scope,
            row.id,
            snapshot,
            { credential, environment },
            now,
          );
          outcome = cancellation.xml;
          if (outcome === 'STORED') stored += 1;
        }
        if (
          row.status === 'AUTHORIZED' &&
          snapshot.status === 'AUTHORIZED' &&
          snapshot.ref === row.providerRef &&
          snapshot.accessKey === row.accessKey &&
          isFiscalSnapshotReviewCode(row.statusCode) &&
          (outcome === 'STORED' || outcome === 'ALREADY_STORED')
        ) {
          // The exact original identity and the XML have now been verified.
          // Clear only this observed intervention marker, never a concurrent one.
          await this.prisma.fiscalDocument.updateMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              id: row.id,
              status: 'AUTHORIZED',
              statusCode: row.statusCode,
              providerRef: row.providerRef,
              accessKey: row.accessKey,
              sefazEnvironment: row.sefazEnvironment,
              xmlStorageKey: { not: null },
            },
            data: {
              statusCode: snapshot.sefazStatus
                ? `SEFAZ_${snapshot.sefazStatus}`
                : null,
              statusMessage: snapshot.sefazMessage,
            },
          });
        }
      } catch (error) {
        this.logFailure('xml-retry', error);
        if (error instanceof FiscalSnapshotError)
          await this.holdSnapshot(scope, row, error, [
            row.status as FiscalDocumentStatus,
          ]);
      }
      if (outcome !== 'STORED' && outcome !== 'ALREADY_STORED') {
        // Olhada e ainda sem XML: o respiro conta daqui.
        await this.prisma.fiscalDocument.updateMany({
          where: {
            id: row.id,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            updatedAt: row.updatedAt,
          },
          data: { updatedAt: new Date() },
        });
      }
    }
    return stored;
  }

  /**
   * A NOTA EM CONTINGENCIA (emitida offline com a SEFAZ fora do ar) ainda
   * precisa chegar a SEFAZ: a Focus transmite sozinha, e a passada consulta,
   * com o respiro que cresce desde a emissao. Sem isto a nota ficaria para
   * sempre em contingencia: sem protocolo, sem prazo de cancelamento, sem o
   * XML guardado, e a recusa posterior da SEFAZ nunca chegaria a tela.
   *
   *  - EFETIVADA (autorizada, com protocolo): CONTINGENCY -> AUTHORIZED, com
   *    a hora da autorizacao pelo piso seguro (o comeco da ultima tentativa,
   *    nunca depois da autorizacao real; o XML corrige pelo protocolo) e o
   *    diario `CONTINGENCY_CONFIRMED`; o XML vai para o armazenamento;
   *  - RECUSADA ou DENEGADA depois: a nota sai da contingencia com o codigo
   *    e a frase, e aparece na lista para alguem decidir ("Emitir de novo");
   *  - ainda em contingencia, ou a Focus fora: so o respiro e tocado.
   */
  private async confirmContingencies(
    scope: FiscalScope,
    _profile: Pick<BranchFiscalProfile, 'issuerCompanyRef' | 'cnpj'>,
    productionAllowed: boolean,
    limit: number,
    now: Date,
    outOfTime: () => boolean,
    outcomes: Record<string, number>,
  ): Promise<void> {
    const candidates = await this.prisma.fiscalDocument.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: 'CONTINGENCY',
        updatedAt: { lte: new Date(now.getTime() - FISCAL_RESUME_MIN_MS) },
      },
      select: {
        id: true,
        providerRef: true,
        sefazEnvironment: true,
        accessKey: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: limit * STUCK_WINDOW_FACTOR,
    });
    const due = candidates
      .filter((row) =>
        fiscalResumeDue(
          { episodeStart: row.createdAt, lastTouch: row.updatedAt },
          now,
        ),
      )
      .slice(0, limit);
    const count = (label: string) => {
      outcomes[label] = (outcomes[label] ?? 0) + 1;
    };
    for (const row of due) {
      if (outOfTime()) break;
      const environment = row.sefazEnvironment as FiscalSefazEnvironment;
      if (environment === 'PRODUCAO' && !productionAllowed) continue;
      let credential: FocusNfeCredential;
      let snapshot: FocusNfceSnapshot;
      try {
        const resolution = await resolveFiscalDocumentCredential(
          this.prisma,
          this.credentials,
          this.issuer,
          scope,
          row,
          null,
        );
        if (!resolution) continue;
        credential = resolution.credential;
        snapshot =
          resolution.snapshot ??
          (await this.issuer.getNfce(credential, environment, row.providerRef));
      } catch (error) {
        if (error instanceof FiscalSnapshotError) {
          await this.holdSnapshot(scope, row, error, ['CONTINGENCY']);
          count('REVIEW_REQUIRED');
          continue;
        }
        if (!(error instanceof FocusNfeError)) {
          this.logFailure('contingency', error);
        }
        await this.touch(scope, row.id, ['CONTINGENCY']);
        count('CONTINGENCY_WAITING');
        continue;
      }
      const sefazCode = snapshot.sefazStatus
        ? `SEFAZ_${snapshot.sefazStatus}`
        : null;
      if (snapshot.status === 'AUTHORIZED') {
        const key = keyFacts(snapshot.accessKey);
        const protocol =
          snapshot.protocol && PROTOCOL.test(snapshot.protocol)
            ? snapshot.protocol
            : null;
        if (!key || !protocol) {
          await this.touch(scope, row.id, ['CONTINGENCY']);
          count('CONTINGENCY_WAITING');
          continue;
        }
        const authorizedAt = await this.authorizationFloor(scope, row.id, now);
        const confirmed = await this.prisma.$transaction(async (tx) => {
          const moved = await tx.fiscalDocument.updateMany({
            where: {
              id: row.id,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              status: 'CONTINGENCY',
              accessKey: key.accessKey,
            },
            data: {
              status: 'AUTHORIZED',
              authorizationProtocol: protocol,
              authorizedAt,
              cancellableUntil: cancellationDeadline(authorizedAt),
              statusCode: sefazCode,
              statusMessage: snapshot.sefazMessage,
              ...(httpsOnly(snapshot.danfeUrl)
                ? { danfeUrl: httpsOnly(snapshot.danfeUrl) }
                : {}),
              ...(snapshot.qrCodeUrl ? { qrCodeUrl: snapshot.qrCodeUrl } : {}),
            },
          });
          if (moved.count !== 1) return false;
          await this.documents.appendEvent(
            scope,
            {
              documentId: row.id,
              type: 'CONTINGENCY_CONFIRMED',
              fromStatus: 'CONTINGENCY',
              toStatus: 'AUTHORIZED',
              detail: snapshot.sefazStatus
                ? { sefazStatus: snapshot.sefazStatus }
                : {},
            },
            tx,
          );
          return true;
        });
        if (!confirmed) continue;
        count('CONTINGENCY_CONFIRMED');
        await this.storeXml(scope, row.id, key.accessKey, {
          xmlUrl: snapshot.xmlUrl,
          credential,
          environment,
        });
        continue;
      }
      if (snapshot.status === 'REJECTED' || snapshot.status === 'DENIED') {
        const denied = snapshot.status === 'DENIED';
        const rejection = explainSefazRefusal({
          sefazStatus: snapshot.sefazStatus,
          fields: snapshot.rejectionFields,
          denied,
        });
        const moved = await this.prisma.$transaction(async (tx) => {
          const changed = await tx.fiscalDocument.updateMany({
            where: {
              id: row.id,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              status: 'CONTINGENCY',
            },
            data: {
              status: snapshot.status,
              statusCode: rejection.code,
              statusMessage: rejection.message,
            },
          });
          if (changed.count !== 1) return false;
          await this.documents.appendEvent(
            scope,
            {
              documentId: row.id,
              type: denied ? 'DENIED' : 'REJECTED',
              fromStatus: 'CONTINGENCY',
              toStatus: snapshot.status,
              detail: rejectionDetail(rejection),
            },
            tx,
          );
          return true;
        });
        if (moved)
          count(denied ? 'CONTINGENCY_DENIED' : 'CONTINGENCY_REJECTED');
        continue;
      }
      // Ainda em contingencia (ou processando la): olhada agora.
      await this.touch(scope, row.id, ['CONTINGENCY']);
      count('CONTINGENCY_WAITING');
    }
  }

  // -------------------------------------------------------------------------
  // A passada agendada.
  // -------------------------------------------------------------------------

  /**
   * A REDE DA EMISSAO, a cada tique do job `fiscal.issue` (sob lease por
   * nome: duas passadas nunca se sobrepoem): com o teto aberto, para cada
   * filial ligada, acha (1) a nota que ficou no meio e ja respirou, (2) a
   * nota criada com o CPF cuja conta ficou devida (o delivery despachado
   * nasce aqui: o despacho nao publica evento), (3) a conta fechada sem nota
   * e (4) o XML nao guardado. Teto fechado: nenhuma consulta.
   *
   * O ORCAMENTO: no maximo 10 contas por passada, 4 por filial, e 20 s de
   * relogio (passou, nenhuma conta nova comeca). A fila de filiais GIRA: a
   * proxima passada comeca na filial seguinte a ultima vista, e a filial do
   * comeco da lista nunca deixa as outras sem vez. Cada conta le a hora na
   * hora do envio (`issueBill` sem `now`).
   *
   * A consulta das filiais ligadas e a unica da frota inteira (SQL cru, so as
   * chaves); o resto roda com o tenant da filial fixado.
   */
  async sweep(options: FiscalSweepOptions = {}): Promise<FiscalSweepResult> {
    const result: FiscalSweepResult = {
      ceiling: 'OPEN',
      branches: 0,
      bills: 0,
      xml: 0,
      credentialMissing: 0,
      outsideLookback: 0,
      outcomes: {},
      stopped: 'DONE',
    };
    if (!readFiscalIssuanceCeiling(this.configService).open) {
      return { ...result, ceiling: 'CLOSED' };
    }
    const startedAt = Date.now();
    const outOfTime = () =>
      options.signal?.aborted === true ||
      Date.now() - startedAt >= FISCAL_SWEEP_TIME_BUDGET_MS;
    const branches = await this.prisma.$queryRaw<
      Array<{ tenantId: string; branchId: string }>
    >(Prisma.sql`
      SELECT "tenantId", "branchId" FROM "BranchFiscalProfile"
      WHERE "issuanceEnabledAt" IS NOT NULL
      ORDER BY "issuanceEnabledAt" ASC, "id" ASC
      LIMIT ${SWEEP_BRANCHES_MAX}
    `);
    if (branches.length === 0) return result;
    const start = this.sweepCursor % branches.length;
    const ordered = [...branches.slice(start), ...branches.slice(0, start)];
    let budget = FISCAL_SWEEP_BATCH;
    let visited = 0;
    for (const branch of ordered) {
      if (budget <= 0) {
        result.stopped = 'BUDGET';
        break;
      }
      if (outOfTime()) {
        result.stopped = 'TIME';
        break;
      }
      visited += 1;
      const scope = { tenantId: branch.tenantId, branchId: branch.branchId };
      result.branches += 1;
      await this.tenantContext.runWithTenantScope(
        { ...scope, source: 'internal' },
        async () => {
          const gate = await this.gate(scope);
          if (!gate.ok) return;
          // A new sale needs the current issuer credential. Older documents
          // can still reconcile using their own immutable issuer identity.
          if (
            !(await this.credentials.tokenFor({
              companyRef: gate.profile.issuerCompanyRef,
              expectedCnpj: gate.profile.cnpj,
              environment: gate.profile
                .sefazEnvironment as FiscalSefazEnvironment,
            }))
          ) {
            result.credentialMissing += 1;
          }
          const billIds = await this.dueBills(
            scope,
            gate.profile.issuanceEnabledAt as Date,
            options.now ?? new Date(),
            Math.min(budget, FISCAL_SWEEP_BRANCH_BATCH),
          );
          for (const billId of billIds) {
            if (outOfTime()) break;
            budget -= 1;
            result.bills += 1;
            try {
              const outcome = await this.issueBill(scope, billId, {
                trigger: 'SWEEP',
              });
              const label =
                outcome.outcome === 'SKIPPED'
                  ? `SKIPPED_${outcome.reason}`
                  : outcome.outcome;
              result.outcomes[label] = (result.outcomes[label] ?? 0) + 1;
            } catch (error) {
              result.outcomes.ERROR = (result.outcomes.ERROR ?? 0) + 1;
              this.logFailure('sweep', error);
            }
          }
          if (outOfTime()) return;
          result.outsideLookback += await this.countOutsideLookback(
            scope,
            gate.profile.issuanceEnabledAt as Date,
            options.now ?? new Date(),
          );
          if (outOfTime()) return;
          await this.validateLegacyXml(
            scope,
            options.now ?? new Date(),
            outOfTime,
          );
          if (outOfTime()) return;
          result.xml += await this.storeMissingXml(
            scope,
            gate.profile,
            FISCAL_XML_BATCH,
            options.now ?? new Date(),
            outOfTime,
          );
          if (outOfTime()) return;
          await this.confirmContingencies(
            scope,
            gate.profile,
            gate.productionAllowed,
            FISCAL_XML_BATCH,
            options.now ?? new Date(),
            outOfTime,
            result.outcomes,
          );
        },
      );
    }
    if (result.stopped === 'DONE' && outOfTime()) result.stopped = 'TIME';
    if (result.credentialMissing > 0) {
      this.logger.warn(
        `Nota fiscal: ${result.credentialMissing} filial(is) ligada(s) sem o token da empresa na Focus (${FISCAL_CREDENTIAL_MISSING}).`,
      );
    }
    if (result.outsideLookback > 0) {
      this.logger.warn(
        `Nota fiscal: ${result.outsideLookback} conta(s) fechada(s) sem nota fora da janela de 24 h da passada.`,
      );
    }
    this.sweepCursor = (start + visited) % branches.length;
    return result;
  }

  /**
   * As contas da filial que a passada cuida, as mais antigas primeiro, ate o
   * limite:
   *  - a nota ENVIADA sem desfecho que ja respirou (`fiscalResumeDue`: o
   *    respiro cresce de 1 min a 1 h com o tempo no meio, contado da
   *    primeira tentativa da nota);
   *  - a nota CRIADA com o CPF dado antes, cuja conta ficou devida (fechada,
   *    ou entrega despachada, nao cancelada, paga ou com o metodo da porta
   *    declarado). A que a emissao olhou e nao saiu (espera, ou sem token) e
   *    tocada e vai para o fim desta fila; a que nao deve mais sair (conta
   *    cancelada, total fiscal zero) e descartada e sai dela;
   *  - a nota CRIADA cuja conta foi CANCELADA, ou que espera ha 7 dias (a
   *    conta nunca fechou, a entrega foi cancelada com a conta aberta): a
   *    emissao a descarta uma vez, e o CPF nao fica numa nota que nao sai;
   *  - a conta de mesa ou balcao FECHADA sem nota, nas ultimas 24 h. A mais
   *    velha nao sai sozinha (a nota levaria a data de hoje para uma venda
   *    antiga): `countOutsideLookback` a conta para o F5 avisar.
   *
   * A entrega do link com CPF salvo no checkout entra apos o despacho (ou
   * fechamento), na mesma janela. Sem CPF continua esperando o atendente.
   */
  private async dueBills(
    scope: FiscalScope,
    enabledAt: Date,
    now: Date,
    limit: number,
  ): Promise<string[]> {
    const since = new Date(
      Math.max(enabledAt.getTime(), now.getTime() - FISCAL_SWEEP_LOOKBACK_MS),
    );
    const [stuck, created, closed, deliveries, ifood] = await Promise.all([
      this.prisma.fiscalDocument.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'PROCESSING',
          updatedAt: { lte: new Date(now.getTime() - FISCAL_RESUME_MIN_MS) },
        },
        select: { id: true, billId: true, createdAt: true, updatedAt: true },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit * STUCK_WINDOW_FACTOR,
      }),
      this.prisma.fiscalDocument.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'PENDING',
          OR: [
            {
              bill: {
                OR: [
                  { status: 'CLOSED' },
                  // A conta cancelada: a emissao descarta a nota (uma vez).
                  { status: 'CANCELLED' },
                  {
                    channel: 'DELIVERY',
                    status: 'PAID',
                    order: {
                      delivery: {
                        dispatchedAt: { not: null },
                        status: { not: 'CANCELLED' },
                      },
                    },
                  },
                  {
                    channel: 'DELIVERY',
                    order: {
                      delivery: {
                        dispatchedAt: { not: null },
                        status: { not: 'CANCELLED' },
                        paymentMethod: {
                          in: ['CASH', 'PIX_EXTERNAL', 'VOUCHER'],
                        },
                      },
                    },
                  },
                ],
              },
            },
            // A nota que esperou demais (conta que nunca fechou, entrega
            // cancelada com a conta aberta): a emissao a descarta.
            {
              createdAt: {
                lte: new Date(now.getTime() - FISCAL_OPEN_ABANDONED_MS),
              },
            },
          ],
        },
        select: { billId: true },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
      this.prisma.bill.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'CLOSED',
          channel: { not: 'DELIVERY' },
          closedAt: { gte: since, lte: now },
          fiscalDocuments: { none: {} },
          OR: [{ orderId: null }, { order: { origin: { not: 'IFOOD' } } }],
          payments: { none: { method: 'CHANNEL_PREPAID' } },
          totalCents: { gt: 0 },
        },
        select: { id: true },
        orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
      this.dueDeliveryBills(scope, since, now, limit),
      Promise.all(
        fiscalIfoodBillQueries(scope, since, now, { limit }).map((query) =>
          this.prisma.$queryRaw<Array<{ id: string; saleAt: Date }>>(query),
        ),
      ),
    ]);
    const episodes = new Map<string, Date>();
    if (stuck.length > 0) {
      const firsts = await this.prisma.fiscalDocumentAttempt.groupBy({
        by: ['documentId'],
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          documentId: { in: stuck.map((row) => row.id) },
          kind: 'ISSUE',
        },
        _min: { createdAt: true },
      });
      for (const row of firsts) {
        if (row._min.createdAt)
          episodes.set(row.documentId, row._min.createdAt);
      }
    }
    const resuming = stuck.filter((row) =>
      fiscalResumeDue(
        {
          episodeStart: episodes.get(row.id) ?? row.createdAt,
          lastTouch: row.updatedAt,
        },
        now,
      ),
    );
    const ids = [
      ...resuming.map((row) => row.billId),
      ...created.map((row) => row.billId),
      ...closed.map((row) => row.id),
      ...deliveries.map((row) => row.id),
      ...ifood
        .flat()
        .sort(
          (a, b) =>
            a.saleAt.getTime() - b.saleAt.getTime() || a.id.localeCompare(b.id),
        )
        .map((row) => row.id),
    ];
    return [...new Set(ids)].slice(0, limit);
  }

  /** Three bounded, disjoint queues: closed, paid, or payment declared at door. */
  private async dueDeliveryBills(
    scope: FiscalScope,
    since: Date,
    now: Date,
    limit: number,
  ): Promise<Array<{ id: string }>> {
    const queues = await Promise.all(
      this.deliveryBillQueries(scope, since, now, limit).map((query) =>
        this.prisma.$queryRaw<Array<{ id: string; saleAt: Date }>>(query),
      ),
    );
    return queues
      .flat()
      .sort(
        (a, b) =>
          a.saleAt.getTime() - b.saleAt.getTime() || a.id.localeCompare(b.id),
      )
      .slice(0, limit);
  }

  /** Mesma elegibilidade na fila e no alerta; null conta a janela anterior. */
  private deliveryBillQueries(
    scope: FiscalScope,
    since: Date,
    until: Date,
    limit: number | null,
  ): Prisma.Sql[] {
    // PublicOrderTicket.orderId has no Prisma relation. Each statement proves
    // its own tenant predicate; no broad system scope or raw-guard exception.
    const readiness = fiscalDeliveryDueStates();
    const projection =
      limit === null
        ? Prisma.sql`COUNT(*)::int AS "count"`
        : Prisma.sql`b."id", COALESCE(d."dispatchedAt", b."closedAt") AS "saleAt"`;
    const end =
      limit === null ? Prisma.sql`< ${until}` : Prisma.sql`<= ${until}`;
    const ordering =
      limit === null
        ? Prisma.empty
        : Prisma.sql`ORDER BY COALESCE(d."dispatchedAt", b."closedAt"), b."id" LIMIT ${limit}`;
    return readiness.map(
      (predicate) => Prisma.sql`
      SELECT ${projection} FROM "Bill" b
      JOIN "Order" o ON o."id" = b."orderId"
        AND o."tenantId" = b."tenantId" AND o."branchId" = b."branchId"
      LEFT JOIN "DeliveryOrder" d ON d."orderId" = o."id"
        AND d."tenantId" = b."tenantId" AND d."branchId" = b."branchId"
      WHERE b."tenantId" = ${scope.tenantId} AND b."branchId" = ${scope.branchId}
        AND b."channel" = 'DELIVERY' AND o."origin" = 'PUBLIC_LINK' AND b."totalCents" > 0
        AND ${predicate}
        AND COALESCE(d."dispatchedAt", b."closedAt") >= ${since}
        AND COALESCE(d."dispatchedAt", b."closedAt") ${end}
        AND EXISTS (SELECT 1 FROM "PublicOrderTicket" t
          WHERE t."orderId" = o."id" AND t."tenantId" = b."tenantId"
            AND t."branchId" = b."branchId" AND t."fiscalRecipientTaxId" IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM "FiscalDocument" f
          WHERE f."billId" = b."id" AND f."tenantId" = b."tenantId" AND f."branchId" = b."branchId")
        AND NOT EXISTS (SELECT 1 FROM "ExternalPaymentRecord" p
          WHERE p."billId" = b."id" AND p."tenantId" = b."tenantId"
            AND p."branchId" = b."branchId" AND p."method" = 'CHANNEL_PREPAID')
      ${ordering}
    `,
    );
  }

  /**
   * As contas de mesa ou balcao FECHADAS sem nota (dentro do escopo da nota)
   * que ja passaram da janela da passada: fecharam depois de a filial ligar
   * a nota, mas antes das ultimas 24 h (o teto fechado, o token que faltou,
   * a passada parada). A passada nao as emite mais sozinha: elas sao
   * CONTADAS no resultado, para o F5 avisar e alguem decidir ("Emitir de
   * novo"). A entrega do link com CPF segue a mesma elegibilidade e janela,
   * contada sem carregar as contas em memoria nem enviar nada ao provedor.
   */
  private async countOutsideLookback(
    scope: FiscalScope,
    enabledAt: Date,
    now: Date,
  ): Promise<number> {
    const since = new Date(now.getTime() - FISCAL_SWEEP_LOOKBACK_MS);
    if (enabledAt.getTime() >= since.getTime()) return 0;
    const [closed, deliveries, ifood] = await Promise.all([
      this.prisma.bill.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'CLOSED',
          channel: { not: 'DELIVERY' },
          closedAt: { gte: enabledAt, lt: since },
          fiscalDocuments: { none: {} },
          OR: [{ orderId: null }, { order: { origin: { not: 'IFOOD' } } }],
          payments: { none: { method: 'CHANNEL_PREPAID' } },
          totalCents: { gt: 0 },
        },
      }),
      Promise.all(
        this.deliveryBillQueries(scope, enabledAt, since, null).map((query) =>
          this.prisma.$queryRaw<Array<{ count: number }>>(query),
        ),
      ),
      Promise.all(
        fiscalIfoodBillQueries(scope, enabledAt, since, { limit: null }).map(
          (query) => this.prisma.$queryRaw<Array<{ count: number }>>(query),
        ),
      ),
    ]);
    return (
      closed +
      ifood.reduce((total, rows) => total + (rows[0]?.count ?? 0), 0) +
      deliveries.reduce((total, rows) => total + (rows[0]?.count ?? 0), 0)
    );
  }

  private logFailure(where: string, error: unknown) {
    const descriptor = safeErrorDescriptor(error);
    this.logger.warn(
      `Nota fiscal (${where}) falhou: ${descriptor.errorType}:${descriptor.errorFingerprint}`,
    );
  }
}

/** O emitente da venda, com as palavras do perfil fiscal (F1). */
export function emitterOf(profile: BranchFiscalProfile): FiscalSaleEmitter {
  return {
    cnpj: profile.cnpj,
    taxRegime: profile.taxRegime,
    state: profile.state,
    sefazEnvironment:
      profile.sefazEnvironment as FiscalProfileFields['sefazEnvironment'],
    serviceFeeMode:
      profile.serviceFeeMode as FiscalProfileFields['serviceFeeMode'],
    deliveryFeeMode:
      profile.deliveryFeeMode as FiscalProfileFields['deliveryFeeMode'],
    residualLineMode:
      profile.residualLineMode as FiscalProfileFields['residualLineMode'],
    nonProductLineCodes:
      profile.nonProductLineCodes as FiscalProfileFields['nonProductLineCodes'],
  };
}

/**
 * A chave de acesso e o que ela carrega: serie (posicoes 23-25) e numero
 * (26-34). A serie e o numero da nota saem DA CHAVE, para a CHECK que exige
 * os dois iguais aos da chave nunca recusar uma autorizada.
 */
export function keyFacts(
  accessKey: string | null,
): { accessKey: string; series: number; number: number } | null {
  if (!accessKey || !ACCESS_KEY.test(accessKey)) return null;
  const series = Number(accessKey.slice(22, 25));
  const number = Number(accessKey.slice(25, 34));
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return { accessKey, series, number };
}

/** A decisao que nao e "devida" vira o motivo da espera ou do descarte. */
function undueOf(
  decision: Exclude<FiscalSaleDecision, { kind: 'DUE' | 'BLOCKED' }>,
): Undue {
  if (decision.kind === 'OUT_OF_SCOPE') {
    return {
      reason: 'OUT_OF_SCOPE',
      withdrawn: decision.reason === 'CANCELLED' ? 'CANCELLED' : 'MARKETPLACE',
    };
  }
  if (decision.kind === 'NOTHING_TO_ISSUE') {
    return { reason: 'NOTHING_TO_ISSUE', withdrawn: 'NOTHING_TO_ISSUE' };
  }
  return {
    reason:
      decision.reason === 'AWAITS_RECIPIENT' ? 'AWAITS_RECIPIENT' : 'NOT_DUE',
    withdrawn: null,
  };
}

/** A venda e de antes do dia em que a filial ligou a nota? */
function soldBeforeEnabled(
  saleAt: Date,
  profile: Pick<BranchFiscalProfile, 'issuanceEnabledAt'>,
): boolean {
  const enabledAt = profile.issuanceEnabledAt;
  return !!enabledAt && saleAt.getTime() < enabledAt.getTime();
}

function cancellationDeadline(authorizedAt: Date): Date {
  return new Date(
    authorizedAt.getTime() + NFCE_CANCELLATION_WINDOW_MINUTES * 60_000,
  );
}

function httpsOnly(url: string | null): string | null {
  return url && /^https:\/\/\S+$/u.test(url) ? url : null;
}

function latest(a: Date, b: Date | null): Date {
  return b && b.getTime() > a.getTime() ? b : a;
}

function tryBuild(sale: NfceSale): NfceBuildResult | NfceBuildError {
  try {
    return buildNfceBody(sale);
  } catch (error) {
    if (error instanceof NfceBuildError) return error;
    throw error;
  }
}
