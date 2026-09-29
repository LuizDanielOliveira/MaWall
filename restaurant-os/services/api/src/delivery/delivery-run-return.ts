import type { Prisma } from '@prisma/client';
import type { SettledStopInput } from './delivery-run-receipt';
import {
  appendClosureRevisionWithin,
  type RunReceiptRevised,
} from './delivery-run-receipt-revisions';

/**
 * O RETORNO DO ENTREGADOR — as escritas que confirmam a PRESENCA dele na
 * loja, partilhadas por dois caminhos (26/09/2026).
 *
 * POR QUE UM ARQUIVO SO. Ate aqui `confirmReturn` era o unico escritor de
 * `returnedAt`, parada a parada. O recolhimento por corrida passou a registrar
 * o retorno de TODAS as paradas de uma vez, e a regra da distancia da volta
 * (qual numero vale, em que ordem) e uma regra de DINHEIRO — ela alimenta o
 * acerto do entregador, que paga por quilometro. Duas copias divergiriam na
 * primeira correcao feita so numa, e o motoboy receberia dois numeros
 * diferentes pela mesma volta conforme o botao que o operador clicou.
 *
 * Funcoes sobre o `tx` do chamador, sem nada injetado: o mesmo desenho de
 * `cancel-delivery-within.ts`. O aviso de tempo real nao sai daqui — so o
 * chamador sabe quando o fato passou a existir para os outros tablets.
 */

/**
 * `DISPATCH_ATTESTED` (Entregas V3, 5.1, V2-C07): o operador declarou, ao
 * despachar a saida seguinte, que a pessoa estava na loja. Presenca, e nada
 * de dinheiro — a corrida continua aberta para o Recolher. A coluna e texto
 * livre (`returnSource String?`), entao o valor novo nao pede migracao.
 */
export type ReturnSource =
  'COLLECT' | 'LEGACY_STOP' | 'COURIER_REPORT_ACCEPTED' | 'DISPATCH_ATTESTED';

/**
 * A VOLTA, NA ORDEM DE QUEM SABE MAIS.
 *
 * 1. `actualReturnMeters` — o operador mediu e digitou. Ninguem discute com
 *    quem estava la; e tambem a saida para a corrida que encolheu depois do
 *    despacho (a ultima parada foi cancelada e outra virou a ultima carregando
 *    o zero).
 * 2. `returnDistanceMeters` — o que o despacho gravou. Desde 19/09/2026 ele
 *    grava em TODA parada: a medicao do roteirizador na ultima, e ZERO nas do
 *    meio. O zero nao atravessa o `??`, e e ele que impede o retorno fantasma
 *    — ver o bloco `retorno` em `DeliveryService.dispatch`.
 * 3. `distanceMeters` — a ida cobrada, espelhada como volta. So alcanca LINHA
 *    VELHA, de antes daquela data, e ali ela acerta: entrega sozinha, o
 *    motoboy foi e voltou pelo mesmo caminho.
 * 4. Zero — nao ha nada em que se apoiar, e inventar seria pior.
 *
 * `totalTravelMeters` usa a MESMA base do despacho: a ida COBRADA. O despacho
 * preenche `distanceMeters` quando ela nasceu nula, entao os dois sites somam
 * sobre o mesmo numero; o `?? 0` aqui e para a linha que nunca passou por um
 * despacho com medicao — subestima, que e o lado seguro de errar com o
 * dinheiro de outra pessoa.
 */
export function resolveReturnDistance(
  delivery: {
    distanceMeters: number | null;
    returnDistanceMeters: number | null;
  },
  actualReturnMeters?: number | null,
): { returnMeters: number; totalTravelMeters: number } {
  const returnMeters =
    actualReturnMeters ??
    delivery.returnDistanceMeters ??
    delivery.distanceMeters ??
    0;
  return {
    returnMeters,
    totalTravelMeters: (delivery.distanceMeters ?? 0) + returnMeters,
  };
}

/**
 * Carimba `returnedAt` numa parada ENTREGUE e ainda sem retorno.
 *
 * CAS pelo `version` lido sob trava: entre a leitura e esta escrita outro
 * operador pode ter confirmado — o perdedor afeta zero linhas e o chamador
 * decide o que dizer (409 no fecho unitario; no recolhimento a parada ja
 * confirmada simplesmente nao conta de novo).
 *
 * NAO exige `settledAt`. Ate 26/09/2026 exigia, e a exigencia estava errada:
 * a presenca fisica do motoboy na loja e um fato independente do acerto do
 * dinheiro — ele pode estar parado no balcao com o caixa fechado. Quem
 * responde por dinheiro e `settledAt`, sozinho; quem responde por presenca e
 * este carimbo.
 */
export async function registerStopReturnWithin(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    branchId: string;
    delivery: {
      id: string;
      version: number;
      distanceMeters: number | null;
      returnDistanceMeters: number | null;
    };
    returnedAt: Date;
    actualReturnMeters?: number | null;
  },
): Promise<{
  updated: boolean;
  returnMeters: number;
  totalTravelMeters: number;
}> {
  const { returnMeters, totalTravelMeters } = resolveReturnDistance(
    params.delivery,
    params.actualReturnMeters,
  );
  const returned = await tx.deliveryOrder.updateMany({
    where: {
      id: params.delivery.id,
      tenantId: params.tenantId,
      branchId: params.branchId,
      status: 'DELIVERED',
      returnedAt: null,
      version: params.delivery.version,
    },
    data: {
      returnedAt: params.returnedAt,
      returnDistanceMeters: returnMeters,
      totalTravelMeters,
      version: { increment: 1 },
    },
  });
  return { updated: returned.count === 1, returnMeters, totalTravelMeters };
}

/**
 * Registra a presenca do entregador NA CORRIDA: quem viu (`returnedBy`), por
 * onde (`returnSource`). First-write-wins: uma corrida ja retornada nao muda de
 * hora nem de fonte. `courierReportedReturnAt` NUNCA e tocado aqui — o relato
 * do motoboy e dele, e reescreve-lo apagaria o unico carimbo que diz quando
 * ELE disse que voltou.
 */
export async function markRunReturnedWithin(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    branchId: string;
    runId: string;
    returnedAt: Date;
    returnedBy: string | null;
    source: ReturnSource;
  },
): Promise<boolean> {
  const marked = await tx.deliveryRun.updateMany({
    where: {
      id: params.runId,
      tenantId: params.tenantId,
      branchId: params.branchId,
      returnedAt: null,
    },
    data: {
      returnedAt: params.returnedAt,
      returnedBy: params.returnedBy,
      returnSource: params.source,
    },
  });
  return marked.count === 1;
}

/**
 * RECALCULA O FECHAMENTO DA CORRIDA depois de um caminho LEGADO mexer numa
 * parada (baixa unitaria em `POST /:id/deliver`, retorno unitario em
 * `POST /:id/return`).
 *
 * A corrida FECHA (`closedAt`) quando: toda parada esta resolvida (entregue ou
 * cancelada), o retorno esta registrado (na corrida, ou em toda parada
 * entregue) e toda parada entregue esta acertada. `settlementPendingReason`
 * preenchido NAO fecha: ele quer dizer que o retorno foi registrado com o
 * dinheiro ainda por acertar (caixa fechado), e a corrida so fecha quando o
 * acerto acontece — e ai a pendencia sai junto, porque deixou de existir.
 *
 * Tambem PROMOVE o retorno das paradas para a corrida: quando toda parada
 * entregue ganhou `returnedAt` pelo caminho unitario, a corrida recebe o mais
 * recente com `returnSource = LEGACY_STOP`. Uma parada confirmada com outras
 * ainda na rua NAO promove nada — presenca de corrida e de corrida inteira.
 *
 * `version` sobe quando algo muda: o If-Match do painel precisa envelhecer. O
 * retorno traz a versao RESULTANTE (`version`), para o chamador avisar o
 * painel (`delivery.run.updated`) com o numero certo depois do commit; `null`
 * quando a corrida nao existe.
 *
 * O FECHAMENTO DEIXA RECIBO (Entregas V3 6.1, D-C). Ate aqui a corrida fechava
 * por este caminho e a pendencia sumia sem dizer como foi acertada. Agora, na
 * mesma escrita que fecha, `receiptSeq` sobe e uma revisao e acrescentada
 * (`STOP_SETTLEMENT` na corrida recolhida, `STOP_CLOSURE` na que nunca foi).
 * `settledStop` e a baixa que aconteceu NESTA transacao (a unitaria ou a do
 * parceiro), com as referencias exatas; o retorno unitario nao passa nada.
 * `receipt` e essa revisao (ids e `seq`), para o chamador avisar o caixa
 * (`cash_register.delivery_run.updated`) depois do commit; nulo quando a
 * corrida nao fechou aqui.
 */
export async function refreshRunClosureWithin(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    branchId: string;
    runId: string;
    now: Date;
    actorId: string | null;
    settledStop?: SettledStopInput;
  },
): Promise<{
  closed: boolean;
  returnedPromoted: boolean;
  version: number | null;
  receipt: RunReceiptRevised | null;
}> {
  const run = await tx.deliveryRun.findFirst({
    where: {
      id: params.runId,
      tenantId: params.tenantId,
      branchId: params.branchId,
    },
    select: {
      version: true,
      closedAt: true,
      returnedAt: true,
      settlementPendingReason: true,
    },
  });
  if (!run) {
    return {
      closed: false,
      returnedPromoted: false,
      version: null,
      receipt: null,
    };
  }
  const stops = await tx.deliveryOrder.findMany({
    where: {
      tenantId: params.tenantId,
      branchId: params.branchId,
      runId: params.runId,
    },
    select: { status: true, settledAt: true, returnedAt: true },
  });
  const allResolved = stops.every(
    (stop) => stop.status === 'DELIVERED' || stop.status === 'CANCELLED',
  );
  const delivered = stops.filter((stop) => stop.status === 'DELIVERED');
  const everyDeliveredReturned =
    delivered.length > 0 && delivered.every((stop) => stop.returnedAt !== null);
  const allSettled = delivered.every((stop) => stop.settledAt !== null);

  let returnedPromoted = false;
  if (!run.returnedAt && allResolved && everyDeliveredReturned) {
    const latest = delivered
      .map((stop) => stop.returnedAt!)
      .sort((left, right) => right.getTime() - left.getTime())[0];
    returnedPromoted = await markRunReturnedWithin(tx, {
      tenantId: params.tenantId,
      branchId: params.branchId,
      runId: params.runId,
      returnedAt: latest,
      returnedBy: params.actorId,
      source: 'LEGACY_STOP',
    });
  }
  const returned = Boolean(run.returnedAt) || returnedPromoted;

  let closed = false;
  let receipt: RunReceiptRevised | null = null;
  if (!run.closedAt && allResolved && returned && allSettled) {
    const closedNow = await tx.deliveryRun.updateMany({
      where: {
        id: params.runId,
        tenantId: params.tenantId,
        branchId: params.branchId,
        closedAt: null,
      },
      data: {
        closedAt: params.now,
        settlementPendingReason: null,
        version: { increment: 1 },
        receiptSeq: { increment: 1 },
      },
    });
    closed = closedNow.count === 1;
    if (closed) {
      // A linha da corrida ja esta travada pela escrita acima: a revisao le o
      // `receiptSeq` que ela mesma acabou de subir.
      receipt = await appendClosureRevisionWithin(tx, {
        tenantId: params.tenantId,
        branchId: params.branchId,
        runId: params.runId,
        now: params.now,
        actorId: params.actorId,
        resolvedPendingReason: run.settlementPendingReason,
        settledStop: params.settledStop,
      });
    }
  } else if (returnedPromoted) {
    await tx.deliveryRun.updateMany({
      where: {
        id: params.runId,
        tenantId: params.tenantId,
        branchId: params.branchId,
      },
      data: { version: { increment: 1 } },
    });
  }
  return {
    closed,
    returnedPromoted,
    version: closed || returnedPromoted ? run.version + 1 : run.version,
    receipt,
  };
}
