/**
 * A CAIXA DE ENTRADA DA POINT MINI (PK-30, especificacao-v2 secoes 4.4 e 4.5).
 *
 * Duas metades que nunca se misturam:
 *
 *   - ESCRITA (`syncIfStale`), so pelo job `card-machine-inbox.sync`: le a
 *     conta do Mercado Pago da filial (paginada), aplica o crivo da Mini (o
 *     MESMO do vinculo: `cardMachineRejection`, sem referencia, fora do que ja
 *     e nosso), grava um item por pagamento e reavalia os que estavam em
 *     espera. Um CAS de 8 s por filial no cursor, no relogio do banco, e o
 *     teto de PASSADAS (7,5 por minuto): duas passadas ao mesmo tempo, uma le
 *     e a outra volta. Cada passada busca ate 10 paginas, entao o teto de
 *     chamadas ao provedor e de ate 75 por minuto por filial; na pratica a
 *     janela curta (5 min de sobreposicao) cabe numa pagina.
 *   - LEITURA (`read`), da rota `GET /payments/card-machine/inbox`: so banco,
 *     nenhuma escrita (a prova GETS espiona o Prisma). A sugestao de conta e
 *     calculada aqui, a cada leitura, pela funcao pura do casamento.
 *
 * O GET nunca espera o provedor e nunca vira 500 por causa dele: a falha da
 * passada fica no cursor (`lastErrorCode`) e a tela le a banda dela
 * (`revoked` para 401/403, `stale` para o resto).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { createHash } from 'node:crypto';
import {
  BillStatus,
  PaymentChargeRail,
  PaymentChargeStatus,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import {
  billPaymentTargetsWithin,
  type BillPaymentTarget,
} from '../bills/bill-payment-targets';
import type { PrismaService } from '../database/prisma.service';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  CARD_MACHINE_INBOX_MAX_AGE_MS,
  matchCardMachineInbox,
  type InboxCardType,
  type InboxManualTwin,
  type InboxMatch,
  type InboxOrdersCharge,
  type InboxTargetInput,
} from './card-machine-inbox-match';
import type { cardMachineRejection } from './card-machine-payments.service';
import {
  CardMachineProviderUnavailableError,
  type CardMachinePayment,
} from './mercadopago-card-machine.client';
import type { MercadoPagoCardMachineRegistry } from './mercadopago-card-machine.registry';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import { LIVE_PAYMENT_CHARGE_STATUSES } from './payment-target-reservations';

/** O CAS do cursor: uma passada por filial a cada 8 s, no maximo. */
export const CARD_MACHINE_INBOX_SYNC_MIN_INTERVAL_MS = 8_000;
/** A janela depois da primeira passada recua 5 min sobre o fim da anterior. */
const WINDOW_OVERLAP_MS = 5 * 60_000;
/** O fim da janela olha 2 min para frente (relogio do provedor). */
const WINDOW_AHEAD_MS = 2 * 60_000;
/** O que saiu da caixa ha menos disto ainda aparece em `recent` (a tela anima). */
const RECENT_WINDOW_MS = 2 * 60_000;
/** Tetos de leitura: a tela mostra a caixa de um turno, nao um arquivo. */
const MAX_OPEN_ITEMS = 200;
const MAX_TARGET_BILLS = 300;
const MAX_FOOT_ITEMS = 20;
/** Registro manual de cartao que ainda pode receber o comprovante. */
const TWIN_LOOKBACK_MS = 15 * 3_600_000;
const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

/**
 * O aviso de que a caixa mudou. E DICA: a tela rele pelo nome do evento e nao
 * depende do corpo. Da API sai `{ count, revision }`; do worker, pelo
 * publicador de efeitos, sai a invalidacao sanitizada dele (sem valor nem
 * cartao nos dois casos).
 */
export const CARD_MACHINE_INBOX_UPDATED_EVENT =
  'payment.card_machine.inbox_updated';

export type CardMachineInboxScope = { tenantId: string; branchId: string };

export type CardMachineInboxBand = 'fresh' | 'stale' | 'revoked' | 'off';

export type CardMachineInboxSyncResult =
  | { ran: false; reason: 'FRESH' | 'RELEASE_DISABLED' }
  | {
      ran: true;
      errorCode: string | null;
      created: number;
      gone: number;
      expired: number;
      linked: number;
      released: number;
      truncated: boolean;
    };

export type CardMachineInboxItemView = {
  itemId: string;
  providerPaymentId: string;
  amountCents: number;
  approvedAt: string;
  cardType: InboxCardType;
  cardBrand: string | null;
  cardLast4: string | null;
  installments: number | null;
  tableHint: string | null;
  firstSeenAt: string;
  autoLinkEligibleAt: string | null;
  autoLinkHeld: boolean;
  match: InboxMatch;
};

export type CardMachineInboxRecentView = {
  itemId: string;
  providerPaymentId: string;
  amountCents: number;
  status: 'LINKED' | 'DISMISSED' | 'GONE' | 'EXPIRED';
  goneReason: string | null;
  linkMode: string | null;
  linkedTo: { billId: string; tableNumber: string | null } | null;
  /** Quem vinculou (nome de exibicao, nulo para ator de sistema). */
  linkedBy: { userId: string; name: string | null } | null;
  changedAt: string;
};

/** O que o 409 ALREADY_LINKED conta a tela que perdeu (S194). */
export type CardMachineLinkedByView = {
  linkedBy: { userId: string; name: string | null };
  linkedTo: { billId: string; tableNumber: string | null };
};

/** O aviso da caixa: so contagem e revisao, sem valor nem cartao. */
export type CardMachineInboxUpdatedHint = { count: number; revision: string };

/**
 * Um canal extra para o aviso, alem do socket do proprio processo. O job roda
 * no worker, onde o socket nao tem cliente: o processor entrega por aqui o
 * publicador que atravessa o Redis ate a API.
 */
export type CardMachineInboxAviso = (
  scope: CardMachineInboxScope,
  hint: CardMachineInboxUpdatedHint,
) => Promise<void> | void;

export type CardMachineInboxView = {
  serverNow: string;
  /** Token de igualdade: so se compara com `===`. */
  revision: string;
  /** Itens abertos que pedem alguem. */
  count: number;
  connection: {
    state: CardMachineInboxBand;
    syncedAt: string | null;
    lastSuccessAt: string | null;
    errorCode: string | null;
  };
  items: CardMachineInboxItemView[];
  recent: CardMachineInboxRecentView[];
  foot: {
    dismissed: {
      count: number;
      amountCents: number;
      items: Array<{
        itemId: string;
        amountCents: number;
        approvedAt: string;
        cardType: InboxCardType;
        cardLast4: string | null;
        reason: string;
        note: string | null;
        dismissedBy: string | null;
        dismissedAt: string;
        canRestore: boolean;
      }>;
    };
    expired: { count: number; amountCents: number };
  };
};

/**
 * O comeco do dia na filial. "Desfazer no mesmo dia" e "fora de conta hoje"
 * sao do dia do restaurante, nao do servidor (UTC).
 */
export function inicioDoDiaLocal(now: Date, timeZone: string): Date {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return inicioDoDiaLocal(now, DEFAULT_TIMEZONE);
  }
  const parte = (tipo: string) =>
    Number(parts.find((item) => item.type === tipo)?.value ?? 0);
  const localComoUtc = Date.UTC(
    parte('year'),
    parte('month') - 1,
    parte('day'),
    parte('hour'),
    parte('minute'),
    parte('second'),
  );
  const deslocamento = localComoUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(
    Date.UTC(parte('year'), parte('month') - 1, parte('day')) - deslocamento,
  );
}

/** A banda da tela a partir do cursor (secao 4.6). */
export function bandaDaCaixa(
  cursor: { lastErrorCode: string | null } | null,
): Exclude<CardMachineInboxBand, 'off'> {
  if (!cursor?.lastErrorCode) return 'fresh';
  return cursor.lastErrorCode === 'ACCOUNT_REVOKED' ? 'revoked' : 'stale';
}

/** O codigo que vai para o cursor quando a passada falha. Nunca lanca. */
function codigoDaFalha(error: unknown): string {
  if (error instanceof CardMachineProviderUnavailableError) {
    return error.reason === 'NO_ACCOUNT_LINKED'
      ? 'NO_ACCOUNT_LINKED'
      : 'ACCOUNT_REVOKED';
  }
  if (error instanceof IntegrationAdapterError) {
    return /^[A-Z0-9_]{1,64}$/.test(error.code)
      ? error.code
      : 'PROVIDER_UNAVAILABLE';
  }
  return 'PROVIDER_UNAVAILABLE';
}

function cardTypeOf(value: string): InboxCardType {
  return value === 'credit' || value === 'prepaid' ? value : 'debit';
}

function hashCurto(partes: readonly string[]): string {
  return createHash('sha256')
    .update(partes.join('|'))
    .digest('hex')
    .slice(0, 16);
}

type ReceiptHit = {
  providerPaymentId: string;
  branchId: string;
  id: string;
  linkedBy: string;
  createdAt: Date;
};

/**
 * Plain class, e nao provider do modulo: quem a monta e
 * `CardMachinePaymentsService` (o mesmo registry e o mesmo banco), e o job a
 * alcanca por ele. Assim a caixa de entrada nao pede mudanca no grafo de
 * injecao de `PaymentsModule`. O crivo entra por parametro (e o MESMO do
 * vinculo, `cardMachineRejection`): importa-lo daqui fecharia um ciclo entre
 * os dois arquivos.
 */
export class CardMachineInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: MercadoPagoCardMachineRegistry,
    private readonly crivo: typeof cardMachineRejection,
    private readonly realtime: () =>
      Pick<RealtimeService, 'emitToBranch'> | undefined = () => undefined,
  ) {}

  /**
   * UMA PASSADA da sincronizacao para uma filial. So o job chama. Nunca lanca
   * por causa do provedor: a falha vai para o cursor e a tela mostra a banda.
   */
  async syncIfStale(
    scope: CardMachineInboxScope,
    now: Date = new Date(),
    aviso?: CardMachineInboxAviso,
  ): Promise<CardMachineInboxSyncResult> {
    const { tenantId, branchId } = scope;
    await this.prisma.cardMachineInboxCursor.upsert({
      where: { tenantId_branchId: { tenantId, branchId } },
      create: { tenantId, branchId },
      update: {},
      select: { id: true },
    });
    // O CAS no relogio do BANCO (secao 4.5), nao no do worker: duas replicas
    // com relogios defasados nunca passam juntas no mesmo intervalo. Os
    // carimbos sao TIMESTAMP(3) em UTC (o que o Prisma grava), dai o
    // `AT TIME ZONE 'UTC'`. Sem OR: o guarda do SQL cru so aceita o predicado
    // de tenant sem disjuncao, e o COALESCE cobre o cursor que nunca passou.
    const claimed = await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "CardMachineInboxCursor"
         SET "syncedAt" = (now() AT TIME ZONE 'UTC'),
             "updatedAt" = (now() AT TIME ZONE 'UTC')
       WHERE "tenantId" = ${tenantId}
         AND "branchId" = ${branchId}
         AND COALESCE("syncedAt", '-infinity'::timestamp)
             < (now() AT TIME ZONE 'UTC')
               - (${CARD_MACHINE_INBOX_SYNC_MIN_INTERVAL_MS}::int * interval '1 millisecond')`);
    if (claimed === 0) return { ran: false, reason: 'FRESH' };
    const cursor = await this.prisma.cardMachineInboxCursor.findFirst({
      where: { tenantId, branchId },
      select: { windowEnd: true, lastErrorCode: true },
    });

    let leitura: {
      payments: CardMachinePayment[];
      truncated: boolean;
      lastCreatedAt: string | null;
      accountRef: string;
      liveMode: boolean;
    };
    try {
      const client = await this.registry.for(scope);
      const piso = now.getTime() - CARD_MACHINE_INBOX_MAX_AGE_MS;
      const fimAnterior = cursor?.windowEnd?.getTime() ?? null;
      const begin = new Date(
        fimAnterior !== null && fimAnterior > piso
          ? Math.max(piso, fimAnterior - WINDOW_OVERLAP_MS)
          : piso,
      );
      const lido = await client.searchApprovedPaged({
        begin,
        end: new Date(now.getTime() + WINDOW_AHEAD_MS),
      });
      leitura = {
        ...lido,
        accountRef: client.accountRef,
        liveMode: client.liveMode,
      };
    } catch (error) {
      const errorCode = codigoDaFalha(error);
      await this.prisma.cardMachineInboxCursor.updateMany({
        where: { tenantId, branchId },
        data: {
          lastErrorCode: errorCode,
          consecutiveFailures: { increment: 1 },
        },
      });
      // A banda mudou (fresca para velha, velha para revogada): a tela rele.
      if (cursor?.lastErrorCode !== errorCode) {
        await this.announce(scope, now, aviso);
      }
      return {
        ran: true,
        errorCode,
        created: 0,
        gone: 0,
        expired: 0,
        linked: 0,
        released: 0,
        truncated: false,
      };
    }

    // O crivo da Mini, o MESMO do vinculo: conta da filial, aprovado e
    // creditado, cartao, valor legivel, dentro das 12 h, e sem referencia (a
    // cobranca integrada nasce com `external_reference`; a do app da Mini nao).
    const usable = leitura.payments.filter(
      (payment) =>
        !payment.externalReference &&
        this.crivo(payment, {
          accountRef: leitura.accountRef,
          liveMode: leitura.liveMode,
          amountCents: null,
          now,
          maxAgeMs: CARD_MACHINE_INBOX_MAX_AGE_MS,
        }) === null,
    );
    const ids = [
      ...new Set(usable.map((payment) => payment.providerPaymentId)),
    ];
    const taken = await this.alreadyTaken(tenantId, ids);
    const ordersVivas = await this.liveOrdersCharges(scope, now);

    let created = 0;
    for (const payment of usable) {
      if (taken.receipts.has(payment.providerPaymentId)) continue;
      if (taken.charges.has(payment.providerPaymentId)) continue;
      const suspeita = ordersVivas.find(
        (charge) =>
          charge.amountCents === payment.amountCents &&
          new Date(payment.approvedAt as string).getTime() >=
            charge.dispatchedAt.getTime() - 60_000,
      );
      const existente = await this.prisma.cardMachineInboxItem.findFirst({
        where: {
          tenantId,
          branchId,
          provider: MERCADOPAGO_PROVIDER,
          providerPaymentId: payment.providerPaymentId,
        },
        select: { id: true },
      });
      // `upsert` pela chave do pagamento: o item que ja existe so ganha o
      // "visto agora". Estado nenhum regride (um LINKED, DISMISSED, GONE ou
      // EXPIRED nunca volta a OPEN por uma busca).
      await this.prisma.cardMachineInboxItem.upsert({
        where: {
          tenantId_branchId_provider_providerPaymentId: {
            tenantId,
            branchId,
            provider: MERCADOPAGO_PROVIDER,
            providerPaymentId: payment.providerPaymentId,
          },
        },
        create: {
          tenantId,
          branchId,
          provider: MERCADOPAGO_PROVIDER,
          providerPaymentId: payment.providerPaymentId,
          amountCents: payment.amountCents as number,
          approvedAt: new Date(payment.approvedAt as string),
          cardType: payment.cardType as string,
          cardBrand: payment.cardBrand,
          cardLast4: payment.cardLast4,
          installments: payment.installments,
          tableHint: payment.tableHint,
          terminalSuspectChargeId: suspeita?.chargeId ?? null,
          firstSeenAt: now,
          lastSeenAt: now,
        },
        update: { lastSeenAt: now },
        select: { id: true },
      });
      if (!existente) created += 1;
    }

    const reavaliado = await this.reevaluateOpen(scope, now);
    const expired = await this.prisma.cardMachineInboxItem.updateMany({
      where: {
        tenantId,
        branchId,
        status: 'OPEN',
        approvedAt: {
          lt: new Date(now.getTime() - CARD_MACHINE_INBOX_MAX_AGE_MS),
        },
      },
      data: { status: 'EXPIRED' },
    });

    await this.prisma.cardMachineInboxCursor.updateMany({
      where: { tenantId, branchId },
      data: {
        // Truncado: a proxima passada continua de onde esta parou.
        windowEnd:
          leitura.truncated && leitura.lastCreatedAt
            ? new Date(leitura.lastCreatedAt)
            : now,
        lastSuccessAt: now,
        lastErrorCode: null,
        consecutiveFailures: 0,
      },
    });
    const mudou =
      created +
        reavaliado.gone +
        reavaliado.linked +
        reavaliado.released +
        expired.count >
        0 || cursor?.lastErrorCode !== null;
    if (mudou) await this.announce(scope, now, aviso);
    return {
      ran: true,
      errorCode: null,
      created,
      gone: reavaliado.gone,
      expired: expired.count,
      linked: reavaliado.linked,
      released: reavaliado.released,
      truncated: leitura.truncated,
    };
  }

  /**
   * A PASSADA DA FROTA, pelo agendamento periodico do mesmo job (sem filial):
   * item aberto ha mais de 12 h vira EXPIRED mesmo que ninguem abra o Caixa,
   * para o fechamento e a tela lerem a verdade. Uma escrita por CAS sobre o
   * status lido; nenhuma rede.
   */
  async expireStale(
    now: Date = new Date(),
    aviso?: CardMachineInboxAviso,
  ): Promise<{ expired: number }> {
    const limite = new Date(now.getTime() - CARD_MACHINE_INBOX_MAX_AGE_MS);
    const linhas = await this.prisma.$queryRaw<
      Array<{ tenantId: string; branchId: string }>
    >(Prisma.sql`
      UPDATE "CardMachineInboxItem"
         SET "status" = 'EXPIRED', "updatedAt" = ${now}
       WHERE "status" = 'OPEN' AND "approvedAt" < ${limite}
      RETURNING "tenantId", "branchId"`);
    const filiais = new Map<string, CardMachineInboxScope>();
    for (const linha of linhas) {
      filiais.set(`${linha.tenantId}:${linha.branchId}`, linha);
    }
    for (const scope of filiais.values()) {
      await this.announce(scope, now, aviso);
    }
    return { expired: linhas.length };
  }

  /**
   * Avisa a filial que a caixa mudou: `{ count, revision }`, sem valor nem
   * cartao (o evento vai a quem ve conta ou caixa). A tela rele pelo GET.
   *
   * Dois canais: o socket deste processo (a API, onde a tela esta ligada) e o
   * `aviso` que o job entrega quando roda no worker (la o socket nao tem
   * cliente). Quem chama de dentro de uma transacao adia isto para depois do
   * commit; a contagem le o banco ja gravado. Nunca rejeita.
   */
  async announce(
    scope: CardMachineInboxScope,
    now: Date = new Date(),
    aviso?: CardMachineInboxAviso,
  ): Promise<void> {
    const realtime = this.realtime();
    if (!realtime && !aviso) return;
    try {
      const abertos = await this.prisma.cardMachineInboxItem.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'OPEN',
          approvedAt: {
            gte: new Date(now.getTime() - CARD_MACHINE_INBOX_MAX_AGE_MS),
          },
        },
        select: { id: true, updatedAt: true },
        orderBy: { id: 'asc' },
        take: MAX_OPEN_ITEMS,
      });
      const hint: CardMachineInboxUpdatedHint = {
        count: abertos.length,
        revision: hashCurto([
          now.toISOString(),
          ...abertos.map(
            (item) => `${item.id}@${item.updatedAt.toISOString()}`,
          ),
        ]),
      };
      realtime?.emitToBranch(
        scope.tenantId,
        scope.branchId,
        CARD_MACHINE_INBOX_UPDATED_EVENT,
        hint,
      );
      if (aviso) await aviso(scope, hint);
    } catch {
      /* aviso e conveniencia: a tela tambem rele pela cadencia */
    }
  }

  /**
   * A filial ja teve caixa de entrada? Cursor ou item: e o que separa "sem
   * conta do Mercado Pago" (`off`, a secao nao monta) de "a conta deixou de
   * valer" (`revoked`, os itens e o rodape continuam a vista).
   */
  async temHistorico(scope: CardMachineInboxScope): Promise<boolean> {
    const [cursor, item] = await Promise.all([
      this.prisma.cardMachineInboxCursor.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { id: true },
      }),
      this.prisma.cardMachineInboxItem.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { id: true },
      }),
    ]);
    return cursor !== null || item !== null;
  }

  /**
   * Quem vinculou este pagamento, e a que conta (S194: "Ana ja vinculou a
   * Mesa 7"). Le o comprovante do tenant; nulo se nao ha comprovante (a
   * recusa veio de outra coisa, como cobranca do proprio MaWall).
   */
  async quemVinculou(
    tenantId: string,
    providerPaymentId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<CardMachineLinkedByView | null> {
    const recibo = await client.cardMachineReceipt.findFirst({
      where: {
        tenantId,
        provider: MERCADOPAGO_PROVIDER,
        providerPaymentId,
      },
      select: {
        linkedBy: true,
        payment: {
          select: {
            billId: true,
            bill: {
              select: {
                session: { select: { table: { select: { code: true } } } },
              },
            },
          },
        },
      },
    });
    if (!recibo) return null;
    const nomes = await this.nomesDeQuemVinculou(
      tenantId,
      [recibo.linkedBy],
      client,
    );
    return {
      linkedBy: {
        userId: recibo.linkedBy,
        name: nomes.get(recibo.linkedBy) ?? null,
      },
      linkedTo: {
        billId: recibo.payment.billId,
        tableNumber: recibo.payment.bill.session?.table.code ?? null,
      },
    };
  }

  /** Nome de exibicao de cada ator; ator de sistema fica sem nome. */
  private async nomesDeQuemVinculou(
    tenantId: string,
    ids: ReadonlyArray<string | null>,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<Map<string, string>> {
    const unicos = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unicos.length === 0) return new Map();
    const usuarios = await client.user.findMany({
      where: { tenantId, id: { in: unicos } },
      select: { id: true, name: true },
    });
    return new Map(usuarios.map((usuario) => [usuario.id, usuario.name]));
  }

  /**
   * A LEITURA DA TELA. So banco. O que a sincronizacao ainda nao gravou (um
   * item que virou "da Smart" ou foi vinculado em outra filial) sai da lista
   * aqui mesmo, sem esperar a proxima passada.
   */
  async read(
    scope: CardMachineInboxScope,
    now: Date = new Date(),
    options: { revoked?: boolean } = {},
  ): Promise<CardMachineInboxView> {
    const { tenantId, branchId } = scope;
    const piso = new Date(now.getTime() - CARD_MACHINE_INBOX_MAX_AGE_MS);
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: { allowPartialPayments: true, timezone: true },
    });
    const inicioDoDia = inicioDoDiaLocal(
      now,
      settings?.timezone ?? DEFAULT_TIMEZONE,
    );
    const [cursor, abertos, recentes, dispensados, vencidos] =
      await Promise.all([
        this.prisma.cardMachineInboxCursor.findFirst({
          where: { tenantId, branchId },
          select: { syncedAt: true, lastSuccessAt: true, lastErrorCode: true },
        }),
        // Com o piso das 12 h: vencidos acumulados (worker parado) nao tomam a
        // janela dos vivos; o rodape os conta por outra consulta.
        this.prisma.cardMachineInboxItem.findMany({
          where: {
            tenantId,
            branchId,
            status: 'OPEN',
            approvedAt: { gte: piso },
          },
          orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
          take: MAX_OPEN_ITEMS,
        }),
        this.prisma.cardMachineInboxItem.findMany({
          where: {
            tenantId,
            branchId,
            status: { in: ['LINKED', 'DISMISSED', 'GONE', 'EXPIRED'] },
            updatedAt: { gte: new Date(now.getTime() - RECENT_WINDOW_MS) },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          take: MAX_FOOT_ITEMS,
          select: {
            id: true,
            providerPaymentId: true,
            amountCents: true,
            status: true,
            goneReason: true,
            linkMode: true,
            linkedBy: true,
            updatedAt: true,
            receipt: {
              select: {
                payment: {
                  select: {
                    billId: true,
                    bill: {
                      select: {
                        session: {
                          select: { table: { select: { code: true } } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
        this.prisma.cardMachineInboxItem.findMany({
          where: {
            tenantId,
            branchId,
            status: 'DISMISSED',
            dismissedAt: { gte: inicioDoDia },
          },
          orderBy: [{ dismissedAt: 'desc' }, { id: 'asc' }],
          take: 100,
        }),
        this.prisma.cardMachineInboxItem.findMany({
          where: {
            tenantId,
            branchId,
            OR: [
              { status: 'EXPIRED', updatedAt: { gte: inicioDoDia } },
              { status: 'OPEN', approvedAt: { lt: piso } },
            ],
          },
          select: { amountCents: true },
          take: 500,
        }),
      ]);

    // O que ja e de alguem (comprovante em outra filial, cobranca integrada)
    // ou passou das 12 h sai da lista ja na leitura.
    const ids = abertos.map((item) => item.providerPaymentId);
    const taken = await this.alreadyTaken(tenantId, ids);
    const vivos = abertos.filter(
      (item) =>
        item.approvedAt.getTime() >= piso.getTime() &&
        !taken.receipts.has(item.providerPaymentId) &&
        !taken.charges.has(item.providerPaymentId),
    );

    const [targets, ordersCharges, manualTwins] = await Promise.all([
      this.matchTargets(scope, now),
      this.liveOrdersCharges(scope, now),
      this.manualTwins(scope, now),
    ]);
    const matches = matchCardMachineInbox({
      items: vivos.map((item) => ({
        itemId: item.id,
        amountCents: item.amountCents,
        approvedAt: item.approvedAt,
        cardType: cardTypeOf(item.cardType),
        tableHint: item.tableHint,
        autoLinkEligibleAt:
          item.autoLinkHeldBy === null ? item.autoLinkEligibleAt : null,
      })),
      targets,
      ordersCharges,
      manualTwins,
      allowPartialPayments: settings?.allowPartialPayments ?? true,
      now,
    });
    const porId = new Map(vivos.map((item) => [item.id, item]));
    const items: CardMachineInboxItemView[] = matches.map((match) => {
      const item = porId.get(match.itemId)!;
      return {
        itemId: item.id,
        providerPaymentId: item.providerPaymentId,
        amountCents: item.amountCents,
        approvedAt: item.approvedAt.toISOString(),
        cardType: cardTypeOf(item.cardType),
        cardBrand: item.cardBrand,
        cardLast4: item.cardLast4,
        installments: item.installments,
        tableHint: item.tableHint,
        firstSeenAt: item.firstSeenAt.toISOString(),
        autoLinkEligibleAt: item.autoLinkEligibleAt?.toISOString() ?? null,
        autoLinkHeld: item.autoLinkHeldBy !== null,
        match,
      };
    });

    // S194: a tela que perdeu o toque rele e diz "Ana ja vinculou a Mesa 7".
    const nomes = await this.nomesDeQuemVinculou(
      tenantId,
      recentes.map((item) => item.linkedBy),
    );
    const recent: CardMachineInboxRecentView[] = recentes.map((item) => ({
      itemId: item.id,
      providerPaymentId: item.providerPaymentId,
      amountCents: item.amountCents,
      status: item.status as CardMachineInboxRecentView['status'],
      goneReason: item.goneReason,
      linkMode: item.linkMode,
      linkedTo: item.receipt
        ? {
            billId: item.receipt.payment.billId,
            tableNumber: item.receipt.payment.bill.session?.table.code ?? null,
          }
        : null,
      linkedBy: item.linkedBy
        ? { userId: item.linkedBy, name: nomes.get(item.linkedBy) ?? null }
        : null,
      changedAt: item.updatedAt.toISOString(),
    }));

    // Conta do Mercado Pago que deixou de valer (desvinculada, revogada) com
    // historico na filial: a leitura continua, com a banda `revoked` (S201).
    const connection = options.revoked
      ? {
          state: 'revoked' as const,
          syncedAt: cursor?.syncedAt?.toISOString() ?? null,
          lastSuccessAt: cursor?.lastSuccessAt?.toISOString() ?? null,
          errorCode: cursor?.lastErrorCode ?? 'ACCOUNT_REVOKED',
        }
      : {
          state: bandaDaCaixa(cursor),
          syncedAt: cursor?.syncedAt?.toISOString() ?? null,
          lastSuccessAt: cursor?.lastSuccessAt?.toISOString() ?? null,
          errorCode: cursor?.lastErrorCode ?? null,
        };
    const revision = hashCurto([
      connection.state,
      ...items.map(
        (item) =>
          `${item.itemId}:${item.match.matchKind}:${item.match.targets
            .map(
              (target) =>
                `${target.billId}/${target.billSplitId ?? '-'}/${target.freeCents}`,
            )
            .join(',')}:${item.autoLinkHeld ? 'H' : ''}`,
      ),
      ...recent.map((item) => `${item.itemId}:${item.status}`),
      ...dispensados.map((item) => `D${item.id}`),
    ]);

    return {
      serverNow: now.toISOString(),
      revision,
      count: items.length,
      connection,
      items,
      recent,
      foot: {
        dismissed: {
          count: dispensados.length,
          amountCents: dispensados.reduce(
            (total, item) => total + item.amountCents,
            0,
          ),
          items: dispensados.slice(0, MAX_FOOT_ITEMS).map((item) => ({
            itemId: item.id,
            amountCents: item.amountCents,
            approvedAt: item.approvedAt.toISOString(),
            cardType: cardTypeOf(item.cardType),
            cardLast4: item.cardLast4,
            reason: item.dismissReason as string,
            note: item.dismissNote,
            dismissedBy: item.dismissedBy,
            dismissedAt: (item.dismissedAt as Date).toISOString(),
            canRestore:
              (item.dismissedAt as Date).getTime() >= inicioDoDia.getTime(),
          })),
        },
        expired: {
          count: vencidos.length,
          amountCents: vencidos.reduce(
            (total, item) => total + item.amountCents,
            0,
          ),
        },
      },
    };
  }

  /**
   * Os alvos do casamento (secao 4.2): TODA conta aberta, pedida ou paga em
   * parte da filial, uma linha por alvo (conta inteira, parte, saldo fora das
   * partes) com o livre de cada um. A conta sem mesa (balcao, entrega) entra
   * com `tableNumber` e `requestedAt` nulos: o pedido de conta e evento da
   * mesa, entao ela chega no maximo a exato aberto, duvida ou nada, e nunca ao
   * automatico (o motoboy que cobra a entrega na Mini acha a conta dela).
   */
  private async matchTargets(
    scope: CardMachineInboxScope,
    now: Date,
  ): Promise<InboxTargetInput[]> {
    const { tenantId, branchId } = scope;
    const contas = await this.prisma.bill.findMany({
      where: {
        tenantId,
        branchId,
        closedAt: null,
        status: {
          in: [
            BillStatus.OPEN,
            BillStatus.PAYMENT_REQUESTED,
            BillStatus.PARTIALLY_PAID,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_TARGET_BILLS,
      select: {
        id: true,
        status: true,
        createdAt: true,
        channel: true,
        tableSessionId: true,
        session: {
          select: { openedAt: true, table: { select: { code: true } } },
        },
        order: { select: { code: true } },
      },
    });
    if (contas.length === 0) return [];
    const billIds = contas.map((conta) => conta.id);
    const sessionIds = contas
      .map((conta) => conta.tableSessionId)
      .filter((id): id is string => id !== null);
    const [alvos, pedidos, vivas] = await Promise.all([
      billPaymentTargetsWithin(this.prisma, { tenantId, branchId, billIds }),
      sessionIds.length === 0
        ? Promise.resolve([])
        : this.prisma.tableSessionEvent.findMany({
            where: {
              tenantId,
              branchId,
              tableSessionId: { in: sessionIds },
              type: 'bill.payment_requested',
              createdAt: { lte: now },
            },
            orderBy: { createdAt: 'desc' },
            select: { tableSessionId: true, createdAt: true },
          }),
      this.prisma.paymentCharge.findMany({
        where: {
          tenantId,
          branchId,
          billId: { in: billIds },
          status: { in: LIVE_PAYMENT_CHARGE_STATUSES },
        },
        select: { billId: true, billSplitId: true },
      }),
    ]);
    const pedidaEm = new Map<string, Date>();
    for (const evento of pedidos) {
      if (!pedidaEm.has(evento.tableSessionId)) {
        pedidaEm.set(evento.tableSessionId, evento.createdAt);
      }
    }
    const comViva = new Set(
      vivas.map((charge) => `${charge.billId}:${charge.billSplitId ?? '-'}`),
    );
    const resultado: InboxTargetInput[] = [];
    for (const conta of contas) {
      const pedida =
        conta.status === BillStatus.PAYMENT_REQUESTED ||
        conta.status === BillStatus.PARTIALLY_PAID;
      for (const alvo of alvos.get(conta.id) ?? ([] as BillPaymentTarget[])) {
        resultado.push({
          ...alvo,
          billStatus: conta.status,
          tableNumber: conta.session?.table.code ?? null,
          tableSessionId: conta.tableSessionId,
          channel: conta.channel,
          orderCode: conta.order?.code ?? null,
          requestedAt:
            pedida && conta.tableSessionId
              ? (pedidaEm.get(conta.tableSessionId) ?? null)
              : null,
          openedAt: conta.session?.openedAt ?? conta.createdAt,
          liveTerminal: comViva.has(`${conta.id}:${alvo.billSplitId ?? '-'}`),
        });
      }
    }
    return resultado;
  }

  /**
   * As cobrancas Orders da filial que ainda podem ser o cartao que apareceu
   * (passo 0 da secao 4.2): vivas, ou em vigia de nao confirmado.
   */
  private async liveOrdersCharges(
    scope: CardMachineInboxScope,
    now: Date,
  ): Promise<InboxOrdersCharge[]> {
    const charges = await this.prisma.paymentCharge.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        rail: PaymentChargeRail.TERMINAL,
        terminalProtocol: 'orders',
        OR: [
          { status: PaymentChargeStatus.PENDING },
          { terminalWatchUntil: { gt: now } },
        ],
      },
      select: {
        id: true,
        amountCents: true,
        terminalDispatchedAt: true,
        createdAt: true,
        terminalDeviceId: true,
      },
      take: 100,
    });
    if (charges.length === 0) return [];
    const devices = [
      ...new Set(
        charges
          .map((charge) => charge.terminalDeviceId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const terminais =
      devices.length === 0
        ? []
        : await this.prisma.paymentTerminal.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              deviceId: { in: devices },
            },
            select: { deviceId: true, label: true },
          });
    const apelido = new Map(
      terminais.map((terminal) => [terminal.deviceId, terminal.label]),
    );
    return charges.map((charge) => ({
      chargeId: charge.id,
      amountCents: charge.amountCents,
      dispatchedAt: charge.terminalDispatchedAt ?? charge.createdAt,
      terminalName: charge.terminalDeviceId
        ? (apelido.get(charge.terminalDeviceId) ?? null)
        : null,
    }));
  }

  /** Debito/credito na maquininha anotado a mao, sem comprovante e sem estorno. */
  private async manualTwins(
    scope: CardMachineInboxScope,
    now: Date,
  ): Promise<InboxManualTwin[]> {
    const registros = await this.prisma.externalPaymentRecord.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        method: {
          in: [PaymentMethod.DEBIT_MACHINE, PaymentMethod.CREDIT_MACHINE],
        },
        createdAt: { gte: new Date(now.getTime() - TWIN_LOOKBACK_MS) },
        cardMachineReceipt: { is: null },
        reversals: { none: {} },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        billId: true,
        billSplitId: true,
        amountCents: true,
        method: true,
        createdAt: true,
        bill: {
          select: {
            tableSessionId: true,
            session: { select: { table: { select: { code: true } } } },
          },
        },
      },
    });
    // Quando a conta de cada registro foi pedida pela ultima vez (o mesmo
    // evento dos alvos). A conta ja quitada pelo registro conta: o pedido
    // aconteceu antes dele, e e ele que diz se o registro e da mesa do cartao.
    const sessionIds = [
      ...new Set(
        registros
          .map((registro) => registro.bill.tableSessionId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const pedidos =
      sessionIds.length === 0
        ? []
        : await this.prisma.tableSessionEvent.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              tableSessionId: { in: sessionIds },
              type: 'bill.payment_requested',
              createdAt: { lte: now },
            },
            orderBy: { createdAt: 'desc' },
            select: { tableSessionId: true, createdAt: true },
          });
    const pedidaEm = new Map<string, Date>();
    for (const evento of pedidos) {
      if (!pedidaEm.has(evento.tableSessionId)) {
        pedidaEm.set(evento.tableSessionId, evento.createdAt);
      }
    }
    return registros.map((registro) => ({
      paymentId: registro.id,
      billId: registro.billId,
      billSplitId: registro.billSplitId,
      amountCents: registro.amountCents,
      method:
        registro.method === PaymentMethod.CREDIT_MACHINE
          ? 'CREDIT_MACHINE'
          : 'DEBIT_MACHINE',
      createdAt: registro.createdAt,
      tableNumber: registro.bill.session?.table.code ?? null,
      requestedAt: registro.bill.tableSessionId
        ? (pedidaEm.get(registro.bill.tableSessionId) ?? null)
        : null,
    }));
  }

  /**
   * Os itens abertos que a passada reavalia: o que ja tem comprovante (nesta
   * filial vira LINKED; em outra, GONE), o que virou cobranca integrada (GONE,
   * "era da Smart") e o que esperava uma cobranca Orders que ja acabou (sai
   * da espera; se o id do pagamento for o dela, GONE).
   */
  private async reevaluateOpen(
    scope: CardMachineInboxScope,
    now: Date,
  ): Promise<{ gone: number; linked: number; released: number }> {
    const { tenantId, branchId } = scope;
    const abertos = await this.prisma.cardMachineInboxItem.findMany({
      where: { tenantId, branchId, status: 'OPEN' },
      select: {
        id: true,
        providerPaymentId: true,
        terminalSuspectChargeId: true,
      },
      take: 500,
    });
    if (abertos.length === 0) return { gone: 0, linked: 0, released: 0 };
    const taken = await this.alreadyTaken(
      tenantId,
      abertos.map((item) => item.providerPaymentId),
    );
    const suspeitas = [
      ...new Set(
        abertos
          .map((item) => item.terminalSuspectChargeId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const cobrancas =
      suspeitas.length === 0
        ? []
        : await this.prisma.paymentCharge.findMany({
            where: { tenantId, branchId, id: { in: suspeitas } },
            select: {
              id: true,
              status: true,
              terminalWatchUntil: true,
              providerChargeId: true,
            },
          });
    const cobrancaPorId = new Map(
      cobrancas.map((charge) => [charge.id, charge]),
    );
    let gone = 0;
    let linked = 0;
    let released = 0;
    for (const item of abertos) {
      const recibo = taken.receipts.get(item.providerPaymentId);
      if (recibo && recibo.branchId === branchId) {
        const feito = await this.prisma.cardMachineInboxItem.updateMany({
          where: { tenantId, branchId, id: item.id, status: 'OPEN' },
          data: {
            status: 'LINKED',
            linkMode: 'TAP',
            linkedReceiptId: recibo.id,
            linkedBy: recibo.linkedBy,
            linkedAt: recibo.createdAt,
          },
        });
        linked += feito.count;
        continue;
      }
      if (recibo || taken.charges.has(item.providerPaymentId)) {
        const feito = await this.prisma.cardMachineInboxItem.updateMany({
          where: { tenantId, branchId, id: item.id, status: 'OPEN' },
          data: {
            status: 'GONE',
            goneReason: recibo ? 'OTHER_BRANCH' : 'TERMINAL_CHARGE',
            goneAt: now,
          },
        });
        gone += feito.count;
        continue;
      }
      const cobranca = item.terminalSuspectChargeId
        ? cobrancaPorId.get(item.terminalSuspectChargeId)
        : undefined;
      if (!cobranca) continue;
      const viva =
        cobranca.status === PaymentChargeStatus.PENDING ||
        (cobranca.terminalWatchUntil !== null &&
          cobranca.terminalWatchUntil.getTime() > now.getTime());
      if (viva) continue;
      if (cobranca.providerChargeId === item.providerPaymentId) {
        const feito = await this.prisma.cardMachineInboxItem.updateMany({
          where: { tenantId, branchId, id: item.id, status: 'OPEN' },
          data: { status: 'GONE', goneReason: 'TERMINAL_CHARGE', goneAt: now },
        });
        gone += feito.count;
        continue;
      }
      const solto = await this.prisma.cardMachineInboxItem.updateMany({
        where: {
          tenantId,
          branchId,
          id: item.id,
          status: 'OPEN',
          terminalSuspectChargeId: cobranca.id,
        },
        data: { terminalSuspectChargeId: null },
      });
      released += solto.count;
    }
    return { gone, linked, released };
  }

  /**
   * Ja e de alguem? Comprovante em qualquer filial do tenant (a mesma conta do
   * Mercado Pago pode servir duas filiais) ou cobranca do proprio MaWall com o
   * mesmo id de pagamento.
   */
  private async alreadyTaken(
    tenantId: string,
    providerPaymentIds: string[],
  ): Promise<{
    receipts: Map<string, ReceiptHit>;
    charges: Set<string>;
  }> {
    if (providerPaymentIds.length === 0) {
      return { receipts: new Map(), charges: new Set() };
    }
    const [receipts, charges] = await Promise.all([
      this.prisma.cardMachineReceipt.findMany({
        where: {
          tenantId,
          provider: MERCADOPAGO_PROVIDER,
          providerPaymentId: { in: providerPaymentIds },
        },
        select: {
          id: true,
          branchId: true,
          providerPaymentId: true,
          linkedBy: true,
          createdAt: true,
        },
      }),
      this.prisma.paymentCharge.findMany({
        where: { tenantId, providerChargeId: { in: providerPaymentIds } },
        select: { providerChargeId: true },
      }),
    ]);
    return {
      receipts: new Map(
        receipts.map((receipt) => [receipt.providerPaymentId, receipt]),
      ),
      charges: new Set(
        charges
          .map((charge) => charge.providerChargeId)
          .filter((id): id is string => id !== null),
      ),
    };
  }
}
