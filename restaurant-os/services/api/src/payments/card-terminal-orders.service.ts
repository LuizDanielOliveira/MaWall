/**
 * O NUCLEO DA COBRANCA NA MAQUININHA COM TELA (API de Orders do Mercado Pago).
 *
 * Arquivo proprio, e nao mais um bloco em `payment-charges.service.ts`, para
 * nao inchar as seis mil linhas de la; la ficam so os ganchos (a rota decide
 * o protocolo, a liquidacao confere e lanca). Aqui mora o que e do trilho
 * Orders: a reserva por aparelho, o despacho com a chave nascida antes da
 * rede, a convergencia unica, o cancelamento e o retrato para a tela
 * (secao 6.2 da especificacao).
 *
 * UM METODO, QUATRO PORTAS. Tela (`refresh`), varredura (`payment.reconcile`),
 * aviso (PK-09) e conferencia (PK-10) chamam a MESMA `converge`, que pede o
 * retrato ao leitor do protocolo da linha (`TerminalProtocolReader`: `orders`
 * agora, `sdk` com o SmartApp) e so o pede se ganhar o CAS de consulta no banco (`terminalSyncedAt`, no maximo
 * uma leitura a cada 3 s por cobranca, valendo entre replicas). A transicao e
 * decidida pela maquina pura (`terminal-charge-machine.ts`) e aplicada por CAS
 * sobre o estado LIDO: duas portas ao mesmo tempo nunca aplicam duas vezes, e
 * um aviso fora de ordem nunca regride a linha.
 *
 * A CHAVE NASCE ANTES DA REDE. `terminalDispatchedAt` e commitado antes do
 * `POST /v1/orders`; o `id` da linha e o `X-Idempotency-Key` e o
 * `external_reference`. Resposta perdida repete o MESMO POST com o MESMO corpo
 * so nos instantes da tabela e so por 90 s; depois disso a linha fecha como
 * "nao confirmado" e a vigia procura o dinheiro.
 *
 * NUNCA 500 PARA A TELA. Todo erro do provedor vira `traduzErroDaMaquininha`
 * (`{ status, code, reason }`) ou, no despacho, um desfecho gravado (NOT_SENT,
 * DISPATCHING) com resposta 201. O erro que nao e do provedor (defeito, banco
 * fora) tambem nao vira 500, mas vai para o log com evento proprio e a frase
 * nao promete "nada foi alterado".
 *
 * AUDITORIA (secao 6.9): o despacho e o pedido de cancelamento gravam
 * `payment.terminal_charge.dispatched` e `.cancel_requested` NA MESMA
 * transacao do CAS que os marca, com o autor e sem dado de cartao.
 *
 * O aviso `order`, a vigia de dinheiro tardio e a busca da revisao humana
 * convergem por este nucleo. A fila automatica (PK-22) e uma evolucao separada,
 * nao um requisito para a cobranca manual. O ponto de chamada `onChargeFinal`
 * fica disponivel para ela: nucleo e liquidacao o chamam depois do commit.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { createHash } from 'node:crypto';
import {
  assertTerminalOrdersGrantWithin,
  assertTerminalOrdersProductionCeiling,
  TerminalOrdersAuthorizationError,
} from './terminal-orders-authorization';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
  type Logger,
} from '@nestjs/common';
import { PaymentChargeRail, Prisma } from '@prisma/client';
import type { PaymentCharge } from '@prisma/client';
import type { CreateAuditLogInput } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../observability/safe-log';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import { chaveDeCancelamento } from './mercadopago-point-orders.client';
import {
  orderVivaDoEco,
  PointOrderError,
  traduzErroDaMaquininha,
  type CreatePointOrder,
  type PointOrderKind,
  type PointOrderSnapshot,
  type PointOrderTarget,
  type PointOrdersProvider,
  type PointOrdersRegistry,
  type PointTerminalFamily,
} from './point-orders.port';
import {
  PointTerminalUnavailableError,
  pointUnavailable,
} from './point-terminal.port';
import {
  DECISAO_D20_PIX_E_VALE_NA_SMART,
  declineReasonOf,
  dispatchRetryDecision,
  isAccountChangedOpen,
  isAmountHeldMarker,
  isLatePaymentMarker,
  notSentReasonFromMarker,
  notSentReasonOf,
  orderViuDinheiro,
  TERMINAL_ACCOUNT_CHANGED,
  TERMINAL_CANCELED_PREFIX,
  TERMINAL_EXPIRED_PREFIX,
  TERMINAL_LATE_PAYMENT,
  TERMINAL_NOT_SENT_PREFIX,
  TERMINAL_ORDER_TTL,
  TERMINAL_ORDER_TTL_QUEUE,
  TERMINAL_RESERVED_ABANDON_MS,
  TERMINAL_SYNC_MIN_INTERVAL_MS,
  TERMINAL_UNCONFIRMED_WATCH_MS,
  terminalAttentionOf,
  terminalCancelGateOf,
  terminalClosedVerdictOf,
  terminalHintOf,
  terminalPhaseOf,
  terminalTransition,
  type TerminalAttention,
  type TerminalDeclineReason,
  type TerminalHint,
  type TerminalNotSentReason,
  type TerminalOrderUpdate,
  type TerminalPhase,
} from './terminal-charge-machine';
import {
  resolveTerminalForCharge,
  type TerminalCandidate,
  type TerminalSurface,
} from './terminal-device-resolution';
import {
  aparelhosOcupados,
  OrdersProtocolReader,
  provedorDaLinha,
  readinessOf,
  type ProvedorDaLinha,
  type TerminalProtocolReader,
} from './terminal-protocol-reader';

// ---------------------------------------------------------------------------
// Tipos publicos.
// ---------------------------------------------------------------------------

/** As superficies de onde a cobranca na mao sai (o DTO valida a lista). */
export const TERMINAL_CHARGE_SURFACES: readonly TerminalSurface[] =
  Object.freeze(['WAITER', 'TABLE', 'SELL', 'BILLING', 'CASH']);

/**
 * O PONTO DE CHAMADA DO DESFECHO. Toda transicao que leva a linha a um estado
 * final chama `onChargeFinal` DEPOIS do commit (v2 secao 2.10). Sem efeito ate
 * o PK-22: a fila e quem escuta (a entrada vira DONE, a proxima parte sai), e
 * falha aqui so vai para o log, porque o relogio da fila cobre.
 */
export interface TerminalChargeFinalListener {
  onChargeFinal(locator: {
    tenantId: string;
    branchId: string;
    chargeId: string;
  }): Promise<void>;
}

export type TerminalOrderCancelVerdict =
  | 'CANCELED'
  | 'CANCEL_REQUESTED'
  | 'CANCEL_ON_DEVICE'
  | 'ALREADY_PAID'
  | 'UNKNOWN';

/**
 * O QUE A TELA LE da cobranca Orders (secao 6.4). Continuam FORA: o id da
 * order, o id do pagamento e a conta do provedor (regra do retrato legado).
 * `state` fica para a secao antiga do garcom ate o PK-13 remove-la.
 */
export type TerminalOrderChargeView = {
  chargeId: string;
  protocol: 'orders';
  state: 'OPEN' | 'ON_TERMINAL' | 'FINISHED' | 'CANCELED' | 'ERROR';
  phase: TerminalPhase;
  /**
   * Muda SO quando o estado muda (`revisaoDe`): a tela anima quando ela muda,
   * e a consulta de 3 s que nao trouxe nada novo devolve a MESMA. Nao e o
   * `updatedAt` da v1 secao 6.4: o CAS de consulta (`terminalSyncedAt`) o move
   * a cada poll, e a tela animaria por poll (R1). E um TOKEN DE IGUALDADE: so
   * se compara com `===`; nao se ordena nem se conta. O "salto de 3 revisoes"
   * da secao 7.2 (S38) e decidido pela distancia entre as FASES, nao por aqui
   * (pendencia de texto da v2 registrada no PK-07).
   */
  revision: string;
  amountCents: number;
  kind: 'debit' | 'credit';
  installments: number;
  settled: boolean;
  billId: string | null;
  billSplitId: string | null;
  surface: string | null;
  orderStatus: string | null;
  declineReason: TerminalDeclineReason | null;
  notSentReason: TerminalNotSentReason | null;
  hint: TerminalHint;
  attention: TerminalAttention;
  cancelHint: 'API' | 'ON_DEVICE' | null;
  createdAt: string;
  dispatchedAt: string | null;
  expiresAt: string | null;
  syncedAgoSec: number | null;
  serverNow: string;
  connection: 'live' | 'stale';
  device: {
    publicId: string;
    label: string;
    family: PointTerminalFamily | null;
    serialTail: string;
    virtual: boolean;
  } | null;
  createdByName: string | null;
  createdByMe: boolean;
  postedTo: 'cash' | 'wallet' | null;
  environment: string;
  card: {
    brand: string | null;
    last4: string | null;
    authorizationCode: string | null;
  } | null;
  /** A entrada da fila desta cobranca. Sempre nula ate o PK-22. */
  queue: null;
};

type Locator = { tenantId: string; branchId: string; chargeId: string };

/** As escritas que a reserva precisa, do servico de cobrancas. */
export type CardTerminalOrdersDeps = {
  getConfig?: (key: string) => unknown;
  prisma: PrismaService;
  registry: PointOrdersRegistry | undefined;
  logger: Logger;
  /** `PaymentChargesService.settleIfPaid`: confere no provedor e lanca. */
  settle: (locator: {
    id: string;
    tenantId: string;
    branchId: string;
  }) => Promise<unknown>;
  /** `PaymentChargesService.travarContaEApurarSaldo`: trava a conta e devolve o devido. */
  apurarSaldo: (
    tx: Prisma.TransactionClient,
    escopo: {
      tenantId: string;
      branchId: string;
      billId: string;
      billSplitId?: string;
      acao: string;
      alvo: string;
      amountCents: number;
    },
  ) => Promise<number>;
  /**
   * `PaymentChargesService.bloquearOrderPorContaTrocada`: PAID com
   * `TERMINAL_ACCOUNT_CHANGED` (POST_BLOCKED) e o aviso de dinheiro preso.
   * O nucleo chama com o `processed` gravado e a conta trocada (S62).
   */
  bloquearPorContaTrocada: (charge: PaymentCharge) => Promise<unknown>;
  /**
   * O aviso de dinheiro preso (`PAYMENT_CHARGE_STUCK`, o mesmo do ramo
   * POST_BLOCKED) para a conta trocada SEM dinheiro visto (S62 com a order em
   * `created`/`at_terminal`/`action_required`): a linha fica PENDING segurando
   * a mesa e a Smart, e sem a campainha o estado era mudo. Nunca lanca.
   */
  avisarContaTrocadaSemDinheiro: (charge: PaymentCharge) => Promise<unknown>;
  /**
   * Resolve aquele aviso (`PAYMENT_CHARGE_STUCK` da cobranca) quando o retrato
   * aplicado tira a marca da conta trocada: o vinculo voltou e a order se le
   * de novo. O desfecho seguinte (liquidar, bloquear) acende o proprio aviso
   * se precisar. Nunca lanca.
   */
  resolverAvisoDeContaTrocada: (charge: PaymentCharge) => Promise<unknown>;
  avisarPagamentoTardio?: (charge: PaymentCharge) => Promise<unknown>;
  /** `AuditLogService.createWithin`, quando o modulo a injeta. */
  auditar?: (
    tx: Prisma.TransactionClient,
    input: CreateAuditLogInput,
  ) => Promise<unknown>;
  finalListener?: TerminalChargeFinalListener;
  now?: () => Date;
};

export type ReserveTerminalOrderInput = {
  amountCents: number;
  kind: 'credit' | 'debit';
  installments?: number;
  billSplitId?: string;
  terminalPublicId?: string;
  surface?: TerminalSurface;
};

/** Leitor que serve tanto ao cliente global quanto a uma transacao. */
type Leitor = Pick<
  Prisma.TransactionClient,
  | 'paymentTerminal'
  | 'paymentCharge'
  | 'bill'
  | 'tableSession'
  | 'branch'
  | 'user'
  | 'idempotencyKey'
  | 'externalPaymentRecord'
>;

/** Quem escreve o CAS: o cliente global ou a transacao da auditoria. */
type Escritor = Pick<
  Prisma.TransactionClient,
  'paymentCharge' | 'paymentTerminal'
>;

const STATUS_VIVOS = ['PENDING', 'PAID', 'DISPUTED'] as const;

/** A terceira palavra do `TIPO__SERIAL` do aparelho virtual do simulador. */
const SERIAL_VIRTUAL = /^SBX/i;

/**
 * A DESCRICAO DA ORDER, unica (v2 secao 6.1 item 3): "MaWall <filial> Mesa
 * 12", ate 150, sem nome de cliente nem de garcom. O alvo e o tipo FECHADO da
 * porta (`PointOrderTarget`), entao nao ha campo onde um nome caiba; quem
 * escreve o texto e `descricaoDaOrder`, no adapter.
 *
 * "parte 2/3" (a cobranca da fila que cobra uma parte) entra com o PK-22, que
 * estende o alvo da porta; a cobranca na mao nunca precisa dele.
 */
export function terminalDescription(charge: {
  branchName: string;
  tableCode: string | null;
  billId: string | null;
  chargeId: string;
}): CreatePointOrder['description'] {
  const target: PointOrderTarget = charge.tableCode
    ? { kind: 'TABLE', code: charge.tableCode }
    : { kind: 'BILL', billId: charge.billId ?? charge.chargeId };
  return { branch: charge.branchName, target };
}

/** O tipo que a order pre-escolhe. A fila so manda `any` com a D-20. */
function kindDaOrder(charge: {
  terminalKind: string | null;
  terminalSurface: string | null;
}): PointOrderKind {
  if (charge.terminalSurface === 'QUEUE') {
    return DECISAO_D20_PIX_E_VALE_NA_SMART ? 'any' : 'debit';
  }
  return charge.terminalKind === 'credit' ? 'credit' : 'debit';
}

function familiaDe(valor: string | null): PointTerminalFamily | null {
  return valor === 'SMART' || valor === 'PRO' ? valor : null;
}

function serialTailDe(deviceId: string): string {
  const serial = deviceId.split('__').pop() ?? deviceId;
  return serial.slice(-4);
}

function ehVirtual(deviceId: string): boolean {
  const serial = deviceId.split('__').pop() ?? '';
  return SERIAL_VIRTUAL.test(serial);
}

export class CardTerminalOrdersService {
  /**
   * Os leitores da convergencia, um por `terminalProtocol`. O SmartApp entra
   * aqui como `sdk`, sem tocar em `converge`.
   */
  private readonly leitores: ReadonlyMap<string, TerminalProtocolReader>;

  constructor(private readonly deps: CardTerminalOrdersDeps) {
    const orders = new OrdersProtocolReader(deps.registry);
    this.leitores = new Map([[orders.protocol, orders]]);
  }

  private agora(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  // =========================================================================
  // FASE 1 — a reserva, dentro da transacao do kernel, SEM rede.
  // =========================================================================

  /**
   * Trava a conta, apura o devido, escolhe o aparelho e grava a linha RESERVED.
   *
   * Aparelho, conta e ambiente saem do BANCO (`PaymentTerminal`,
   * `PaymentProviderAccount`): a credencial so abre no despacho, depois do
   * commit (risco 16 do legado). Nenhuma chamada de rede aqui.
   *
   * Duas guardas de "uma viva":
   *  - por alvo (conta/parte): a mesma cobranca devolve o MESMO id (duas telas
   *    adotam, S06); outra forma recusa com a viva no corpo (S07);
   *  - por aparelho: o indice `PaymentCharge_one_live_order_per_device`. A
   *    leitura antes do INSERT da o 409 com o motivo ("Salao 1 ocupada - Mesa
   *    4", S10); o indice fecha a corrida entre duas telas no mesmo instante.
   */
  async reserveWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    billId: string,
    input: ReserveTerminalOrderInput,
  ): Promise<{ chargeId: string }> {
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuario sem filial ativa.');
    const tenantId = user.tenantId;
    if (!this.deps.registry) {
      throw new ServiceUnavailableException({
        code: 'POINT_TERMINAL_NOT_CONFIGURED',
        reason: 'PROVIDER_UNREACHABLE',
        message: 'Maquininha nao esta configurada neste ambiente.',
      });
    }

    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }
    const installments = input.kind === 'debit' ? 1 : (input.installments ?? 1);
    if (input.kind === 'debit' && (input.installments ?? 1) !== 1) {
      throw new BadRequestException('Debito nao aceita parcelamento.');
    }
    if (
      !Number.isInteger(installments) ||
      installments < 1 ||
      installments > 12
    ) {
      throw new BadRequestException('Numero de parcelas invalido.');
    }

    const conta = await tx.paymentProviderAccount.findFirst({
      where: {
        tenantId,
        branchId,
        provider: MERCADOPAGO_PROVIDER,
        status: 'ACTIVE',
      },
      select: { externalAccountRef: true, environment: true },
    });
    if (!conta?.externalAccountRef) {
      const erro = pointUnavailable('NO_ACCOUNT_LINKED');
      throw new ServiceUnavailableException({
        code: erro.code,
        reason: erro.reason,
        message: erro.message,
      });
    }

    const grantScope = {
      tenantId,
      branchId,
      environment: conta.environment,
      accountRef: conta.externalAccountRef,
    };
    assertTerminalOrdersProductionCeiling(grantScope, this.deps.getConfig);
    await assertTerminalOrdersGrantWithin(tx, grantScope, this.agora());

    const dueCents = await this.deps.apurarSaldo(tx, {
      tenantId,
      branchId,
      billId,
      billSplitId: input.billSplitId,
      acao: 'cobrar na maquininha',
      alvo: 'a cobranca',
      amountCents: input.amountCents,
    });
    if (input.amountCents > dueCents) {
      throw new BadRequestException(
        `Cobranca (${input.amountCents}) maior que o saldo devido (${dueCents}).`,
      );
    }

    const viva = await tx.paymentCharge.findFirst({
      where: {
        tenantId,
        branchId,
        billId,
        billSplitId: input.billSplitId ?? null,
        status: { in: [...STATUS_VIVOS] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (viva) {
      if (viva.status === 'DISPUTED') {
        throw new ConflictException({
          code: 'CHARGE_DISPUTED',
          message:
            'Ha uma cobranca em contestacao neste saldo. Aguarde o desfecho antes de cobrar de novo.',
        });
      }
      if (
        viva.rail !== PaymentChargeRail.TERMINAL ||
        viva.terminalProtocol !== 'orders'
      ) {
        throw new ConflictException({
          code: 'OTHER_CHARGE_LIVE',
          message:
            'Ja existe uma cobranca ativa para este saldo em outra forma de pagamento.',
        });
      }
      if (
        viva.amountCents === input.amountCents &&
        viva.terminalKind === input.kind &&
        viva.installments === installments &&
        (!input.terminalPublicId ||
          (await this.mesmoAparelho(tx, viva, input.terminalPublicId)))
      ) {
        return { chargeId: viva.id };
      }
      throw new ConflictException({
        code: 'TERMINAL_CHARGE_ACTIVE',
        message:
          'Ja existe uma cobranca na maquininha para este saldo. Cancele-a antes de trocar.',
        liveCharge: await this.montarView(tx, viva, {
          userId: user.sub,
          connection: 'live',
        }),
      });
    }

    const aparelho = await this.escolherAparelho(tx, user, input);
    const created = await this.criarLinha(tx, {
      tenantId,
      branchId,
      billId,
      billSplitId: input.billSplitId ?? null,
      environment: conta.environment,
      accountRef: conta.externalAccountRef,
      amountCents: input.amountCents,
      installments,
      kind: input.kind,
      deviceId: aparelho.deviceId,
      surface: input.surface ?? null,
      createdBy: user.sub,
    });
    return { chargeId: created };
  }

  private async mesmoAparelho(
    tx: Leitor,
    viva: PaymentCharge,
    terminalPublicId: string,
  ): Promise<boolean> {
    const aparelho = await tx.paymentTerminal.findFirst({
      where: {
        tenantId: viva.tenantId,
        branchId: viva.branchId,
        publicId: terminalPublicId,
      },
      select: { deviceId: true },
    });
    return aparelho?.deviceId === viva.terminalDeviceId;
  }

  /**
   * A regra de escolha no modo na mao (`resolveTerminalForCharge('hand')`),
   * com o que o banco sabe: prontidao, posse, posto, padrao e a ultima que este
   * operador usou. O posto da tela (localStorage) chega como escolha explicita.
   */
  private async escolherAparelho(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    input: ReserveTerminalOrderInput,
  ): Promise<{ deviceId: string; publicId: string }> {
    const scope = {
      tenantId: user.tenantId,
      branchId: user.branchId as string,
    };
    const aparelhos = await tx.paymentTerminal.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        apiVersion: 'ORDERS',
      },
      select: {
        publicId: true,
        deviceId: true,
        label: true,
        active: true,
        inService: true,
        operatingMode: true,
        modeRequestedAt: true,
        modeCheckedAt: true,
        homeSurface: true,
        holderUserId: true,
        heldAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    if (aparelhos.length === 0) {
      const erro = pointUnavailable('NO_TERMINAL_PAIRED');
      throw new ServiceUnavailableException({
        code: erro.code,
        reason: erro.reason,
        message: erro.message,
      });
    }
    const ocupados = await aparelhosOcupados(tx, scope);
    const ultimas = await tx.paymentCharge.groupBy({
      by: ['terminalDeviceId'],
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        createdBy: user.sub,
        terminalProtocol: 'orders',
        createdAt: { gte: new Date(this.agora().getTime() - 43_200_000) },
      },
      _max: { createdAt: true },
    });
    const ultimaPorAparelho = new Map(
      ultimas.map((linha) => [linha.terminalDeviceId, linha._max.createdAt]),
    );

    const candidatos: TerminalCandidate[] = aparelhos.map((aparelho) => ({
      publicId: aparelho.publicId,
      readiness: readinessOf(aparelho, ocupados.has(aparelho.deviceId)),
      isDefault: aparelho.active,
      homeSurface:
        aparelho.homeSurface === 'FLOOR' ||
        aparelho.homeSurface === 'COUNTER' ||
        aparelho.homeSurface === 'CASH'
          ? aparelho.homeSurface
          : null,
      holderUserId: aparelho.holderUserId,
      heldAt: aparelho.heldAt,
      lastUsedByMeAt: ultimaPorAparelho.get(aparelho.deviceId) ?? null,
    }));
    if (
      input.terminalPublicId &&
      !candidatos.some((c) => c.publicId === input.terminalPublicId)
    ) {
      throw new NotFoundException({
        code: 'TERMINAL_NOT_FOUND',
        message: 'Maquininha nao encontrada nesta filial.',
      });
    }

    const escolha = resolveTerminalForCharge('hand', {
      now: this.agora(),
      devices: candidatos,
      livePublicId: null,
      chosenPublicId: input.terminalPublicId ?? null,
      userId: user.sub,
      surface: input.surface ?? null,
      stationPublicId: null,
      miniAvailable: false,
    });
    // Nenhuma Smart em servico: a recusa diz POR QUE (reiniciar, modo
    // integrado) sobre a padrao da filial, e nao "escolha uma", que nao teria
    // o que escolher (S12).
    const emCampo = candidatos.filter(
      (c) => c.readiness === 'READY' || c.readiness === 'BUSY',
    );
    const alvo =
      escolha && escolha.publicId !== 'MINI'
        ? escolha.publicId
        : emCampo.length === 0
          ? (candidatos.find((c) => c.isDefault) ?? candidatos[0]).publicId
          : null;
    if (!alvo) {
      throw new ConflictException({
        code: 'TERMINAL_CHOICE_REQUIRED',
        message: 'Escolha a maquininha para esta cobranca.',
      });
    }
    const candidato = candidatos.find((c) => c.publicId === alvo);
    let aparelho = aparelhos.find((a) => a.publicId === alvo);
    if (!candidato || !aparelho) {
      throw new ConflictException({
        code: 'TERMINAL_CHOICE_REQUIRED',
        message: 'Escolha a maquininha para esta cobranca.',
      });
    }
    // Coordinate with setup/unpair. The initial list is only a preference
    // snapshot: readiness and occupancy must survive the same row lock that
    // the administrator takes before changing a physical terminal's mode.
    const current = await tx.$queryRaw<
      Array<{
        deviceId: string;
        publicId: string;
        label: string;
        inService: boolean;
        operatingMode: string | null;
        modeRequestedAt: Date | null;
        modeCheckedAt: Date | null;
        setupOperationUntil: Date | null;
      }>
    >(
      Prisma.sql`SELECT "deviceId", "publicId", "label", "inService", "operatingMode", "modeRequestedAt", "modeCheckedAt", "setupOperationUntil" FROM "PaymentTerminal" WHERE "tenantId"=${scope.tenantId} AND "branchId"=${scope.branchId} AND "publicId"=${alvo} AND "apiVersion"='ORDERS' FOR UPDATE`,
    );
    if (!current[0])
      throw new NotFoundException({
        code: 'TERMINAL_NOT_FOUND',
        message: 'Maquininha nao encontrada nesta filial.',
      });
    aparelho = { ...aparelho, ...current[0] };
    const busyNow = await aparelhosOcupados(tx, scope);
    ocupados.clear();
    for (const [deviceId, charge] of busyNow) ocupados.set(deviceId, charge);
    candidato.readiness =
      current[0].setupOperationUntil &&
      current[0].setupOperationUntil > this.agora()
        ? 'NOT_PDV'
        : readinessOf(aparelho, ocupados.has(aparelho.deviceId));
    if (
      candidato.readiness === 'NEEDS_RESTART' ||
      candidato.readiness === 'NOT_PDV' ||
      candidato.readiness === 'UNREACHABLE'
    ) {
      // Fora de servico (o S14, ou o "Tirar de servico") tem o mesmo motivo
      // `NOT_PDV` e a mesma saida (o gerente confere em Recebimento); so a
      // frase diz o que o banco sabe.
      const fora = aparelho.inService
        ? `${aparelho.label} esta fora do modo integrado.`
        : `${aparelho.label} esta fora de servico.`;
      throw new ServiceUnavailableException({
        code: 'TERMINAL_NOT_READY',
        reason: candidato.readiness,
        message:
          candidato.readiness === 'NEEDS_RESTART'
            ? `${aparelho.label} precisa reiniciar.`
            : fora,
      });
    }
    if (candidato.readiness === 'BUSY') {
      throw new ConflictException({
        code: 'TERMINAL_BUSY',
        message: `${aparelho.label} esta com outra cobranca.`,
        busy: await this.ocupacao(
          tx,
          scope,
          ocupados.get(aparelho.deviceId) ?? null,
        ),
      });
    }
    return { deviceId: aparelho.deviceId, publicId: aparelho.publicId };
  }

  /** O corpo do 409 TERMINAL_BUSY: de qual conta e ha quanto tempo (S10). */
  private async ocupacao(
    tx: Leitor,
    scope: { tenantId: string; branchId: string },
    viva: {
      chargeId: string;
      billId: string | null;
      createdAt: Date;
      amountCents: number;
    } | null,
  ): Promise<{
    kind: 'CHARGE';
    chargeId: string;
    billLabel: string;
    amountCents: number;
    elapsedSec: number;
  } | null> {
    if (!viva) return null;
    return {
      kind: 'CHARGE',
      chargeId: viva.chargeId,
      billLabel: await this.rotuloDaConta(tx, scope, viva.billId),
      amountCents: viva.amountCents,
      elapsedSec: Math.max(
        0,
        Math.floor((this.agora().getTime() - viva.createdAt.getTime()) / 1000),
      ),
    };
  }

  private async rotuloDaConta(
    tx: Leitor,
    scope: { tenantId: string; branchId: string },
    billId: string | null,
  ): Promise<string> {
    const codigo = await codigoDaMesa(tx, scope, billId);
    return codigo ? `Mesa ${codigo}` : 'Conta';
  }

  private async criarLinha(
    tx: Prisma.TransactionClient,
    dados: {
      tenantId: string;
      branchId: string;
      billId: string;
      billSplitId: string | null;
      environment: string;
      accountRef: string;
      amountCents: number;
      installments: number;
      kind: 'debit' | 'credit';
      deviceId: string;
      surface: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    try {
      const linha = await tx.paymentCharge.create({
        data: {
          tenantId: dados.tenantId,
          branchId: dados.branchId,
          billId: dados.billId,
          billSplitId: dados.billSplitId,
          provider: MERCADOPAGO_PROVIDER,
          environment: dados.environment,
          accountRef: dados.accountRef,
          rail: PaymentChargeRail.TERMINAL,
          amountCents: dados.amountCents,
          installments: dados.installments,
          terminalDeviceId: dados.deviceId,
          terminalKind: dados.kind,
          terminalProtocol: 'orders',
          terminalSurface: dados.surface,
          status: 'PENDING',
          createdBy: dados.createdBy,
          /*
           * O prazo LOCAL nao vence uma linha com order (so o provedor vence).
           * Ele serve a reserva que nunca despachou: a varredura a encontra
           * pelo mesmo ramo das reservas abandonadas e a converge.
           */
          expiresAt: new Date(
            this.agora().getTime() +
              (dados.surface === 'QUEUE' ? 15 : 5) * 60_000,
          ),
        },
      });
      const payload = await this.pedidoDaOrder(linha, tx);
      await tx.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            id: linha.id,
          },
        },
        data: { terminalOrderPayload: { ...payload } },
      });
      return linha.id;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // A corrida que a leitura nao viu: outra tela reservou o mesmo
        // aparelho no mesmo instante. A transacao ja abortou; o motivo
        // detalhado vem na proxima tentativa.
        throw new ConflictException({
          code: 'TERMINAL_BUSY',
          message: 'Esta maquininha acabou de receber outra cobranca.',
          busy: null,
        });
      }
      throw error;
    }
  }

  // =========================================================================
  // FASE 2 — o despacho, depois do commit.
  // =========================================================================

  /**
   * A ordem sai, e ela NAO devolve "pago". Responde 201 com a fase em TODO
   * desfecho do POST (QUEUED, DISPATCHING, NOT_SENT); so o que nao e do
   * provedor (cobranca de outro trilho, transacao aberta) e excecao.
   *
   * Converge sem rede quando a linha ja despachou: o duplo toque e o replay do
   * recibo chegam aqui com o mesmo id e caem no CAS de consulta (S05).
   */
  async dispatch(
    locator: Locator,
    userId: string,
  ): Promise<TerminalOrderChargeView> {
    if (this.deps.prisma.hasAmbientTransaction()) {
      throw new Error('PAYMENT_TERMINAL_ORDER_DISPATCH_INSIDE_TRANSACTION');
    }
    const linha = await this.ler(locator);
    if (
      linha.status !== 'PENDING' ||
      linha.terminalIntentId ||
      linha.terminalDispatchedAt
    ) {
      return this.converge(locator, { force: false, source: 'screen', userId });
    }

    // A credencial ANTES de marcar o envio: sem conta nao ha POST, e a linha
    // fecha como NOT_SENT sem nunca ter parecido "em voo".
    const provedor = await this.provedorOuMotivo(linha);
    if (!provedor.ok) {
      // Nada saiu: conta trocada entre a reserva e o despacho e, para quem
      // esta na mesa, o mesmo "reconecte o Mercado Pago".
      await this.fecharComoNaoEnviada(
        linha,
        provedor.motivo === 'ACCOUNT_CHANGED' ? 'REVOKED' : provedor.motivo,
      );
      return this.viewDe(locator, userId);
    }

    // A pre-migration RESERVED row may not have a snapshot yet. Freeze it in
    // the same CAS as the dispatch marker, before any request can leave.
    const pedido =
      this.pedidoCongelado(linha) ??
      (await this.pedidoDaOrder(linha, this.deps.prisma));
    const marcada = await this.casComAuditoria(
      (tx) =>
        tx.paymentCharge.updateMany({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            id: linha.id,
            status: 'PENDING',
            terminalDispatchedAt: null,
            terminalIntentId: null,
          },
          data: {
            terminalDispatchedAt: this.agora(),
            terminalDispatchAttempts: 1,
            terminalOrderPayload: { ...pedido },
          },
        }),
      (tx) =>
        this.registroDeAuditoria(tx, linha, userId, 'dispatched', {
          attempt: 1,
        }),
    );
    if (marcada === 0) {
      return this.converge(locator, { force: false, source: 'screen', userId });
    }
    await this.enviar(linha, provedor.cliente, pedido, 1);
    return this.viewDe(locator, userId);
  }

  /**
   * O CAS e a auditoria na MESMA transacao: o registro existe se, e so se, a
   * marca foi gravada (quem perde a corrida nao audita). Sem o servico de
   * auditoria (specs montados a mao, processos sem o modulo), so o CAS.
   */
  private async casComAuditoria(
    cas: (tx: Escritor) => Promise<{ count: number }>,
    auditoria: (tx: Escritor) => Promise<CreateAuditLogInput>,
  ): Promise<number> {
    const auditar = this.deps.auditar;
    if (!auditar) return (await cas(this.deps.prisma)).count;
    return this.deps.prisma.$transaction(async (tx) => {
      const aplicada = await cas(tx);
      if (aplicada.count === 1) await auditar(tx, await auditoria(tx));
      return aplicada.count;
    });
  }

  /**
   * `payment.terminal_charge.<acao>` (molde `card-machine-payments.service.ts`):
   * quem, qual cobranca, qual aparelho (pelo id publico, nunca o serial) e o
   * valor cobrado. Nenhum dado de cartao.
   */
  private async registroDeAuditoria(
    tx: Escritor,
    linha: PaymentCharge,
    userId: string,
    acao: 'dispatched' | 'cancel_requested',
    detalhe: Record<string, string | number | null>,
  ): Promise<CreateAuditLogInput> {
    const aparelho = linha.terminalDeviceId
      ? await tx.paymentTerminal.findFirst({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            deviceId: linha.terminalDeviceId,
          },
          select: { publicId: true },
        })
      : null;
    return {
      tenantId: linha.tenantId,
      branchId: linha.branchId,
      userId,
      action: `payment.terminal_charge.${acao}`,
      entity: 'PaymentCharge',
      entityId: linha.id,
      after: {
        billId: linha.billId,
        billSplitId: linha.billSplitId,
        amountCents: linha.amountCents,
        kind: linha.terminalKind,
        installments: linha.installments,
        surface: linha.terminalSurface,
        terminalPublicId: aparelho?.publicId ?? null,
        ...detalhe,
      },
    };
  }

  /** O provedor da filial, conferido contra a conta e o ambiente da linha. */
  private provedorOuMotivo(linha: PaymentCharge): Promise<ProvedorDaLinha> {
    return provedorDaLinha(this.deps.registry, linha);
  }

  /** Snapshot validation also binds the stored input to its financial row. */
  private pedidoCongelado(linha: PaymentCharge): CreatePointOrder | null {
    const raw = linha.terminalOrderPayload;
    if (!raw || Array.isArray(raw) || typeof raw !== 'object') return null;
    const desc = raw.description;
    if (!desc || Array.isArray(desc) || typeof desc !== 'object') return null;
    const target = desc.target;
    if (!target || Array.isArray(target) || typeof target !== 'object')
      return null;
    const validTarget =
      target.kind === 'TABLE' && typeof target.code === 'string'
        ? { kind: 'TABLE' as const, code: target.code }
        : target.kind === 'BILL' &&
            target.billId === linha.billId &&
            typeof target.billId === 'string'
          ? { kind: 'BILL' as const, billId: target.billId }
          : null;
    if (
      !validTarget ||
      typeof desc.branch !== 'string' ||
      raw.chargeId !== linha.id ||
      raw.amountCents !== linha.amountCents ||
      raw.kind !== kindDaOrder(linha) ||
      raw.installments !==
        (kindDaOrder(linha) === 'credit' ? (linha.installments ?? 1) : 1) ||
      raw.deviceId !== linha.terminalDeviceId ||
      (raw.family !== null && raw.family !== 'SMART' && raw.family !== 'PRO') ||
      typeof raw.printOnTerminal !== 'boolean' ||
      (raw.platformId !== null &&
        (typeof raw.platformId !== 'string' ||
          !/^[A-Za-z0-9_-]{1,64}$/.test(raw.platformId))) ||
      raw.expiration !==
        (linha.terminalSurface === 'QUEUE'
          ? TERMINAL_ORDER_TTL_QUEUE
          : TERMINAL_ORDER_TTL)
    )
      return null;
    return {
      chargeId: linha.id,
      amountCents: linha.amountCents,
      kind: kindDaOrder(linha),
      installments:
        kindDaOrder(linha) === 'credit' ? (linha.installments ?? 1) : 1,
      deviceId: linha.terminalDeviceId!,
      family: raw.family,
      printOnTerminal: raw.printOnTerminal,
      platformId: raw.platformId,
      expiration: raw.expiration,
      description: { branch: desc.branch, target: validTarget },
    };
  }

  /** Used once during reservation (or migration of a never-dispatched row). */
  private async pedidoDaOrder(
    linha: PaymentCharge,
    db: Leitor,
  ): Promise<CreatePointOrder> {
    const aparelho = await db.paymentTerminal.findFirst({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        deviceId: linha.terminalDeviceId ?? '',
      },
      select: { family: true, printOnTerminal: true },
    });
    const filial = await db.branch.findFirst({
      where: { tenantId: linha.tenantId, id: linha.branchId },
      select: { name: true },
    });
    const codigo = await codigoDaMesa(db, linha, linha.billId);
    const configuredPlatform = this.deps.getConfig?.('MERCADOPAGO_PLATFORM_ID');
    const platformId =
      typeof configuredPlatform === 'string' ? configuredPlatform.trim() : '';
    return {
      chargeId: linha.id,
      amountCents: linha.amountCents,
      kind: kindDaOrder(linha),
      installments:
        kindDaOrder(linha) === 'credit' ? (linha.installments ?? 1) : 1,
      expiration:
        linha.terminalSurface === 'QUEUE'
          ? TERMINAL_ORDER_TTL_QUEUE
          : TERMINAL_ORDER_TTL,
      deviceId: linha.terminalDeviceId ?? '',
      family: familiaDe(aparelho?.family ?? null),
      printOnTerminal: aparelho?.printOnTerminal ?? false,
      platformId: /^[A-Za-z0-9_-]{1,64}$/.test(platformId) ? platformId : null,
      description: terminalDescription({
        branchName: filial?.name ?? '',
        tableCode: codigo,
        billId: linha.billId,
        chargeId: linha.id,
      }),
    };
  }

  /**
   * UM POST (o original ou uma repeticao) e o que o desfecho grava.
   *
   * `tentativa` e o numero ja reservado por CAS em `terminalDispatchAttempts`.
   */
  private async enviar(
    linha: PaymentCharge,
    cliente: PointOrdersProvider,
    pedido: CreatePointOrder,
    tentativa: number,
  ): Promise<void> {
    // Revalidate after credential refresh, request preparation and dispatch
    // CAS. Background retries enter here too. Recovery/cancellation of orders
    // already sent remain available after revocation.
    try {
      assertTerminalOrdersProductionCeiling(linha, this.deps.getConfig);
      await assertTerminalOrdersGrantWithin(
        this.deps.prisma,
        linha,
        this.agora(),
      );
    } catch (error) {
      if (!(error instanceof TerminalOrdersAuthorizationError)) throw error;
      // Another attempt may have been in flight: retain the orphan-payment
      // watch rather than claiming that the customer was not charged.
      await this.fecharSobVigia(
        linha,
        `${TERMINAL_EXPIRED_PREFIX}UNCONFIRMED`,
        { status: 'EXPIRED', intentId: null },
      );
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_authorization_denied',
          chargeRef: opaqueOperationalRef(linha.id),
          attempt: tentativa,
        }),
      );
      return;
    }
    let snapshot: PointOrderSnapshot;
    try {
      snapshot = await cliente.createOrder(pedido);
    } catch (error) {
      await this.falhaNoEnvio(linha, cliente, error, tentativa);
      return;
    }
    await this.gravarOrderCriada(linha, cliente, snapshot);
  }

  /** Transicao 3: grava o id da order por CAS e aplica o retrato que veio junto. */
  private async gravarOrderCriada(
    linha: PaymentCharge,
    cliente: PointOrdersProvider,
    snapshot: PointOrderSnapshot,
  ): Promise<void> {
    const comId = { ...linha, terminalIntentId: snapshot.orderId };
    const decisao = terminalTransition(comId, snapshot);
    const update: TerminalOrderUpdate =
      decisao.kind === 'apply' ? decisao.update : {};
    const gravada = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: 'PENDING',
        terminalIntentId: null,
      },
      data: {
        terminalIntentId: snapshot.orderId,
        terminalOrderStatus: snapshot.status,
        ...(snapshot.expiresAt
          ? { terminalProviderExpiresAt: new Date(snapshot.expiresAt) }
          : {}),
        ...update,
      },
    });
    if (gravada.count === 1) {
      if (decisao.kind === 'apply') {
        await this.depoisDaTransicao(linha, decisao.then);
      }
      return;
    }
    await this.orderCriadaDepoisDoFechamento(linha, cliente, snapshot);
  }

  /**
   * O 201 QUE CHEGOU DEPOIS DE A LINHA FECHAR. Uma repeticao do POST estava em
   * voo quando o operador cancelou em DISPATCHING (#18), ou a repeticao levou
   * 409 de chave usada e fechou a linha enquanto o POST original ainda voava
   * (#6). A order existe e pode estar acesa na Smart, e o cliente pode pagar
   * nela depois de o caixa ja ter cobrado de outro jeito. Descartar o 201 a
   * deixaria sem dono: a vigia nao teria o id para o GET, e a busca por
   * `external_reference` no `/v1/payments` e NAO MEDIDA.
   *
   * Entao: grava o id por CAS sobre o fechado (a linha continua fechada, com a
   * vigia), pede o cancelamento pela API com a chave da proxima tentativa e
   * loga. Linha ainda PENDING com outro id gravado e a mesma order (mesma
   * chave de idempotencia): nada a fazer.
   */
  private async orderCriadaDepoisDoFechamento(
    linha: PaymentCharge,
    cliente: PointOrdersProvider,
    snapshot: PointOrderSnapshot,
  ): Promise<void> {
    const atual = await this.ler({
      tenantId: linha.tenantId,
      branchId: linha.branchId,
      chargeId: linha.id,
    });
    if (
      (atual.status !== 'CANCELLED' && atual.status !== 'EXPIRED') ||
      atual.terminalIntentId !== null
    ) {
      return;
    }
    const tentativa = atual.terminalCancelAttempts + 1;
    const agora = this.agora();
    const vigiaMinima = new Date(
      agora.getTime() + TERMINAL_UNCONFIRMED_WATCH_MS,
    );
    const adotada = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: atual.tenantId,
        branchId: atual.branchId,
        id: atual.id,
        status: atual.status,
        terminalIntentId: null,
        terminalCancelAttempts: atual.terminalCancelAttempts,
      },
      data: {
        terminalIntentId: snapshot.orderId,
        terminalOrderStatus: snapshot.status,
        ...(snapshot.expiresAt
          ? { terminalProviderExpiresAt: new Date(snapshot.expiresAt) }
          : {}),
        terminalCancelRequestedAt: atual.terminalCancelRequestedAt ?? agora,
        terminalCancelAttempts: tentativa,
        // A vigia que o fechamento armou continua; NOT_SENT nao tinha vigia e
        // passa a ter, porque agora ha uma order que pode receber dinheiro.
        terminalWatchUntil:
          atual.terminalWatchUntil &&
          atual.terminalWatchUntil.getTime() > vigiaMinima.getTime()
            ? atual.terminalWatchUntil
            : vigiaMinima,
      },
    });
    this.deps.logger.error(
      JSON.stringify({
        event: 'terminal_order_created_after_close',
        chargeRef: opaqueOperationalRef(linha.id),
        orderRef: opaqueOperationalRef(snapshot.orderId),
        closedAs: atual.settleError,
        adopted: adotada.count === 1,
      }),
    );
    if (adotada.count === 0) return;
    try {
      await cliente.cancelOrder({
        orderId: snapshot.orderId,
        idempotencyKey: chaveDeCancelamento(linha.id, tentativa),
        atTerminal: false,
      });
    } catch (error) {
      // A vigia procura o dinheiro de qualquer jeito, agora com o id.
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_late_cancel_failed',
          chargeRef: opaqueOperationalRef(linha.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * O POST FALHOU. Tres familias de desfecho, e confundir duas delas e o erro
   * caro deste trilho:
   *  - o eco errado de um 2xx: a order EXISTE no aparelho. Nunca NOT_SENT;
   *  - a recusa que prova que nada chegou ao aparelho (#7-#10): NOT_SENT;
   *  - o resto (rede, 5xx, corpo ilegivel): DISPATCHING, e a repeticao com a
   *    mesma chave resolve.
   */
  private async falhaNoEnvio(
    linha: PaymentCharge,
    cliente: PointOrdersProvider,
    error: unknown,
    tentativa: number,
  ): Promise<void> {
    const viva = orderVivaDoEco(error);
    if (viva) {
      this.deps.logger.error(
        JSON.stringify({
          event: 'terminal_order_echo_mismatch',
          chargeRef: opaqueOperationalRef(linha.id),
          orderRef: opaqueOperationalRef(viva.orderId),
          ownReference: viva.externalReference === linha.id,
        }),
      );
      if (viva.externalReference === linha.id) {
        // A order e desta cobranca, com o corpo errado: grava o id, cancela
        // pela API e poe a linha sob vigia (como a transicao 18).
        await this.deps.prisma.paymentCharge.updateMany({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            id: linha.id,
            status: 'PENDING',
            terminalIntentId: null,
          },
          data: {
            terminalIntentId: viva.orderId,
            terminalOrderStatus: viva.status,
            terminalCancelRequestedAt: this.agora(),
            terminalCancelAttempts: 1,
          },
        });
        try {
          await cliente.cancelOrder({
            orderId: viva.orderId,
            idempotencyKey: chaveDeCancelamento(linha.id, 1),
            atTerminal: false,
          });
        } catch {
          // A vigia procura o dinheiro de qualquer jeito.
        }
        await this.fecharSobVigia(
          linha,
          `${TERMINAL_CANCELED_PREFIX}UNCONFIRMED_DISPATCH`,
          {
            status: 'CANCELLED',
            intentId: viva.orderId,
          },
        );
        return;
      }
      await this.fecharSobVigia(
        linha,
        `${TERMINAL_EXPIRED_PREFIX}UNCONFIRMED`,
        {
          status: 'EXPIRED',
          intentId: null,
        },
      );
      return;
    }

    if (!(error instanceof PointOrderError)) {
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_dispatch_unknown_error',
          chargeRef: opaqueOperationalRef(linha.id),
          ...safeErrorDescriptor(error),
        }),
      );
      return;
    }
    // Repeticao recusada por chave ja usada: a PRIMEIRA tentativa criou uma
    // order com esta chave (e ela pode estar acesa no aparelho). Nunca
    // "nao chegou": envio nao confirmado, com vigia.
    if (error.kind === 'IDEMPOTENCY_CONFLICT' && tentativa > 1) {
      await this.fecharSobVigia(
        linha,
        `${TERMINAL_EXPIRED_PREFIX}UNCONFIRMED`,
        {
          status: 'EXPIRED',
          intentId: null,
        },
      );
      return;
    }
    const motivo = notSentReasonOf(error.kind);
    if (motivo === null) {
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_dispatch_unconfirmed',
          chargeRef: opaqueOperationalRef(linha.id),
          attempt: tentativa,
          code: error.code,
        }),
      );
      return;
    }
    if (motivo === 'REJECTED') {
      this.deps.logger.error(
        JSON.stringify({
          event: 'terminal_order_rejected',
          chargeRef: opaqueOperationalRef(linha.id),
          code: error.code,
          providerCode: error.providerCode,
        }),
      );
    }
    await this.fecharComoNaoEnviada(linha, motivo);
    if (motivo === 'OTHER_OWNER' && linha.terminalDeviceId) {
      // O aparelho nao e desta conta: sai de servico ate o gerente corrigir.
      await this.deps.prisma.paymentTerminal.updateMany({
        where: {
          tenantId: linha.tenantId,
          branchId: linha.branchId,
          deviceId: linha.terminalDeviceId,
        },
        data: { inService: false },
      });
    }
  }

  private async fecharComoNaoEnviada(
    linha: PaymentCharge,
    motivo: TerminalNotSentReason,
  ): Promise<void> {
    const fechada = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: 'PENDING',
        terminalIntentId: null,
      },
      data: {
        status: 'CANCELLED',
        settleError: `${TERMINAL_NOT_SENT_PREFIX}${motivo}`,
      },
    });
    if (fechada.count === 1) await this.depoisDaTransicao(linha, 'final');
  }

  /** Fecha a linha sem order confirmada e arma a vigia de 30 min (#6, #18). */
  private async fecharSobVigia(
    linha: PaymentCharge,
    marcador: string,
    alvo: { status: 'CANCELLED' | 'EXPIRED'; intentId: string | null },
  ): Promise<boolean> {
    const fechada = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: 'PENDING',
        terminalIntentId: alvo.intentId,
      },
      data: {
        status: alvo.status,
        settleError: marcador,
        terminalWatchUntil: new Date(
          this.agora().getTime() + TERMINAL_UNCONFIRMED_WATCH_MS,
        ),
      },
    });
    if (fechada.count === 1) await this.depoisDaTransicao(linha, 'final');
    return fechada.count === 1;
  }

  // =========================================================================
  // A CONVERGENCIA — um metodo, quatro portas.
  // =========================================================================

  /** A notice supplies only an order ID. Provider identity and the fresh GET
   * bind an orphan response to its original charge; callback money is ignored. */
  async receiveOrderNotice(
    locator: Locator,
    orderId: string,
  ): Promise<boolean> {
    if (this.deps.prisma.hasAmbientTransaction())
      throw new Error('PAYMENT_TERMINAL_ORDER_NOTICE_INSIDE_TRANSACTION');
    const row = await this.ler(locator);
    if (row.terminalIntentId && row.terminalIntentId !== orderId) return false;
    if (!row.terminalIntentId && !row.terminalDispatchedAt) return false;
    const provider = await this.provedorOuMotivo(row);
    if (!provider.ok) throw new PointOrderError('REVOKED');
    const snapshot = await provider.cliente.getOrder(orderId);
    if (
      snapshot.orderId !== orderId ||
      snapshot.externalReference !== row.id ||
      snapshot.terminalId !== row.terminalDeviceId
    ) {
      this.deps.logger.error(
        JSON.stringify({
          event: 'terminal_order_notice_identity_mismatch',
          chargeRef: opaqueOperationalRef(row.id),
        }),
      );
      return false;
    }
    if (!row.terminalIntentId) {
      const linked = await this.deps.prisma.paymentCharge.updateMany({
        where: {
          tenantId: row.tenantId,
          branchId: row.branchId,
          id: row.id,
          terminalIntentId: null,
          terminalDispatchedAt: { not: null },
          status: row.status,
        },
        data: { terminalIntentId: snapshot.orderId },
      });
      if (linked.count !== 1) return false;
    }
    await this.aplicarRetrato(await this.ler(locator), snapshot);
    return true;
  }

  private async watchClosed(row: PaymentCharge): Promise<boolean> {
    if (isLatePaymentMarker(row.settleError)) {
      await this.deps.avisarPagamentoTardio?.(row);
      return true;
    }
    const provider = await this.provedorOuMotivo(row);
    if (!provider.ok) return false;
    try {
      if (row.terminalIntentId) {
        const snapshot = await provider.cliente.getOrder(row.terminalIntentId);
        if (
          snapshot.orderId !== row.terminalIntentId ||
          snapshot.terminalId !== row.terminalDeviceId
        )
          return false;
        await this.aplicarRetrato(row, snapshot);
      } else if (row.terminalDispatchedAt) {
        // Unknown order ID after a lost POST response. Search is read-only;
        // never retry creating a new order after the dispatch window closed.
        const hits = await provider.cliente.searchPaymentsByExternalReference(
          row.id,
        );
        const paid = hits.find(
          (hit) =>
            hit.externalReference === row.id &&
            hit.accountRef === row.accountRef &&
            hit.liveMode === (row.environment === 'production') &&
            hit.currency === 'BRL' &&
            hit.status === 'approved' &&
            hit.statusDetail === 'accredited' &&
            Number.isSafeInteger(hit.amountCents) &&
            (hit.amountCents ?? 0) > 0,
        );
        if (!paid) return true;
        const changed = await this.deps.prisma.paymentCharge.updateMany({
          where: {
            tenantId: row.tenantId,
            branchId: row.branchId,
            id: row.id,
            status: row.status,
            providerChargeId: null,
            terminalIntentId: null,
          },
          data: {
            providerChargeId: paid.providerPaymentId,
            settleError: TERMINAL_LATE_PAYMENT,
          },
        });
        if (changed.count === 1) await this.depoisDaTransicao(row, 'late');
      }
      return true;
    } catch (error) {
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_watch_failed',
          chargeRef: opaqueOperationalRef(row.id),
          ...safeErrorDescriptor(error),
        }),
      );
      return false;
    }
  }

  /** The operator reported approval but the order still requires review.
   * Search only; neither an empty index nor an outage permits a new charge. */
  private async searchReviewedPayment(row: PaymentCharge): Promise<boolean> {
    const provider = await this.provedorOuMotivo(row);
    if (!provider.ok) return false;
    try {
      if (row.terminalIntentId) {
        const snapshot = await provider.cliente.getOrder(row.terminalIntentId);
        if (
          snapshot.orderId !== row.terminalIntentId ||
          snapshot.externalReference !== row.id ||
          snapshot.terminalId !== row.terminalDeviceId
        )
          return false;
        await this.aplicarRetrato(row, snapshot);
      }
      const current = await this.ler(locatorDe(row));
      if (terminalPhaseOf(current, this.agora()) !== 'REVIEW_SEARCHING') {
        return true;
      }
      const hits = await provider.cliente.searchPaymentsByExternalReference(
        row.id,
      );
      const approved = hits.filter(
        (hit) =>
          hit.externalReference === row.id &&
          hit.accountRef === row.accountRef &&
          hit.liveMode === (row.environment === 'production') &&
          hit.currency === 'BRL' &&
          hit.status === 'approved' &&
          hit.statusDetail === 'accredited',
      );
      if (
        approved.length !== 1 ||
        approved[0].amountCents !== row.amountCents
      ) {
        return true;
      }
      const bound = await this.deps.prisma.paymentCharge.updateMany({
        where: {
          tenantId: row.tenantId,
          branchId: row.branchId,
          id: row.id,
          status: 'PENDING',
          terminalOrderStatus: 'action_required',
          terminalReviewVerdict: 'approved_on_device',
          providerChargeId: null,
          terminalReviewedAt: current.terminalReviewedAt,
        },
        data: {
          providerChargeId: approved[0].providerPaymentId,
          terminalOrderStatus: 'processed',
        },
      });
      if (bound.count === 1) await this.liquidar(current);
      return true;
    } catch (error) {
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_review_search_failed',
          chargeRef: opaqueOperationalRef(row.id),
          ...safeErrorDescriptor(error),
        }),
      );
      return false;
    }
  }

  async converge(
    locator: Locator,
    opts: {
      force: boolean;
      source: 'webhook' | 'screen' | 'sweep' | 'review';
      userId?: string;
    },
  ): Promise<TerminalOrderChargeView> {
    if (this.deps.prisma.hasAmbientTransaction()) {
      throw new Error('PAYMENT_TERMINAL_ORDER_CONVERGE_INSIDE_TRANSACTION');
    }
    const linha = await this.ler(locator);
    if (linha.status !== 'PENDING') {
      const watch =
        ['EXPIRED', 'CANCELLED', 'FAILED'].includes(linha.status) &&
        linha.terminalWatchUntil &&
        linha.terminalWatchUntil > this.agora();
      if (watch && opts.source !== 'screen') {
        const claimed = await this.deps.prisma.paymentCharge.updateMany({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            id: linha.id,
            status: linha.status,
            terminalWatchUntil: { gt: this.agora() },
            OR: [
              { terminalSyncedAt: null },
              {
                terminalSyncedAt: {
                  lt: new Date(
                    this.agora().getTime() - TERMINAL_SYNC_MIN_INTERVAL_MS,
                  ),
                },
              },
            ],
          },
          data: { terminalSyncedAt: this.agora() },
        });
        if (claimed.count === 1) {
          const live = await this.watchClosed(linha);
          return this.viewDe(locator, opts.userId, live ? 'live' : 'stale');
        }
      }
      // Ja tem desfecho. POST_BLOCKED (PAID com marcador) nao volta ao
      // provedor pela tela: quem retenta o lancamento e a varredura (S57).
      return this.viewDe(locator, opts.userId);
    }

    const agora = this.agora();
    // CAS DE CONSULTA: N telas e N replicas, uma leitura a cada 3 s.
    const ganhou = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: 'PENDING',
        ...(opts.force
          ? {}
          : {
              OR: [
                { terminalSyncedAt: null },
                {
                  terminalSyncedAt: {
                    lt: new Date(
                      agora.getTime() - TERMINAL_SYNC_MIN_INTERVAL_MS,
                    ),
                  },
                },
              ],
            }),
      },
      data: { terminalSyncedAt: agora },
    });
    if (ganhou.count === 0) return this.viewDe(locator, opts.userId);

    // Valor recusado (AMOUNT_HELD): a order ja disse tudo, e quem decide e
    // o gerente (fila de atencao). Nem a tela nem a varredura insistem.
    if (isAmountHeldMarker(linha.settleError)) {
      return this.viewDe(locator, opts.userId);
    }
    // `processed` com o id gravado e liquidacao ainda nao concluida: a
    // decisao e da liquidacao, que confere no `/v1/payments`.
    if (linha.providerChargeId) {
      await this.liquidar(linha);
      return this.viewDe(locator, opts.userId);
    }

    if (terminalPhaseOf(linha, agora) === 'REVIEW_SEARCHING') {
      const live = await this.searchReviewedPayment(linha);
      return this.viewDe(locator, opts.userId, live ? 'live' : 'stale');
    }

    if (!linha.terminalIntentId) {
      if (!linha.terminalDispatchedAt) {
        await this.reservaParada(linha, opts.source);
        return this.viewDe(locator, opts.userId);
      }
      await this.repetirEnvio(linha);
      return this.viewDe(locator, opts.userId);
    }

    // A PORTA POR PROTOCOLO: quem le e o leitor do protocolo da linha.
    const leitor = this.leitores.get(linha.terminalProtocol ?? '');
    if (!leitor) return this.viewDe(locator, opts.userId, 'stale');
    const leitura = await leitor.read({
      ...linha,
      terminalIntentId: linha.terminalIntentId,
    });
    switch (leitura.kind) {
      case 'SNAPSHOT':
        await this.aplicarRetrato(linha, leitura.snapshot);
        return this.viewDe(locator, opts.userId);
      case 'ACCOUNT_CHANGED':
        await this.marcarContaTrocada(linha);
        return this.viewDe(locator, opts.userId);
      case 'UNAVAILABLE':
        if (opts.source === 'screen' && leitura.reason === 'REVOKED') {
          throw this.erroParaTela(new PointOrderError('REVOKED'));
        }
        return this.viewDe(locator, opts.userId, 'stale');
      case 'FAILED': {
        const error = leitura.error;
        if (
          opts.source === 'screen' &&
          error instanceof PointOrderError &&
          error.kind === 'REVOKED'
        ) {
          throw this.erroParaTela(error);
        }
        // S33: sem resposta do provedor a tela recebe o que o banco sabe, com
        // `connection: 'stale'`. A cobranca segue na maquininha.
        this.deps.logger.warn(
          JSON.stringify({
            event: 'terminal_order_consult_failed',
            chargeRef: opaqueOperationalRef(linha.id),
            source: opts.source,
            ...safeErrorDescriptor(error),
          }),
        );
        return this.viewDe(locator, opts.userId, 'stale');
      }
    }
  }

  /**
   * S62 NO CAMINHO QUE ACONTECE: o vinculo foi refeito para outra conta com a
   * order viva (as duas registries resolvem a MESMA conta da filial). A
   * credencial nova nao enxerga a order da conta antiga, e NADA aqui solta o
   * alvo nem o aparelho (`isAccountChangedOpen` diz por que):
   *
   *  - `processed`/`refunded` gravado, com ou sem o id do pagamento: o dinheiro
   *    foi visto. POST_BLOCKED `TERMINAL_ACCOUNT_CHANGED` pela MESMA escrita
   *    da liquidacao (com o aviso de dinheiro preso), e o gerente confere;
   *  - `created`, `at_terminal`, `action_required` (ou nulo): a linha continua
   *    PENDING com o marcador, a fase nao muda e a atencao `ACCOUNT_CHANGED`
   *    acende. O cliente ainda pode pagar na conta antiga, e vencer aqui
   *    abriria a segunda cobranca da mesma mesa (#15, #16). A marca acende
   *    TAMBEM o aviso de dinheiro preso (o mesmo do POST_BLOCKED): a linha
   *    segura a mesa e a Smart, e nenhuma consulta a destrava, entao o estado
   *    nao pode ficar so no log. A saida humana (o gerente libera com step-up
   *    depois de `terminalProviderExpiresAt` + 90 s, com vigia de 24 h) e a
   *    D-59 da v2, no PK-10.
   *
   * O CAS confere o posto LIDO: uma consulta concorrente que gravou outro
   * retrato nao e apagada por esta marca, e so quem marcou avisa (a varredura
   * que repassa pela linha marcada sai na primeira guarda).
   */
  private async marcarContaTrocada(linha: PaymentCharge): Promise<void> {
    if (linha.status !== 'PENDING' || isAccountChangedOpen(linha)) return;
    if (orderViuDinheiro(linha)) {
      await this.deps.bloquearPorContaTrocada(linha);
      const depois = await this.ler(locatorDe(linha));
      if (depois.status === 'PENDING') return;
      this.logContaTrocada(linha, 'POST_BLOCKED');
      await this.avisarDesfecho(depois);
      return;
    }
    const marcada = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: 'PENDING',
        terminalIntentId: linha.terminalIntentId,
        terminalOrderStatus: linha.terminalOrderStatus,
        providerChargeId: null,
        settleError: null,
      },
      data: { settleError: TERMINAL_ACCOUNT_CHANGED },
    });
    if (marcada.count !== 1) return;
    this.logContaTrocada(linha, 'HELD');
    try {
      await this.deps.avisarContaTrocadaSemDinheiro(
        await this.ler(locatorDe(linha)),
      );
    } catch (error) {
      // O aviso nunca derruba a tela nem a varredura; a marca ja esta gravada.
      this.deps.logger.error(
        JSON.stringify({
          event: 'terminal_order_account_changed_alert_failed',
          chargeRef: opaqueOperationalRef(linha.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  private logContaTrocada(
    linha: PaymentCharge,
    desfecho: 'POST_BLOCKED' | 'HELD',
  ): void {
    this.deps.logger.error(
      JSON.stringify({
        event: 'terminal_order_account_changed',
        chargeRef: opaqueOperationalRef(linha.id),
        orderRef: linha.terminalIntentId
          ? opaqueOperationalRef(linha.terminalIntentId)
          : null,
        orderStatus: linha.terminalOrderStatus,
        outcome: desfecho,
      }),
    );
  }

  /**
   * Aplica o retrato pela maquina, por CAS sobre o estado LIDO (`status` e
   * `terminalOrderStatus`): quem perdeu a corrida nao escreve, e quem ganhou
   * faz o depois (liquidar, avisar, fechar).
   */
  private async aplicarRetrato(
    linha: PaymentCharge,
    snapshot: PointOrderSnapshot,
  ): Promise<void> {
    const decisao = terminalTransition(linha, snapshot);
    if (decisao.kind === 'ignore') {
      if (decisao.reason === 'FOREIGN') {
        this.deps.logger.error(
          JSON.stringify({
            event: 'terminal_order_foreign_reference',
            chargeRef: opaqueOperationalRef(linha.id),
            orderRef: opaqueOperationalRef(snapshot.orderId),
          }),
        );
      }
      return;
    }
    const aplicada = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: linha.status,
        terminalOrderStatus: linha.terminalOrderStatus,
      },
      data: decisao.update,
    });
    if (aplicada.count !== 1) return;
    // A marca da conta trocada saiu com este retrato (a maquina a limpa ou a
    // sobrescreve com o desfecho): o aviso dela se resolve ANTES do depois,
    // para o desfecho com dinheiro acender o proprio aviso por cima.
    if (isAccountChangedOpen(linha)) {
      await this.deps.resolverAvisoDeContaTrocada(linha);
    }
    await this.depoisDaTransicao(linha, decisao.then);
  }

  private async depoisDaTransicao(
    linha: PaymentCharge,
    then: 'none' | 'settle' | 'held' | 'final' | 'late',
  ): Promise<void> {
    switch (then) {
      case 'settle':
        await this.liquidar(linha);
        return;
      case 'held':
        this.deps.logger.warn(
          JSON.stringify({
            event: 'terminal_order_amount_held',
            chargeRef: opaqueOperationalRef(linha.id),
          }),
        );
        return;
      case 'final':
        await this.avisarDesfecho(linha);
        return;
      case 'late':
        this.deps.logger.error(
          JSON.stringify({
            event: 'terminal_order_late_payment',
            chargeRef: opaqueOperationalRef(linha.id),
          }),
        );
        await this.deps.avisarPagamentoTardio?.(
          await this.ler(locatorDe(linha)),
        );
        return;
      case 'none':
        return;
    }
  }

  /**
   * A liquidacao confere no provedor e lanca. O aviso do desfecho com dinheiro
   * (PAID, POST_BLOCKED, SETTLED) e da propria liquidacao
   * (`settleIfPaidWithinTenant`), que tambem e o caminho da varredura que nao
   * passa por aqui: avisar aqui de novo daria dois avisos para um desfecho.
   */
  private async liquidar(linha: PaymentCharge): Promise<void> {
    try {
      await this.deps.settle({
        id: linha.id,
        tenantId: linha.tenantId,
        branchId: linha.branchId,
      });
    } catch (error) {
      // A liquidacao que nao conseguiu conferir (provedor fora) nunca derruba
      // a tela nem a varredura: a linha fica como esta e a proxima passagem
      // tenta de novo. A identidade do pagamento RECUSADA nao chega aqui: a
      // liquidacao a para em POST_BLOCKED `TERMINAL_PAYMENT_UNVERIFIED`, com
      // o aviso de dinheiro preso (nunca PAID mudo).
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_settle_deferred',
          chargeRef: opaqueOperationalRef(linha.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * O ponto de chamada do PK-22, para a liquidacao avisar o desfecho com
   * dinheiro que ela aplicou. Falha so vai para o log.
   */
  avisarDesfechoDe(linha: {
    tenantId: string;
    branchId: string;
    id: string;
  }): Promise<void> {
    return this.avisarDesfecho(linha);
  }

  /** O ponto de chamada do PK-22. Falha so vai para o log. */
  private async avisarDesfecho(linha: {
    tenantId: string;
    branchId: string;
    id: string;
  }): Promise<void> {
    if (!this.deps.finalListener) return;
    try {
      await this.deps.finalListener.onChargeFinal({
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        chargeId: linha.id,
      });
    } catch (error) {
      this.deps.logger.warn(
        JSON.stringify({
          event: 'terminal_order_final_listener_failed',
          chargeRef: opaqueOperationalRef(linha.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * RESERVED que nunca despachou (o processo caiu entre o commit e o POST).
   * A tela nao despacha: so a rota de criacao (o replay do recibo) manda a
   * order. A varredura, passados 2 min, fecha a reserva localmente: o provedor
   * nunca soube dela.
   */
  private async reservaParada(
    linha: PaymentCharge,
    source: 'webhook' | 'screen' | 'sweep' | 'review',
  ): Promise<void> {
    if (source !== 'sweep') return;
    if (
      this.agora().getTime() - linha.createdAt.getTime() <
      TERMINAL_RESERVED_ABANDON_MS
    ) {
      return;
    }
    const fechada = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: 'PENDING',
        terminalDispatchedAt: null,
        terminalIntentId: null,
      },
      data: {
        status: 'CANCELLED',
        settleError: `${TERMINAL_CANCELED_PREFIX}LOCAL`,
      },
    });
    if (fechada.count === 1) await this.avisarDesfecho(linha);
  }

  /** Transicoes 5 e 6: a repeticao do POST identico, ou o fim da janela. */
  private async repetirEnvio(linha: PaymentCharge): Promise<void> {
    const decisao = dispatchRetryDecision(linha, this.agora());
    if (decisao === 'WINDOW_CLOSED') {
      await this.fecharSobVigia(
        linha,
        `${TERMINAL_EXPIRED_PREFIX}UNCONFIRMED`,
        {
          status: 'EXPIRED',
          intentId: null,
        },
      );
      return;
    }
    if (decisao !== 'RETRY') return;
    const pedido = this.pedidoCongelado(linha);
    if (!pedido) {
      // Old dispatched rows have no provable original body. Rebuilding one
      // could differ from the PSP request; recover by observation instead.
      await this.fecharSobVigia(
        linha,
        `${TERMINAL_EXPIRED_PREFIX}UNCONFIRMED`,
        { status: 'EXPIRED', intentId: null },
      );
      return;
    }
    const provedor = await this.provedorOuMotivo(linha);
    if (!provedor.ok) return;
    const tentativa = linha.terminalDispatchAttempts + 1;
    // CAS da tentativa: uma replica por repeticao.
    const ganhou = await this.deps.prisma.paymentCharge.updateMany({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        id: linha.id,
        status: 'PENDING',
        terminalIntentId: null,
        terminalCancelRequestedAt: null,
        terminalDispatchAttempts: linha.terminalDispatchAttempts,
      },
      data: { terminalDispatchAttempts: tentativa },
    });
    if (ganhou.count === 0) return;
    await this.enviar(linha, provedor.cliente, pedido, tentativa);
  }

  // =========================================================================
  // CANCELAR (#17-#21).
  // =========================================================================

  async cancel(
    locator: Locator,
    userId: string,
  ): Promise<
    TerminalOrderChargeView & { verdict: TerminalOrderCancelVerdict }
  > {
    if (this.deps.prisma.hasAmbientTransaction()) {
      throw new Error('PAYMENT_TERMINAL_ORDER_CANCEL_INSIDE_TRANSACTION');
    }
    const linha = await this.ler(locator);
    if (linha.status !== 'PENDING') {
      // Ja tem desfecho, e o veredito diz qual: houve dinheiro (inclusive
      // contestado, estornado ou tardio) nunca responde "cancelada".
      const view = await this.viewDe(locator, userId);
      return { ...view, verdict: terminalClosedVerdictOf(view.phase) };
    }

    // #17 RESERVED: nada saiu, cancela local.
    if (!linha.terminalDispatchedAt && !linha.terminalIntentId) {
      const local = await this.casComAuditoria(
        (tx) =>
          tx.paymentCharge.updateMany({
            where: {
              tenantId: linha.tenantId,
              branchId: linha.branchId,
              id: linha.id,
              status: 'PENDING',
              terminalDispatchedAt: null,
              terminalIntentId: null,
            },
            data: {
              status: 'CANCELLED',
              settleError: `${TERMINAL_CANCELED_PREFIX}LOCAL`,
              terminalCancelRequestedAt: this.agora(),
            },
          }),
        (tx) =>
          this.registroDeAuditoria(tx, linha, userId, 'cancel_requested', {
            phase: 'RESERVED',
            outcome: 'LOCAL',
          }),
      );
      if (local === 1) {
        await this.avisarDesfecho(linha);
        return { ...(await this.viewDe(locator, userId)), verdict: 'CANCELED' };
      }
      return this.cancel(locator, userId);
    }

    // #18 DISPATCHING: o pedido de cancelamento e gravado ANTES, e nenhum POST
    // de criacao se repete depois dele. A vigia procura o dinheiro.
    if (!linha.terminalIntentId) {
      const fechada = await this.casComAuditoria(
        (tx) =>
          tx.paymentCharge.updateMany({
            where: {
              tenantId: linha.tenantId,
              branchId: linha.branchId,
              id: linha.id,
              status: 'PENDING',
              terminalIntentId: null,
            },
            data: {
              status: 'CANCELLED',
              settleError: `${TERMINAL_CANCELED_PREFIX}UNCONFIRMED_DISPATCH`,
              terminalCancelRequestedAt: this.agora(),
              terminalWatchUntil: new Date(
                this.agora().getTime() + TERMINAL_UNCONFIRMED_WATCH_MS,
              ),
            },
          }),
        (tx) =>
          this.registroDeAuditoria(tx, linha, userId, 'cancel_requested', {
            phase: 'DISPATCHING',
            outcome: 'UNCONFIRMED_DISPATCH',
          }),
      );
      if (fechada === 1) {
        await this.avisarDesfecho(linha);
        return { ...(await this.viewDe(locator, userId)), verdict: 'CANCELED' };
      }
      return this.cancel(locator, userId);
    }

    // HA ORDER: a FASE decide antes de qualquer rede. So as fases de
    // #19-#21 vao ao provedor; a cobranca paga nunca vira "cancele na
    // maquininha", e a que espera conferencia nunca fecha sem ela.
    const fase = terminalPhaseOf(linha, this.agora());
    const portao = terminalCancelGateOf(fase);
    if (portao === 'ALREADY_PAID') {
      return {
        ...(await this.viewDe(locator, userId)),
        verdict: 'ALREADY_PAID',
      };
    }
    if (portao !== 'PROVIDER') {
      throw new ConflictException({
        code: 'TERMINAL_CHARGE_IN_REVIEW',
        message:
          'Esta cobranca espera a conferencia. Confira o pagamento antes de cancelar.',
      });
    }

    // A credencial ANTES de gravar o pedido: sem quem fale com o provedor,
    // nada e marcado e a resposta "nada foi alterado" e verdade.
    const provedor = await this.provedorOuMotivo(linha);
    if (!provedor.ok) {
      if (provedor.motivo === 'ACCOUNT_CHANGED') {
        // A conta antiga nao e mais alcancavel pela API: a linha continua
        // aberta com a atencao (S62), segurando o alvo, e quem cancela e a
        // pessoa, no proprio aparelho. Nada e pedido a conta nova.
        await this.marcarContaTrocada(linha);
        const view = await this.viewDe(locator, userId);
        return {
          ...view,
          cancelHint: 'ON_DEVICE',
          verdict: 'CANCEL_ON_DEVICE',
        };
      }
      throw this.erroParaTela(
        new PointOrderError(
          provedor.motivo === 'REVOKED' ? 'REVOKED' : 'TRANSIENT',
        ),
      );
    }

    // #19-#21: ha order. O pedido e a tentativa sao gravados antes do POST,
    // e a chave e por tentativa (`mw-cancel-<id>-<n>`, S48). O CAS confere o
    // posto LIDO: um `processed` que chegou no meio nao recebe cancelamento.
    const tentativa = linha.terminalCancelAttempts + 1;
    const pedidoEm = linha.terminalCancelRequestedAt ?? this.agora();
    const marcada = await this.casComAuditoria(
      (tx) =>
        tx.paymentCharge.updateMany({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            id: linha.id,
            status: 'PENDING',
            terminalOrderStatus: linha.terminalOrderStatus,
            terminalCancelAttempts: linha.terminalCancelAttempts,
          },
          data: {
            terminalCancelRequestedAt: pedidoEm,
            terminalCancelAttempts: tentativa,
          },
        }),
      (tx) =>
        this.registroDeAuditoria(tx, linha, userId, 'cancel_requested', {
          phase: fase,
          outcome: 'PROVIDER',
          attempt: tentativa,
        }),
    );
    if (marcada === 0) return this.cancel(locator, userId);

    const aparelho = await this.deps.prisma.paymentTerminal.findFirst({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        deviceId: linha.terminalDeviceId ?? '',
      },
      select: { family: true },
    });
    const naTela = linha.terminalOrderStatus === 'at_terminal';
    let desfecho;
    try {
      desfecho = await provedor.cliente.cancelOrder({
        orderId: linha.terminalIntentId,
        idempotencyKey: chaveDeCancelamento(linha.id, tentativa),
        // O cabecalho so vale na Smart e so em `at_terminal`.
        atTerminal: naTela && aparelho?.family === 'SMART',
      });
    } catch (error) {
      // O provedor RECUSOU (resposta legivel; a falta de resposta volta como
      // `UNKNOWN` e nao cai aqui): o pedido nao valeu, entao a marca volta ao
      // que era, e a tela nao fica presa em "Cancelando..." sem saida. A chave
      // da tentativa ja foi gasta e o contador nao volta.
      await this.deps.prisma.paymentCharge.updateMany({
        where: {
          tenantId: linha.tenantId,
          branchId: linha.branchId,
          id: linha.id,
          status: 'PENDING',
          terminalCancelAttempts: tentativa,
          terminalCancelRequestedAt: pedidoEm,
        },
        data: { terminalCancelRequestedAt: linha.terminalCancelRequestedAt },
      });
      throw this.erroParaTela(error);
    }

    switch (desfecho) {
      case 'CANCELED': {
        const fechada = await this.deps.prisma.paymentCharge.updateMany({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            id: linha.id,
            status: 'PENDING',
            terminalOrderStatus: linha.terminalOrderStatus,
          },
          data: {
            status: 'CANCELLED',
            terminalOrderStatus: 'canceled',
            settleError: `${TERMINAL_CANCELED_PREFIX}API`,
          },
        });
        if (fechada.count === 1) await this.avisarDesfecho(linha);
        return { ...(await this.viewDe(locator, userId)), verdict: 'CANCELED' };
      }
      case 'CANCEL_REQUESTED':
        // #20: o 202 nao e cancelado. So o aviso ou a consulta dizem.
        return {
          ...(await this.viewDe(locator, userId)),
          verdict: 'CANCEL_REQUESTED',
        };
      case 'CANCEL_ON_DEVICE': {
        // #21: a Pro (ou a Smart sem o recurso) so cancela na propria tela. A
        // linha volta a ON_DEVICE e a tela vira instrucao.
        await this.deps.prisma.paymentCharge.updateMany({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            id: linha.id,
            status: 'PENDING',
          },
          data: { terminalCancelRequestedAt: null },
        });
        const view = await this.viewDe(locator, userId);
        return {
          ...view,
          cancelHint: 'ON_DEVICE',
          verdict: 'CANCEL_ON_DEVICE',
        };
      }
      case 'ALREADY_FINAL': {
        const view = await this.converge(locator, {
          force: true,
          source: 'screen',
          userId,
        });
        // A consulta que nao respondeu deixa a linha aberta: `UNKNOWN`, e a
        // proxima consulta resolve; nunca "cancelada" sem o desfecho gravado.
        return { ...view, verdict: terminalClosedVerdictOf(view.phase) };
      }
      case 'UNKNOWN':
      default:
        // A linha fica ABERTA: fecha-la afirmaria que nao houve pagamento
        // quando o que caiu foi a conexao. A consulta resolve (S48).
        return { ...(await this.viewDe(locator, userId)), verdict: 'UNKNOWN' };
    }
  }

  // =========================================================================
  // O retrato.
  // =========================================================================

  async viewDe(
    locator: Locator,
    userId?: string,
    connection: 'live' | 'stale' = 'live',
  ): Promise<TerminalOrderChargeView> {
    const linha = await this.ler(locator);
    return this.montarView(this.deps.prisma, linha, { userId, connection });
  }

  async montarView(
    leitor: Leitor,
    linha: PaymentCharge,
    opts: { userId?: string; connection: 'live' | 'stale' },
  ): Promise<TerminalOrderChargeView> {
    const agora = this.agora();
    const fase = terminalPhaseOf(linha, agora);
    const aparelho = linha.terminalDeviceId
      ? await leitor.paymentTerminal.findFirst({
          where: {
            tenantId: linha.tenantId,
            branchId: linha.branchId,
            deviceId: linha.terminalDeviceId,
          },
          select: { publicId: true, label: true, family: true },
        })
      : null;
    const autor = await leitor.user.findFirst({
      where: { tenantId: linha.tenantId, id: linha.createdBy },
      select: { name: true },
    });
    const familia = familiaDe(aparelho?.family ?? null);
    const decisaoDoProvedor =
      fase === 'DECLINED' ? declineReasonOf(linha.terminalOrderDetail) : null;
    return {
      chargeId: linha.id,
      protocol: 'orders',
      state: estadoLegado(linha.status, linha.terminalIntentId),
      phase: fase,
      revision: revisaoDe(linha),
      amountCents: linha.amountCents,
      kind: linha.terminalKind === 'credit' ? 'credit' : 'debit',
      installments: linha.installments ?? 1,
      settled: linha.status === 'SETTLED',
      billId: linha.billId,
      billSplitId: linha.billSplitId,
      surface: linha.terminalSurface,
      orderStatus: linha.terminalOrderStatus,
      declineReason: decisaoDoProvedor,
      notSentReason: notSentReasonFromMarker(linha.settleError),
      hint: terminalHintOf(linha, agora),
      attention: terminalAttentionOf(linha, agora),
      cancelHint:
        fase !== 'QUEUED' && fase !== 'ON_DEVICE'
          ? null
          : isAccountChangedOpen(linha)
            ? // A API nao alcanca a conta antiga (S62): so no aparelho.
              'ON_DEVICE'
            : fase === 'QUEUED' || familia === 'SMART'
              ? 'API'
              : 'ON_DEVICE',
      createdAt: linha.createdAt.toISOString(),
      dispatchedAt: linha.terminalDispatchedAt?.toISOString() ?? null,
      expiresAt: linha.terminalProviderExpiresAt?.toISOString() ?? null,
      syncedAgoSec: linha.terminalSyncedAt
        ? Math.max(
            0,
            Math.floor(
              (agora.getTime() - linha.terminalSyncedAt.getTime()) / 1000,
            ),
          )
        : null,
      serverNow: agora.toISOString(),
      connection: opts.connection,
      device: linha.terminalDeviceId
        ? {
            publicId: aparelho?.publicId ?? '',
            label: aparelho?.label ?? '',
            family: familia,
            serialTail: serialTailDe(linha.terminalDeviceId),
            virtual: ehVirtual(linha.terminalDeviceId),
          }
        : null,
      createdByName: autor?.name ?? null,
      createdByMe: opts.userId !== undefined && opts.userId === linha.createdBy,
      postedTo:
        linha.status === 'SETTLED'
          ? await this.destinoDoLancamento(leitor, linha)
          : null,
      environment: linha.environment,
      card:
        linha.cardBrand || linha.cardLast4 || linha.authorizationCode
          ? {
              brand: linha.cardBrand,
              last4: linha.cardLast4,
              authorizationCode: linha.authorizationCode,
            }
          : null,
      queue: null,
    };
  }

  /** Caixa ou carteira (S61): pelo journal da chave `payment-charge:{id}`. */
  private async destinoDoLancamento(
    leitor: Leitor,
    linha: PaymentCharge,
  ): Promise<'cash' | 'wallet' | null> {
    const comando = await leitor.idempotencyKey.findFirst({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
        key: `payment-charge:${linha.id}`,
      },
      select: { id: true },
    });
    if (!comando) return null;
    const pagamento = await leitor.externalPaymentRecord.findFirst({
      where: {
        tenantId: linha.tenantId,
        branchId: linha.branchId,
        idempotencyKeyId: comando.id,
      },
      select: { cashRegisterId: true, walletEntry: { select: { id: true } } },
    });
    if (!pagamento) return null;
    if (pagamento.cashRegisterId) return 'cash';
    return pagamento.walletEntry ? 'wallet' : null;
  }

  private async ler(locator: Locator): Promise<PaymentCharge> {
    const linha = await this.deps.prisma.paymentCharge.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: locator.tenantId,
          branchId: locator.branchId,
          id: locator.chargeId,
        },
      },
    });
    if (!linha) throw new NotFoundException('Cobranca nao encontrada.');
    if (
      linha.rail !== PaymentChargeRail.TERMINAL ||
      linha.terminalProtocol !== 'orders'
    ) {
      throw new BadRequestException(
        'Esta cobranca nao e da maquininha com tela.',
      );
    }
    return linha;
  }

  /** Erro do provedor -> HttpException com `{ code, reason }`, nunca 500. */
  erroParaTela(error: unknown): HttpException {
    return erroDaMaquininhaParaTela(error, this.deps.logger);
  }
}

/**
 * NUNCA 500 PARA A TELA DA MAQUININHA (secao 6.12). A UNICA traducao de erro
 * para resposta HTTP, usada pelo nucleo e pelas rotas (o controller embrulha
 * criar, consultar e cancelar com ela): duas copias das frases divergiriam.
 *
 *  - erro que ja e HTTP passa como esta (as recusas do dominio tem codigo);
 *  - `PointTerminalUnavailableError` (o legado e a abertura da conta) mantem a
 *    PROPRIA mensagem, que ja diz o que fazer;
 *  - `PointOrderError` vira `traduzErroDaMaquininha` (os dez `kind`): o
 *    provedor respondeu, e a frase sabe o que ele disse;
 *  - O RESTO (defeito de programacao, banco fora, a guarda de transacao, uma
 *    escrita que falhou DEPOIS de o aparelho ja ter a order) tambem nao vira
 *    500, mas nao some: vai para o log com evento proprio
 *    (`terminal_route_unexpected_error`), e a frase NAO afirma "nada foi
 *    alterado", porque a causa e desconhecida e algo pode ter sido.
 *
 * O erro original nunca vai para a resposta.
 */
export function erroDaMaquininhaParaTela(
  error: unknown,
  logger?: Pick<Logger, 'error'>,
): HttpException {
  if (error instanceof HttpException) return error;
  const traducao = traduzErroDaMaquininha(error);
  const conhecido =
    error instanceof PointOrderError ||
    error instanceof PointTerminalUnavailableError;
  if (!conhecido) {
    logger?.error(
      JSON.stringify({
        event: 'terminal_route_unexpected_error',
        ...safeErrorDescriptor(error),
      }),
    );
  }
  return new HttpException(
    {
      code: traducao.code,
      reason: traducao.reason,
      message:
        error instanceof PointTerminalUnavailableError
          ? error.message
          : error instanceof PointOrderError
            ? fraseDoProvedor(error.kind)
            : 'Algo falhou no MaWall. Confira a cobranca antes de tentar de novo.',
    },
    traducao.status,
  );
}

/**
 * A FRASE DO QUE O PROVEDOR DISSE, por `kind`. "Nao respondeu" so quando ele
 * de fato nao respondeu (`TRANSIENT`: 5xx, transporte, corpo ilegivel); toda
 * recusa legivel diz que o Mercado Pago RECUSOU, porque ele respondeu. No
 * cancelamento isso importa: a recusa gasta a chave da tentativa, e "nao
 * respondeu" mandaria o caixa repetir achando que nada chegou la. A tela
 * traduz por `code`/`reason` (PK-12); a frase so nao pode afirmar o falso.
 */
function fraseDoProvedor(kind: PointOrderError['kind']): string {
  switch (kind) {
    case 'TRANSIENT':
      return 'A maquininha nao respondeu agora. Nada foi alterado; tente de novo.';
    case 'REVOKED':
      return 'Mercado Pago desconectado. Chame o gerente para reconectar.';
    case 'NOT_FOUND':
      return 'O Mercado Pago nao achou esta cobranca. Confira na maquininha.';
    case 'CANNOT_CANCEL':
      return 'O Mercado Pago nao deixou cancelar agora. Confira na maquininha.';
    default:
      return 'O Mercado Pago recusou o pedido. A cobranca continua como estava.';
  }
}

/**
 * A REVISAO DO RETRATO: um resumo curto SO das colunas que mudam o estado (a
 * fase, o motivo, o cartao, o pedido de cancelamento, a conferencia). A
 * consulta que nao trouxe nada novo grava `terminalSyncedAt` (e o Prisma move
 * `updatedAt` junto), e a tela nao pode animar por isso: gatilho de movimento
 * e evento, nunca poll (R1, secao 7.2). O que muda so com o relogio (as dicas
 * de 15 e 45 s, PROVIDER_SILENT) chega pela `phase`/`hint`, nao por aqui.
 */
export function revisaoDe(
  linha: Pick<
    PaymentCharge,
    | 'status'
    | 'settleError'
    | 'providerChargeId'
    | 'terminalIntentId'
    | 'terminalDispatchedAt'
    | 'terminalOrderStatus'
    | 'terminalOrderDetail'
    | 'terminalOrderVersion'
    | 'terminalCancelRequestedAt'
    | 'terminalReviewVerdict'
    | 'cardBrand'
    | 'cardLast4'
    | 'authorizationCode'
  >,
): string {
  const estado = JSON.stringify([
    linha.status,
    linha.settleError,
    linha.providerChargeId,
    linha.terminalIntentId,
    linha.terminalDispatchedAt?.getTime() ?? null,
    linha.terminalOrderStatus,
    linha.terminalOrderDetail,
    linha.terminalOrderVersion,
    linha.terminalCancelRequestedAt?.getTime() ?? null,
    linha.terminalReviewVerdict,
    linha.cardBrand,
    linha.cardLast4,
    linha.authorizationCode,
  ]);
  return createHash('sha256').update(estado).digest('hex').slice(0, 16);
}

/**
 * O codigo da mesa da conta ("12", "A3"), ou nulo para conta sem mesa (balcao,
 * Vender, entrega). A conta guarda so o id da sessao; a sessao aponta a mesa.
 */
async function codigoDaMesa(
  leitor: Pick<Prisma.TransactionClient, 'bill' | 'tableSession'>,
  scope: { tenantId: string; branchId: string },
  billId: string | null,
): Promise<string | null> {
  if (!billId) return null;
  const conta = await leitor.bill.findFirst({
    where: { tenantId: scope.tenantId, branchId: scope.branchId, id: billId },
    select: { tableSessionId: true },
  });
  if (!conta?.tableSessionId) return null;
  const sessao = await leitor.tableSession.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      id: conta.tableSessionId,
    },
    select: { table: { select: { code: true } } },
  });
  return sessao?.table.code ?? null;
}

function locatorDe(linha: PaymentCharge): Locator {
  return {
    tenantId: linha.tenantId,
    branchId: linha.branchId,
    chargeId: linha.id,
  };
}

/** O estado do retrato legado (`PointIntentState`), derivado do `status`. */
function estadoLegado(
  status: string,
  intentId: string | null,
): TerminalOrderChargeView['state'] {
  if (status === 'PAID' || status === 'SETTLED') return 'FINISHED';
  if (status === 'FAILED') return 'ERROR';
  if (status === 'CANCELLED' || status === 'EXPIRED') return 'CANCELED';
  return intentId ? 'ON_TERMINAL' : 'OPEN';
}

/** Para quem chama decidir o protocolo de uma linha sem importar a maquina. */
export function ehCobrancaOrders(charge: {
  rail: string;
  terminalProtocol: string | null;
}): boolean {
  return (
    charge.rail === PaymentChargeRail.TERMINAL &&
    charge.terminalProtocol === 'orders'
  );
}
