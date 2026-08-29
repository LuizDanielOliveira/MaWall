import { Injectable } from '@nestjs/common';
import {
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Logistica reversa: a entrega PROPRIA reportada ao parceiro.
 *
 * Quando `deliveredBy='MERCHANT'`, quem entrega e a Central de Rotas daqui —
 * e o iFood fica cego: o cliente ve "preparando" ate a conclusao. Este job
 * varre as transicoes recentes de DeliveryOrder (alocado, despachado, chegou)
 * e enfileira no diario de comandos os reports correspondentes.
 *
 * A ESCADA E DE CINCO DEGRAUS, E DOIS NAO SAO AUTOMATICOS (29/08/2026).
 * A homologacao do modulo Logistics cobra
 * `assignDriver > goingToOrigin > arrivedAtOrigin > dispatch >
 * arrivedAtDestination` (o texto esta em `homologation_logistics`, na tela de
 * prontidao). Ate esta data so tres existiam no enum, e a perna da ORIGEM — o
 * entregador ate a LOJA — nao podia ser reportada nem a mao. Agora:
 *
 * | Degrau                        | Gatilho local                          |
 * | ----------------------------- | -------------------------------------- |
 * | REPORT_DRIVER_ASSIGNED        | `assignedAt`                           |
 * | REPORT_ARRIVED_AT_ORIGIN      | `assignedAt` (ASSIGNED = ja na loja)   |
 * | REPORT_GOING_TO_ORIGIN        | NENHUM — emissao deliberada da sessao  |
 * | REPORT_DISPATCHED             | `dispatchedAt`                         |
 * | REPORT_ARRIVED_AT_DESTINATION | `arrivedAt`                            |
 *
 * `REPORT_GOING_TO_ORIGIN` fica de fora POR FALTA DE FATO, nao por esquecimento:
 * a frota da casa nao viaja ate a loja para coletar. `DeliveryStatus.ASSIGNED` e
 * "atribuido a um entregador, AINDA NA LOJA" e `CourierStatus.AVAILABLE` e
 * "disponivel NA LOJA" — nao existe coluna em `DeliveryOrder` para uma perna que
 * nao acontece, e deriva-la de `assignedAt` mandaria ao cliente do iFood um
 * trajeto inventado. `REPORT_ARRIVED_AT_ORIGIN`, ao contrario, tem fato: no
 * instante do `assignedAt` o entregador ESTA na loja, pela definicao dos dois
 * enums acima. Como reportar o degrau que falta durante a sessao de
 * homologacao: `docs/homologacao-ifood.md`.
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
 * O `arrivedAtOrigin` acrescentado em 29/08 usa o MESMO base path e ainda NAO
 * tem 202 medido: o nome vem da doc do parceiro, e a primeira resposta real
 * aparece no diario deste servico.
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

/**
 * Faixa que o parceiro aceita em `workerPhone`, provada por sonda em
 * 2026-07-31 e reconfirmada no sandbox em 22/08 com um cadastro "123": 400
 * `InvalidParameter` "Field 'workerPhone' must have between 9 and 13
 * characters". A mesma regra vive em `assignDriverBody` (ifood.adapter.ts), que
 * e a ultima linha de defesa — aqui ela e a PRIMEIRA, para o motivo aparecer
 * antes de virar chamada.
 */
export const WORKER_PHONE_MIN_DIGITS = 9;
export const WORKER_PHONE_MAX_DIGITS = 13;

/**
 * Telefone do entregador no formato que o parceiro aceita, ou `null`.
 *
 * `null` NAO e "manda sem telefone": e a recusa de montar o report, com motivo.
 * Ver `assignReportBlockReason`.
 */
export function courierPhoneForPartner(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= WORKER_PHONE_MIN_DIGITS &&
    digits.length <= WORKER_PHONE_MAX_DIGITS
    ? digits
    : null;
}

/**
 * Por que o `assignDriver` desta entrega NAO pode sair — ou `null` se pode.
 *
 * O DEFEITO QUE ISTO FECHA (medido em 29/08/2026): o reporte montava
 * `workerPhone: null` quando o Courier nao tinha telefone e mandava assim
 * mesmo. `assignDriverBody` derruba o campo fora da faixa em vez de derrubar a
 * chamada inteira (correcao de 22/08), entao o corpo saia SEM `workerPhone` num
 * endpoint que o exige — e o desfecho era um `REJECTED` no diario com uma
 * reclamacao de campo que ninguem estava lendo. Falha muda: o cliente do iFood
 * continuava sem saber quem entrega, e o dono nao tinha como saber que o
 * cadastro do entregador era a causa.
 *
 * Agora o motivo nasce ANTES da rede, em portugues, na coluna que existe para
 * isso (`abandonReason`).
 */
export function assignReportBlockReason(courier: {
  name: string | null;
  phone: string | null;
}): string | null {
  if (courierPhoneForPartner(courier.phone)) return null;
  const who = courier.name?.trim() || 'sem nome no cadastro';
  const digits = (courier.phone ?? '').replace(/\D/g, '');
  const situacao = digits
    ? `tem ${digits.length} digito(s)`
    : 'esta vazio no cadastro';
  return (
    `Entregador (${who}) sem telefone valido: o campo ${situacao} e o iFood ` +
    `exige de ${WORKER_PHONE_MIN_DIGITS} a ${WORKER_PHONE_MAX_DIGITS} digitos ` +
    `em workerPhone. Cadastre o telefone do entregador em Entregadores e ` +
    `reemita o assignDriver (attemptEpoch) para o pedido aparecer com o nome ` +
    `de quem entrega no app do cliente.`
  );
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
 *
 * A ordem de saida e a ordem da ESCADA do parceiro (ver o cabecalho): o
 * `arrivedAtOrigin` sai depois do `assignDriver` do mesmo instante, nunca
 * antes. `REPORT_GOING_TO_ORIGIN` nao aparece aqui de proposito — a frota
 * propria nao tem a perna que ele descreve.
 */
export function dueTransitions(
  delivery: DeliveryTransitionRow,
  since: Date,
): ProviderCommandType[] {
  const due: ProviderCommandType[] = [];
  if (delivery.assignedAt && delivery.assignedAt >= since) {
    due.push(ProviderCommandType.REPORT_DRIVER_ASSIGNED);
    // MESMO carimbo, fato DIFERENTE: um diz quem assumiu, o outro diz que essa
    // pessoa esta na loja. Chaves de idempotencia distintas (o tipo entra na
    // chave), entao os dois convivem no mesmo pedido sem se engolir.
    due.push(ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN);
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
    // Reports que NAO viraram comando por falta de cadastro. Contado a parte
    // porque "0 enfileirados" tem duas causas opostas — nada mudou, ou tudo
    // esbarrou no telefone do entregador — e o numero e o que faz a segunda
    // aparecer para quem le o resultado da varredura.
    let skipped = 0;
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
        const isAssign = type === ProviderCommandType.REPORT_DRIVER_ASSIGNED;
        // So o `assignDriver` carrega dado do entregador — e so ele pode ser
        // barrado pelo cadastro. Os outros degraus da escada continuam saindo:
        // "saiu para entrega" e "chegou" nao dependem do telefone, e cala-los
        // por causa dele deixaria o cliente sem rastreio nenhum.
        const blockReason = isAssign
          ? assignReportBlockReason({
              name: delivery.courierName,
              phone: delivery.courierPhone,
            })
          : null;
        const payload =
          isAssign && !blockReason
            ? {
                workerName: delivery.courierName?.trim() || 'Entregador',
                // Digitos puros, ja na faixa: o corpo que sai daqui e o corpo
                // que o parceiro aceita, sem depender de o adapter salvar.
                workerPhone: courierPhoneForPartner(delivery.courierPhone),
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
            // NASCE TERMINAL, com motivo humano — o mesmo desenho que a revisao
            // de canal ja usa para comando que nao tem como sair
            // (`channel-order-review.service.ts`, disposition/ABANDONED): a
            // intencao fica registrada e VISIVEL como terminal, nunca como um
            // PENDING que nenhum drain elegera nem como um silencio.
            //
            // Custo assumido: a chave e a mesma do comando normal, entao
            // corrigir o cadastro depois nao reabre esta linha sozinho — a
            // reemissao deliberada e por `attemptEpoch`, exatamente como no
            // precedente. O motivo escrito aqui diz isso ao operador.
            ...(blockReason
              ? {
                  status: ProviderCommandStatus.ABANDONED,
                  abandonReason: blockReason,
                }
              : {}),
          },
          // Corrida entre duas varreduras: quem chegou primeiro venceu e o
          // upsert vazio nao reabre comando ja enfileirado ou respondido.
          update: {},
        });
        if (blockReason) skipped += 1;
        else enqueued += 1;
      }
    }
    return { scanned: deliveries.length, enqueued, skipped };
  }
}
