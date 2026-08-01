import { Injectable } from '@nestjs/common';
import { Prisma, ProviderCommandType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Logistica reversa: a entrega PROPRIA reportada ao parceiro.
 *
 * Quando `deliveredBy='MERCHANT'`, quem entrega e a Central de Rotas daqui —
 * e o iFood fica cego: o cliente ve "preparando" ate a conclusao. Este job
 * varre as transicoes recentes de DeliveryOrder (alocado, despachado, chegou)
 * e enfileira no diario de comandos os reports correspondentes
 * (REPORT_DRIVER_ASSIGNED / REPORT_DISPATCHED / REPORT_ARRIVED_AT_DESTINATION).
 *
 * DELIBERADAMENTE fora do DeliveryModule: importa-lo criaria ciclo de modulos
 * (delivery -> integrations -> delivery). O acoplamento e por DADO — a
 * varredura le DeliveryOrder direto — e o desacoplamento temporal e o diario:
 * ele garante retry, dedupe por idempotencyKey (linkId+transicao, via
 * conexao/merchant/pedido/tipo) e auditoria da recusa do adapter.
 *
 * ESTE SERVICO ESCREVE NO PEDIDO DO PARCEIRO. O caminho REST foi CONFIRMADO
 * por sonda no sandbox em 2026-07-31 (ver `LOGISTICS_ORDER_PATH` no adapter):
 * `POST /logistics/v1.0/orders/{id}/{assignDriver|goingToDestination|
 * arrivedAtDestination}` responde 202. Ou seja, os REPORT_* enfileirados aqui
 * viram, de fato, "entregador a caminho" na tela do cliente do iFood — nao ha
 * mais nenhum estado inerte de "so registra a intencao" nesta rota, e quem
 * investiga um evento indevido no app do cliente deve olhar para ca primeiro.
 */

/** Janela de varredura: transicao mais velha que isto ja foi reportada (ou perdida com registro). */
export const REPORT_WINDOW_MS = 15 * 60_000;

/**
 * Veiculo local -> vocabulario do parceiro. Default MOTORCYCLE por contrato:
 * e o veiculo tipico e o parceiro exige o campo.
 */
export function vehicleTypeForPartner(vehicle: string | null): string {
  switch ((vehicle ?? '').trim().toUpperCase()) {
    case 'BIKE':
      return 'BICYCLE';
    case 'CAR':
      return 'CAR';
    default:
      return 'MOTORCYCLE';
  }
}

export type DeliveryTransitionRow = {
  assignedAt: Date | null;
  dispatchedAt: Date | null;
  arrivedAt: Date | null;
};

/**
 * Quais reports uma entrega deve gerar AGORA.
 *
 * So transicoes DENTRO da janela: o que passou dela ou ja foi enfileirado num
 * ciclo anterior (o idempotencyKey absorve a repeticao) ou e historia antiga
 * que reportar agora so confundiria o cliente.
 */
export function dueTransitions(
  delivery: DeliveryTransitionRow,
  since: Date,
): ProviderCommandType[] {
  const due: ProviderCommandType[] = [];
  if (delivery.assignedAt && delivery.assignedAt >= since) {
    due.push(ProviderCommandType.REPORT_DRIVER_ASSIGNED);
  }
  if (delivery.dispatchedAt && delivery.dispatchedAt >= since) {
    due.push(ProviderCommandType.REPORT_DISPATCHED);
  }
  if (delivery.arrivedAt && delivery.arrivedAt >= since) {
    due.push(ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION);
  }
  return due;
}

type ReportableDelivery = {
  tenantId: string;
  branchId: string;
  assignedAt: Date | null;
  dispatchedAt: Date | null;
  arrivedAt: Date | null;
  connectionId: string;
  merchantRef: string;
  externalId: string;
  courierName: string | null;
  courierPhone: string | null;
  courierVehicle: string | null;
};

@Injectable()
export class ChannelLogisticsReporterService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Uma varredura, chamada pelo ciclo do scheduler de integracao.
   *
   * A leitura e cross-tenant de proposito (job de plataforma, mesmo caso do
   * enqueueDueConnections) e por isso vai em SQL cru com o join ja feito;
   * cada escrita no diario volta a ter tenantId literal.
   */
  async reportRecentTransitions(now = new Date()) {
    const since = new Date(now.getTime() - REPORT_WINDOW_MS);
    const deliveries = await this.prisma.$queryRaw<ReportableDelivery[]>(
      Prisma.sql`
        SELECT
          delivery."tenantId",
          delivery."branchId",
          delivery."assignedAt",
          delivery."dispatchedAt",
          delivery."arrivedAt",
          link."connectionId",
          link."merchantRef",
          link."externalId",
          courier."name"    AS "courierName",
          courier."phone"   AS "courierPhone",
          courier."vehicle" AS "courierVehicle"
        FROM "DeliveryOrder" AS delivery
        JOIN "ChannelOrderLink" AS link
          ON link."orderId" = delivery."orderId"
         AND link."tenantId" = delivery."tenantId"
        LEFT JOIN "Courier" AS courier
          ON courier."id" = delivery."courierId"
         AND courier."tenantId" = delivery."tenantId"
        WHERE delivery."orderId" IS NOT NULL
          -- deliveredBy NULL conta como entrega PROPRIA, a mesma regra do
          -- aceite (resolveDeliveryRoute): o payload nem sempre traz o campo
          -- e o aceite cria a rota mesmo assim. Filtrar so MERCHANT deixaria
          -- essas entregas invisiveis ao reporte: o cliente veria
          -- "preparando" ate a conclusao, exatamente a cegueira que este job
          -- existe para curar.
          AND (link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)
          AND (
            delivery."assignedAt" >= ${since}
            OR delivery."dispatchedAt" >= ${since}
            OR delivery."arrivedAt" >= ${since}
          )
        ORDER BY delivery."updatedAt" ASC
        LIMIT 200
      `,
    );

    let enqueued = 0;
    for (const delivery of deliveries) {
      for (const type of dueTransitions(delivery, since)) {
        // Chave por (conexao, merchant, pedido, TIPO) = (link, transicao):
        // cada transicao e reportada UMA vez por pedido, e a varredura pode
        // repetir a janela a vontade que o upsert nao reabre comando.
        const idempotencyKey = deriveCommandIdempotencyKey({
          connectionId: delivery.connectionId,
          merchantRef: delivery.merchantRef,
          externalId: delivery.externalId,
          type,
        });
        const payload =
          type === ProviderCommandType.REPORT_DRIVER_ASSIGNED
            ? {
                workerName: delivery.courierName?.trim() || 'Entregador',
                workerPhone: delivery.courierPhone?.trim() || null,
                workerVehicleType: vehicleTypeForPartner(
                  delivery.courierVehicle,
                ),
              }
            : undefined;
        const existing = await this.prisma.providerCommandJournal.findUnique({
          where: {
            connectionId_idempotencyKey: {
              connectionId: delivery.connectionId,
              idempotencyKey,
            },
            tenantId: delivery.tenantId,
          },
          select: { id: true },
        });
        if (existing) continue;
        await this.prisma.providerCommandJournal.upsert({
          where: {
            connectionId_idempotencyKey: {
              connectionId: delivery.connectionId,
              idempotencyKey,
            },
          },
          create: {
            tenantId: delivery.tenantId,
            branchId: delivery.branchId,
            connectionId: delivery.connectionId,
            merchantRef: delivery.merchantRef,
            externalId: delivery.externalId,
            type,
            idempotencyKey,
            payload: payload as Prisma.InputJsonValue,
            requestedBy: 'logistica-reversa',
          },
          // Corrida entre duas varreduras: quem chegou primeiro venceu e o
          // upsert vazio nao reabre comando ja enfileirado ou respondido.
          update: {},
        });
        enqueued += 1;
      }
    }
    return { scanned: deliveries.length, enqueued };
  }
}
