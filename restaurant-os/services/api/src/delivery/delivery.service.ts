import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  BillStatus,
  CourierStatus,
  OrderChannel,
  PaymentMethod,
  Prisma,
  type DeliveryStatus,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockOpenCashRegisterForPayment,
} from '../database/transaction-locks';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { normalizeIdempotencyKey } from '../domain-events/idempotency-key';
import {
  haversineMeters,
  optimizeRoute,
  type RouteStop,
} from '../core-ai/routing/route-optimizer';
import {
  clusterByProximity,
  lateDeliveries,
} from '../core-ai/routing/delivery-intel';
import { courierPayForDelivery, courierPayTotal } from './courier-pay';
import { measureRouteDistance } from './delivery-distance.service';
import { RoutingProvider } from './routing-provider';
import { GeocodingProvider } from './geocoding-provider';
import { AddressSearchService } from './address-search.service';
import {
  DEFAULT_DELIVERY_CONFIG,
  feeForDistance,
  normalizeConfig,
  type DeliveryConfig,
} from './delivery-zones';
import { DirectOrderService } from '../orders/direct-order.service';
import { BillsService } from '../bills/bills.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import type {
  CourierSummaryQueryDto,
  CompleteDeliveryDto,
  ConfirmCourierReturnDto,
  CreateCourierDto,
  UpdateCourierDto,
} from './delivery.dto';

/** Raio para sugerir agrupar entregas pendentes numa só saída. */
const BATCH_RADIUS_M = 1500;
const ACTIVE_STATUSES: DeliveryStatus[] = ['PENDING', 'ASSIGNED', 'DISPATCHED'];

/**
 * Comando de dinheiro: o journal da baixa nunca expira, como o de pagamento da
 * conta. Uma chave que some é uma resposta que pode ser reexecutada.
 */
const SETTLEMENT_SCOPE = 'delivery.complete';
const PERMANENT_SETTLEMENT_IDEMPOTENCY_EXPIRY = new Date(
  '9999-12-31T23:59:59.999Z',
);
/** Origem gravada no evento `bill.closed` das contas fechadas na porta. */
const DELIVERY_CLOSE_SOURCE = 'DeliveryService.completeDelivery';

export interface DeliverySettlementResult {
  ok: true;
  deliveryId: string;
  paymentStatus: string;
  receivedCents: number | null;
  changeCents: number;
  awaitingCourierReturn: boolean;
}

export interface DeliveryDto {
  id: string;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  lat: number;
  lng: number;
  items: Array<{ name: string; qty: number }>;
  totalCents: number;
  status: DeliveryStatus;
  courierId: string | null;
  courierName: string | null;
  routeSeq: number | null;
  distanceMeters: number | null;
  etaMinutes: number | null;
  placedAt: string;
  /**
   * Hora PROMETIDA ao cliente (pedido de canal AGENDADO). Null = imediata.
   *
   * Vem no DTO porque a lista precisa distinguir uma entrega para daqui a
   * pouco de uma marcada para amanha as 20h: sem o campo as duas apareciam
   * identicas em PENDING, e nada impedia despachar a segunda 34 horas antes
   * da janela prometida. Null nunca vira `placedAt` — prometer o que ninguem
   * prometeu e pior que nao saber.
   */
  promisedAt: string | null;
  minutesOut: number | null;
  /** Rota de rua real (OSRM) origem→endereço — [[lng,lat], …]. Só p/ DISPATCHED. */
  routeGeometry: [number, number][] | null;
  routeDurationSec: number | null;
  routeSource: string | null;
  routeChoiceIndex: number | null;
  routeLabel: string | null;
  routeCongestion: string | null;
  deliveryFeeCents: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
  returnRouteDurationSec: number | null;
  arrivedAt: string | null;
  settledAt: string | null;
  returnedAt: string | null;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  amountReceivedCents: number | null;
  changeCents: number;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  /** Prazo prometido = saiu + ETA. */
  deadlineAt: string | null;
  /**
   * Sob Demanda: estado do pedido de entregador do PARCEIRO para esta entrega.
   *
   * `null` = nunca se pediu entregador do parceiro (estado normal). Vem no DTO
   * porque a tela precisa ver isto SEM ter aberto o modal: sem o campo, o
   * segundo tablet nao via pilula nenhuma e oferecia "Chamar entregador iFood"
   * numa entrega que ja tinha motoboy do parceiro a caminho.
   */
  channelDriverStatus: string | null;
}

interface DeliveryRow {
  id: string;
  code: string;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  latitude: number;
  longitude: number;
  items: Prisma.JsonValue;
  totalCents: number;
  status: DeliveryStatus;
  courierId: string | null;
  routeSeq: number | null;
  distanceMeters: number | null;
  etaMinutes: number | null;
  placedAt: Date;
  promisedAt: Date | null;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  routeGeometry: Prisma.JsonValue;
  routeDurationSec: number | null;
  routeSource: string | null;
  routeChoiceIndex: number | null;
  routeLabel: string | null;
  routeCongestion: string | null;
  deliveryFeeCents: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
  returnRouteDurationSec: number | null;
  arrivedAt: Date | null;
  settledAt: Date | null;
  returnedAt: Date | null;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  amountReceivedCents: number | null;
  changeCents: number;
  /** Relacao 1-1 do Sob Demanda; ausente quando nunca se pediu entregador. */
  channelDriverRequest?: { status: string } | null;
}

/**
 * ROTAS & ENTREGAS — serviço. Lê o estado real das entregas + entregadores e
 * expõe a operação viva do mapa, mais a inteligência da Sinapse (rota otimizada,
 * agrupamento de pendentes próximas, atribuição sugerida, atrasadas). As ações
 * (atribuir/despachar/entregar/otimizar) são transições reais com timestamps.
 */
@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingProvider,
    private readonly geocoding: GeocodingProvider,
    private readonly addressSearch: AddressSearchService,
    private readonly directOrders: DirectOrderService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    // A baixa da entrega FECHA UMA CONTA. Fechar conta é um primitivo do
    // domínio de contas (estoque + evento + projeção), não uma linha de UPDATE
    // que cada canal reescreve à sua maneira — por isso a dependência é
    // requerida, e não opcional: um DeliveryService sem ela fecharia contas
    // pelo lado de fora do invariante.
    private readonly bills: BillsService,
    @Optional()
    private readonly idempotency?: IdempotencyService,
  ) {}

  async overview(tenantId: string, branchId: string, now: Date = new Date()) {
    const [branch, couriers, deliveries] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: {
          name: true,
          latitude: true,
          longitude: true,
          addressLabel: true,
          deliveryConfig: true,
        },
      }),
      this.prisma.courier.findMany({
        where: { tenantId, branchId, isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          OR: [
            { status: { in: ACTIVE_STATUSES } },
            { status: 'DELIVERED', deliveredAt: { gte: startOfDay(now) } },
          ],
        },
        // Só o status: o resto do Sob Demanda (cotação, rastreio, score) tem
        // rota própria. Aqui basta o suficiente para a lista NÃO oferecer um
        // segundo entregador para uma entrega que já tem um do parceiro.
        include: { channelDriverRequest: { select: { status: true } } },
        orderBy: { placedAt: 'asc' },
      }),
    ]);

    const origin =
      branch?.latitude != null && branch?.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude, name: branch.name }
        : null;

    const courierName = new Map(couriers.map((c) => [c.id, c.name]));
    const activeByCourier = new Map<string, number>();

    const deliveryDtos: DeliveryDto[] = (deliveries as DeliveryRow[]).map(
      (d) => {
        const distanceFromStore = origin
          ? Math.round(
              haversineMeters(origin, { lat: d.latitude, lng: d.longitude }),
            )
          : null;
        const minutesOut = d.dispatchedAt
          ? Math.round((now.getTime() - d.dispatchedAt.getTime()) / 60_000)
          : null;
        const storedGeometry = d.routeGeometry as [number, number][] | null;
        const routeGeometry =
          d.status === 'DISPATCHED' ||
          (d.status === 'DELIVERED' && !d.returnedAt)
            ? storedGeometry?.length
              ? thinGeometry(storedGeometry)
              : origin
                ? ([
                    [origin.lng, origin.lat],
                    [d.longitude, d.latitude],
                  ] as [number, number][])
                : null
            : null;
        const etaMinutes =
          d.etaMinutes ??
          (distanceFromStore == null
            ? null
            : Math.max(1, Math.round(distanceFromStore / 420)));
        if (
          d.courierId &&
          ((ACTIVE_STATUSES.includes(d.status) && d.status !== 'PENDING') ||
            (d.status === 'DELIVERED' && !d.returnedAt))
        ) {
          activeByCourier.set(
            d.courierId,
            (activeByCourier.get(d.courierId) ?? 0) + 1,
          );
        }
        return {
          id: d.id,
          code: d.code,
          customerName: d.customerName,
          phone: d.phone,
          addressLine: d.addressLine,
          neighborhood: d.neighborhood,
          lat: d.latitude,
          lng: d.longitude,
          items: (d.items as Array<{ name: string; qty: number }>) ?? [],
          totalCents: d.totalCents,
          status: d.status,
          courierId: d.courierId,
          courierName: d.courierId
            ? (courierName.get(d.courierId) ?? null)
            : null,
          routeSeq: d.routeSeq,
          distanceMeters: d.distanceMeters ?? distanceFromStore,
          etaMinutes,
          placedAt: d.placedAt.toISOString(),
          promisedAt: d.promisedAt?.toISOString() ?? null,
          minutesOut,
          routeGeometry,
          routeDurationSec:
            d.status === 'DISPATCHED'
              ? (d.routeDurationSec ?? (etaMinutes ? etaMinutes * 60 : null))
              : null,
          routeSource:
            d.status === 'DISPATCHED'
              ? (d.routeSource ?? (routeGeometry ? 'straight' : null))
              : null,
          routeChoiceIndex: d.routeChoiceIndex,
          routeLabel: d.routeLabel,
          routeCongestion: d.routeCongestion,
          deliveryFeeCents: d.deliveryFeeCents,
          returnDistanceMeters: d.returnDistanceMeters,
          totalTravelMeters: d.totalTravelMeters,
          returnRouteDurationSec: d.returnRouteDurationSec,
          arrivedAt: d.arrivedAt?.toISOString() ?? null,
          settledAt: d.settledAt?.toISOString() ?? null,
          returnedAt: d.returnedAt?.toISOString() ?? null,
          paymentStatus: d.paymentStatus,
          paymentMethod: d.paymentMethod,
          amountReceivedCents: d.amountReceivedCents,
          changeCents: d.changeCents,
          dispatchedAt: d.dispatchedAt ? d.dispatchedAt.toISOString() : null,
          deliveredAt: d.deliveredAt ? d.deliveredAt.toISOString() : null,
          deadlineAt:
            d.dispatchedAt && etaMinutes != null
              ? new Date(
                  d.dispatchedAt.getTime() + etaMinutes * 60_000,
                ).toISOString()
              : null,
          channelDriverStatus: d.channelDriverRequest?.status ?? null,
        };
      },
    );

    const stats = {
      pending: deliveryDtos.filter((d) => d.status === 'PENDING').length,
      assigned: deliveryDtos.filter((d) => d.status === 'ASSIGNED').length,
      dispatched: deliveryDtos.filter((d) => d.status === 'DISPATCHED').length,
      deliveredToday: deliveryDtos.filter((d) => d.status === 'DELIVERED')
        .length,
      awaitingSettlement: deliveryDtos.filter((d) => d.status === 'DISPATCHED')
        .length,
      awaitingReturn: deliveryDtos.filter(
        (d) => d.status === 'DELIVERED' && !d.returnedAt,
      ).length,
      pendingValueCents: deliveryDtos
        .filter((d) => d.status === 'PENDING')
        .reduce((s, d) => s + d.totalCents, 0),
      avgTicketCents: deliveryDtos.length
        ? Math.round(
            deliveryDtos.reduce((s, d) => s + d.totalCents, 0) /
              deliveryDtos.length,
          )
        : 0,
      // Taxas de entrega coletadas HOJE (pedidos de hoje com taxa calculada).
      feesTodayCents: deliveryDtos
        .filter((d) => Date.parse(d.placedAt) >= startOfDay(now).getTime())
        .reduce((s, d) => s + (d.deliveryFeeCents ?? 0), 0),
    };

    const baseIntel = origin
      ? this.buildIntel(origin, deliveryDtos, couriers)
      : emptyIntel();

    // Cobertura por ZONA (distância em linha reta origem→cliente, coerente com
    // os anéis do mapa) + nota honesta da Sinapse sobre o desenho das zonas.
    const cfg = normalizeConfig(branch?.deliveryConfig);
    const zoneStats = cfg.zones.map((z) => ({
      maxKm: z.maxKm,
      feeCents: z.feeCents,
      count: 0,
    }));
    if (origin) {
      for (const d of deliveryDtos) {
        const kmv = haversineMeters(origin, { lat: d.lat, lng: d.lng }) / 1000;
        const idx = cfg.zones.findIndex((z) => kmv <= z.maxKm);
        if (idx >= 0) zoneStats[idx].count += 1;
      }
    }
    let zoneNote: string | null = null;
    const measured = zoneStats.reduce((s, z) => s + z.count, 0);
    if (measured >= 5 && zoneStats.length >= 2) {
      const outer = zoneStats[zoneStats.length - 1];
      const inner = zoneStats[0];
      if (outer.count / measured >= 0.4) {
        zoneNote = `${outer.count} de ${measured} entregas caem na faixa mais distante (até ${outer.maxKm} km) — vale revisar a taxa dessa faixa ou reforçar entregadores.`;
      } else if (inner.count / measured >= 0.6) {
        zoneNote = `${inner.count} de ${measured} entregas ficam até ${inner.maxKm} km da loja — rotas curtas, dá para prometer prazos mais agressivos.`;
      }
    }
    const intel = { ...baseIntel, zoneStats, zoneNote };

    return {
      // Relógio do servidor: o timer ao vivo do front usa isto (evita skew).
      serverNow: now.toISOString(),
      // Há trânsito ao vivo (Mapbox) configurado? A UI mostra o selo certo.
      liveTraffic: this.routing.hasLiveTraffic,
      // Token PÚBLICO do Mapbox. Presente → mapa GL v3 (estilo Standard, 3D)
      // na Central; ausente → mapa Leaflet/CartoDB (fallback integral).
      mapboxToken: this.routing.publicMapboxToken,
      // Zonas de entrega (raio + taxa por km) — o mapa desenha os anéis.
      deliveryConfig: normalizeConfig(branch?.deliveryConfig),
      origin: origin
        ? { ...origin, addressLabel: branch?.addressLabel ?? null }
        : null,
      couriers: couriers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        vehicle: c.vehicle,
        plate: c.plate,
        document: c.document,
        notes: c.notes,
        isActive: c.isActive,
        status: c.status,
        activeCount: activeByCourier.get(c.id) ?? 0,
      })),
      deliveries: deliveryDtos,
      stats,
      intel,
    };
  }

  async listCouriers(tenantId: string, branchId: string) {
    const couriers = await this.prisma.courier.findMany({
      where: { tenantId, branchId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    const active = await this.prisma.deliveryOrder.groupBy({
      by: ['courierId'],
      where: {
        tenantId,
        branchId,
        courierId: { not: null },
        status: { in: ['ASSIGNED', 'DISPATCHED'] },
      },
      _count: { _all: true },
    });
    const countById = new Map(
      active.map((row) => [row.courierId, row._count._all]),
    );
    return couriers.map((courier) => ({
      ...courier,
      activeCount: countById.get(courier.id) ?? 0,
    }));
  }

  /**
   * O modelo de pagamento so entra no banco com o campo que ELE usa preenchido.
   *
   * A alternativa seria aceitar e deixar o calculo devolver "nao configurado"
   * depois — mas ai a falta so apareceria no acerto, quando o entregador ja
   * rodou. Recusar no cadastro custa um segundo; descobrir no fim do mes custa
   * uma conversa ruim com quem trabalhou.
   *
   * A mensagem diz QUAL campo falta. "Dados invalidos" obrigaria o dono a
   * adivinhar entre quatro possibilidades.
   */
  private assertPayModelCompleto(input: {
    payModel?: string | null;
    payFixedCents?: number | null;
    payPerKmCents?: number | null;
    payPercentBps?: number | null;
    payZoneCents?: number[] | null;
  }) {
    switch (input.payModel) {
      case 'FIXED_PER_DELIVERY':
        if (input.payFixedCents == null) {
          throw new BadRequestException(
            'Informe o valor fixo por entrega para este entregador.',
          );
        }
        break;
      case 'PER_KM':
        if (input.payPerKmCents == null) {
          throw new BadRequestException(
            'Informe o valor por quilômetro para este entregador.',
          );
        }
        break;
      case 'PERCENT_OF_FEE':
        if (input.payPercentBps == null) {
          throw new BadRequestException(
            'Informe o percentual da taxa para este entregador.',
          );
        }
        break;
      case 'PER_ZONE':
        if (!input.payZoneCents || input.payZoneCents.length === 0) {
          throw new BadRequestException(
            'Informe o valor de cada faixa de distância para este entregador.',
          );
        }
        break;
      default:
        // `UNSET` e ausencia sao a mesma coisa aqui: cadastrar sem definir o
        // pagamento e legitimo (o dono acerta depois), e o calculo avisa.
        break;
    }
  }

  async createCourier(user: JwtPayload, input: CreateCourierDto) {
    const branchId = this.requireBranch(user);
    this.assertPayModelCompleto(input);
    const courier = await this.prisma.courier.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        name: input.name.trim(),
        phone: cleanOptional(input.phone),
        vehicle: input.vehicle ?? 'MOTO',
        plate: cleanOptional(input.plate)?.toUpperCase() ?? null,
        document: cleanOptional(input.document),
        notes: cleanOptional(input.notes),
        ...(input.payModel ? { payModel: input.payModel } : {}),
        ...(input.payFixedCents != null
          ? { payFixedCents: input.payFixedCents }
          : {}),
        ...(input.payPerKmCents != null
          ? { payPerKmCents: input.payPerKmCents }
          : {}),
        ...(input.payPercentBps != null
          ? { payPercentBps: input.payPercentBps }
          : {}),
        ...(input.payZoneCents ? { payZoneCents: input.payZoneCents } : {}),
      },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.created',
      entity: 'Courier',
      entityId: courier.id,
      after: courier,
    });
    return { ...courier, activeCount: 0 };
  }

  async updateCourier(user: JwtPayload, id: string, input: UpdateCourierDto) {
    const branchId = this.requireBranch(user);
    const before = await this.findCourier(user.tenantId, branchId, id);
    if (input.isActive === false)
      await this.assertCourierWithoutActiveDeliveries(
        user.tenantId,
        branchId,
        id,
      );
    /*
     * A checagem roda sobre o estado RESULTANTE, e nao sobre o que veio no
     * corpo: trocar so o `payModel` de fixo para por-km precisa encontrar um
     * valor por km — que pode ja estar salvo de uma configuracao anterior.
     * Validar so o payload recusaria uma edicao valida, e validar so o banco
     * deixaria passar uma edicao que apaga o valor.
     */
    this.assertPayModelCompleto({
      payModel: input.payModel ?? before.payModel,
      payFixedCents: input.payFixedCents ?? before.payFixedCents,
      payPerKmCents: input.payPerKmCents ?? before.payPerKmCents,
      payPercentBps: input.payPercentBps ?? before.payPercentBps,
      payZoneCents: input.payZoneCents ?? before.payZoneCents,
    });
    const courier = await this.prisma.courier.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.phone !== undefined
          ? { phone: cleanOptional(input.phone) }
          : {}),
        ...(input.vehicle !== undefined ? { vehicle: input.vehicle } : {}),
        ...(input.plate !== undefined
          ? { plate: cleanOptional(input.plate)?.toUpperCase() ?? null }
          : {}),
        ...(input.document !== undefined
          ? { document: cleanOptional(input.document) }
          : {}),
        ...(input.notes !== undefined
          ? { notes: cleanOptional(input.notes) }
          : {}),
        ...(input.isActive !== undefined
          ? {
              isActive: input.isActive,
              ...(!input.isActive ? { status: CourierStatus.OFFLINE } : {}),
            }
          : {}),
        ...(input.payModel !== undefined ? { payModel: input.payModel } : {}),
        ...(input.payFixedCents !== undefined
          ? { payFixedCents: input.payFixedCents }
          : {}),
        ...(input.payPerKmCents !== undefined
          ? { payPerKmCents: input.payPerKmCents }
          : {}),
        ...(input.payPercentBps !== undefined
          ? { payPercentBps: input.payPercentBps }
          : {}),
        ...(input.payZoneCents !== undefined
          ? { payZoneCents: input.payZoneCents }
          : {}),
      },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.updated',
      entity: 'Courier',
      entityId: id,
      before: before,
      after: courier,
    });
    return courier;
  }

  async updateCourierStatus(
    user: JwtPayload,
    id: string,
    status: CourierStatus,
  ) {
    const branchId = this.requireBranch(user);
    const before = await this.findCourier(user.tenantId, branchId, id);
    if (!before.isActive)
      throw new BadRequestException(
        'Ative o entregador antes de alterar o status',
      );
    if (status === CourierStatus.OFFLINE)
      await this.assertCourierWithoutActiveDeliveries(
        user.tenantId,
        branchId,
        id,
      );
    const courier = await this.prisma.courier.update({
      where: { id },
      data: { status },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.status_changed',
      entity: 'Courier',
      entityId: id,
      metadata: { from: before.status, to: status },
    });
    return courier;
  }

  async courierSummary(
    tenantId: string,
    branchId: string,
    query: CourierSummaryQueryDto,
    now: Date = new Date(),
  ) {
    let source: 'DAY' | 'CUSTOM' | 'CASH_REGISTER' = 'DAY';
    let cashRegister: {
      id: string;
      name: string;
      openedAt: Date | null;
      closedAt: Date | null;
    } | null = null;
    let from = startOfDay(now);
    let to = now;
    if (query.cashRegisterId) {
      cashRegister = await this.prisma.cashRegister.findFirst({
        where: { id: query.cashRegisterId, tenantId, branchId },
        select: { id: true, name: true, openedAt: true, closedAt: true },
      });
      if (!cashRegister?.openedAt)
        throw new NotFoundException('Caixa não encontrado ou ainda não aberto');
      source = 'CASH_REGISTER';
      from = cashRegister.openedAt;
      to = cashRegister.closedAt ?? now;
    } else if (query.from || query.to) {
      source = 'CUSTOM';
      from = query.from ? new Date(query.from) : from;
      to = query.to ? new Date(query.to) : to;
    }
    if (from >= to) throw new BadRequestException('Período inválido');

    const inRange = { gte: from, lte: to };
    const [branchParaFaixas, couriers, deliveries, payments] =
      await Promise.all([
        // As faixas da filial entram porque o modelo PER_ZONE paga pela MESMA
        // faixa que cobra do cliente. Sem elas, o calculo devolve "faixas nao
        // configuradas" em vez de escolher uma.
        this.prisma.branch.findFirst({
          where: { tenantId, id: branchId },
          select: { deliveryConfig: true },
        }),
        this.prisma.courier.findMany({
          where: { tenantId, branchId },
          orderBy: { name: 'asc' },
        }),
        this.prisma.deliveryOrder.findMany({
          where: {
            tenantId,
            branchId,
            courierId: { not: null },
            OR: [
              { assignedAt: inRange },
              { dispatchedAt: inRange },
              { deliveredAt: inRange },
            ],
          },
          select: {
            id: true,
            code: true,
            courierId: true,
            status: true,
            totalCents: true,
            deliveryFeeCents: true,
            distanceMeters: true,
            assignedAt: true,
            dispatchedAt: true,
            deliveredAt: true,
            arrivedAt: true,
            settledAt: true,
            returnedAt: true,
            etaMinutes: true,
            returnDistanceMeters: true,
            totalTravelMeters: true,
            paymentStatus: true,
            paymentMethod: true,
            amountReceivedCents: true,
            changeCents: true,
          },
        }),
        this.prisma.externalPaymentRecord.findMany({
          where: {
            tenantId,
            branchId,
            createdAt: inRange,
            ...(query.cashRegisterId
              ? { cashRegisterId: query.cashRegisterId }
              : {}),
            bill: { order: { delivery: { courierId: { not: null } } } },
          },
          select: {
            id: true,
            amountCents: true,
            tenderedCents: true,
            changeCents: true,
            method: true,
            createdAt: true,
            cashRegisterId: true,
            bill: {
              select: {
                order: {
                  select: {
                    delivery: { select: { id: true, courierId: true } },
                  },
                },
              },
            },
          },
        }),
      ]);

    const paymentsByCourier = new Map<
      string,
      { totalCents: number; byMethod: Record<string, number> }
    >();
    const paymentsByDelivery = new Map<string, typeof payments>();
    for (const payment of payments) {
      const linkedDelivery = payment.bill.order?.delivery;
      const courierId = linkedDelivery?.courierId;
      if (!courierId) continue;
      const bucket = paymentsByCourier.get(courierId) ?? {
        totalCents: 0,
        byMethod: {},
      };
      bucket.totalCents += payment.amountCents;
      bucket.byMethod[payment.method] =
        (bucket.byMethod[payment.method] ?? 0) + payment.amountCents;
      paymentsByCourier.set(courierId, bucket);
      if (linkedDelivery?.id) {
        const ownPayments = paymentsByDelivery.get(linkedDelivery.id) ?? [];
        ownPayments.push(payment);
        paymentsByDelivery.set(linkedDelivery.id, ownPayments);
      }
    }

    const faixasDaFilial = branchParaFaixas?.deliveryConfig ?? null;

    const rows = couriers.map((courier) => {
      const own = deliveries.filter(
        (delivery) => delivery.courierId === courier.id,
      );
      const delivered = own.filter(
        (delivery) =>
          delivery.deliveredAt &&
          delivery.deliveredAt >= from &&
          delivery.deliveredAt <= to,
      );
      const durations = delivered
        .filter((delivery) => delivery.dispatchedAt)
        .map((delivery) =>
          Math.max(
            0,
            (delivery.deliveredAt!.getTime() -
              delivery.dispatchedAt!.getTime()) /
              60_000,
          ),
        );
      const lateCount = delivered.filter((delivery) =>
        delivery.dispatchedAt && delivery.etaMinutes != null
          ? delivery.deliveredAt!.getTime() >
            delivery.dispatchedAt.getTime() + delivery.etaMinutes * 60_000
          : false,
      ).length;
      const payment = paymentsByCourier.get(courier.id) ?? {
        totalCents: 0,
        byMethod: {},
      };
      return {
        courier: {
          id: courier.id,
          name: courier.name,
          vehicle: courier.vehicle,
          plate: courier.plate,
          isActive: courier.isActive,
        },
        assigned: own.filter(
          (delivery) =>
            delivery.assignedAt &&
            delivery.assignedAt >= from &&
            delivery.assignedAt <= to,
        ).length,
        dispatched: own.filter(
          (delivery) =>
            delivery.dispatchedAt &&
            delivery.dispatchedAt >= from &&
            delivery.dispatchedAt <= to,
        ).length,
        delivered: delivered.length,
        grossCents: delivered.reduce(
          (sum, delivery) => sum + delivery.totalCents,
          0,
        ),
        deliveryFeesCents: delivered.reduce(
          (sum, delivery) => sum + (delivery.deliveryFeeCents ?? 0),
          0,
        ),
        receivedCents: payment.totalCents,
        receivedByMethod: payment.byMethod,
        outboundDistanceMeters: delivered.reduce(
          (sum, delivery) => sum + (delivery.distanceMeters ?? 0),
          0,
        ),
        returnDistanceMeters: delivered.reduce(
          (sum, delivery) => sum + (delivery.returnDistanceMeters ?? 0),
          0,
        ),
        totalDistanceMeters: delivered.reduce(
          (sum, delivery) =>
            sum +
            (delivery.totalTravelMeters ??
              (delivery.distanceMeters ?? 0) +
                (delivery.returnDistanceMeters ?? 0)),
          0,
        ),
        distanceMeters: delivered.reduce(
          (sum, delivery) =>
            sum +
            (delivery.totalTravelMeters ??
              (delivery.distanceMeters ?? 0) +
                (delivery.returnDistanceMeters ?? 0)),
          0,
        ),
        awaitingSettlement: own.filter(
          (delivery) => delivery.status === 'DISPATCHED' && !delivery.settledAt,
        ).length,
        awaitingReturn: own.filter(
          (delivery) => delivery.status === 'DELIVERED' && !delivery.returnedAt,
        ).length,
        reconciliationDifferenceCents:
          delivered.reduce((sum, delivery) => sum + delivery.totalCents, 0) -
          payment.totalCents,
        averageDeliveryMinutes: durations.length
          ? Math.round(
              durations.reduce((sum, duration) => sum + duration, 0) /
                durations.length,
            )
          : null,
        lateCount,
        onTimeRate: delivered.length
          ? Math.round(
              ((delivered.length - lateCount) / delivered.length) * 100,
            )
          : null,
        /*
         * QUANTO PAGAR A ESTA PESSOA pelas entregas concluidas no periodo.
         *
         * So conta `delivered`: pagar por entrega em rota seria adiantamento, e
         * adiantamento e decisao do dono, nao efeito colateral de um relatorio.
         *
         * `pendentes` e `motivos` viajam junto com o total de proposito. Um
         * numero sozinho pareceria completo, e a parte que precisa de decisao
         * humana — "duas entregas sem valor porque falta X" — e justamente a
         * que sumiria.
         */
        pay: (() => {
          const config = {
            payModel: courier.payModel,
            payFixedCents: courier.payFixedCents,
            payPerKmCents: courier.payPerKmCents,
            payPercentBps: courier.payPercentBps,
            payZoneCents: courier.payZoneCents,
          };
          const total = courierPayTotal(
            delivered.map((delivery) =>
              courierPayForDelivery(
                config,
                {
                  totalTravelMeters: delivery.totalTravelMeters,
                  outboundMeters: delivery.distanceMeters,
                  deliveryFeeCents: delivery.deliveryFeeCents,
                },
                faixasDaFilial as never,
              ),
            ),
          );
          return { model: courier.payModel, ...total };
        })(),
        deliveries: delivered.map((delivery) => {
          const ownPayments = paymentsByDelivery.get(delivery.id) ?? [];
          const deliveredAt = delivery.deliveredAt!;
          const travelMinutes = delivery.dispatchedAt
            ? Math.max(
                0,
                Math.round(
                  (deliveredAt.getTime() - delivery.dispatchedAt.getTime()) /
                    60_000,
                ),
              )
            : null;
          const returnMinutes = delivery.returnedAt
            ? Math.max(
                0,
                Math.round(
                  (delivery.returnedAt.getTime() - deliveredAt.getTime()) /
                    60_000,
                ),
              )
            : null;
          return {
            id: delivery.id,
            code: delivery.code,
            totalCents: delivery.totalCents,
            deliveryFeeCents: delivery.deliveryFeeCents ?? 0,
            dispatchedAt: delivery.dispatchedAt?.toISOString() ?? null,
            arrivedAt: delivery.arrivedAt?.toISOString() ?? null,
            deliveredAt: deliveredAt.toISOString(),
            returnedAt: delivery.returnedAt?.toISOString() ?? null,
            travelMinutes,
            returnMinutes,
            onTime:
              delivery.dispatchedAt && delivery.etaMinutes != null
                ? deliveredAt.getTime() <=
                  delivery.dispatchedAt.getTime() + delivery.etaMinutes * 60_000
                : null,
            outboundMeters: delivery.distanceMeters ?? 0,
            returnMeters: delivery.returnDistanceMeters ?? 0,
            totalMeters:
              delivery.totalTravelMeters ??
              (delivery.distanceMeters ?? 0) +
                (delivery.returnDistanceMeters ?? 0),
            paymentStatus: delivery.paymentStatus,
            paymentMethod: delivery.paymentMethod,
            receivedCents: ownPayments.reduce(
              (sum, entry) => sum + entry.amountCents,
              0,
            ),
            tenderedCents: ownPayments.reduce(
              (sum, entry) => sum + entry.tenderedCents,
              0,
            ),
            changeCents: ownPayments.reduce(
              (sum, entry) => sum + entry.changeCents,
              0,
            ),
            cashRegisterId: ownPayments[0]?.cashRegisterId ?? null,
          };
        }),
      };
    });

    const observed = rows.filter((row) => row.delivered > 0);
    const worstDelay = [...observed].sort(
      (left, right) =>
        right.lateCount - left.lateCount || right.delivered - left.delivered,
    )[0];
    const reconciliationDifferenceCents = rows.reduce(
      (sum, row) => sum + row.reconciliationDifferenceCents,
      0,
    );
    const awaitingReturn = rows.reduce(
      (sum, row) => sum + row.awaitingReturn,
      0,
    );
    const insight =
      reconciliationDifferenceCents > 0
        ? {
            status: 'ATTENTION' as const,
            title: 'Sinapse encontrou valor ainda não conciliado',
            message: `Há ${formatDeliveryMoney(reconciliationDifferenceCents)} entre vendas entregues e recebimentos vinculados ao período. Revise baixas, pré-pagamentos e caixa.`,
            evidence: [
              `${rows.reduce((sum, row) => sum + row.delivered, 0)} entrega(s) concluída(s)`,
              `${formatDeliveryMoney(rows.reduce((sum, row) => sum + row.receivedCents, 0))} recebido(s)`,
            ],
          }
        : awaitingReturn > 0
          ? {
              status: 'ATTENTION' as const,
              title: 'Sinapse aguarda retorno operacional',
              message: `${awaitingReturn} entrega(s) já foram baixadas, mas o retorno à loja ainda não foi confirmado. A quilometragem do turno permanece provisória.`,
              evidence: [
                `${awaitingReturn} retorno(s) pendente(s)`,
                'Distância total ainda estimada',
              ],
            }
          : !worstDelay
            ? {
                status: 'INSUFFICIENT_EVIDENCE' as const,
                title: 'Sinapse aguardando evidência',
                message:
                  'Ainda não há entregas concluídas neste período para comparar desempenho.',
                evidence: ['0 entregas concluídas no intervalo'],
              }
            : worstDelay.lateCount > 0
              ? {
                  status: 'ATTENTION' as const,
                  title: 'Sinapse detectou concentração de atrasos',
                  message: `${worstDelay.courier.name} concentrou ${worstDelay.lateCount} atraso(s). Revise sequência, raio e carga antes da próxima saída.`,
                  evidence: [
                    `${worstDelay.delivered} entrega(s) concluída(s)`,
                    `${worstDelay.onTimeRate ?? 0}% no prazo`,
                    `${worstDelay.averageDeliveryMinutes ?? 0} min de tempo médio`,
                  ],
                }
              : {
                  status: 'HEALTHY' as const,
                  title: 'Sinapse confirma operação no prazo',
                  message:
                    'As entregas observadas no período foram concluídas dentro do ETA registrado.',
                  evidence: [
                    `${observed.reduce((sum, row) => sum + row.delivered, 0)} entrega(s) analisada(s)`,
                    '0 atrasos observados',
                  ],
                };

    return {
      source,
      from: from.toISOString(),
      to: to.toISOString(),
      cashRegister: cashRegister
        ? {
            ...cashRegister,
            openedAt: cashRegister.openedAt?.toISOString(),
            closedAt: cashRegister.closedAt?.toISOString() ?? null,
          }
        : null,
      totals: {
        couriers: rows.filter(
          (row) => row.assigned || row.dispatched || row.delivered,
        ).length,
        delivered: rows.reduce((sum, row) => sum + row.delivered, 0),
        grossCents: rows.reduce((sum, row) => sum + row.grossCents, 0),
        deliveryFeesCents: rows.reduce(
          (sum, row) => sum + row.deliveryFeesCents,
          0,
        ),
        receivedCents: rows.reduce((sum, row) => sum + row.receivedCents, 0),
        outboundDistanceMeters: rows.reduce(
          (sum, row) => sum + row.outboundDistanceMeters,
          0,
        ),
        returnDistanceMeters: rows.reduce(
          (sum, row) => sum + row.returnDistanceMeters,
          0,
        ),
        totalDistanceMeters: rows.reduce(
          (sum, row) => sum + row.totalDistanceMeters,
          0,
        ),
        awaitingSettlement: rows.reduce(
          (sum, row) => sum + row.awaitingSettlement,
          0,
        ),
        awaitingReturn: rows.reduce((sum, row) => sum + row.awaitingReturn, 0),
        reconciliationDifferenceCents: rows.reduce(
          (sum, row) => sum + row.reconciliationDifferenceCents,
          0,
        ),
      },
      insight,
      rows,
    };
  }

  private buildIntel(
    origin: { lat: number; lng: number },
    deliveries: DeliveryDto[],
    couriers: Array<{ id: string; name: string; status: string }>,
  ) {
    const pending = deliveries.filter((d) => d.status === 'PENDING');
    const availableCouriers = couriers.filter((c) => c.status === 'AVAILABLE');

    // Agrupar pendentes próximas → uma saída resolve várias.
    const pendingStops: RouteStop[] = pending.map((d) => ({
      id: d.id,
      lat: d.lat,
      lng: d.lng,
    }));
    const clusters = clusterByProximity(pendingStops, BATCH_RADIUS_M).filter(
      (g) => g.length >= 2,
    );
    const byId = new Map(deliveries.map((d) => [d.id, d]));
    const batches = clusters.map((group, i) => {
      const route = optimizeRoute(origin, group);
      const neighborhoods = [
        ...new Set(
          group.map((s) => byId.get(s.id)?.neighborhood).filter(Boolean),
        ),
      ].slice(0, 3);
      return {
        stopIds: route.order,
        count: group.length,
        label: neighborhoods.join(' · ') || 'entregas próximas',
        totalMeters: route.totalMeters,
        totalMinutes: route.totalMinutes,
        suggestedCourierId:
          availableCouriers[i % Math.max(1, availableCouriers.length)]?.id ??
          null,
        suggestedCourierName:
          availableCouriers[i % Math.max(1, availableCouriers.length)]?.name ??
          null,
      };
    });

    // Rota viva por entregador (ASSIGNED/DISPATCHED).
    const routes = couriers
      .map((c) => {
        const stops: RouteStop[] = deliveries
          .filter(
            (d) =>
              d.courierId === c.id &&
              (d.status === 'ASSIGNED' || d.status === 'DISPATCHED'),
          )
          .map((d) => ({ id: d.id, lat: d.lat, lng: d.lng }));
        if (stops.length === 0) return null;
        const route = optimizeRoute(origin, stops);
        return {
          courierId: c.id,
          courierName: c.name,
          order: route.order,
          legs: route.legs,
          totalMeters: route.totalMeters,
          totalMinutes: route.totalMinutes,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    // Atrasadas: saíram e estouraram o ETA.
    const late = lateDeliveries(
      deliveries
        .filter((d) => d.status === 'DISPATCHED' && d.minutesOut != null)
        .map((d) => ({
          id: d.id,
          minutesOut: d.minutesOut as number,
          etaMinutes: d.etaMinutes,
        })),
    ).map((l) => ({ ...l, code: byId.get(l.id)?.code ?? l.id }));

    return { batches, routes, late };
  }

  // -------- Ações reais (transições + timestamps) --------

  async assign(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    courierId: string,
    actorId?: string,
  ) {
    const [delivery, courier, partnerDriver] = await Promise.all([
      this.find(tenantId, branchId, deliveryId),
      this.prisma.courier.findFirst({
        where: { id: courierId, tenantId, branchId },
      }),
      // Sob Demanda em andamento nesta MESMA entrega. Sem esta leitura, um
      // tablet chama o entregador do iFood e outro atribui o entregador da
      // casa: duas motos no mesmo endereço, e a casa paga o frete do parceiro
      // por uma entrega que a própria equipe levou.
      this.prisma.channelDriverRequest.findFirst({
        where: {
          tenantId,
          branchId,
          deliveryOrderId: deliveryId,
          status: { in: ['REQUESTED', 'ASSIGNED'] },
        },
        select: { status: true },
      }),
    ]);
    if (!courier) throw new NotFoundException('Entregador não encontrado');
    if (!courier.isActive || courier.status === CourierStatus.OFFLINE) {
      throw new BadRequestException(
        'Entregador precisa estar ativo e disponível',
      );
    }
    if (partnerDriver) {
      throw new ConflictException({
        code: 'DELIVERY_PARTNER_DRIVER_LIVE',
        message:
          'Esta entrega já tem entregador do iFood em andamento. Cancele o entregador do parceiro antes de atribuir alguém da casa.',
      });
    }
    if (delivery.status !== 'PENDING' && delivery.status !== 'ASSIGNED') {
      throw new BadRequestException(
        'Só dá para atribuir entregas pendentes/atribuídas',
      );
    }
    // Mesma classe do despacho: atribuir tambem escreve status, e um update
    // incondicional aqui traria de volta para `ASSIGNED` uma entrega que ja
    // avancou. O WHERE repete o guard lido acima, agora sob a trava da linha.
    const assigned = await this.prisma.deliveryOrder.updateMany({
      where: {
        id: deliveryId,
        tenantId,
        branchId,
        status: { in: ['PENDING', 'ASSIGNED'] },
      },
      data: { status: 'ASSIGNED', courierId, assignedAt: new Date() },
    });
    if (assigned.count !== 1) {
      throw new ConflictException(
        'Esta entrega mudou de estado durante a atribuição. Recarregue a Central de Rotas.',
      );
    }
    await this.audit.create({
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.assigned',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      metadata: { courierId },
    });
    // O aviso sai DEPOIS da otimizacao, que tambem escreve (`routeSeq`,
    // `etaMinutes`): avisar antes faria a outra tela buscar uma rota com a
    // ordem das paradas ainda pela metade.
    const optimized = await this.optimizeCourierRoute(
      tenantId,
      branchId,
      courierId,
    );
    this.announce(tenantId, branchId, deliveryId, 'assign');
    return optimized;
  }

  async dispatch(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    routeIndex = 0,
    actorId?: string,
  ) {
    const delivery = await this.find(tenantId, branchId, deliveryId);
    if (delivery.status !== 'ASSIGNED') {
      throw new BadRequestException(
        'Só despacha entrega atribuída a um entregador',
      );
    }

    // "Saiu para entrega": traça a ROTA DE RUA REAL (OSRM) origem→endereço e
    // grava a geometria + duração — é a base do timer/animação ao vivo.
    if (delivery.orderId) {
      const order = await this.prisma.order.findFirst({
        where: { id: delivery.orderId, tenantId, branchId },
        select: { status: true },
      });
      if (order && order.status !== 'READY' && order.status !== 'DELIVERED') {
        throw new BadRequestException(
          'O pedido precisa estar pronto antes de sair para entrega',
        );
      }
    }

    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    let routeData: Prisma.DeliveryOrderUpdateInput = {};
    if (branch?.latitude != null && branch?.longitude != null) {
      const origin = { lat: branch.latitude, lng: branch.longitude };
      const destination = { lat: delivery.latitude, lng: delivery.longitude };
      const [routes, returnRoutes] = await Promise.all([
        this.routing.routes(origin, destination),
        this.routing.routes(destination, origin),
      ]);
      const route = routes[routeIndex] ?? routes[0];
      const returnRoute = returnRoutes[0];
      if (!route)
        throw new BadRequestException(
          'Nenhuma rota disponível para esta entrega',
        );
      routeData = {
        routeGeometry: route.geometry,
        routeDurationSec: route.durationSec,
        distanceMeters: route.distanceMeters,
        routeSource: route.source,
        routeChoiceIndex: route.index,
        routeLabel: route.label,
        routeCongestion: route.congestion,
        routeComputedAt: new Date(),
        etaMinutes: Math.max(1, Math.round(route.durationSec / 60)),
        returnDistanceMeters:
          returnRoute?.distanceMeters ?? route.distanceMeters,
        returnRouteDurationSec: returnRoute?.durationSec ?? route.durationSec,
        totalTravelMeters:
          route.distanceMeters +
          (returnRoute?.distanceMeters ?? route.distanceMeters),
      };
    }

    // O DESPACHO TAMBEM E UMA REIVINDICACAO, porque ele ARMA o predicado da
    // baixa. Entre o guard de status la em cima e esta escrita houve ate duas
    // chamadas HTTP de roteirizacao (segundos): nesse intervalo a entrega pode
    // ter sido baixada. Um update incondicional aqui devolveria a entrega para
    // `DISPATCHED` depois de `DELIVERED` — regressao de estado terminal que
    // rearma o claim de `completeDelivery` e reabre a porta do recebimento
    // duplicado que aquele claim existe para fechar.
    const dispatched = await this.prisma.deliveryOrder.updateMany({
      where: { id: deliveryId, tenantId, branchId, status: 'ASSIGNED' },
      data: { status: 'DISPATCHED', dispatchedAt: new Date(), ...routeData },
    });
    if (dispatched.count !== 1) {
      throw new ConflictException(
        'Esta entrega mudou de estado durante o despacho. Recarregue a Central de Rotas.',
      );
    }
    if (delivery.courierId) {
      await this.prisma.courier.update({
        where: { id: delivery.courierId },
        data: { status: 'ON_ROUTE' },
      });
    }
    await this.audit.create({
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.dispatched',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      metadata: {
        courierId: delivery.courierId,
        routeIndex: routeData.routeChoiceIndex ?? routeIndex,
        routeSource: routeData.routeSource ?? null,
        routeLabel: routeData.routeLabel ?? null,
        outboundMeters: routeData.distanceMeters ?? null,
        returnMeters: routeData.returnDistanceMeters ?? null,
        totalTravelMeters: routeData.totalTravelMeters ?? null,
      },
    });
    this.announce(tenantId, branchId, deliveryId, 'dispatch');
    return { ok: true };
  }

  async routeOptions(tenantId: string, branchId: string, deliveryId: string) {
    const [delivery, branch] = await Promise.all([
      this.find(tenantId, branchId, deliveryId),
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: { latitude: true, longitude: true },
      }),
    ]);
    if (!['PENDING', 'ASSIGNED'].includes(delivery.status)) {
      throw new BadRequestException(
        'Rotas alternativas só podem ser escolhidas antes do despacho',
      );
    }
    if (branch?.latitude == null || branch.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const routes = await this.routing.routes(
      { lat: branch.latitude, lng: branch.longitude },
      { lat: delivery.latitude, lng: delivery.longitude },
    );
    const fastest = routes[0]?.durationSec ?? 0;
    return {
      deliveryId,
      computedAt: new Date().toISOString(),
      options: routes.map((route) => ({
        ...route,
        geometry: thinGeometry(route.geometry, 600),
        deltaMinutes: Math.max(
          0,
          Math.round((route.durationSec - fastest) / 60),
        ),
      })),
    };
  }

  /**
   * BAIXA NA PORTA — a porta por onde o dinheiro da entrega entra.
   *
   * Uma DeliveryOrder produz NO MÁXIMO UM recebimento. O guard de status vivia
   * fora da transação e o update final não tinha condição nenhuma: dois cliques
   * (ou dois operadores) liam `DISPATCHED` antes de qualquer commit e gravavam
   * DOIS ExternalPaymentRecord do mesmo valor. A conta não denunciava — ela
   * escreve `paidCents` por valor ABSOLUTO — e a duplicata só aparecia no
   * fechamento do caixa, como quebra do tamanho exato da entrega.
   *
   * A chave de idempotência é o segundo cinto: ela amarra o recebimento ao
   * comando (armando o unique [tenantId, branchId, idempotencyKeyId], inerte
   * enquanto o campo ia nulo) e faz um retry de rede REPETIR a resposta em vez
   * de esbarrar no guard de status.
   */
  async completeDelivery(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: CompleteDeliveryDto,
    actor: JwtPayload,
    idempotencyKey?: unknown,
  ): Promise<DeliverySettlementResult> {
    // O ator vem INTEIRO do JWT porque o fechamento canônico resolve a filial
    // pelo payload. Um payload montado à mão poderia apontar para outra filial
    // e baixar o estoque errado; comparar aqui é o que torna isso impossível.
    if (actor.tenantId !== tenantId || actor.branchId !== branchId) {
      throw new BadRequestException(
        'O operador não pertence à filial desta entrega',
      );
    }
    const key = normalizeIdempotencyKey(idempotencyKey);
    if (key && this.idempotency) {
      return this.idempotency.run<DeliverySettlementResult>({
        tenantId,
        branchId,
        scope: SETTLEMENT_SCOPE,
        key,
        request: { deliveryId, input },
        expiresAt: PERMANENT_SETTLEMENT_IDEMPOTENCY_EXPIRY,
        resourceType: 'DeliveryOrder',
        resourceId: deliveryId,
        recoverResult: ({ id }) =>
          this.recoverSettlement(tenantId, branchId, deliveryId, id),
        handler: ({ id }) =>
          this.settleDelivery(tenantId, branchId, deliveryId, input, actor, id),
      });
    }
    // Sem chave o claim atômico continua sendo a garantia: ele é o que impede
    // a duplicata, não o journal.
    return this.settleDelivery(
      tenantId,
      branchId,
      deliveryId,
      input,
      actor,
      null,
    );
  }

  private async settleDelivery(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: CompleteDeliveryDto,
    actor: JwtPayload,
    idempotencyKeyId: string | null,
  ): Promise<DeliverySettlementResult> {
    const actorId = actor.sub;
    const now = new Date();
    const settlement = await this.prisma.$transaction(async (tx) => {
      // 1. CLAIM ATÔMICO — primeira escrita da transação. `DISPATCHED` no WHERE
      // é o que some para quem chega depois: o perdedor espera a trava da
      // linha, relê a linha já baixada e afeta 0 linhas.
      const claimed = await tx.deliveryOrder.updateMany({
        where: { id: deliveryId, tenantId, branchId, status: 'DISPATCHED' },
        data: {
          status: 'DELIVERED',
          arrivedAt: now,
          deliveredAt: now,
          settledAt: now,
        },
      });
      if (claimed.count !== 1) {
        await this.rejectLostSettlementClaim(
          tx,
          tenantId,
          branchId,
          deliveryId,
        );
      }

      const delivery = await tx.deliveryOrder.findFirstOrThrow({
        where: { id: deliveryId, tenantId, branchId },
        include: { order: { select: { bill: { select: { id: true } } } } },
      });
      const billRef = delivery.order?.bill;
      if (!billRef) {
        throw new BadRequestException(
          'A entrega não possui uma conta vinculada',
        );
      }

      // 2. O DINHEIRO É RELIDO AQUI DENTRO, sob a trava da conta. O saldo lido
      // antes de abrir a transação pode ser de uma conta que outro caixa
      // acabou de receber — cobrar o cliente duas vezes na porta é pior do que
      // recusar a baixa.
      await lockBillForUpdate(tx, tenantId, branchId, billRef.id);
      const bill = await tx.bill.findFirstOrThrow({
        where: { id: billRef.id, tenantId, branchId },
        select: { id: true, status: true, totalCents: true, paidCents: true },
      });

      const remainingCents = Math.max(0, bill.totalCents - bill.paidCents);
      const prepaid = remainingCents === 0;
      if (!prepaid && !input.paymentMethod) {
        throw new BadRequestException(
          'Informe como o cliente pagou antes de baixar o pedido',
        );
      }
      const tenderedCents = prepaid
        ? 0
        : input.paymentMethod === PaymentMethod.CASH
          ? (input.tenderedCents ?? remainingCents)
          : remainingCents;
      if (!prepaid && tenderedCents < remainingCents) {
        throw new BadRequestException(
          'O valor recebido não cobre o saldo da entrega',
        );
      }
      if (
        !prepaid &&
        input.paymentMethod !== PaymentMethod.CASH &&
        tenderedCents !== remainingCents
      ) {
        throw new BadRequestException(
          'Troco só pode ser registrado em pagamento em dinheiro',
        );
      }
      const changeCents = prepaid
        ? 0
        : Math.max(0, tenderedCents - remainingCents);

      let cashRegisterId: string | null = null;
      let paymentId: string | null = null;
      if (!prepaid) {
        // O caixa é travado FOR SHARE dentro da mesma transação: fechar o caixa
        // pede trava de update, então nenhum fechamento passa na frente de um
        // recebimento que está prestes a se vincular a ele.
        const openCashRegister = await lockOpenCashRegisterForPayment(
          tx,
          tenantId,
          branchId,
        );
        if (!openCashRegister) {
          throw new BadRequestException(
            'Abra o caixa antes de receber e baixar uma entrega',
          );
        }
        cashRegisterId = openCashRegister.id;
        const payment = await tx.externalPaymentRecord.create({
          data: {
            tenantId,
            branchId,
            billId: bill.id,
            idempotencyKeyId,
            cashRegisterId: openCashRegister.id,
            method: input.paymentMethod!,
            amountCents: remainingCents,
            tenderedCents,
            changeCents,
            note:
              input.proofNote?.trim() || `Recebido na entrega ${delivery.code}`,
            createdBy: actorId,
          },
          select: { id: true },
        });
        paymentId = payment.id;
      }

      // 3. FECHAMENTO PELO CAMINHO CANÔNICO. Um `tx.bill.update` aqui fecharia
      // a conta sem o gatilho de estoque da filial (`ON_BILL_CLOSED`) e sem o
      // evento `bill.closed` — o pedido saía, o dinheiro entrava e o insumo
      // continuava no sistema até o inventário do fim do mês. Na MESMA
      // transação: se a baixa de estoque recusar, a baixa da entrega reverte
      // inteira, dinheiro incluído.
      if (bill.status !== BillStatus.CLOSED) {
        await this.bills.closeBillWithin(tx, actor, {
          billId: bill.id,
          orderId: delivery.orderId,
          tableSessionId: null,
          source: DELIVERY_CLOSE_SOURCE,
          closedAt: now,
          ...(prepaid ? {} : { paidCents: bill.totalCents }),
        });
      } else if (!prepaid) {
        // Conta já fechada por outro caminho com saldo em aberto. O dinheiro
        // que acabou de entrar precisa aparecer, mas o gatilho e o evento de
        // fechamento já rodaram: repeti-los duplicaria o evento sem fechar
        // nada de novo.
        await tx.bill.update({
          where: { id: bill.id },
          data: { paidCents: bill.totalCents },
        });
      }

      const settled = await tx.deliveryOrder.update({
        where: { id: deliveryId },
        data: {
          paymentStatus: prepaid ? 'PREPAID' : 'PAID_AT_DOOR',
          paymentMethod: prepaid ? null : input.paymentMethod,
          amountReceivedCents: prepaid ? 0 : remainingCents,
          changeCents,
          settlementPaymentId: paymentId,
          deliveryProofNote: input.proofNote?.trim() || null,
        },
      });

      return {
        settled,
        prepaid,
        remainingCents,
        tenderedCents,
        changeCents,
        cashRegisterId,
      };
    });

    await this.audit.create({
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.settled',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      metadata: {
        courierId: settlement.settled.courierId,
        paymentStatus: settlement.prepaid ? 'PREPAID' : 'PAID_AT_DOOR',
        paymentMethod: input.paymentMethod ?? null,
        receivedCents: settlement.prepaid ? 0 : settlement.remainingCents,
        tenderedCents: settlement.tenderedCents,
        changeCents: settlement.changeCents,
        cashRegisterId: settlement.cashRegisterId,
      },
    });
    this.announce(tenantId, branchId, deliveryId, 'settle');
    return this.settlementResponse(settlement.settled);
  }

  /**
   * O perdedor da corrida não grava efeito nenhum. Conflito (409) e não 400:
   * "já foi baixada" é estado que mudou embaixo de quem pediu, não pedido mal
   * formado — a tela precisa recarregar, não corrigir o formulário.
   */
  private async rejectLostSettlementClaim(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    deliveryId: string,
  ): Promise<never> {
    const current = await tx.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: { status: true },
    });
    if (!current) throw new NotFoundException('Entrega não encontrada');
    if (current.status === 'DELIVERED') {
      throw new ConflictException({
        code: 'DELIVERY_ALREADY_SETTLED',
        message:
          'Esta entrega já foi baixada. Recarregue a entrega antes de tentar de novo.',
      });
    }
    throw new BadRequestException(
      'A baixa só pode ser feita depois do despacho',
    );
  }

  /**
   * Retry com a MESMA chave depois de um efeito confirmado: o recebimento
   * existe, a resposta se perdeu. Devolver a mesma baixa é a única saída que
   * não recusa o operador nem cria um segundo recebimento.
   */
  private async recoverSettlement(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    idempotencyKeyId: string,
  ): Promise<{ result: DeliverySettlementResult } | null> {
    const payment = await this.prisma.externalPaymentRecord.findFirst({
      where: { tenantId, branchId, idempotencyKeyId },
      select: { id: true },
    });
    if (!payment) return null;
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
    });
    if (!delivery || delivery.settlementPaymentId !== payment.id) {
      throw new ConflictException({
        code: 'DELIVERY_SETTLEMENT_EFFECT_CONFLICT',
        message:
          'O recebimento deste comando não está vinculado a esta entrega. Escale para investigação antes de tentar de novo.',
      });
    }
    return { result: this.settlementResponse(delivery) };
  }

  private settlementResponse(delivery: {
    id: string;
    paymentStatus: string;
    amountReceivedCents: number | null;
    changeCents: number;
    courierId: string | null;
    returnedAt: Date | null;
  }): DeliverySettlementResult {
    return {
      ok: true,
      deliveryId: delivery.id,
      paymentStatus: delivery.paymentStatus,
      receivedCents: delivery.amountReceivedCents,
      changeCents: delivery.changeCents,
      awaitingCourierReturn: Boolean(
        delivery.courierId && !delivery.returnedAt,
      ),
    };
  }

  async confirmReturn(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    input: ConfirmCourierReturnDto,
    actorId?: string,
  ) {
    const delivery = await this.find(tenantId, branchId, deliveryId);
    if (delivery.status !== 'DELIVERED' || !delivery.settledAt) {
      throw new BadRequestException(
        'A entrega precisa estar recebida e baixada antes do retorno',
      );
    }
    if (delivery.returnedAt)
      throw new BadRequestException(
        'O retorno desta entrega já foi confirmado',
      );

    const returnMeters =
      input.actualReturnMeters ??
      delivery.returnDistanceMeters ??
      delivery.distanceMeters ??
      0;
    const totalTravelMeters = (delivery.distanceMeters ?? 0) + returnMeters;
    const returnedAt = new Date();
    await this.prisma.deliveryOrder.update({
      where: { id: deliveryId },
      data: {
        returnedAt,
        returnDistanceMeters: returnMeters,
        totalTravelMeters,
      },
    });

    if (delivery.courierId) {
      // `tenantId`/`branchId` aqui nao e paranoia com UUID: e a disciplina que
      // TODAS as outras consultas deste arquivo seguem, e a decisao que esta
      // contagem toma e sobre disponibilidade de uma pessoa. Consulta que
      // decide sobre gente nao deve ser a excecao do arquivo.
      const remaining = await this.prisma.deliveryOrder.count({
        where: {
          tenantId,
          branchId,
          courierId: delivery.courierId,
          id: { not: deliveryId },
          OR: [
            { status: { in: ['ASSIGNED', 'DISPATCHED'] } },
            { status: 'DELIVERED', returnedAt: null },
          ],
        },
      });
      if (remaining === 0) {
        await this.prisma.courier.update({
          where: { id: delivery.courierId },
          data: { status: 'AVAILABLE' },
        });
      }
    }

    await this.audit.create({
      tenantId,
      branchId,
      userId: actorId,
      action: 'delivery.courier_returned',
      entity: 'DeliveryOrder',
      entityId: deliveryId,
      metadata: {
        courierId: delivery.courierId,
        returnMeters,
        totalTravelMeters,
        note: input.note?.trim() || null,
      },
    });
    // O retorno e a transicao que LIBERA o entregador. Sem o aviso, a outra
    // tela continuava mostrando a moto na rua e o proximo pedido ia para
    // alguem que ja estava carregado.
    this.announce(tenantId, branchId, deliveryId, 'return');
    return {
      ok: true,
      returnedAt: returnedAt.toISOString(),
      returnMeters,
      totalTravelMeters,
    };
  }

  /** Otimiza (e PERSISTE) a rota do entregador: sequência + distância + ETA. */
  async optimizeCourierRoute(
    tenantId: string,
    branchId: string,
    courierId: string,
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const origin = { lat: branch.latitude, lng: branch.longitude };

    const stops = await this.prisma.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        courierId,
        status: { in: ['ASSIGNED', 'DISPATCHED'] },
      },
      select: { id: true, latitude: true, longitude: true },
    });
    if (stops.length === 0)
      return { courierId, order: [], totalMeters: 0, totalMinutes: 0 };

    const route = optimizeRoute(
      origin,
      stops.map((s) => ({ id: s.id, lat: s.latitude, lng: s.longitude })),
    );

    // Persiste a sequência/ETA/distância por entrega.
    await this.prisma.$transaction(
      route.legs.map((leg, i) =>
        this.prisma.deliveryOrder.update({
          where: { id: leg.id },
          data: {
            routeSeq: i + 1,
            distanceMeters: leg.legMeters,
            etaMinutes: leg.etaMinutes,
          },
        }),
      ),
    );

    return {
      courierId,
      order: route.order,
      legs: route.legs,
      totalMeters: route.totalMeters,
      totalMinutes: route.totalMinutes,
    };
  }

  // -------- Localização real da filial (origem das entregas) --------

  async location(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: {
        name: true,
        latitude: true,
        longitude: true,
        addressLabel: true,
        deliveryConfig: true,
      },
    });
    return {
      name: branch?.name ?? null,
      lat: branch?.latitude ?? null,
      lng: branch?.longitude ?? null,
      addressLabel: branch?.addressLabel ?? null,
      // Onde a loja fica, até onde ela entrega e com que token desenhar o mapa
      // são a MESMA pergunta para quem vai montar um minimapa de endereço.
      // Separá-las custaria três chamadas para abrir um modal.
      deliveryConfig: normalizeConfig(branch?.deliveryConfig),
      mapboxToken: this.routing.publicMapboxToken,
    };
  }

  /** Geocodifica o endereço REAL e grava como origem das rotas desta filial. */
  async setLocation(tenantId: string, branchId: string, address: string) {
    const geo = await this.geocoding.geocode(address);
    if (!geo) {
      throw new BadRequestException(
        'Endereço não encontrado. Tente ser mais específico (rua, número, cidade).',
      );
    }
    await this.prisma.branch.update({
      where: { id: branchId },
      data: { latitude: geo.lat, longitude: geo.lng, addressLabel: geo.label },
    });
    return { lat: geo.lat, lng: geo.lng, addressLabel: geo.label };
  }

  // -------- Criar pedido de entrega (a partir de "Pedidos") --------

  async create(
    user: JwtPayload,
    input: {
      customerName: string;
      phone?: string;
      address: string;
      lat?: number;
      lng?: number;
      outOfRangeReason?: string;
      items: Array<{ productId: string; qty: number }>;
    },
  ) {
    const tenantId = user.tenantId;
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuário sem filial ativa.');
    if (
      !Array.isArray(input.items) ||
      input.items.length === 0 ||
      input.items.length > 50
    ) {
      throw new BadRequestException('A entrega deve ter entre 1 e 50 itens.');
    }
    for (const line of input.items) {
      if (
        !line.productId ||
        !Number.isInteger(line.qty) ||
        line.qty < 1 ||
        line.qty > 100
      ) {
        throw new BadRequestException(
          'Produto ou quantidade inválida na entrega.',
        );
      }
    }

    // Taxa de entrega pela ZONA (distância real da loja até o endereço).
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true, deliveryConfig: true },
    });

    // Ponto confirmado na tela vence o geocoding: o que o operador viu no mapa
    // é o que a entrega guarda. Só quando ele não existe é que voltamos a
    // adivinhar a partir do texto.
    const confirmed =
      Number.isFinite(input.lat) && Number.isFinite(input.lng)
        ? {
            lat: input.lat as number,
            lng: input.lng as number,
            label: input.address,
          }
        : null;
    const geo =
      confirmed ?? (await this.resolveAddressPoint(input.address, branch));
    if (!geo) {
      throw new BadRequestException(
        'Endereço de entrega não encontrado. Revise rua/número/cidade, ou marque o ponto no mapa.',
      );
    }

    const cfg = normalizeConfig(branch?.deliveryConfig);
    let deliveryFeeCents: number | null = null;
    let distanceMeters: number | null = null;
    if (branch?.latitude != null && branch?.longitude != null) {
      /*
       * A MESMA MEDICAO QUE O CLIENTE VIU NO LINK — e a mesma que a cotacao
       * deste modal acabou de mostrar ao operador.
       *
       * Antes eram duas contas: rua no link, linha reta aqui. Alem do preco
       * divergente, este numero e o que fica GRAVADO em `distanceMeters` — a
       * prova do que foi cobrado. Congelar aqui uma linha reta seria congelar
       * o numero errado para sempre, em toda entrega de balcao.
       */
      const measured = await this.measureToPoint(
        { lat: branch.latitude, lng: branch.longitude },
        { lat: geo.lat, lng: geo.lng },
      );
      distanceMeters = measured.distanceMeters;
      const q = feeForDistance(distanceMeters / 1000, cfg);
      if (q.outOfRange && !input.outOfRangeReason) {
        throw new BadRequestException(
          `Endereço a ${q.distanceKm} km — fora do raio de entrega (${cfg.maxKm} km). ` +
            'Confirme o endereço na busca ou libere a entrega informando o motivo.',
        );
      }
      // Fora do raio liberado: cobra a faixa mais distante. Cobrar zero seria a
      // loja pagar a exceção que ela mesma abriu, e ninguém notaria até o
      // fechamento do mês.
      deliveryFeeCents = q.feeCents;
    } else {
      /*
       * A LOJA SEM COORDENADA COBRAVA ZERO, EM SILÊNCIO.
       *
       * Todo o bloco acima depende de `branch.latitude/longitude`. Sem eles não
       * há de onde medir, então distância e taxa ficavam `null`, e a entrega
       * era criada com `extraFeeCents: 0` sem uma linha de aviso em lugar
       * nenhum. Uma filial que nunca marcou o próprio ponto no mapa entrega de
       * graça o dia inteiro e só descobre no fechamento do mês.
       *
       * É exatamente o defeito que o comentário logo acima já nomeia para o
       * caso "fora do raio" — "cobrar zero seria a loja pagar a exceção que ela
       * mesma abriu, e ninguém notaria" —, só que aqui não há exceção nenhuma:
       * há configuração faltando.
       *
       * NÃO recuso a entrega de propósito. Recusar pararia de vender numa loja
       * que hoje opera assim, e essa decisão é do dono, não minha — ela está
       * registrada como frente no plano de entregas. O que muda agora é que
       * para de ser silencioso: o evento nomeia a filial e o motivo, e a
       * observabilidade pode alarmar em cima dele.
       */
      this.logger.error(
        JSON.stringify({
          event: 'delivery_fee_skipped_branch_without_coordinates',
          branchRef: branchId,
          consequencia: 'entrega criada com taxa zero e sem distancia',
          acao: 'marcar o ponto da filial em Configuracoes > Entrega',
        }),
      );
    }

    const { extension } = await this.directOrders.create(
      user,
      {
        channel: OrderChannel.DELIVERY,
        customerName: input.customerName,
        customerPhone: input.phone,
        // O motivo da exceção viaja COM o pedido, não só no log de auditoria:
        // quem monta, quem despacha e quem confere o fechamento leem a mesma
        // frase, sem precisar cruzar duas telas para entender a taxa.
        fulfillmentNote: input.outOfRangeReason
          ? `${geo.label} · Fora do raio liberado: ${input.outOfRangeReason}`
          : geo.label,
        extraFeeCents: deliveryFeeCents ?? 0,
        items: input.items.map((item) => ({
          productId: item.productId,
          quantity: item.qty,
        })),
      },
      (tx, order) =>
        tx.deliveryOrder.create({
          data: {
            tenantId,
            branchId,
            orderId: order.orderId,
            code: order.code,
            customerName: input.customerName.trim(),
            phone: input.phone?.trim() || null,
            addressLine: geo.label,
            neighborhood: null,
            latitude: geo.lat,
            longitude: geo.lng,
            items: order.lines.map((line) => ({
              name: line.name,
              qty: line.quantity,
            })),
            totalCents: order.totalCents,
            deliveryFeeCents,
            distanceMeters,
            status: 'PENDING',
          },
          select: {
            id: true,
            orderId: true,
            code: true,
            totalCents: true,
            deliveryFeeCents: true,
            addressLine: true,
          },
        }),
    );
    return extension;
  }

  // -------- Zonas de entrega (raio + taxa) + cotação --------

  async getConfig(tenantId: string, branchId: string): Promise<DeliveryConfig> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { deliveryConfig: true },
    });
    return normalizeConfig(branch?.deliveryConfig ?? DEFAULT_DELIVERY_CONFIG);
  }

  async setConfig(
    tenantId: string,
    branchId: string,
    raw: unknown,
  ): Promise<DeliveryConfig> {
    const cfg = normalizeConfig(raw);
    await this.prisma.branch.update({
      where: { id: branchId },
      data: { deliveryConfig: cfg as unknown as Prisma.InputJsonValue },
    });
    return cfg;
  }

  /**
   * ISOCHRONE da filial ("raio inteligente"): polígonos da área alcançável em
   * 10/20/30 min pela rua COM trânsito, a partir da origem real. null sem token.
   */
  async isochrone(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude == null || branch?.longitude == null) {
      throw new BadRequestException('Filial sem coordenadas de origem');
    }
    const geojson = await this.routing.isochrone(
      { lat: branch.latitude, lng: branch.longitude },
      [10, 20, 30],
    );
    return { available: geojson !== null, geojson };
  }

  /**
   * BUSCA DE ENDEREÇO conforme o operador digita.
   *
   * Devolve CANDIDATOS já precificados: cada linha da lista mostra distância,
   * taxa e se está dentro do raio, porque essas três coisas são o que decide
   * qual candidato é o certo. Uma lista de endereços sem a distância obrigaria
   * o operador a escolher, cotar, descobrir que errou e voltar — com o cliente
   * esperando no telefone.
   */
  async searchAddress(tenantId: string, branchId: string, query: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true, deliveryConfig: true },
    });
    const origin =
      branch?.latitude != null && branch?.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude }
        : null;

    const candidates = await this.addressSearch.search(query, origin);
    const config = normalizeConfig(branch?.deliveryConfig);

    return {
      // Sem origem, a busca não tem viés de proximidade e a distância não
      // existe. A tela precisa saber para pedir o cadastro em vez de mostrar
      // uma lista silenciosamente pior.
      originConfigured: origin !== null,
      maxKm: config.maxKm,
      candidates: candidates.map((candidate) => {
        const priced = origin
          ? feeForDistance(
              haversineMeters(origin, {
                lat: candidate.lat,
                lng: candidate.lng,
              }) / 1000,
              config,
            )
          : null;
        return {
          ...candidate,
          distanceKm: priced?.distanceKm ?? null,
          // A taxa vem MESMO fora do raio: se o gerente liberar a entrega, é
          // esta que vai ser cobrada. Esconder aqui e cobrar depois seria o
          // cliente ouvir um preço no telefone e ver outro na comanda.
          feeCents: priced?.feeCents ?? null,
          outOfRange: priced?.outOfRange ?? false,
        };
      }),
    };
  }

  /**
   * Cotação ao vivo: distância + taxa para o modal.
   *
   * Com `lat/lng` o ponto já foi decidido por um humano (candidato escolhido ou
   * pino arrastado) e só precisa ser precificado. Sem eles, cai no geocoding de
   * texto livre — que é o caminho antigo e o menos confiável dos dois.
   *
   * A DISTANCIA E DE RUA, e e a mesma medicao do link publico. Enquanto o
   * balcao media em linha reta, o mesmo endereco tinha dois precos conforme
   * quem digitou — e quem atendia o telefone nao conseguia explicar a diferenca
   * para o cliente que estava olhando o outro numero no celular. O `estimated`
   * viaja junto porque uma taxa chutada precisa chegar a tela marcada como
   * chute: e o que impede o operador de prometer um preco que o roteirizador
   * caido inventou.
   *
   * So o candidato CONFIRMADO e cotado por rua. A lista de `searchAddress`
   * continua em linha reta de proposito: cotar por rua cada sugestao
   * multiplicaria a chamada paga ao roteirizador por tecla digitada.
   */
  async quote(
    tenantId: string,
    branchId: string,
    address: string,
    point?: { lat: number; lng: number } | null,
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true, deliveryConfig: true },
    });

    const resolved = point ?? (await this.resolveAddressPoint(address, branch));
    if (!resolved) throw new BadRequestException('Endereço não encontrado.');

    const label = 'label' in resolved ? resolved.label : address;
    if (branch?.latitude == null || branch?.longitude == null) {
      return {
        lat: resolved.lat,
        lng: resolved.lng,
        label,
        distanceKm: null,
        feeCents: null,
        outOfRange: false,
        originConfigured: false,
        // Sem origem nao houve medicao nenhuma — e "nao medido" nao e
        // "estimado". Devolver `true` aqui faria a tela mostrar o selo de
        // estimativa sobre uma taxa que sequer existe (`feeCents: null`).
        estimated: false,
      };
    }
    const measured = await this.measureToPoint(
      { lat: branch.latitude, lng: branch.longitude },
      { lat: resolved.lat, lng: resolved.lng },
    );
    const q = feeForDistance(
      measured.distanceMeters / 1000,
      normalizeConfig(branch.deliveryConfig),
    );
    return {
      lat: resolved.lat,
      lng: resolved.lng,
      label,
      distanceKm: q.distanceKm,
      feeCents: q.feeCents,
      outOfRange: q.outOfRange,
      originConfigured: true,
      estimated: measured.estimated,
    };
  }

  /**
   * A MESMA medicao do link publico, com o log de degradacao do balcao.
   *
   * O medidor mora em `delivery-distance.service.ts` e nao sabe quem o chamou;
   * o aviso de que o roteirizador caiu e que muda de dono. Aqui ele e `warn` e
   * nao `debug`: no balcao a taxa estimada vira comanda impressa e dinheiro
   * cobrado na porta, entao a queda do provedor precisa aparecer na
   * observabilidade sem alguem ter que ligar o log verboso.
   */
  private measureToPoint(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
  ) {
    return measureRouteDistance(this.routing, origin, destination, (detail) => {
      this.logger.warn(
        JSON.stringify({
          event: 'delivery_routing_unavailable',
          detail,
          consequencia: 'taxa medida em linha reta ate o roteador voltar',
        }),
      );
    });
  }

  /**
   * Texto livre → ponto, tentando a busca com viés de proximidade ANTES do
   * geocoder antigo. A ordem importa: o geocoder antigo responde sempre, então
   * se ele viesse primeiro nunca daria vez ao caminho que usa a loja como
   * referência — que é exatamente o que fazia "Rua das Flores 100" cair a 1.263
   * km daqui.
   */
  private async resolveAddressPoint(
    address: string,
    branch: { latitude: number | null; longitude: number | null } | null,
  ): Promise<{ lat: number; lng: number; label: string } | null> {
    const origin =
      branch?.latitude != null && branch?.longitude != null
        ? { lat: branch.latitude, lng: branch.longitude }
        : null;

    if (origin) {
      const [best] = await this.addressSearch.search(address, origin);
      if (best) {
        return { lat: best.lat, lng: best.lng, label: best.fullLabel };
      }
    }

    const geo = await this.geocoding.geocode(address);
    return geo ? { lat: geo.lat, lng: geo.lng, label: geo.label } : null;
  }

  /**
   * O AVISO QUE FAZ O SEGUNDO TABLET CONVERGIR — sempre DEPOIS do commit.
   *
   * A Central roda em varios aparelhos ao mesmo tempo (balcao, cozinha, o
   * tablet do gerente). Sem este aviso, quem nao clicou so descobria a
   * transicao no proximo `GET /delivery/overview` — a consulta mais cara do
   * modulo, e ainda assim tarde: dois operadores atribuiam o mesmo pedido a
   * dois entregadores porque as duas telas mostravam "pendente".
   *
   * POR QUE DEPOIS DO COMMIT, E NUNCA DENTRO. Um evento emitido dentro da
   * transacao chega antes de o dado existir para quem ler: o cliente recebe o
   * aviso, refaz a consulta e ve o estado ANTIGO — pior que nao avisar, porque
   * agora ele acredita que esta atualizado. Se a transacao ainda por cima
   * reverter, o aviso ficou de pe sobre um fato que nunca aconteceu.
   *
   * POR QUE `delivery.updated` E NAO UM NOME NOVO. O evento ja existe (o canal
   * do parceiro emite em `channel-order-review` e `channel-shipping`) e o
   * roteador do front ja invalida as raizes `delivery` e `channel-shipping`
   * para qualquer `delivery.*`. Um nome novo exigiria mudar o front para
   * ganhar exatamente o mesmo efeito.
   *
   * PAYLOAD SO COM IDENTIFICADORES. `delivery.*` nao tem entrada no mapa de
   * permissoes do `RealtimeService`, entao cai na sala da FILIAL INTEIRA — todo
   * mundo conectado recebe. Nome, telefone e endereco do cliente nao podem
   * viajar aqui; quem tem permissao busca o corpo pela rota autenticada.
   *
   * A FALHA DO AVISO NAO DERRUBA A TRANSICAO. O efeito ja esta commitado: uma
   * excecao do socket depois disso transformaria uma entrega atribuida com
   * sucesso em erro 500 na tela de quem atribuiu, e o refetch periodico da
   * Central cobre a perda do aviso.
   */
  private announce(
    tenantId: string,
    branchId: string,
    deliveryId: string,
    transition: 'assign' | 'dispatch' | 'settle' | 'return',
  ) {
    try {
      this.realtime.emitToBranch(tenantId, branchId, 'delivery.updated', {
        deliveryOrderId: deliveryId,
        transition,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Aviso de entrega nao emitido (${detail})`);
    }
  }

  private async find(tenantId: string, branchId: string, id: string) {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { id, tenantId, branchId },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    return delivery;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }

  private async findCourier(tenantId: string, branchId: string, id: string) {
    const courier = await this.prisma.courier.findFirst({
      where: { id, tenantId, branchId },
    });
    if (!courier) throw new NotFoundException('Entregador não encontrado');
    return courier;
  }

  /**
   * O entregador so sai de servico com a rota vazia.
   *
   * `tenantId`/`branchId` no `where` nao e paranoia com colisao de UUID — e a
   * disciplina que todas as outras consultas deste arquivo seguem. Estas duas
   * eram as unicas fora dela, e sao justamente as que decidem sobre a
   * disponibilidade de uma pessoa.
   */
  private async assertCourierWithoutActiveDeliveries(
    tenantId: string,
    branchId: string,
    courierId: string,
  ) {
    const active = await this.prisma.deliveryOrder.count({
      where: {
        tenantId,
        branchId,
        courierId,
        OR: [
          { status: { in: ['ASSIGNED', 'DISPATCHED'] } },
          { status: 'DELIVERED', returnedAt: null },
        ],
      },
    });
    if (active > 0) {
      throw new BadRequestException(
        'Conclua ou reatribua as entregas ativas antes de deixar o entregador offline',
      );
    }
  }
}

function cleanOptional(value?: string): string | null {
  const clean = value?.trim();
  return clean ? clean : null;
}

function thinGeometry(
  points: [number, number][],
  max = 800,
): [number, number][] {
  if (points.length <= max) return points;
  const result: [number, number][] = [points[0]];
  const step = (points.length - 1) / (max - 1);
  for (let index = 1; index < max - 1; index += 1) {
    result.push(points[Math.round(index * step)]);
  }
  result.push(points[points.length - 1]);
  return result;
}

function startOfDay(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

function formatDeliveryMoney(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function emptyIntel() {
  return {
    batches: [] as Array<{
      stopIds: string[];
      count: number;
      label: string;
      totalMeters: number;
      totalMinutes: number;
      suggestedCourierId: string | null;
      suggestedCourierName: string | null;
    }>,
    routes: [] as Array<{
      courierId: string;
      courierName: string;
      order: string[];
      totalMeters: number;
      totalMinutes: number;
    }>,
    late: [] as Array<{ id: string; overdueMin: number; code: string }>,
  };
}
