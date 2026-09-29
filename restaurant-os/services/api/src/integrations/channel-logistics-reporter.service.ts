import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import {
  BackgroundJobWatermarkLostError,
  BackgroundJobWatermarkService,
} from '../background-jobs/background-job-watermark.service';
import type { BackgroundJobName } from '../background-jobs/background-jobs.types';
import { PrismaService } from '../database/prisma.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Logistica reversa: a entrega PROPRIA reportada ao parceiro.
 *
 * Quando `deliveredBy='MERCHANT'`, quem entrega e a Central de Rotas daqui —
 * e o iFood fica cego: o cliente ve "preparando" ate a conclusao. Este job
 * varre as transicoes de DeliveryOrder (alocado, despachado, chegou) e
 * enfileira no diario de comandos os reports correspondentes.
 *
 * A ESCADA E DE CINCO DEGRAUS, E DOIS NAO SAO AUTOMATICOS (29/08/2026).
 * A homologacao do modulo Logistics cobra
 * `assignDriver > goingToOrigin > arrivedAtOrigin > dispatch >
 * arrivedAtDestination` (o texto esta em `homologation_logistics`, na tela de
 * prontidao). Ate esta data so tres existiam no enum, e a perna da ORIGEM — o
 * entregador ate a LOJA — nao podia ser reportada nem a mao. Agora:
 *
 * | Degrau                        | Gatilho local                              |
 * | ----------------------------- | ------------------------------------------ |
 * | REPORT_DRIVER_ASSIGNED        | `assignedAt`                               |
 * | REPORT_ARRIVED_AT_ORIGIN      | `assignedAt` SE o entregador estava na loja|
 * |                               | naquele instante; senao `dispatchedAt`     |
 * |                               | (ver `arrivedAtOriginBasis`)               |
 * | REPORT_GOING_TO_ORIGIN        | NENHUM — emissao deliberada da sessao      |
 * | REPORT_DISPATCHED             | `dispatchedAt`                             |
 * | REPORT_ARRIVED_AT_DESTINATION | `arrivedAt`                                |
 *
 * `REPORT_GOING_TO_ORIGIN` fica de fora POR FALTA DE FATO, nao por esquecimento:
 * a frota da casa nao viaja ate a loja para coletar. `DeliveryStatus.ASSIGNED` e
 * "atribuido a um entregador, AINDA NA LOJA" e `CourierStatus.AVAILABLE` e
 * "disponivel NA LOJA" — nao existe coluna em `DeliveryOrder` para uma perna que
 * nao acontece, e deriva-la de `assignedAt` mandaria ao cliente do iFood um
 * trajeto inventado. Como reportar o degrau que falta durante a sessao de
 * homologacao: `docs/homologacao-ifood.md`.
 *
 * ATRIBUIDO NAO E CHEGOU A ORIGEM (26/09/2026). Ate esta data o
 * `arrivedAtOrigin` nascia do `assignedAt` com a justificativa "ASSIGNED = ja
 * na loja". A definicao do enum descreve o caso NORMAL, nao todos: a Central
 * passou a RESERVAR um entregador que ainda esta na rua (a corrida anterior dele
 * nao tem `returnedAt`), e nesse caso o `assignedAt` afirma quem vai levar, nao
 * onde a pessoa esta. Reportar "chegou a loja" ali mentia para o cliente do
 * parceiro. A regra agora exige base: no instante do `assignedAt`, o
 * entregador nao pode ter NENHUMA outra entrega despachada antes e ainda nao
 * retornada (`DeliveryOrder.returnedAt`, ou `DeliveryRun.returnedAt` da corrida
 * dela). Sem essa base, o degrau so sai no `dispatchedAt` desta entrega — o
 * motoboy comprovadamente estava na loja ao sair com a sacola — e continua
 * ANTES do `dispatch` na ordem da escada, com o mesmo carimbo. A decisao e
 * `arrivedAtOriginBasis`, pura, e o servico so a aplica.
 *
 * VARREDURA DURAVEL (26/09/2026). Ate esta data a pergunta "o que ainda falta
 * reportar?" era respondida por uma janela fixa de 15 minutos e UM lote de 200
 * linhas por tick: um worker parado por mais de 15 minutos perdia para sempre
 * as transicoes daquele intervalo, e com mais de 200 linhas na janela o tick
 * relia sempre as mesmas 200 (ordenadas por `updatedAt`) enquanto as
 * posteriores esperavam a janela esvaziar. Agora a varredura retoma de um
 * CHECKPOINT durado em `BackgroundJobWatermark` (chave
 * `LOGISTICS_REPORTER_WATERMARK`, escrita pelo `BackgroundJobWatermarkService`):
 * o `lastCompletedAt` guarda o `updatedAt` da ultima linha inteiramente
 * processada, a leitura pagina por (`updatedAt`, `id`) em lotes de
 * `REPORT_SCAN_BATCH_SIZE` ate drenar ou ate `REPORT_SCAN_MAX_ROWS` por
 * execucao, e o proximo tick continua de onde este parou. O `updatedAt` e o
 * cursor certo porque TODA escrita em `DeliveryOrder` passa pelo Prisma
 * (`@updatedAt`; nao ha `UPDATE` cru em `src`), entao uma transicao nova sempre
 * empurra a linha para depois do checkpoint. A idempotencia continua sendo do
 * diario (chave por link+transicao): reler uma linha e barato e nunca reabre
 * comando — inclusive um `ABANDONED`/`REJECTED` por decisao humana.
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

/**
 * Idade maxima de uma transicao ainda nao reportada. Passado isto, reportar
 * "saiu para entrega" de anteontem como novidade so confundiria o cliente do
 * parceiro; a transicao fica FORA, contada e registrada no log, nunca em
 * silencio. Configuravel por chamada (`LogisticsReportSweepOptions.maxAgeMs`).
 *
 * Deliberadamente LARGO (24h, o mesmo retrovisor de `CHANNEL_PROGRESS_LOOKBACK_MS`)
 * e nao os 15 minutos de antes: o custo de reler e uma consulta ao diario por
 * transicao, e o custo de perder e o cliente vendo "preparando" ate o fim.
 */
export const REPORT_MAX_AGE_MS = 24 * 60 * 60_000;

/** Linhas por pagina da varredura. */
export const REPORT_SCAN_BATCH_SIZE = 200;

/**
 * Teto de linhas por execucao. Alcancado o teto, o checkpoint ja foi durado no
 * fim da ultima pagina e o proximo tick continua dali — o backlog e drenado em
 * varios ticks, nunca relido do zero.
 */
export const REPORT_SCAN_MAX_ROWS = 2_000;

/**
 * Sobreposicao ao retomar do checkpoint. `updatedAt` e carimbado pelo Prisma
 * no momento do statement, mas a linha so fica visivel no COMMIT; uma
 * transacao longa (a baixa da entrega trava conta -> entrega -> caixa) pode
 * aparecer com `updatedAt` ANTERIOR a um checkpoint ja avancado. Reler os
 * ultimos dois minutos antes do checkpoint fecha essa fresta e custa pouco:
 * a deduplicacao e pelo diario, e o que se repete e a leitura, nunca o comando.
 */
export const REPORT_SCAN_OVERLAP_MS = 2 * 60_000;

/**
 * Nome do checkpoint em `BackgroundJobWatermark`.
 *
 * O `BackgroundJobWatermarkService` tipa o nome como `BackgroundJobName` e o
 * grava com o prefixo `scheduler:`; este job nao e um job do BullMQ, entao o
 * nome nao esta naquele enum e entra por cast. A linha no banco chama-se
 * `scheduler:channel-logistics-reporter`. Nao e um slot agendado: aqui
 * `lastCompletedAt` guarda o `updatedAt` da ultima linha processada, e o par
 * `claim`+`complete` e chamado em sequencia, sem trabalho no meio, so para
 * avancar esse valor com a trava que o servico ja oferece.
 */
export const LOGISTICS_REPORTER_WATERMARK =
  'channel-logistics-reporter' as BackgroundJobName;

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
 * OUTRA entrega do mesmo entregador, reduzida ao que decide presenca na loja:
 * quando saiu e quando alguem registrou que ele voltou. `returnedAt` aqui ja e
 * a coalescencia da parada (`DeliveryOrder.returnedAt`, confirmacao legada) com
 * a corrida (`DeliveryRun.returnedAt`, o recolhimento) — quem observou a volta,
 * por qualquer dos dois caminhos, conta. Nulo e nulo: ninguem registrou.
 */
export type CourierConcurrentDelivery = {
  dispatchedAt: Date | null;
  returnedAt: Date | null;
};

export type ArrivedAtOriginBasis =
  /** No instante do assign nenhuma outra corrida dele estava na rua. */
  | 'ASSIGNED_AT_STORE'
  /** Estava na rua ao ser reservado; a presenca so e fato na saida. */
  | 'DISPATCHED'
  /** Sem base ainda (nao atribuido, ou reservado na rua e ainda nao saiu). */
  | 'NONE';

/**
 * QUANDO reportar `arrivedAtOrigin`, e com que base.
 *
 * A pergunta e sobre o INSTANTE do `assignedAt`: o entregador tinha alguma
 * outra entrega despachada ate ali (`dispatchedAt <= assignedAt`) e ainda nao
 * retornada (`returnedAt` nulo ou posterior ao assign)? Se nao, ele estava na
 * loja ao ser atribuido — a definicao de `DeliveryStatus.ASSIGNED` vale — e o
 * degrau sai no `assignedAt`. Se sim, o `assignedAt` e uma RESERVA feita com
 * ele na rua, e a unica presenca provada e a saida com a sacola: o degrau sai
 * no `dispatchedAt`. Sem `dispatchedAt` ainda, nao ha nada a reportar.
 *
 * Um `returnedAt` que nunca foi registrado (operacao que nao confirma retorno)
 * empurra o degrau para o despacho — o lado seguro. Isso atrasa o degrau em
 * minutos no caminho normal; nunca afirma presenca que ninguem viu.
 *
 * Fronteiras: `dispatchedAt == assignedAt` conta como "na rua" (ele saiu no
 * mesmo instante em que foi reservado, nao poderia estar na loja para a nova) e
 * `returnedAt == assignedAt` conta como "ja voltou".
 */
export function arrivedAtOriginBasis(
  delivery: { assignedAt: Date | null; dispatchedAt: Date | null },
  otherDeliveriesOfCourier: readonly CourierConcurrentDelivery[],
): { at: Date | null; basis: ArrivedAtOriginBasis } {
  const assignedAt = delivery.assignedAt;
  if (!assignedAt) return { at: null, basis: 'NONE' };
  const onTheRoadAtAssign = otherDeliveriesOfCourier.some(
    (other) =>
      other.dispatchedAt !== null &&
      other.dispatchedAt.getTime() <= assignedAt.getTime() &&
      (other.returnedAt === null ||
        other.returnedAt.getTime() > assignedAt.getTime()),
  );
  if (!onTheRoadAtAssign) {
    return { at: assignedAt, basis: 'ASSIGNED_AT_STORE' };
  }
  if (delivery.dispatchedAt) {
    return { at: delivery.dispatchedAt, basis: 'DISPATCHED' };
  }
  return { at: null, basis: 'NONE' };
}

export type TransitionFact = { type: ProviderCommandType; at: Date };

/**
 * TODAS as transicoes que esta entrega ja tem, na ORDEM da escada do parceiro,
 * cada uma com o carimbo do fato que a sustenta.
 *
 * A ordem de saida e a ordem da ESCADA (ver o cabecalho): o `arrivedAtOrigin`
 * sai depois do `assignDriver` e antes do `dispatch`, seja ele ancorado no
 * `assignedAt` ou no `dispatchedAt` — o parceiro le a sequencia, e o drain
 * do diario manda na ordem de criacao. `REPORT_GOING_TO_ORIGIN` nao aparece
 * aqui de proposito — a frota propria nao tem a perna que ele descreve.
 *
 * Nao filtra por idade nem por diario: quem varre decide o que ja foi
 * reportado (diario) e o que ficou velho demais (`maxAgeMs`), e registra cada
 * um desses desfechos separadamente.
 */
export function transitionFacts(
  delivery: DeliveryTransitionRow,
  otherDeliveriesOfCourier: readonly CourierConcurrentDelivery[] = [],
): TransitionFact[] {
  const facts: TransitionFact[] = [];
  if (delivery.assignedAt) {
    facts.push({
      type: ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      at: delivery.assignedAt,
    });
  }
  // MESMO carimbo, fato DIFERENTE (quando a base e o assign): um diz quem
  // assumiu, o outro diz que essa pessoa esta na loja. Chaves de idempotencia
  // distintas (o tipo entra na chave), entao os dois convivem no mesmo pedido
  // sem se engolir.
  const origin = arrivedAtOriginBasis(delivery, otherDeliveriesOfCourier);
  if (origin.at) {
    facts.push({
      type: ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      at: origin.at,
    });
  }
  if (delivery.dispatchedAt) {
    facts.push({
      type: ProviderCommandType.REPORT_DISPATCHED,
      at: delivery.dispatchedAt,
    });
  }
  if (delivery.arrivedAt) {
    facts.push({
      type: ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
      at: delivery.arrivedAt,
    });
  }
  return facts;
}

/**
 * Quais reports uma entrega deve gerar a partir de `since`, na ordem da escada.
 *
 * Forma de conveniencia sobre `transitionFacts` (e o contrato que outros specs
 * do repositorio ja leem, p.ex. o de autenticacao das rotas, que prova que o
 * "Cheguei" do portal vira `REPORT_ARRIVED_AT_DESTINATION`). Sem a lista de
 * outras entregas do entregador, assume que ele estava na loja no assign — o
 * caso normal; o servico sempre passa a lista real.
 */
export function dueTransitions(
  delivery: DeliveryTransitionRow,
  since: Date,
  otherDeliveriesOfCourier: readonly CourierConcurrentDelivery[] = [],
): ProviderCommandType[] {
  return transitionFacts(delivery, otherDeliveriesOfCourier)
    .filter((fact) => fact.at.getTime() >= since.getTime())
    .map((fact) => fact.type);
}

export type LogisticsReportSweepOptions = {
  /** Idade maxima de uma transicao nao reportada. Default `REPORT_MAX_AGE_MS`. */
  maxAgeMs?: number;
  /** Linhas por pagina. Default `REPORT_SCAN_BATCH_SIZE`. */
  batchSize?: number;
  /** Teto de linhas por execucao. Default `REPORT_SCAN_MAX_ROWS`. */
  maxRowsPerSweep?: number;
  /** Sobreposicao ao retomar do checkpoint. Default `REPORT_SCAN_OVERLAP_MS`. */
  overlapMs?: number;
};

/**
 * O que UMA execucao fez — e o que deixou de fazer, nomeado.
 *
 * `enqueued` e `skipped` tem causas opostas para "0 comandos": nada mudou, ou
 * tudo esbarrou no telefone do entregador. `alreadyJournaled` e a releitura
 * esperada (sobreposicao, linha reatualizada); `expired` e o que ficou fora
 * por idade, e `skippedByAge` sao linhas inteiras pulados porque o checkpoint
 * estava mais velho que a idade maxima — os dois ultimos tambem vao para o log.
 */
export type LogisticsReportSweep = {
  scanned: number;
  enqueued: number;
  skipped: number;
  alreadyJournaled: number;
  expired: number;
  skippedByAge: number;
  pages: number;
  /** A varredura chegou ao fim das linhas pendentes (nao parou pelo teto). */
  drained: boolean;
  /** `updatedAt` da ultima linha processada e durada; nulo se nada foi lido. */
  checkpoint: Date | null;
};

type ReportableDelivery = {
  id: string;
  tenantId: string;
  branchId: string;
  courierId: string | null;
  updatedAt: Date;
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

type CourierConcurrentRow = {
  id: string;
  tenantId: string;
  courierId: string;
  dispatchedAt: Date | null;
  returnedAt: Date | null;
};

type PageCursor = { updatedAt: Date; id: string };

/** Amostras de transicoes expiradas que vao para o log (o resto e contagem). */
const EXPIRED_LOG_SAMPLES = 10;

/**
 * `LIMIT` literal no SQL, como os outros jobs de plataforma fazem: `LIMIT`
 * parametrizado depende de o driver inferir o tipo do bind, e um teto nao e
 * dado de usuario para justificar o risco. A validacao e o que autoriza o
 * `Prisma.raw`.
 */
function sqlLimit(value: number): Prisma.Sql {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`LIMIT invalido para a varredura de logistica: ${value}`);
  }
  return Prisma.raw(String(value));
}

/**
 * O filtro de ENTREGA PROPRIA, compartilhado pelas consultas da varredura.
 *
 * deliveredBy NULL conta como entrega PROPRIA, a mesma regra do aceite
 * (resolveDeliveryRoute): o payload nem sempre traz o campo e o aceite cria a
 * rota mesmo assim. Filtrar so MERCHANT deixaria essas entregas invisiveis ao
 * reporte: o cliente veria "preparando" ate a conclusao, exatamente a
 * cegueira que este job existe para curar.
 */
const OWN_DELIVERY_FILTER = Prisma.sql`
  delivery."orderId" IS NOT NULL
  AND (link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)
  AND (
    delivery."assignedAt" IS NOT NULL
    OR delivery."dispatchedAt" IS NOT NULL
    OR delivery."arrivedAt" IS NOT NULL
  )`;

@Injectable()
export class ChannelLogisticsReporterService {
  private readonly logger = new Logger(ChannelLogisticsReporterService.name);
  private readonly checkpoints: BackgroundJobWatermarkService;

  constructor(
    private readonly prisma: PrismaService,
    /**
     * Opcional pelo MESMO motivo que `BackgroundJobLeaseService` e registrado
     * como classe em `IntegrationsModule`: `BackgroundJobsModule` importa este
     * modulo, e o import de volta seria ciclo. Enquanto o provider nao estiver
     * registrado la, a instancia nasce aqui sobre o mesmo Prisma — o estado
     * vive no Postgres, entao uma segunda instancia e inofensiva e o checkpoint
     * continua duravel.
     */
    @Optional() checkpoints?: BackgroundJobWatermarkService,
  ) {
    this.checkpoints = checkpoints ?? new BackgroundJobWatermarkService(prisma);
  }

  /**
   * Uma varredura, chamada pelo ciclo do scheduler de integracao.
   *
   * A leitura e cross-tenant de proposito (job de plataforma, mesmo caso do
   * enqueueDueConnections) e por isso vai em SQL cru com o join ja feito;
   * cada escrita no diario volta a ter tenantId literal.
   *
   * O nome e o mesmo desde o primeiro dia porque quem chama (`processPending`)
   * nao mudou: a assinatura publica ficou, e o checkpoint acontece por dentro.
   */
  async reportRecentTransitions(
    now = new Date(),
    options: LogisticsReportSweepOptions = {},
  ): Promise<LogisticsReportSweep> {
    const maxAgeMs = options.maxAgeMs ?? REPORT_MAX_AGE_MS;
    const batchSize = options.batchSize ?? REPORT_SCAN_BATCH_SIZE;
    const maxRows = options.maxRowsPerSweep ?? REPORT_SCAN_MAX_ROWS;
    const overlapMs = options.overlapMs ?? REPORT_SCAN_OVERLAP_MS;
    const floor = new Date(now.getTime() - maxAgeMs);

    const sweep: LogisticsReportSweep = {
      scanned: 0,
      enqueued: 0,
      skipped: 0,
      alreadyJournaled: 0,
      expired: 0,
      skippedByAge: 0,
      pages: 0,
      drained: false,
      checkpoint: null,
    };
    const expiredSamples: Array<{
      externalId: string;
      type: ProviderCommandType;
      at: string;
    }> = [];

    const resumeFrom = await this.resumePoint(floor, overlapMs, sweep);

    let after: PageCursor | null = null;
    while (sweep.scanned < maxRows) {
      const take = Math.min(batchSize, maxRows - sweep.scanned);
      const page = await this.readPage(resumeFrom, after, take);
      sweep.pages += 1;
      sweep.scanned += page.length;
      if (page.length === 0) {
        sweep.drained = true;
        break;
      }

      const concurrent = await this.loadConcurrentDeliveries(page);
      const facts = page.map((delivery) => ({
        delivery,
        facts: transitionFacts(
          delivery,
          concurrent
            .get(`${delivery.tenantId}\0${delivery.courierId ?? ''}`)
            ?.filter((other) => other.id !== delivery.id) ?? [],
        ),
      }));
      const journaled = await this.loadJournaled(facts);

      for (const { delivery, facts: due } of facts) {
        for (const fact of due) {
          const idempotencyKey = deriveCommandIdempotencyKey({
            connectionId: delivery.connectionId,
            merchantRef: delivery.merchantRef,
            externalId: delivery.externalId,
            type: fact.type,
          });
          // Ja consta no diario, em QUALQUER estado: PENDING e IN_FLIGHT estao
          // a caminho; SUCCEEDED ja saiu; REJECTED, FAILED e ABANDONED sao
          // desfechos (o ultimo por decisao humana, com motivo escrito). Reabrir
          // qualquer deles aqui seria a varredura desfazendo o que o diario ou
          // um operador decidiu. A reemissao deliberada e por `attemptEpoch`.
          if (journaled.has(`${delivery.connectionId}\0${idempotencyKey}`)) {
            sweep.alreadyJournaled += 1;
            continue;
          }
          // Velho demais para virar novidade no app do cliente. Contado e
          // registrado, nunca silenciado — e conferido DEPOIS do diario, para
          // uma transicao antiga ja reportada nao virar alarme falso a cada
          // vez que a linha e reatualizada (baixa, retorno, comprovante).
          if (fact.at.getTime() < floor.getTime()) {
            sweep.expired += 1;
            if (expiredSamples.length < EXPIRED_LOG_SAMPLES) {
              expiredSamples.push({
                externalId: delivery.externalId,
                type: fact.type,
                at: fact.at.toISOString(),
              });
            }
            continue;
          }
          const blocked = await this.enqueue(
            delivery,
            fact.type,
            idempotencyKey,
          );
          if (blocked) sweep.skipped += 1;
          else sweep.enqueued += 1;
        }
      }

      const last = page[page.length - 1];
      after = { updatedAt: last.updatedAt, id: last.id };
      // A pagina inteira foi processada: durar o checkpoint AGORA, e nao so no
      // fim da execucao, para um teto ou uma queda no meio nao devolverem a
      // proxima execucao ao comeco do backlog.
      await this.advanceCheckpoint(last.updatedAt);
      sweep.checkpoint = last.updatedAt;

      if (page.length < take) {
        sweep.drained = true;
        break;
      }
    }

    if (sweep.expired > 0) {
      this.logger.warn(
        JSON.stringify({
          event: 'channel_logistics_report_expired',
          expired: sweep.expired,
          maxAgeMs,
          floor: floor.toISOString(),
          samples: expiredSamples,
        }),
      );
    }
    if (!sweep.drained) {
      this.logger.log(
        JSON.stringify({
          event: 'channel_logistics_report_ceiling',
          scanned: sweep.scanned,
          maxRows,
          checkpoint: sweep.checkpoint?.toISOString() ?? null,
        }),
      );
    }
    return sweep;
  }

  /**
   * De onde retomar: o checkpoint durado (menos a sobreposicao), nunca antes
   * do piso de idade.
   *
   * Sem checkpoint (primeira execucao) a varredura comeca no piso: o que esta
   * dentro da idade maxima e nao consta no diario e reportado, o resto e
   * historia. Com checkpoint mais velho que o piso (worker parado por mais de
   * `maxAgeMs`), as linhas entre os dois sao CONTADAS e vao para o log como
   * fora da idade — nao ha silencio sobre o que se perdeu —, e a varredura
   * retoma do piso.
   */
  private async resumePoint(
    floor: Date,
    overlapMs: number,
    sweep: LogisticsReportSweep,
  ): Promise<Date> {
    const completed = await this.checkpoints.lastCompletedAt([
      LOGISTICS_REPORTER_WATERMARK,
    ]);
    const checkpoint = completed.get(LOGISTICS_REPORTER_WATERMARK) ?? null;
    if (!checkpoint) return floor;
    if (checkpoint.getTime() < floor.getTime()) {
      const [{ count }] = await this.prisma.$queryRaw<[{ count: number }]>(
        Prisma.sql`
          SELECT COUNT(*)::int AS "count"
          FROM "DeliveryOrder" AS delivery
          JOIN "ChannelOrderLink" AS link
            ON link."orderId" = delivery."orderId"
           AND link."tenantId" = delivery."tenantId"
          WHERE ${OWN_DELIVERY_FILTER}
            AND delivery."updatedAt" >= ${checkpoint}
            AND delivery."updatedAt" < ${floor}
        `,
      );
      sweep.skippedByAge = count;
      if (count > 0) {
        // Linhas, nao transicoes: parte delas pode ja constar no diario. O
        // numero existe para quem investiga saber que houve um buraco e de
        // que tamanho, nao para ser exato ao comando.
        this.logger.warn(
          JSON.stringify({
            event: 'channel_logistics_report_skipped_by_age',
            rows: count,
            checkpoint: checkpoint.toISOString(),
            floor: floor.toISOString(),
          }),
        );
      }
      return floor;
    }
    const overlapped = new Date(checkpoint.getTime() - overlapMs);
    return overlapped.getTime() < floor.getTime() ? floor : overlapped;
  }

  /**
   * Uma pagina de entregas proprias com transicao, por (`updatedAt`, `id`).
   *
   * A primeira pagina e INCLUSIVA em `from`: linhas que compartilham o
   * milissegundo do checkpoint mas tem `id` maior nao podem ser puladas, e o
   * diario absorve a releitura das demais. As seguintes usam a chave composta
   * da ultima linha lida — comparacao por linha, para nao depender de
   * `updatedAt` ser unico.
   */
  private async readPage(
    from: Date,
    after: PageCursor | null,
    take: number,
  ): Promise<ReportableDelivery[]> {
    const cursor = after
      ? Prisma.sql`(delivery."updatedAt", delivery."id") > (${after.updatedAt}, ${after.id})`
      : Prisma.sql`delivery."updatedAt" >= ${from}`;
    return this.prisma.$queryRaw<ReportableDelivery[]>(
      Prisma.sql`
        SELECT
          delivery."id",
          delivery."tenantId",
          delivery."branchId",
          delivery."courierId",
          delivery."updatedAt",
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
        WHERE ${OWN_DELIVERY_FILTER}
          AND ${cursor}
        ORDER BY delivery."updatedAt" ASC, delivery."id" ASC
        LIMIT ${sqlLimit(take)}
      `,
    );
  }

  /**
   * As OUTRAS entregas dos entregadores desta pagina que podem prova-los na
   * rua no instante de algum assign: despachadas ate o assign mais tardio da
   * pagina e nao retornadas antes do mais cedo. A regra exata, por entrega, e
   * de `arrivedAtOriginBasis`; aqui so se recorta o conjunto para nao carregar
   * o historico inteiro de cada entregador.
   *
   * `returnedAt` ja sai coalescido com o da CORRIDA (`DeliveryRun.returnedAt`,
   * via `runId`): o recolhimento registra a presenca na corrida, e uma parada
   * sem `returnedAt` proprio nao pode manter o entregador "na rua" quando a
   * corrida dela ja foi recolhida. Filtro por par (tenant, entregador), nunca
   * so pelo id do entregador.
   */
  private async loadConcurrentDeliveries(
    page: readonly ReportableDelivery[],
  ): Promise<Map<string, CourierConcurrentRow[]>> {
    const grouped = new Map<string, CourierConcurrentRow[]>();
    const assigned = page.filter(
      (delivery) => delivery.assignedAt && delivery.courierId,
    );
    if (assigned.length === 0) return grouped;

    const pairs = new Map<string, { tenantId: string; courierId: string }>();
    let earliestAssign = Number.POSITIVE_INFINITY;
    let latestAssign = Number.NEGATIVE_INFINITY;
    for (const delivery of assigned) {
      const courierId = delivery.courierId as string;
      pairs.set(`${delivery.tenantId}\0${courierId}`, {
        tenantId: delivery.tenantId,
        courierId,
      });
      const at = (delivery.assignedAt as Date).getTime();
      earliestAssign = Math.min(earliestAssign, at);
      latestAssign = Math.max(latestAssign, at);
    }

    const rows = await this.prisma.$queryRaw<CourierConcurrentRow[]>(
      Prisma.sql`
        SELECT
          other."id",
          other."tenantId",
          other."courierId",
          other."dispatchedAt",
          COALESCE(other."returnedAt", run."returnedAt") AS "returnedAt"
        FROM "DeliveryOrder" AS other
        LEFT JOIN "DeliveryRun" AS run
          ON run."id" = other."runId"
         AND run."tenantId" = other."tenantId"
         AND run."branchId" = other."branchId"
        WHERE (other."tenantId", other."courierId") IN (${Prisma.join(
          [...pairs.values()].map(
            (pair) => Prisma.sql`(${pair.tenantId}, ${pair.courierId})`,
          ),
        )})
          AND other."dispatchedAt" IS NOT NULL
          AND other."dispatchedAt" <= ${new Date(latestAssign)}
          AND (
            COALESCE(other."returnedAt", run."returnedAt") IS NULL
            OR COALESCE(other."returnedAt", run."returnedAt") > ${new Date(earliestAssign)}
          )
      `,
    );
    for (const row of rows) {
      const key = `${row.tenantId}\0${row.courierId}`;
      const list = grouped.get(key);
      if (list) list.push(row);
      else grouped.set(key, [row]);
    }
    return grouped;
  }

  /**
   * Quais (conexao, chave) desta pagina JA constam no diario, em qualquer
   * estado. Uma consulta por conexao — o indice unico e (connectionId,
   * idempotencyKey) — com o tenantId da entrega literal no where.
   */
  private async loadJournaled(
    entries: ReadonlyArray<{
      delivery: ReportableDelivery;
      facts: readonly TransitionFact[];
    }>,
  ): Promise<Set<string>> {
    const byConnection = new Map<
      string,
      { tenantId: string; keys: Set<string> }
    >();
    for (const { delivery, facts } of entries) {
      if (facts.length === 0) continue;
      let bucket = byConnection.get(delivery.connectionId);
      if (!bucket) {
        bucket = { tenantId: delivery.tenantId, keys: new Set() };
        byConnection.set(delivery.connectionId, bucket);
      }
      for (const fact of facts) {
        bucket.keys.add(
          deriveCommandIdempotencyKey({
            connectionId: delivery.connectionId,
            merchantRef: delivery.merchantRef,
            externalId: delivery.externalId,
            type: fact.type,
          }),
        );
      }
    }
    const journaled = new Set<string>();
    for (const [connectionId, bucket] of byConnection) {
      const rows = await this.prisma.providerCommandJournal.findMany({
        where: {
          tenantId: bucket.tenantId,
          connectionId,
          idempotencyKey: { in: [...bucket.keys] },
        },
        select: { connectionId: true, idempotencyKey: true },
      });
      for (const row of rows) {
        journaled.add(`${row.connectionId}\0${row.idempotencyKey}`);
      }
    }
    return journaled;
  }

  /**
   * Escreve UM report no diario. Devolve `true` quando o report nasceu
   * terminal por falta de cadastro (contado como pulado, nao enfileirado).
   */
  private async enqueue(
    delivery: ReportableDelivery,
    type: ProviderCommandType,
    idempotencyKey: string,
  ): Promise<boolean> {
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
            workerVehicleType: vehicleTypeForPartner(delivery.courierVehicle),
          }
        : undefined;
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
      // Corrida entre duas varreduras (ou entre a leitura do diario e esta
      // escrita): quem chegou primeiro venceu e o upsert vazio nao reabre
      // comando ja enfileirado, respondido ou abandonado.
      update: {},
    });
    return blockReason !== null;
  }

  /**
   * Dura o checkpoint: `claim` e `complete` em sequencia, com o valor sendo o
   * `updatedAt` da ultima linha processada.
   *
   * `claim` devolve `false` quando outro worker ja passou deste ponto (ou
   * quando o ponto e o mesmo do checkpoint atual — releitura da sobreposicao
   * sem linha nova) e `complete` lanca `BackgroundJobWatermarkLostError` se um
   * `claim` mais novo entrou entre os dois; nos dois casos o checkpoint que
   * vale e o do outro, e nada aqui precisa ser desfeito — o diario ja recebeu
   * os comandos. Qualquer outro erro sobe para o chamador.
   */
  private async advanceCheckpoint(reachedAt: Date): Promise<void> {
    const claimed = await this.checkpoints.claim(
      LOGISTICS_REPORTER_WATERMARK,
      reachedAt,
    );
    if (!claimed) return;
    try {
      await this.checkpoints.complete(LOGISTICS_REPORTER_WATERMARK, reachedAt);
    } catch (error) {
      if (error instanceof BackgroundJobWatermarkLostError) return;
      throw error;
    }
  }
}
