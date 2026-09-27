import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CourierPayModel, PaymentMethod, Prisma } from '@prisma/client';
import { resolveBranchDateRange } from '@restaurant-os/money-core';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { courierDomainActor } from '../auth/domain-actor';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockDeliveryForUpdate,
} from '../database/transaction-locks';
import { publicStoreTokenKeyring } from '../public-store/public-store-token-keyring';
import { RealtimeService } from '../realtime/realtime.service';
import type { CourierRunContext } from './courier-link.guard';
import {
  courierPayForDelivery,
  courierPayTotal,
  type CourierPayResult,
  type CourierPayTotal,
} from './courier-pay';
import {
  buildCourierRunView,
  COURIER_LINK_TTL_MS,
  COURIER_POSITION_FRESH_MS,
  courierLinkMessage,
  courierLinkPath,
  courierPortalOrigin,
  derivedCourierLinkToken,
  hashRunToken,
  readItemLines,
  readReturnState,
  returnDueFrom,
  type CourierDeclaredPaymentMethod,
  type CourierReturnState,
  usableCourierPosition,
} from './courier-run';
import {
  stopPayment,
  type CourierStopPayment,
  type CourierStopPaymentMethod,
} from './courier-stop-payment';
import {
  codigoConfere,
  codigoPendente,
  MAX_TENTATIVAS,
  normalizarCodigoDigitado,
} from './delivery-door-code';
import { DeliveryService } from './delivery.service';
import type { DeliveryConfig } from './delivery-zones';
import type { PhysicalEffectsOutcome } from './physical-completion';
import { CourierJourneyService } from './courier-journey.service';
import { lockCourierJourney } from './courier-journey-lock';
import {
  journeyCoordinate,
  type CourierTrackingView,
  type JourneyCoordinate,
} from './courier-journey';

/*
 * `stopPayment` e os dois tipos dela moram em `courier-stop-payment.ts` desde
 * 19/09/2026, porque o despacho tambem passou a precisar da conta. Ficam
 * reexportados aqui para nao quebrar quem ja lia deste arquivo.
 */
export { stopPayment };
export type { CourierStopPayment, CourierStopPaymentMethod };

/** Por onde o link foi enviado. `CLOUD_API` e a fase 2 (Meta), ainda sem escritor. */
export type CourierLinkVia = 'WA_ME' | 'CLOUD_API';

/**
 * O QUE O MOTOBOY DECLARA JUNTO DO "ENTREGUEI" (26/09/2026).
 *
 * Os dois campos sao opcionais porque a declaracao e opcional: o toque sem
 * corpo continua sendo a entrega. `tenderedCents` e a nota que o cliente
 * estendeu e so faz sentido em dinheiro — a regra e cobrada em
 * `reportDelivered`, nao aqui, para que o spec de unidade a prove.
 */
export type CourierDeliveredDeclaration = {
  paymentMethod?: CourierDeclaredPaymentMethod;
  tenderedCents?: number;
};

/** A declaracao depois de conferida: forma sempre presente, nota so em dinheiro. */
type CourierDeclarationWrite = {
  paymentMethod: CourierDeclaredPaymentMethod;
  tenderedCents: number | null;
};

/** Quantas entregas encerradas o portal lista. Agregados usam a janela inteira. */
const HISTORY_ROWS = 50;
/** Teto de linhas lidas para os agregados de 30 dias. */
const PERIOD_ROWS = 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
/**
 * Por quanto tempo a vista ainda conta que a loja confirmou o retorno.
 *
 * Sem esta janela `run.returnedAt` era codigo morto: a consulta de paradas so
 * traz `DELIVERED` com `returnedAt` nulo, entao o campo nascia nulo e morria
 * nulo — o motoboy nunca lia que a loja fechou a volta dele. Duas horas
 * cobrem o fim do turno sem transformar a tela num historico de retornos.
 */
const RETURN_CONFIRMED_WINDOW_MS = 2 * 60 * 60 * 1_000;

/**
 * Origem do app publico em desenvolvimento, quando `PUBLIC_STORE_ORIGIN` esta
 * vazia: a mesma porta que o painel assume para a loja (`StorefrontPanel`).
 * Em producao nao ha fallback — origem ausente e erro dito em voz alta.
 */
const DEV_PORTAL_ORIGIN = 'http://localhost:5176';

/**
 * O QUE O MOTOBOY GANHOU NA JANELA — com o modelo, e discriminado.
 *
 * O tipo era `{ cents: number, ... }` sempre, e o portal leu `cents` de um
 * turno em que NADA tinha valor calculado: "SEU PAGAMENTO R$ 0,00" em fonte
 * gigante para uma pessoa que trabalhou tres entregas. Agora o total vem de
 * `CourierPayTotal`, que so tem `cents` quando nada ficou pendente — o portal
 * nao consegue mais imprimir um numero que o servidor nunca disse.
 *
 * O motivo viaja como objeto (`codigo` + frase pt-BR): o portal nao tem
 * catalogo de traducao e mostra `motivo` direto, enquanto o painel da loja
 * monta a frase pelo `codigo`.
 */
export type CourierPortalPay = { model: CourierPayModel } & CourierPayTotal;

export type CourierPortalPeriod = {
  /** Entregas BAIXADAS pelo operador na janela. */
  delivered: number;
  /** Entregas que o motoboy relatou e o operador ainda nao baixou. */
  reported: number;
  /** Km rodados nas baixadas (ida+volta quando medida; so ida quando nao). */
  km: number;
  pay: CourierPortalPay;
};

export type CourierPortalStop = {
  deliveryId: string;
  code: string;
  sequence: number | null;
  status: string;
  customerName: string;
  address: string;
  neighborhood: string | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
  note: string | null;
  dispatchedAt: string | null;
  items: Array<{ name: string; quantity: number }>;
  /**
   * Como o cliente paga nesta porta — e, desde 26/09/2026, o que o motoboy ja
   * DECLAROU sobre isso (`declared`) e se a tela deve perguntar junto do
   * "Entreguei" (`needsDeclaration`). Nenhum total de faturamento a mais do
   * que a linha "quanto receber" que sempre desceu.
   */
  payment: CourierStopPayment;
  arrivedAt: string | null;
  courierReportedDeliveredAt: string | null;
  deliveredAt: string | null;
  /**
   * O RESTAURANTE JA CONFERIU ESTA PARADA? — a unica fonte disso e `settledAt`.
   *
   * Ate 19/09/2026 o portal deduzia isso de `deliveredAt`/`status`, e estava
   * certo: so a baixa do operador produzia os dois. Com o toque do motoboy
   * marcando a entrega, essa deducao passaria a dizer "confirmada pelo
   * restaurante" no segundo em que o PROPRIO MOTOBOY tocou, com o dinheiro
   * ainda no bolso dele, na rua — e, junto, colapsaria o cartao, escondendo o
   * endereco de uma entrega que pode estar na mochila por causa de um toque
   * errado. O booleano vem do servidor porque so ele tem o campo.
   */
  settled: boolean;
  /**
   * ESTA PARADA AINDA PRECISA DO CODIGO DA PORTA?
   *
   * UM BOOLEANO, E NUNCA O CODIGO. Este objeto desce inteiro como JSON para o
   * celular do entregador: um `deliveryCode` aqui seria lido por ele antes de
   * tocar qualquer campainha, e o codigo deixaria de provar presenca — que e a
   * unica coisa que ele existe para provar. A comparacao mora no servidor,
   * em `verifyDeliveryCode`, e a guarda do toque em `reportDelivered`.
   *
   * Vira `false` sozinho quando o motoboy acerta ou quando a loja libera:
   * a tela troca o campo pelo botao sem precisar saber por que.
   */
  requiresCode: boolean;
  canArrive: boolean;
  canDeliver: boolean;
};

export type CourierPortalHistoryItem = {
  deliveryId: string;
  code: string;
  neighborhood: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  km: number;
  kmIncludesReturn: boolean;
  payCents: number | null;
  payReason: string | null;
};

/**
 * O QUE O PORTAL MOSTRA. Chaves fixas, em qualquer estado — a tela do celular
 * nao pode ler `undefined` onde esperava um horario.
 */
export type CourierPortalView = {
  serverNow: string;
  positionFreshMinutes: number;
  courier: { name: string; status: string };
  /**
   * `timezone` e o fuso IANA da FILIAL, e nao uma decoracao: o total de "Hoje"
   * e somado pelo dia civil dela (`resolveBranchDateRange`), e sem mandar o
   * fuso junto a tela filtra a lista pelo relogio do APARELHO — um pedido
   * despachado 23:52 e entregue 00:07 vira "1 entrega · R$ 8,00" logo acima de
   * "Nenhuma entrega hoje", na tela em que o motoboy confere o que ganhou.
   */
  branch: {
    name: string;
    phone: string | null;
    timezone: string;
    address: string | null;
    lat: number | null;
    lng: number | null;
  };
  tracking: CourierTrackingView;
  run: {
    stops: CourierPortalStop[];
    remaining: number;
  } & CourierReturnState;
  today: CourierPortalPeriod;
  period: { days7: CourierPortalPeriod; days30: CourierPortalPeriod };
  history: CourierPortalHistoryItem[];
};

/**
 * O RECIBO DA BATIDA DE POSICAO — de proposito, nao a vista.
 *
 * `serverNow` vai junto porque o relogio que decide "atrasado" e o do
 * servidor: a tela acerta o dela sem precisar remontar a corrida inteira.
 */
export type CourierPositionReceipt = {
  ok: true;
  serverNow: string;
};

/**
 * A projecao das entregas ENCERRADAS: nunca nome, telefone nem endereco.
 *
 * Os tres carimbos da volta entram aqui (18/09/2026) para que a vista possa
 * dizer "retorno confirmado as HH:MM" sem uma sexta consulta: a linha ja e
 * lida para o historico e para os agregados, e carimbo de volta nao e dado de
 * cliente — e o trabalho do proprio entregador.
 */
const HISTORY_SELECT = {
  id: true,
  code: true,
  neighborhood: true,
  status: true,
  dispatchedAt: true,
  deliveredAt: true,
  courierReportedDeliveredAt: true,
  courierReportedReturnAt: true,
  returnDueAt: true,
  returnedAt: true,
  distanceMeters: true,
  plannedLegMeters: true,
  returnDistanceMeters: true,
  totalTravelMeters: true,
  deliveryFeeCents: true,
} satisfies Prisma.DeliveryOrderSelect;

type HistoryRow = {
  id: string;
  code: string;
  neighborhood: string | null;
  status: string;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  courierReportedDeliveredAt: Date | null;
  courierReportedReturnAt: Date | null;
  returnDueAt: Date | null;
  returnedAt: Date | null;
  distanceMeters: number | null;
  plannedLegMeters: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
  deliveryFeeCents: number | null;
};

type PayConfig = {
  payModel: CourierPayModel;
  payFixedCents: number | null;
  payPerKmCents: number | null;
  payPercentBps: number | null;
  payZoneCents: number[];
};

/**
 * O LINK DO ENTREGADOR — emissao no painel e o portal que ele abre.
 *
 * Duas metades, e a fronteira entre elas e o ponto deste arquivo:
 *
 *   - O PAINEL (autenticado) emite, renova e revoga o link. O token cru so
 *     existe na resposta da emissao; o banco guarda o hash. Como o token e
 *     derivado do id da linha com o segredo do ambiente, o segundo envio
 *     reconstroi o MESMO link — e o que ja esta na conversa do motoboy
 *     continua valendo.
 *   - O PORTAL (anonimo, atras do `CourierLinkGuard`) le a corrida e grava
 *     chegada, entrega, retorno relatado e posicao. Desde 19/09/2026,
 *     "Entreguei" marca DELIVERED/deliveredAt, mas nao escreve `settledAt`
 *     nem `returnedAt` e nao libera o entregador. Desde 26/09/2026 o mesmo
 *     toque pode levar a DECLARACAO de como o cliente pagou
 *     (`courierDeclared*`), e o relato da volta tambem carimba a corrida
 *     (`DeliveryRun`). Dinheiro, acerto e disponibilidade continuam sendo
 *     decisoes do operador autenticado, no recolhimento.
 *
 * Toda consulta carrega `tenantId` e `branchId` da corrida resolvida, nunca
 * da URL; a entrega de outro entregador da mesma filial recebe o mesmo 404 da
 * entrega inexistente.
 */
@Injectable()
export class CourierLinkService {
  private readonly logger = new Logger(CourierLinkService.name);
  private readonly journeys: CourierJourneyService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    private readonly delivery: DeliveryService,
  ) {
    this.journeys = new CourierJourneyService(prisma);
  }

  setTracking(
    run: CourierRunContext,
    input: { enabled: boolean; consentVersion: string },
  ) {
    return this.journeys.setTracking(run, input);
  }

  readTracking(run: CourierRunContext) {
    return this.journeys.tracking(run);
  }

  readJourney(run: CourierRunContext, deliveryId: string) {
    return this.journeys.readJourney(run, deliveryId);
  }

  // ======================================================================
  // O PAINEL: emitir, consultar e revogar
  // ======================================================================

  /**
   * Garante um link VIVO para o entregador e devolve o que o operador manda.
   *
   * Cria a linha se nao ha nenhuma viva (ou se a ultima expirou/foi
   * revogada); se ha, renova `expiresAt` por mais 30 dias e conta o envio. O
   * token nao muda enquanto o link estiver vivo. `message` e o texto pronto
   * para o WhatsApp: filial, paradas em ordem (codigo + bairro) e o link na
   * ultima linha — sem preco e sem nome de cliente.
   */
  async issue(
    user: JwtPayload,
    courierId: string,
    via: CourierLinkVia = 'WA_ME',
    now: Date = new Date(),
  ) {
    const branchId = this.requireBranch(user);
    const courier = await this.findCourier(user.tenantId, branchId, courierId);
    if (!courier.isActive) {
      throw new ConflictException({
        code: 'COURIER_INACTIVE',
        message:
          'Este entregador está desativado. Reative o cadastro antes de mandar o link.',
      });
    }
    const origin = this.portalOrigin();
    const keyring = this.keyring();
    const expiresAt = new Date(now.getTime() + COURIER_LINK_TTL_MS);

    const live = await this.liveRun(user.tenantId, branchId, courier.id, now);
    let linkId: string;
    let token: string;
    let sentCount: number;
    if (live) {
      // O mesmo token de sempre, reconstruido do id. Se NENHUM segredo do
      // keyring reproduz o hash guardado (segredo rotacionado sem PREVIOUS,
      // ou linha antiga de token aleatorio), o link precisa trocar — e a
      // troca e explicita, com o hash novo gravado, nunca um link morto.
      const known = keyring.verification
        .map((secret) => derivedCourierLinkToken(live.id, secret))
        .find((candidate) => candidate.hash === live.tokenHash);
      const derived =
        known ?? derivedCourierLinkToken(live.id, keyring.current);
      const renewed = await this.prisma.courierRunToken.updateMany({
        where: {
          id: live.id,
          tenantId: user.tenantId,
          branchId,
          /*
           * A LINHA PRECISA CONTINUAR VIVA NA HORA DA ESCRITA.
           *
           * `liveRun` leu ha alguns milissegundos; entre a leitura e este
           * update outro operador pode ter revogado o link (celular perdido,
           * entregador desligado). Sem este predicado a renovacao empurrava
           * `expiresAt` numa linha REVOGADA sem limpar `revokedAt`: o operador
           * recebia um link para mandar no WhatsApp e o `CourierLinkGuard`
           * respondia 404 no primeiro toque. Revogado agora e `count === 0`, e
           * o caminho de `COURIER_LINK_CHANGED` manda tentar de novo — a
           * tentativa seguinte nao acha linha viva e EMITE OUTRO token, que e
           * a decisao que a revogacao pede.
           */
          revokedAt: null,
        },
        data: {
          tokenHash: derived.hash,
          expiresAt,
          sentAt: now,
          sentVia: via,
          sentCount: { increment: 1 },
        },
      });
      if (renewed.count !== 1) {
        throw new ConflictException({
          code: 'COURIER_LINK_CHANGED',
          message: 'O link deste entregador mudou. Tente de novo.',
        });
      }
      linkId = live.id;
      token = derived.token;
      sentCount = live.sentCount + 1;
    } else {
      linkId = randomUUID();
      const derived = derivedCourierLinkToken(linkId, keyring.current);
      await this.prisma.courierRunToken.create({
        data: {
          id: linkId,
          tenantId: user.tenantId,
          branchId,
          courierId: courier.id,
          tokenHash: derived.hash,
          expiresAt,
          sentAt: now,
          sentVia: via,
          sentCount: 1,
          createdBy: user.sub,
        },
      });
      token = derived.token;
      sentCount = 1;
    }

    const [branch, stops] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId: user.tenantId },
        select: { name: true },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          courierId: courier.id,
          status: { in: ['ASSIGNED', 'DISPATCHED'] },
        },
        select: { code: true, neighborhood: true, routeSeq: true },
        orderBy: [{ routeSeq: 'asc' }, { code: 'asc' }],
      }),
    ]);
    const href = `${origin}${courierLinkPath(token)}`;
    const message = courierLinkMessage({
      branchName: branch?.name ?? 'Sua loja',
      courierName: courier.name,
      stops: stops.map((stop) => ({
        code: stop.code,
        neighborhood: stop.neighborhood,
      })),
      href,
    });

    // So identificadores e contagens na trilha: o token e credencial e a
    // mensagem carrega o link — nenhum dos dois pode ficar em `AuditLog`.
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.link.sent',
      entity: 'CourierRunToken',
      entityId: linkId,
      metadata: {
        courierId: courier.id,
        sentVia: via,
        sentCount,
        expiresAt: expiresAt.toISOString(),
        stopsCount: stops.length,
        renewed: live !== null,
      },
    });

    return {
      href,
      expiresAt: expiresAt.toISOString(),
      message,
      sentAt: now.toISOString(),
      sentVia: via,
      sentCount,
    };
  }

  /** O estado do link, para a ficha do entregador. Nunca o token. */
  async status(user: JwtPayload, courierId: string, now: Date = new Date()) {
    const branchId = this.requireBranch(user);
    const courier = await this.findCourier(user.tenantId, branchId, courierId);
    const live = await this.liveRun(user.tenantId, branchId, courier.id, now);
    return {
      active: live !== null,
      expiresAt: live?.expiresAt.toISOString() ?? null,
      sentAt: live?.sentAt?.toISOString() ?? null,
      sentVia: live?.sentVia ?? null,
      sentCount: live?.sentCount ?? 0,
      lastSeenAt: live?.lastSeenAt?.toISOString() ?? null,
      lastPositionAt: live?.lastPositionAt?.toISOString() ?? null,
    };
  }

  /**
   * Revoga TODO link vivo do entregador. O proximo envio cria outro — com
   * outro id e, portanto, outro token: o link antigo morre de verdade.
   */
  async revoke(user: JwtPayload, courierId: string, now: Date = new Date()) {
    const branchId = this.requireBranch(user);
    const courier = await this.findCourier(user.tenantId, branchId, courierId);
    const revoked = await this.prisma.$transaction(async (tx) => {
      await lockCourierJourney(tx, {
        tenantId: user.tenantId,
        branchId,
        courierId: courier.id,
      });
      return tx.courierRunToken.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          courierId: courier.id,
          revokedAt: null,
        },
        data: { revokedAt: now, revokedBy: user.sub },
      });
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.link.revoked',
      entity: 'Courier',
      entityId: courier.id,
      metadata: { revoked: revoked.count },
    });
    return { ok: true as const, revoked: revoked.count };
  }

  // ======================================================================
  // O PORTAL: ler e relatar
  // ======================================================================

  /** A vista inteira do portal. Toca `lastSeenAt` — foi aberto agora. */
  async readRun(
    run: CourierRunContext,
    now: Date = new Date(),
  ): Promise<CourierPortalView> {
    const [courier, branch, active, closed, tracking] = await Promise.all([
      this.prisma.courier.findFirst({
        where: {
          id: run.courierId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        select: {
          name: true,
          status: true,
          isActive: true,
          payModel: true,
          payFixedCents: true,
          payPerKmCents: true,
          payPercentBps: true,
          payZoneCents: true,
        },
      }),
      this.prisma.branch.findFirst({
        where: { id: run.branchId, tenantId: run.tenantId },
        select: {
          name: true,
          publicStoreContactPhone: true,
          addressLabel: true,
          latitude: true,
          longitude: true,
          deliveryConfig: true,
          timezone: true,
          currency: true,
          locale: true,
        },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          OR: [
            { status: { in: ['ASSIGNED', 'DISPATCHED'] } },
            { status: 'DELIVERED', returnedAt: null },
          ],
        },
        select: {
          id: true,
          orderId: true,
          code: true,
          routeSeq: true,
          customerName: true,
          phone: true,
          addressLine: true,
          neighborhood: true,
          latitude: true,
          longitude: true,
          status: true,
          items: true,
          totalCents: true,
          paymentStatus: true,
          paymentMethod: true,
          // O QUE ELE DECLAROU NA PORTA (26/09/2026): entra em
          // `payment.declared`, e e o que faz `needsDeclaration` cair depois
          // do toque em vez de a tela perguntar de novo.
          courierDeclaredPaymentMethod: true,
          courierDeclaredTenderedCents: true,
          courierDeclaredAt: true,
          arrivedAt: true,
          courierReportedDeliveredAt: true,
          courierReportedReturnAt: true,
          returnDueAt: true,
          deliveredAt: true,
          // O ESTADO DO CODIGO DA PORTA — nunca o codigo em si. Ver a nota de
          // `requiresCode` em `CourierPortalStop`.
          deliveryCode: true,
          deliveryCodeVerifiedAt: true,
          deliveryCodeWaivedAt: true,
          // O CARIMBO QUE SEPARA "EU AVISEI" DE "A LOJA CONFERIU". Depois que
          // o toque passou a marcar a entrega, o status nao consegue mais
          // fazer essa distincao sozinho: os dois lados estao em DELIVERED.
          settledAt: true,
          returnedAt: true,
          dispatchedAt: true,
          distanceMeters: true,
          plannedLegMeters: true,
          returnDistanceMeters: true,
          totalTravelMeters: true,
          deliveryFeeCents: true,
          returnRouteDurationSec: true,
        },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          status: 'DELIVERED',
          // "FECHADO" QUER DIZER QUE A LOJA CONFERIU, e quem responde isso e
          // `settledAt`. Antes do toque do motoboy o status bastava, porque so
          // a baixa do operador produzia DELIVERED. Agora o proprio entregador
          // produz esse status, e sem esta linha o portal passaria a contar
          // como fechada — e a EXIBIR VALOR A RECEBER por — uma corrida que a
          // loja ainda nao conferiu. Numero de dinheiro que nasce do proprio
          // bolso de quem vai receber e briga marcada no fim do dia.
          settledAt: { not: null },
          deliveredAt: { gte: new Date(now.getTime() - 30 * DAY_MS) },
        },
        select: HISTORY_SELECT,
        orderBy: [{ deliveredAt: 'desc' }, { id: 'asc' }],
        take: PERIOD_ROWS,
      }),
      this.journeys.tracking(run),
    ]);
    // Entregador apagado ou desativado depois do envio: o link morre com o
    // mesmo 404 do token inexistente.
    if (!courier || !courier.isActive || !branch) {
      throw new NotFoundException('Link não encontrado');
    }

    await this.prisma.courierRunToken.updateMany({
      where: { id: run.linkId, tenantId: run.tenantId, branchId: run.branchId },
      data: { lastSeenAt: now },
    });

    /*
     * COMO CADA PARADA PAGA (decisao do dono, 18/09/2026). O troco PROMETIDO
     * e a intencao de pagamento moram no ticket do pedido publico; o que
     * falta da conta mora na `Bill`. DUAS consultas separadas, escopadas por
     * tenant+filial, e nenhum `include`: o guard de runtime do Prisma so
     * inspeciona linhas de topo, e uma linha trazida por travessia passaria
     * direto — a mesma regra do storefront, aplicada aqui por convencao.
     */
    const orderIds = active
      .map((row) => row.orderId)
      .filter((value): value is string => value !== null);
    const [tickets, bills] =
      orderIds.length === 0
        ? [[], []]
        : await Promise.all([
            this.prisma.publicOrderTicket.findMany({
              where: {
                tenantId: run.tenantId,
                branchId: run.branchId,
                orderId: { in: orderIds },
              },
              select: {
                orderId: true,
                paymentIntent: true,
                // O QUE O CLIENTE VAI ESTENDER NA MAO, e nao o troco.
                //
                // `cashChangeCents` continua vindo porque e o numero que a
                // loja usa; quem fala com o motoboy e `cashTenderedCents`.
                // Ver a nota de `changeForCents` em `stopPayment`.
                cashTenderedCents: true,
                cashChangeCents: true,
                customerNote: true,
                addressReference: true,
              },
            }),
            this.prisma.bill.findMany({
              where: {
                tenantId: run.tenantId,
                branchId: run.branchId,
                orderId: { in: orderIds },
              },
              select: { orderId: true, totalCents: true, paidCents: true },
            }),
          ]);
    const ticketByOrder = new Map(tickets.map((row) => [row.orderId, row]));
    const billByOrder = new Map(bills.map((row) => [row.orderId, row]));

    const view = buildCourierRunView({
      courierName: courier.name,
      origin:
        branch.latitude != null && branch.longitude != null
          ? { latitude: branch.latitude, longitude: branch.longitude }
          : null,
      deliveries: active,
    });
    const byId = new Map(active.map((row) => [row.id, row]));
    const stops: CourierPortalStop[] = view.stops.map((stop) => {
      const row = byId.get(stop.deliveryId);
      return {
        deliveryId: stop.deliveryId,
        code: stop.code,
        sequence: stop.sequence,
        status: stop.status,
        customerName: stop.customerName,
        address: stop.addressLine,
        neighborhood: stop.neighborhood,
        phone: stop.phone,
        lat: journeyCoordinate(row?.latitude, row?.longitude)?.lat ?? null,
        lng: journeyCoordinate(row?.latitude, row?.longitude)?.lng ?? null,
        note: row?.orderId
          ? [
              ticketByOrder.get(row.orderId)?.customerNote,
              ticketByOrder.get(row.orderId)?.addressReference,
            ]
              .filter(Boolean)
              .join(' · ') || null
          : null,
        dispatchedAt: row?.dispatchedAt?.toISOString() ?? null,
        items: readItemLines(row?.items),
        payment: stopPayment(
          row,
          row?.orderId ? ticketByOrder.get(row.orderId) : undefined,
          row?.orderId ? billByOrder.get(row.orderId) : undefined,
        ),
        arrivedAt: stop.arrivedAt,
        courierReportedDeliveredAt: stop.courierReportedDeliveredAt,
        deliveredAt: stop.deliveredAt,
        settled: row?.settledAt != null,
        // A MESMA frase do painel e da baixa, importada em vez de repetida:
        // tres copias da mesma pergunta sao tres chances de discordarem, e
        // quem paga a discordancia e o motoboy parado na porta.
        requiresCode: row ? codigoPendente(row) : false,
        canArrive: stop.canArrive,
        canDeliver: stop.canDeliver,
      };
    });

    const payConfig: PayConfig = {
      payModel: courier.payModel,
      payFixedCents: courier.payFixedCents,
      payPerKmCents: courier.payPerKmCents,
      payPercentBps: courier.payPercentBps,
      payZoneCents: courier.payZoneCents,
    };
    const regionalization = {
      locale: branch.locale,
      currency: branch.currency,
    };
    const payFor = (row: HistoryRow): CourierPayResult =>
      courierPayForDelivery(
        payConfig,
        {
          totalTravelMeters: row.totalTravelMeters,
          outboundMeters: row.distanceMeters ?? row.plannedLegMeters,
          deliveryFeeCents: row.deliveryFeeCents,
        },
        branch.deliveryConfig as DeliveryConfig | null,
        regionalization,
      );
    const localDay = resolveBranchDateRange({ timeZone: branch.timezone, now });
    // As entregas de hoje ja baixadas mas ainda nao retornadas estao em
    // `active` E em `closed` (status DELIVERED nos dois): o mapa por id
    // impede que contem duas vezes.
    const closedById = new Map(closed.map((row) => [row.id, row]));
    const period = (since: Date): CourierPortalPeriod => {
      const delivered = [...closedById.values()].filter(
        (row) => row.deliveredAt && row.deliveredAt >= since,
      );
      /*
       * "EU AVISEI E A LOJA AINDA NAO CONFERIU" — e essa pergunta e de
       * ACERTO, nao de status.
       *
       * Este contador existe exatamente para o estado que o toque do motoboy
       * cria. Enquanto ele perguntava por `DISPATCHED`, a resposta virou zero
       * permanente no mesmo commit em que o toque passou a gravar `DELIVERED`:
       * a conjuncao nunca mais casaria, sem erro nenhum, e o numero que o
       * entregador le no proprio bolso para saber o que esta pendente com a
       * loja sumiria em silencio.
       */
      const reported = active.filter(
        (row) =>
          row.settledAt === null &&
          row.courierReportedDeliveredAt !== null &&
          row.courierReportedDeliveredAt >= since,
      ).length;
      const meters = delivered.reduce(
        (sum, row) => sum + travelledMeters(row),
        0,
      );
      const total = courierPayTotal(delivered.map(payFor));
      return {
        delivered: delivered.length,
        reported,
        km: kilometres(meters),
        pay: { model: courier.payModel, ...total },
      };
    };

    /*
     * O QUE A LOJA JA FECHOU, nas ultimas duas horas.
     *
     * A consulta de paradas (`active`) so traz `DELIVERED` com `returnedAt`
     * nulo — por construcao, a confirmacao do operador nunca chegava a vista.
     * Estas linhas ja vieram em `closed`: filtra-las custa zero consulta e
     * nenhuma PII a mais (`HISTORY_SELECT` nao tem nome, telefone nem
     * endereco), e so alimentam `readReturnState`, nunca as paradas.
     */
    const justReturned = closed.filter(
      (row) =>
        row.returnedAt !== null &&
        row.returnedAt.getTime() >= now.getTime() - RETURN_CONFIRMED_WINDOW_MS,
    );

    return {
      serverNow: now.toISOString(),
      positionFreshMinutes: Math.round(COURIER_POSITION_FRESH_MS / 60_000),
      courier: { name: courier.name, status: courier.status },
      tracking,
      branch: {
        name: branch.name,
        phone: branch.publicStoreContactPhone,
        timezone: branch.timezone,
        address: branch.addressLabel,
        lat: journeyCoordinate(branch.latitude, branch.longitude)?.lat ?? null,
        lng: journeyCoordinate(branch.latitude, branch.longitude)?.lng ?? null,
      },
      run: {
        stops,
        remaining: view.remaining,
        ...readReturnState([...active, ...justReturned], now),
      },
      today: period(localDay.startAt),
      period: {
        days7: period(new Date(now.getTime() - 7 * DAY_MS)),
        days30: period(new Date(now.getTime() - 30 * DAY_MS)),
      },
      history: closed.slice(0, HISTORY_ROWS).map((row) => {
        const pay = payFor(row);
        return {
          deliveryId: row.id,
          code: row.code,
          neighborhood: row.neighborhood,
          dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
          deliveredAt: row.deliveredAt?.toISOString() ?? null,
          km: kilometres(travelledMeters(row)),
          kmIncludesReturn:
            row.totalTravelMeters != null || row.returnDistanceMeters != null,
          payCents: pay.calculado ? pay.cents : null,
          payReason: pay.calculado ? null : pay.motivo,
        };
      }),
    };
  }

  /**
   * A ultima posicao fica na linha do link. Com autorizacao separada e
   * versionada, amostras precisas tambem alimentam a trilha limitada; sem
   * ela, nenhum trajeto e guardado. Distancia observada nunca muda dinheiro.
   *
   * ===== POR QUE ESTA ROTA NAO DEVOLVE A VISTA (18/09/2026) =====
   *
   * A batida chega DUAS VEZES POR MINUTO enquanto a pagina do motoboy esta
   * aberta, por entregador. Devolver a vista fazia cada batida disparar
   * `readRun`: seis consultas, tres periodos sobre ate mil linhas com calculo
   * de remuneracao POR LINHA e mais cinquenta do historico — perto de tres mil
   * calculos de pagamento para gravar duas coordenadas. A tela ja recarrega a
   * vista no seu proprio ritmo; o que ela precisa desta resposta e so o
   * relogio do servidor, que e quem decide "atrasado".
   */
  async reportPosition(
    run: CourierRunContext,
    input: {
      lat: unknown;
      lng: unknown;
      accuracyMeters?: unknown;
      recordedAt?: unknown;
    },
    now: Date = new Date(),
  ): Promise<CourierPositionReceipt> {
    const position = usableCourierPosition(input.lat, input.lng);
    if (!position) {
      throw new BadRequestException({
        code: 'COURIER_POSITION_UNUSABLE',
        message: 'Posição inválida.',
      });
    }
    await this.prisma.courierRunToken.updateMany({
      where: { id: run.linkId, tenantId: run.tenantId, branchId: run.branchId },
      data: {
        lastLatitude: position.latitude,
        lastLongitude: position.longitude,
        lastPositionAt: now,
        lastSeenAt: now,
      },
    });
    await this.journeys.record(run, input, now);
    this.emit(run, 'courier.position', {
      courierId: run.courierId,
      lat: position.latitude,
      lng: position.longitude,
      at: now.toISOString(),
    });
    return { ok: true, serverNow: now.toISOString() };
  }

  /**
   * "Cheguei": grava `arrivedAt` (e o ponto, quando ha posicao conhecida) UMA
   * vez. O toque repetido nao reescreve a hora — e a unica medida nova que a
   * tela produz.
   *
   * REPETICAO E CONTRADICAO NAO SAO A MESMA COISA, e um `if` unico as
   * confundia: quando a parada ja tinha "Entreguei" relatado, o relato caia
   * fora do bloco, nao gravava, nao chamava `announceCourierReport` e ainda
   * assim devolvia 200 com a vista. Nada mudava no painel (nao havia evento) e
   * nada era dito no celular (a resposta era sucesso) — o relato sumia entre
   * os dois. Agora os dois casos se separam:
   *
   *   - `arrivedAt` JA gravado: repeticao legitima (o dedo tocou duas vezes a
   *     mesma coisa, ou a vista do celular atrasou). Devolve a vista, como
   *     antes, mesmo que "Entreguei" ja tenha vindo depois.
   *   - `courierReportedDeliveredAt` gravado SEM chegada: contradicao — a
   *     parada foi entregue sem nunca ter sido "alcancada", e o servidor nao
   *     tem onde guardar essa chegada. Recusa com 409 e codigo proprio, o
   *     mesmo desenho de `reportReturn` com `COURIER_RUN_STOPS_PENDING`.
   *
   * O TOQUE DUPLO POR REDE LENTA NAO CHEGA AQUI DUAS VEZES: a chave do portal
   * e deterministica (`courier.arrived.<deliveryId>`, em
   * `apps/menu/src/courier/api.ts`) e o kernel de idempotencia responde o
   * replay relendo a vista, sem reentrar neste metodo. O 409 so aparece para
   * um "Cheguei" genuinamente fora de ordem.
   */
  async reportArrived(
    run: CourierRunContext,
    deliveryId: string,
    now: Date = new Date(),
  ) {
    const delivery = await this.findOwnDelivery(run, deliveryId);
    if (delivery.arrivedAt === null && delivery.courierReportedDeliveredAt) {
      throw new ConflictException({
        code: 'COURIER_RUN_STOP_ALREADY_REPORTED',
        message:
          'Esta parada já foi relatada como entregue; "Cheguei" não se aplica mais a ela.',
      });
    }
    if (
      delivery.status === 'DISPATCHED' &&
      delivery.arrivedAt === null &&
      delivery.courierReportedDeliveredAt === null
    ) {
      const link = await this.prisma.courierRunToken.findFirst({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        select: {
          lastLatitude: true,
          lastLongitude: true,
          lastPositionAt: true,
        },
      });
      const positionAge = link?.lastPositionAt
        ? now.getTime() - link.lastPositionAt.getTime()
        : Number.POSITIVE_INFINITY;
      const arrivalPosition: JourneyCoordinate | null =
        positionAge >= 0 && positionAge <= COURIER_POSITION_FRESH_MS
          ? journeyCoordinate(link?.lastLatitude, link?.lastLongitude)
          : null;
      const updated = await this.prisma.deliveryOrder.updateMany({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          status: 'DISPATCHED',
          arrivedAt: null,
        },
        data: {
          arrivedAt: now,
          arrivedLatitude: arrivalPosition?.lat ?? null,
          arrivedLongitude: arrivalPosition?.lng ?? null,
        },
      });
      if (updated.count === 1) {
        await this.touch(run, now);
        this.delivery.announceCourierReport(
          run.tenantId,
          run.branchId,
          delivery.id,
        );
      }
    }
    return this.readRun(run, now);
  }

  /**
   * O MOTOBOY DIGITA O CODIGO QUE O CLIENTE LEU NA PORTA.
   *
   * ROTA PROPRIA, E ISSO NAO E ARRUMACAO: o codigo NAO PODE viajar no corpo do
   * "Entreguei". Aquele toque passa pelo kernel de idempotencia com uma chave
   * deterministica do proprio celular (`courier.delivered.<id>`), e o kernel
   * recusa a mesma chave com corpo diferente. Um digito errado prenderia a
   * entrega: a segunda tentativa levaria 409 de idempotencia em vez de "codigo
   * errado, tente de novo", e o codigo trancaria justamente a entrega
   * legitima. A rota propria tem recibo como as irmas (o interceptor global
   * exige politica em toda mutacao), so que com chave SORTEADA a cada envio:
   * cada "Conferir" e um comando novo, e errar volta a ser so errar.
   *
   * ESTE METODO LANCA, e quem chama e que decide o que fazer com a excecao. O
   * controlador do portal NAO deixa a recusa subir de dentro da transacao do
   * kernel — se deixasse, o rollback levaria junto o `deliveryCodeAttempts`
   * que a linha abaixo acabou de cobrar, e o contador nunca sairia de zero.
   * Ver `CourierCodeRefusal` em `courier-link-public.controller.ts`.
   *
   * O CONTADOR E POR ENTREGA E FALHA FECHADO. O limite de 20/min do Throttler
   * e por ORIGEM, e o proprio `CheckoutAttemptGuard` desta casa documenta que
   * rotacao de IP o derrota: contra seis digitos ele nao e protecao. O CAS
   * incrementa a tentativa ANTES de responder, na mesma escrita que a consome,
   * e quando ele afeta zero linhas a resposta e recusa — nunca "deixa passar
   * porque o banco nao respondeu".
   */
  async verifyDeliveryCode(
    run: CourierRunContext,
    deliveryId: string,
    codigoDigitado: string,
    now: Date = new Date(),
  ) {
    const delivery = await this.findOwnDelivery(run, deliveryId);

    // Ja liberada pela loja, ja conferida, ou nunca exigiu: a tela nao deveria
    // ter chegado aqui, e responder "ok" e mais honesto que inventar um erro.
    if (
      delivery.deliveryCode === null ||
      delivery.deliveryCodeVerifiedAt !== null ||
      delivery.deliveryCodeWaivedAt !== null
    ) {
      return { ok: true as const, restantes: MAX_TENTATIVAS };
    }

    if (delivery.deliveryCodeAttempts >= MAX_TENTATIVAS) {
      throw new ConflictException({
        code: 'DELIVERY_CODE_LOCKED',
        message:
          'As tentativas acabaram. Peça para a loja liberar esta entrega.',
      });
    }

    const digitado = normalizarCodigoDigitado(codigoDigitado);
    if (codigoConfere(digitado, delivery.deliveryCode)) {
      const aceito = await this.prisma.deliveryOrder.updateMany({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          deliveryCodeVerifiedAt: null,
        },
        data: { deliveryCodeVerifiedAt: now },
      });
      // Perder esta corrida significa que outro toque ja conferiu o MESMO
      // codigo no mesmo instante: o resultado e o mesmo, e recusar seria
      // inventar um erro onde houve sucesso.
      if (aceito.count === 0 && delivery.deliveryCodeVerifiedAt === null) {
        this.logger.warn(
          `Codigo conferido em corrida dupla (delivery=${delivery.id})`,
        );
      }
      this.delivery.announceCourierReport(
        run.tenantId,
        run.branchId,
        delivery.id,
      );
      return { ok: true as const, restantes: MAX_TENTATIVAS };
    }

    /*
     * A TENTATIVA E COBRADA NO BANCO, com o valor lido no WHERE.
     *
     * `increment` sozinho nao segura duas tentativas simultaneas de um mesmo
     * codigo errado? Segura — o incremento e atomico. O que o WHERE com o
     * valor lido acrescenta e a recusa de gravar sobre uma linha que mudou
     * entre a leitura e a escrita: se outra tentativa ja passou, esta conta
     * como a proxima, nunca como a mesma.
     */
    const cobrada = await this.prisma.deliveryOrder.updateMany({
      where: {
        id: delivery.id,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        deliveryCodeAttempts: delivery.deliveryCodeAttempts,
        deliveryCodeVerifiedAt: null,
      },
      data: { deliveryCodeAttempts: { increment: 1 } },
    });
    if (cobrada.count !== 1) {
      // FALHA FECHADA: nao consegui cobrar a tentativa, entao nao deixo
      // tentar. O contrario seria tentativa de graca para quem esta
      // adivinhando, que e exatamente o que o contador existe para impedir.
      throw new ConflictException({
        code: 'DELIVERY_CODE_RETRY',
        message: 'Não deu para registrar a tentativa. Tente de novo.',
      });
    }
    const restantes = Math.max(
      0,
      MAX_TENTATIVAS - (delivery.deliveryCodeAttempts + 1),
    );
    await this.touch(run, now);
    throw new BadRequestException({
      code: 'DELIVERY_CODE_WRONG',
      message:
        restantes > 0
          ? 'Código errado. Confira com o cliente.'
          : 'As tentativas acabaram. Peça para a loja liberar esta entrega.',
      restantes,
    });
  }

  /**
   * "ENTREGUEI" E A ENTREGA. Quem esta na porta e ele.
   *
   * Ate 19/09/2026 este toque so deixava um bilhete: gravava
   * `courierReportedDeliveredAt` e ia embora, com o `status` ainda em
   * `DISPATCHED` e `deliveredAt` nulo. Quem marcava a entrega como entregue
   * era o OPERADOR, no painel — e o painel continuava pedindo "confirmar
   * entrega" para uma entrega que ja tinha acontecido, na casa do cliente, do
   * outro lado da cidade. O dono viu isso e escreveu a frase que virou esta
   * mudanca: "no mapa ainda aparece para eu confirmar entrega LA NO CLIENTE!
   * nao pode ser assim".
   *
   * Entao o toque passa a gravar `status: DELIVERED` e `deliveredAt` com o
   * relogio DELE, o da porta. `courierReportedDeliveredAt` continua sendo
   * gravado, agora como AUDITORIA: e o unico campo que distingue "entregue
   * porque o motoboy disse" de "entregue porque o operador baixou", e e por
   * ele que o retorno e previsto.
   *
   * O QUE ESTE TOQUE NAO FAZ, E ESSA E A LINHA INTEIRA: ele nao grava
   * `settledAt`. O dinheiro nao entrou — ele esta no bolso do motoboy, na rua.
   * O estado que nasce aqui (`DELIVERED` com `settledAt` nulo) e exatamente o
   * "entregue, dinheiro na rua" que `dinheiro-nao-e-status.spec.ts` ja exercita
   * desde a etapa anterior, e a porta do dinheiro
   * (`status IN (DISPATCHED, DELIVERED) AND settledAt IS NULL`) ja o aceita.
   *
   * Se esta era a ultima parada despachada sem relato, grava tambem
   * `returnDueAt` = agora + a volta medida no despacho DESTA parada — na
   * parada e, quando ela pertence a uma corrida persistida (`runId`), na
   * propria `DeliveryRun`, que e onde o recolhimento le a volta prevista.
   *
   * ===== A DECLARACAO DE COMO O CLIENTE PAGOU (26/09/2026) =====
   *
   * `declaration` e opcional e viaja no MESMO toque, no mesmo `updateMany`
   * que marca `DELIVERED`: forma (`courierDeclaredPaymentMethod`), nota
   * (`courierDeclaredTenderedCents`, so em dinheiro) e hora. E o que o
   * recolhimento le para calcular a especie esperada sem pedir ao operador
   * que redigite o que o motoboy ja disse — e e DECLARACAO, nao recebimento:
   * nada aqui grava `settledAt` nem cria pagamento.
   *
   * Tres recusas, todas 400 e todas ANTES de qualquer escrita:
   *   - nota sem dinheiro (`tenderedCents` com forma que nao e `CASH`);
   *   - declaracao numa parada pre-paga ou cortesia
   *     (`COURIER_DECLARATION_NOT_ALLOWED`): nao ha o que receber nessa
   *     porta, e aceitar uma forma ali criaria "dinheiro" numa entrega que o
   *     sistema ja sabe estar paga. "Pre-paga" e o que `stopPayment` prova:
   *     desde 26/09/2026 a intencao online com CONTA EM ABERTO nao prova
   *     nada — o portal mostra "cobrar" e a declaracao e aceita, porque e
   *     ela que o recolhimento vai ler para fechar aquela conta;
   *   - a validacao de forma e faixa, que e do DTO no controller.
   *
   * No EMPATE com a baixa (o operador fechou primeiro) a declaracao e gravada
   * do mesmo jeito, junto do bilhete: o dinheiro ja foi decidido pela baixa,
   * mas o que o motoboy afirmou continua valendo como auditoria. O toque
   * REPETIDO (parada ja relatada) nao regrava nada, declaracao inclusive: a
   * primeira vale, e a correcao e do recolhimento.
   *
   * ===== O TOQUE CONCLUI A OPERACAO (V3, 27/09/2026) =====
   *
   * Ate aqui o toque parava no `DeliveryOrder`, e o pedido, os itens, a
   * comanda e o estoque `ON_ITEM_DELIVERED` esperavam a baixa ou o Recolher —
   * que, com o caixa fechado, nao vinham nunca. Agora a MESMA transacao que
   * aceita o fato chama o nucleo canonico
   * (`DeliveryService.physical.applyEffectsWithin`) com o motoboy como AUTOR
   * (`courier:<id>`, um `DomainActor`, nunca um JWT fabricado). Para isso ela
   * trava na ordem da hierarquia: conta do pedido (quando ha) -> entrega ->
   * insumos -> comandas -> itens -> pedido -> corrida. Sem a conta primeiro,
   * o cancelamento do pedido (conta -> mesa -> pedido -> entrega) e o
   * recolhimento se cruzariam com este toque.
   *
   * Dentro do kernel do portal a transacao e a AMBIENTE: o fato, a conclusao,
   * o estoque, o evento, o alerta e o recibo do journal commitam juntos, e os
   * avisos (Central, cozinha, pedido, estoque) so saem depois desse commit. Um
   * rollback depois do handler nao deixa aviso nenhum de pe.
   *
   * O DINHEIRO CONTINUA INTOCADO: nada de `settledAt`, `ExternalPaymentRecord`,
   * caixa ou recebimento — a baixa e o Recolher cuidam disso.
   */
  async reportDelivered(
    run: CourierRunContext,
    deliveryId: string,
    now: Date = new Date(),
    declaration?: CourierDeliveredDeclaration,
  ) {
    const delivery = await this.findOwnDelivery(run, deliveryId);
    /*
     * A GUARDA DO CODIGO, E ELA VEM ANTES DE TUDO.
     *
     * Aqui, e nao na tela: o Portal recebe apenas um booleano dizendo que
     * aquela parada exige codigo, porque mandar o codigo para o celular seria
     * entrega-lo a quem ele deveria provar. A tela pode ser contornada; esta
     * linha nao.
     *
     * Quatro coisas dispensam, e sao as mesmas de `codigoPendente`: nunca ter
     * exigido (`deliveryCode` nulo), ja ter conferido, a loja ter liberado com
     * motivo escrito, ou a entrega ja ter sido baixada — neste ultimo caso o
     * dinheiro ja entrou, e cobrar prova de uma corrida encerrada seria
     * prender o motoboy numa tela sem saida.
     */
    if (codigoPendente(delivery)) {
      throw new ConflictException({
        code: 'DELIVERY_CODE_REQUIRED',
        message: 'Confirme o código de entrega com o cliente antes.',
      });
    }
    /*
     * A DECLARACAO E CONFERIDA ANTES DE QUALQUER ESCRITA — e so quando veio.
     *
     * A conferencia de "pre-pago" custa as duas consultas da conta (ticket e
     * bill); o toque sem declaracao, que e a maioria, nao as paga. Uma
     * declaracao invalida lanca 400 daqui, com a linha ainda intocada: o
     * kernel desfaz a transacao e o motoboy corrige e toca de novo.
     */
    const declared = normalizeDeclaration(declaration);
    if (declared) {
      const payment = await this.stopPaymentOf(run, delivery);
      if (payment.method === 'PREPAID' || payment.method === 'COURTESY') {
        throw new BadRequestException({
          code: 'COURIER_DECLARATION_NOT_ALLOWED',
          message:
            'Esta entrega não tem pagamento na porta; não há forma a declarar.',
        });
      }
    }
    // Vazio quando nao ha declaracao: o `data` do claim fica exatamente como
    // era, e o `toEqual` do spec do empate continua provando so o bilhete.
    const declarationData = declared
      ? {
          courierDeclaredPaymentMethod: declared.paymentMethod,
          courierDeclaredTenderedCents: declared.tenderedCents,
          courierDeclaredAt: now,
        }
      : {};
    // O TOQUE REPETIDO nao reabre nada: a primeira vale, sem efeito novo.
    if (
      delivery.status !== 'DISPATCHED' ||
      delivery.courierReportedDeliveredAt !== null
    ) {
      return this.readRun(run, now);
    }
    const actor = courierDomainActor(run);
    const outcome = await this.prisma.$transaction(async (tx) => {
      /*
       * AS TRAVAS, NA ORDEM DA HIERARQUIA: conta -> entrega. A conta e
       * descoberta pelo pedido (unica por pedido) e conferida de novo sob a
       * trava da entrega; se mudou no meio, 409 e o motoboy toca de novo.
       */
      const billRef = delivery.orderId
        ? await tx.bill.findFirst({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              orderId: delivery.orderId,
            },
            select: { id: true },
          })
        : null;
      const billId = billRef?.id ?? null;
      if (
        billId &&
        !(await lockBillForUpdate(tx, run.tenantId, run.branchId, billId))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      if (
        !(await lockDeliveryForUpdate(
          tx,
          run.tenantId,
          run.branchId,
          delivery.id,
        ))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      const locked = await tx.deliveryOrder.findFirst({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
        select: {
          deliveryCode: true,
          deliveryCodeVerifiedAt: true,
          deliveryCodeWaivedAt: true,
          settledAt: true,
          order: { select: { bill: { select: { id: true } } } },
        },
      });
      // Tirada deste entregador entre a leitura e a trava: a de outro
      // entregador recebe o mesmo 404 da inexistente.
      if (!locked) throw new NotFoundException('Entrega não encontrada');
      if ((locked.order?.bill?.id ?? null) !== billId) {
        throw new ConflictException({
          code: 'DELIVERY_BILL_CHANGED',
          message: 'A conta da entrega mudou. Toque em "Entreguei" de novo.',
        });
      }
      // A guarda do codigo, RELIDA sob a trava: a pendencia so pode ter sido
      // resolvida no meio, nunca criada — mas quem decide e esta leitura.
      if (codigoPendente(locked)) {
        throw new ConflictException({
          code: 'DELIVERY_CODE_REQUIRED',
          message: 'Confirme o código de entrega com o cliente antes.',
        });
      }

      const updated = await tx.deliveryOrder.updateMany({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          status: 'DISPATCHED',
          courierReportedDeliveredAt: null,
        },
        data: {
          status: 'DELIVERED',
          deliveredAt: now,
          /*
           * QUEM DIZ "ENTREGUEI" ESTAVA NA PORTA — e o iFood precisa saber
           * disso DENTRO DA JANELA.
           *
           * `arrivedAt` era gravado pela baixa quando o motoboy nao tocava
           * "Cheguei", e a baixa era o instante do relato. Agora ela pode
           * acontecer uma hora depois, quando ele volta. O varredor de
           * transicoes do parceiro so reporta o que carimbou nos ultimos 15
           * minutos (`REPORT_WINDOW_MS`), entao carimbar a chegada la na
           * frente faria o `REPORT_ARRIVED_AT_DESTINATION` nascer velho e
           * nunca sair — o cliente do iFood deixaria de ver "o entregador
           * chegou".
           *
           * `?? ` preserva a chegada de verdade quando ele tocou "Cheguei":
           * o TEMPO DE PORTA (chegou -> entregou) continua sendo medida real,
           * e a ordem no parceiro continua chegada antes de entrega.
           */
          arrivedAt: delivery.arrivedAt ?? now,
          courierReportedDeliveredAt: now,
          // A DECLARACAO NO MESMO CAS: forma, nota e hora nascem com a
          // entrega ou nao nascem — nunca numa segunda escrita que a rede
          // pudesse perder no meio.
          ...declarationData,
          // A VERSAO SOBE PORQUE O ESTADO MUDOU. `confirmReturn` trava por
          // `version`, e uma entrega que muda de estado sem mexer nela
          // deixaria uma leitura velha do painel ganhar uma corrida que
          // deveria perder.
          version: { increment: 1 },
        },
      });
      const accepted = updated.count === 1;
      /*
       * O EMPATE: O OPERADOR BAIXOU NO MESMO INSTANTE EM QUE ELE TOCOU.
       *
       * O CAS acima exige `status: 'DISPATCHED'`, entao se a baixa chegou
       * primeiro ele afeta zero linhas — e, ate aqui, o toque do motoboy seria
       * engolido em silencio. Custaria duas coisas reais: a AUDITORIA (nunca
       * mais daria para saber que ele avisou) e a PREVISAO DE VOLTA, que so
       * nasce do relato dele.
       *
       * Entao a segunda escrita grava so o bilhete (e a declaracao, quando
       * veio — o que ele afirmou na porta e auditoria mesmo com o dinheiro ja
       * decidido pela baixa), e de proposito nao toca `deliveredAt`: a hora
       * de entrega ja foi decidida pela baixa, e reescreve-la agora criaria
       * uma entrega com hora de porta DEPOIS da hora do dinheiro. O CAS e
       * igualmente estreito — `settledAt` nao nulo e o bilhete ainda vazio —,
       * entao ele nao pode roubar o caso normal. A baixa, que chegou antes,
       * ja passou pelo nucleo da conclusao fisica: aqui nao ha efeito a mais.
       */
      const registrado =
        accepted ||
        (
          await tx.deliveryOrder.updateMany({
            where: {
              id: delivery.id,
              tenantId: run.tenantId,
              branchId: run.branchId,
              courierId: run.courierId,
              status: 'DELIVERED',
              settledAt: { not: null },
              courierReportedDeliveredAt: null,
            },
            data: { courierReportedDeliveredAt: now, ...declarationData },
          })
        ).count === 1;
      if (!registrado) return { registrado, effects: null };

      /*
       * O FATO CONCLUI A OPERACAO, NA MESMA TRANSACAO (V3). Pedido, itens,
       * comanda e estoque `ON_ITEM_DELIVERED` — ou so o fato, quando a matriz
       * de autoridade diz que quem conclui e o canal ou o passe. Recusa da
       * regra de estoque vira pendencia gravada; qualquer outra falha sobe e
       * desfaz o toque inteiro.
       */
      const effects: PhysicalEffectsOutcome | null = accepted
        ? await this.delivery.physical.applyEffectsWithin(tx, {
            tenantId: run.tenantId,
            branchId: run.branchId,
            deliveryId: delivery.id,
            actor,
            source: 'COURIER_LINK',
          })
        : null;

      const stillOut = await tx.deliveryOrder.count({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          status: 'DISPATCHED',
          courierReportedDeliveredAt: null,
        },
      });
      if (stillOut === 0) {
        const returnDueAt = returnDueFrom(now, delivery.returnRouteDurationSec);
        if (returnDueAt) {
          await tx.deliveryOrder.updateMany({
            where: {
              id: delivery.id,
              tenantId: run.tenantId,
              branchId: run.branchId,
              returnDueAt: null,
            },
            data: { returnDueAt },
          });
          /*
           * A CORRIDA TAMBEM GANHA A PREVISAO (26/09/2026). O recolhimento
           * le a volta prevista da `DeliveryRun`, nao da parada; sem esta
           * linha o painel mostraria "sem previsao" numa corrida cuja
           * ultima parada acabou de dizer a hora. First-write-wins, como na
           * parada: um relato repetido nao move o horario. Linha legada
           * (sem `runId`) nao tem corrida para carimbar, e fica como esta.
           */
          if (delivery.runId) {
            await tx.deliveryRun.updateMany({
              where: {
                id: delivery.runId,
                tenantId: run.tenantId,
                branchId: run.branchId,
                courierId: run.courierId,
                returnDueAt: null,
              },
              data: { returnDueAt },
            });
          }
        } else {
          // Sem a volta medida no despacho nao ha previsao: o operador ve
          // "sem previsao" em vez de um horario inventado.
          this.logger.warn(
            `Ultima parada relatada sem returnRouteDurationSec; returnDueAt fica nulo (delivery=${delivery.id})`,
          );
        }
      }
      await tx.courierRunToken.updateMany({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        data: { lastSeenAt: now },
      });
      return { registrado, effects };
    });

    if (outcome.registrado) {
      /*
       * A TRILHA DE ESTOQUE E OS AVISOS. Dentro do kernel do portal isto ainda
       * esta na transacao ambiente: o `AuditLog` da baixa commita junto com o
       * fato, e cada aviso (Central, cozinha/bar, pedido, estoque, alerta) e
       * pendurado para DEPOIS do commit — um rollback do kernel nao deixa
       * nenhum de pe. Chamado sem kernel (specs), a transacao acima ja
       * commitou.
       */
      await this.delivery.physical.recordStockAudit(outcome.effects);
      this.delivery.announceCourierReport(
        run.tenantId,
        run.branchId,
        delivery.id,
      );
      this.delivery.physical.announce(outcome.effects);
    }
    return this.readRun(run, now);
  }

  /**
   * "Voltei": carimba `courierReportedReturnAt` em toda entrega do entregador
   * ainda sem `returnedAt` — e, desde 26/09/2026, na `DeliveryRun` de cada
   * corrida dessas paradas que ainda nao o tinha. NAO libera o entregador e
   * NAO grava `returnedAt` — o operador confirma, no recolhimento. Com parada
   * despachada sem relato, e contradicao (voltou com comida na mochila) e a
   * rota recusa com 409.
   */
  async reportReturn(run: CourierRunContext, now: Date = new Date()) {
    // `tenantId`/`branchId` LITERAIS em cada consulta, e nao num objeto
    // espalhado: o gate de escopo por tenant le o argumento como texto.
    const unreported = await this.prisma.deliveryOrder.count({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        status: 'DISPATCHED',
        courierReportedDeliveredAt: null,
      },
    });
    if (unreported > 0) {
      throw new ConflictException({
        code: 'COURIER_RUN_STOPS_PENDING',
        message:
          'Ainda há parada sem "Entreguei". Relate cada entrega antes de dizer que voltou.',
      });
    }
    const stamped = await this.prisma.deliveryOrder.updateMany({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        status: { in: ['DISPATCHED', 'DELIVERED'] },
        returnedAt: null,
        courierReportedReturnAt: null,
      },
      data: { courierReportedReturnAt: now },
    });
    if (stamped.count > 0) {
      await this.touch(run, now);
      const touched = await this.prisma.deliveryOrder.findMany({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          courierReportedReturnAt: now,
          returnedAt: null,
        },
        select: { id: true, runId: true },
      });
      /*
       * A CORRIDA OUVE O "VOLTEI" (26/09/2026). O recolhimento decide a fase
       * da corrida (`RETURNING` -> `AT_STORE`) pela `DeliveryRun`, e sem este
       * carimbo o relato do motoboy ficaria so nas paradas — o painel veria
       * "voltando" numa corrida cujo entregador ja disse que chegou. Uma
       * escrita para todas as corridas tocadas, so onde ainda nulo: o
       * "Voltei" repetido nao move a hora. Paradas legadas (sem `runId`) nao
       * tem corrida a carimbar.
       */
      const runIds = [
        ...new Set(
          touched
            .map((row) => row.runId)
            .filter((value): value is string => value !== null),
        ),
      ];
      if (runIds.length > 0) {
        await this.prisma.deliveryRun.updateMany({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
            id: { in: runIds },
            courierReportedReturnAt: null,
          },
          data: { courierReportedReturnAt: now },
        });
      }
      for (const row of touched) {
        this.delivery.announceCourierReport(run.tenantId, run.branchId, row.id);
      }
    }
    return this.readRun(run, now);
  }

  // ======================================================================
  // Apoio
  // ======================================================================

  /** A linha viva (nao revogada, nao vencida) mais recente do entregador. */
  private liveRun(
    tenantId: string,
    branchId: string,
    courierId: string,
    now: Date,
  ) {
    return this.prisma.courierRunToken.findFirst({
      where: {
        tenantId,
        branchId,
        courierId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        tokenHash: true,
        expiresAt: true,
        sentAt: true,
        sentVia: true,
        sentCount: true,
        lastSeenAt: true,
        lastPositionAt: true,
      },
    });
  }

  /** So entregas DO ENTREGADOR e da filial da corrida; o resto e 404. */
  private async findOwnDelivery(run: CourierRunContext, deliveryId: string) {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: {
        id: deliveryId,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
      },
      select: {
        id: true,
        status: true,
        arrivedAt: true,
        courierReportedDeliveredAt: true,
        returnRouteDurationSec: true,
        // O ESTADO DO CODIGO DA PORTA. A guarda do toque precisa dele na mesma
        // leitura que ja acontece: uma consulta a mais aqui seria paga em toda
        // entrega, inclusive nas que nao exigem codigo nenhum.
        deliveryCode: true,
        deliveryCodeAttempts: true,
        deliveryCodeVerifiedAt: true,
        deliveryCodeWaivedAt: true,
        // `codigoPendente` pergunta tambem se a entrega ja foi baixada, entao
        // a coluna vem junto na mesma leitura.
        settledAt: true,
        // A CORRIDA a que a parada pertence (26/09/2026): e nela que o relato
        // da ultima parada carimba a volta prevista. Nula na linha legada.
        runId: true,
        // COMO A PORTA PAGA, para recusar uma declaracao onde nao ha o que
        // receber (pre-pago, cortesia). `orderId` puxa ticket e conta so
        // quando uma declaracao de fato chegou.
        orderId: true,
        totalCents: true,
        paymentStatus: true,
        paymentMethod: true,
      },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    return delivery;
  }

  /**
   * A conta da porta desta parada, com as mesmas duas consultas escopadas de
   * `readRun` (ticket e conta por `orderId`, nunca `include`). So e chamada
   * quando uma declaracao chegou: o toque comum nao paga por ela.
   */
  private async stopPaymentOf(
    run: CourierRunContext,
    delivery: {
      orderId: string | null;
      totalCents: number;
      paymentStatus: string;
      paymentMethod: PaymentMethod | null;
    },
  ): Promise<CourierStopPayment> {
    const [ticket, bill] = delivery.orderId
      ? await Promise.all([
          this.prisma.publicOrderTicket.findFirst({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              orderId: delivery.orderId,
            },
            select: {
              paymentIntent: true,
              cashTenderedCents: true,
              cashChangeCents: true,
            },
          }),
          this.prisma.bill.findFirst({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              orderId: delivery.orderId,
            },
            select: { totalCents: true, paidCents: true },
          }),
        ])
      : [null, null];
    return stopPayment(delivery, ticket ?? undefined, bill ?? undefined);
  }

  private async touch(run: CourierRunContext, now: Date) {
    await this.prisma.courierRunToken.updateMany({
      where: { id: run.linkId, tenantId: run.tenantId, branchId: run.branchId },
      data: { lastSeenAt: now },
    });
  }

  private async findCourier(tenantId: string, branchId: string, id: string) {
    const courier = await this.prisma.courier.findFirst({
      where: { id, tenantId, branchId },
      select: { id: true, name: true, isActive: true },
    });
    if (!courier) throw new NotFoundException('Entregador não encontrado');
    return courier;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }

  private portalOrigin(): string {
    const configured = courierPortalOrigin(
      this.config.get<string>('PUBLIC_STORE_ORIGIN'),
    );
    if (configured) return configured;
    const production =
      (this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production';
    if (!production) return DEV_PORTAL_ORIGIN;
    throw new ServiceUnavailableException({
      code: 'COURIER_LINK_ORIGIN_REQUIRED',
      message:
        'A origem do app público (PUBLIC_STORE_ORIGIN) não está configurada; sem ela não há link para mandar.',
    });
  }

  private keyring() {
    try {
      return publicStoreTokenKeyring(this.config);
    } catch {
      throw new ServiceUnavailableException({
        code: 'COURIER_LINK_SECRET_REQUIRED',
        message:
          'O segredo dos links públicos (PUBLIC_STORE_TOKEN_SECRET) não está configurado.',
      });
    }
  }

  /** A falha do aviso nunca derruba o relato: o refetch da Central cobre. */
  private emit(run: CourierRunContext, event: string, data: unknown) {
    try {
      this.realtime.emitToBranch(run.tenantId, run.branchId, event, data);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Aviso ${event} nao emitido (${detail})`);
    }
  }
}

/**
 * A DECLARACAO CONFERIDA — ou `null` quando nao houve declaracao nenhuma.
 *
 * Corpo vazio (`{}`, ou ausente) e "nao declarou", e nao um erro: o portal
 * antigo manda o toque sem corpo e a maioria das paradas nao pede nada. A
 * unica regra cruzada que mora aqui e "nota so em dinheiro": `tenderedCents`
 * sem `paymentMethod: 'CASH'` (forma diferente OU forma ausente) e 400 — a
 * nota de um pagamento no cartao seria um numero sem significado que o
 * recolhimento leria como especie.
 */
function normalizeDeclaration(
  input: CourierDeliveredDeclaration | undefined,
): CourierDeclarationWrite | null {
  const paymentMethod = input?.paymentMethod ?? null;
  const tenderedCents = input?.tenderedCents ?? null;
  if (paymentMethod === null && tenderedCents === null) return null;
  if (
    paymentMethod === null ||
    (tenderedCents !== null && paymentMethod !== 'CASH')
  ) {
    throw new BadRequestException({
      code: 'COURIER_DECLARATION_INVALID',
      message: 'A nota recebida só se declara em dinheiro.',
    });
  }
  return { paymentMethod, tenderedCents };
}

/** Ida + volta quando medida; so a ida quando a volta ainda nao existe. */
function travelledMeters(row: {
  distanceMeters: number | null;
  plannedLegMeters: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
}): number {
  return (
    row.totalTravelMeters ??
    (row.distanceMeters ?? row.plannedLegMeters ?? 0) +
      (row.returnDistanceMeters ?? 0)
  );
}

function kilometres(meters: number): number {
  return Math.round(meters / 100) / 10;
}

/** Exporta o hash para o spec de integracao semear linhas sem o servico. */
export const courierLinkHash = hashRunToken;
