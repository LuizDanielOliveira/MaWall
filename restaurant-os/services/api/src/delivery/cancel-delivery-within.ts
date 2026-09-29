import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { readActiveRun } from './delivery-run-state-reader';

/**
 * CANCELAR A CORRIDA DE DENTRO DA TRANSACAO DE QUEM CANCELOU O PEDIDO.
 *
 * POR QUE ISTO E UMA FUNCAO, E NAO UM METODO DE `DeliveryService`.
 *
 * A clausula C3(c) exige que o cancelamento do pedido interno propague para a
 * corrida NA MESMA TRANSACAO. Sem isso, o pedido commita cancelado e a corrida
 * fica para depois — e se o "depois" falhar, o pedido esta cancelado e o
 * entregador continua a caminho de um endereco onde ninguem espera mais nada.
 *
 * Quem cancela pedido e `OrdersService`; quem cancela pedido de canal e
 * `IntegrationSyncService`. Nenhum dos dois pode injetar `DeliveryService`:
 * `DeliveryModule` JA IMPORTA `OrdersModule` (`delivery.module.ts:28`), entao a
 * seta de volta fecharia um ciclo de modulos. `forwardRef` resolveria o ciclo em
 * tempo de execucao e deixaria a arquitetura mentindo sobre quem depende de quem.
 *
 * A saida e que estas tres funcoes nao precisam de NADA injetado — sao puras em
 * relacao ao servico, operando so sobre o `tx` que o chamador ja tem na mao.
 * Entao elas moram aqui, `DeliveryService` delega, e existe UMA implementacao.
 * Duas seriam a patologia que o §8.2/K4 nomeia: um segundo caminho para mexer
 * em dinheiro e em estado de entrega, que diverge do primeiro na primeira
 * correcao feita so num deles.
 *
 * O AVISO DE TEMPO REAL NAO SAI DAQUI. Ele tem de sair depois do commit do
 * chamador — so ele sabe quando o fato passou a existir para os outros tablets.
 * Use `DeliveryService.announceDeliveryUpdated` logo apos commitar.
 */

/**
 * A PERNA MORRE COM A PARADA — as colunas que uma entrega fora da corrida nao
 * pode continuar carregando.
 *
 * POR QUE ISTO EXISTE (19/09/2026). Desde que o despacho passou a ENCADEAR as
 * pernas, `routeGeometry` deixou de ser "a ida da loja ate esta casa" e virou
 * "o trecho que vem da parada anterior". Tirar uma parada do meio da corrida
 * sem limpar isso deixa a cadeia com um BURACO: a linha guardada continua
 * saindo de um endereco que nao esta mais na ida, o mapa desenha um caminho
 * que ninguem faz, e o ETA cumulativo continua contando um trecho que sumiu.
 *
 * POR QUE MORA AQUI, ao lado do cancelamento. `applyDeliveryCancellation` e o
 * UNICO ponto por onde passam os dois caminhos de cancelamento (o direto e a
 * propagacao do pedido), e `unassign` importa daqui. Uma segunda copia em
 * `delivery.service.ts` seria a patologia que o cabecalho deste arquivo
 * descreve: dois caminhos que divergem na primeira correcao feita so num.
 *
 * O QUE NAO ESTA NA LISTA, e de proposito, sao as TRES colunas de dinheiro:
 * `distanceMeters`, `returnDistanceMeters` e `totalTravelMeters`.
 *
 * `distanceMeters` e a distancia COBRADA do cliente, congelada na cotacao, e
 * nao tem nada a ver com a perna.
 *
 * AS OUTRAS DUAS SAO QUILOMETRO RODADO, E APAGA-LAS TIRA DINHEIRO DE QUEM
 * RODOU (19/09/2026). A coorte que paga o entregador — `delivered`, em
 * `courierSummary` — e recortada por `deliveredAt`, NAO por status: uma
 * entrega que o motoboy levou ate a porta e que a casa cancelou depois
 * (devolucao de mercadoria, estorno) continua com `deliveredAt` carimbado e
 * com o `courierId` dele, e continua contando os km dela no acerto — porque
 * ele rodou. `applyDeliveryCancellation` passa por essa linha, e com as duas
 * colunas na lista o cancelamento zerava a viagem: o painel do acerto somava
 * menos quilometro do que o motoboy fez, e ninguem no mundo teria como
 * descobrir por que.
 *
 * Elas tambem nao ficam velhas: desde 19/09/2026 o despacho escreve as duas
 * em TODA parada — a medicao na ultima, ZERO nas do meio —, entao uma linha
 * que volta para a fila e sai de novo comeca da verdade nova, sem herdar a da
 * corrida anterior.
 */
export const ROUTE_LEG_RESET = {
  // `Prisma.DbNull` e nao `null`: coluna Json nao aceita `null` de JS aqui.
  routeGeometry: Prisma.DbNull,
  returnGeometry: Prisma.DbNull,
  routeDurationSec: null,
  routeSource: null,
  routeChoiceIndex: null,
  routeLabel: null,
  routeCongestion: null,
  routeComputedAt: null,
  plannedLegMeters: null,
  // Cumulativos desde a loja DAQUELA corrida. Fora dela nao significam nada.
  plannedEtaMinutes: null,
  etaMinutes: null,
  // O RELOGIO da volta sai; os METROS dela ficam (ver o docblock). Um e
  // promessa de corrida, o outro e trabalho feito.
  returnRouteDurationSec: null,
  // A PROVENIENCIA da perna e da volta (Entregas V3 5.2) sai junto com elas:
  // origem de um tracado que nao existe mais nao descreve nada. O historico
  // do plano continua na revisao (`DeliveryRunPlanRevision`).
  returnRouteSource: null,
  legFromKind: null,
  legFromDeliveryId: null,
  legPlanRevision: null,
  legTargetLatitude: null,
  legTargetLongitude: null,
} as const satisfies Prisma.DeliveryOrderUpdateInput;

export type CancelDeliveryScope = {
  tenantId: string;
  branchId: string;
  orderId: string;
};

export type CancelDeliveryReason = {
  reason: string;
  /**
   * `null` e aceito porque nem todo cancelamento tem humano da casa: a
   * propagacao vinda do canal do parceiro nao tem operador. O MOTIVO, esse, e
   * sempre obrigatorio — e ele que explica a corrida que sumiu.
   */
  cancelledById: string | null;
};

export type CancelDeliveryOutcome = {
  deliveryId: string;
  courierReleased: boolean;
};

/**
 * Devolve `null` quando nao ha o que fazer: pedido sem corrida, ou corrida ja
 * cancelada. Lanca `DELIVERY_ALREADY_SETTLED` quando a corrida ja foi baixada —
 * dinheiro ja mudou de mao e mercadoria ja foi entregue, e isso precisa PARAR a
 * transacao inteira do chamador, nao virar aviso.
 *
 * A busca e por `orderId` porque quem propaga e o cancelamento do PEDIDO, e ele
 * nao conhece o id da corrida.
 */
export async function cancelDeliveryWithin(
  tx: Prisma.TransactionClient,
  scope: CancelDeliveryScope,
  motivo: CancelDeliveryReason,
): Promise<CancelDeliveryOutcome | null> {
  const delivery = await tx.deliveryOrder.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId: scope.orderId,
    },
    select: { id: true, status: true, courierId: true, settledAt: true },
  });
  if (!delivery) return null;
  if (delivery.status === 'CANCELLED') return null;
  // A MESMA PORTA DE DINHEIRO DO CANCELAMENTO DIRETO, e por isso a mesma
  // pergunta: quem fecha e `settledAt`, sozinho. O disjunto por status saiu
  // das DUAS copias no mesmo gesto — divergir uma da outra e a patologia que
  // este arquivo existe para evitar (ver o cabecalho). Hoje o resultado nao
  // muda: nenhum caminho grava `deliveredAt` sem `settledAt`.
  if (delivery.settledAt) {
    throw new ConflictException({
      code: 'DELIVERY_ALREADY_SETTLED',
      message:
        'A entrega deste pedido já foi baixada. Cancelar o pedido agora exige estorno no caixa e devolução da mercadoria.',
    });
  }

  const applied = await applyDeliveryCancellation(tx, {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    deliveryId: delivery.id,
    courierId: delivery.courierId,
    reason: motivo.reason,
    cancelledById: motivo.cancelledById,
    cancelledAt: new Date(),
  });
  if (!applied.cancelled) {
    throw new ConflictException({
      code: 'DELIVERY_CANCEL_RACE',
      message:
        'A entrega deste pedido mudou de estado durante o cancelamento. Tente de novo.',
    });
  }
  return { deliveryId: delivery.id, courierReleased: applied.courierReleased };
}

export async function applyDeliveryCancellation(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    branchId: string;
    deliveryId: string;
    courierId: string | null;
    reason: string;
    cancelledById: string | null;
    cancelledAt: Date;
  },
): Promise<{ cancelled: boolean; courierReleased: boolean }> {
  /*
   * CAS pelo status E PELO CARIMBO DO DINHEIRO: entre a leitura e esta escrita
   * a entrega pode ter sido despachada ou BAIXADA por outro tablet. Um update
   * incondicional traria uma entrega ja recebida de volta para CANCELLED e
   * apagaria a venda. E o CAS tambem e o que faz o segundo cancelamento contar
   * UMA vez so nos agregados: o perdedor afeta zero linhas.
   *
   * QUEM PROTEGE O DINHEIRO AQUI E `settledAt`, e nao a ausencia de DELIVERED
   * na lista. Este CAS e o lado de ESCRITA do guard la em cima, e os dois tem
   * de concordar: se o guard passa a deixar cancelar uma entrega marcada como
   * entregue e sem acerto e este WHERE continuasse excluindo DELIVERED, o
   * cancelamento morreria em `DELIVERY_CANCEL_RACE` — um erro que manda
   * recarregar por um estado que nunca vai mudar.
   *
   * A lista continua BRANCA (`IN`) e nao preta: um estado novo no enum amanha
   * entraria sozinho numa lista preta e viraria cancelavel sem ninguem decidir
   * isso. O que ela exclui e CANCELLED — cancelar de novo tem de afetar zero
   * linhas.
   *
   * Hoje o conjunto e o mesmo de antes: DELIVERED sempre tem `settledAt`
   * gravado, e os outros tres nunca o tem.
   */
  const cancelled = await tx.deliveryOrder.updateMany({
    where: {
      id: params.deliveryId,
      tenantId: params.tenantId,
      branchId: params.branchId,
      status: { in: ['PENDING', 'ASSIGNED', 'DISPATCHED', 'DELIVERED'] },
      settledAt: null,
    },
    data: {
      status: 'CANCELLED',
      cancelledAt: params.cancelledAt,
      cancelledById: params.cancelledById,
      cancelReason: params.reason,
      // A parada cancelada sai da cadeia, e a perna dela sai junto — senao a
      // corrida fica com um buraco no meio e o mapa continua desenhando um
      // trecho que ninguem vai fazer. Ver `ROUTE_LEG_RESET`.
      ...ROUTE_LEG_RESET,
      version: { increment: 1 },
    },
  });
  if (cancelled.count !== 1) {
    return { cancelled: false, courierReleased: false };
  }
  const courierReleased = params.courierId
    ? await releaseCourierIfIdle(
        tx,
        params.tenantId,
        params.branchId,
        params.courierId,
        params.deliveryId,
      )
    : false;
  return { cancelled: true, courierReleased };
}

/**
 * Devolve o entregador para `AVAILABLE` se, tirando esta entrega, nao sobrou
 * nada com ele. Regra unica: o cancelamento e o `confirmReturn` chamam a MESMA
 * funcao, senao os dois divergem no dia em que alguem corrigir so um.
 *
 * CANCELADA NA RUA NAO E "NADA COM ELE" (Entregas V3, 5.1, V3-RUN07b). A
 * contagem de paradas abertas nao ve a parada cancelada depois da saida — e
 * cancelar TODAS com a moto na rua soltava a pessoa como disponivel com a
 * mercadoria na garupa. Depois da contagem, a pergunta e a do estado fisico
 * (`activeRunOf`): se a corrida dela ainda esta na rua ou VOLTANDO (parada
 * cancelada com `dispatchedAt` e sem retorno conta como mercadoria a bordo),
 * a pessoa fica ON_ROUTE ate alguem registrar a presenca — o Recolher, o
 * retorno por parada, o relato "Voltei" (quando ha parada entregue na
 * corrida) ou a presenca declarada no despacho.
 * Parada legada cancelada (sem `DeliveryRun`) e corrida superada por uma
 * saida posterior nao prendem ninguem: nao ha corrida fisica a esperar.
 */
export async function releaseCourierIfIdle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  courierId: string,
  exceptDeliveryId: string,
): Promise<boolean> {
  const remaining = await tx.deliveryOrder.count({
    where: {
      tenantId,
      branchId,
      courierId,
      id: { not: exceptDeliveryId },
      OR: [
        { status: { in: ['ASSIGNED', 'DISPATCHED'] } },
        { status: 'DELIVERED', returnedAt: null },
      ],
    },
  });
  if (remaining > 0) return false;
  /*
   * A MERCADORIA NA GARUPA (Entregas V3 4.5, §2.3). A ocorrencia que diz que a
   * comida esta com esta pessoa (`WITH_COURIER`: a volta autorizada, o
   * cancelamento na rua) segura a liberacao ate o Recolher receber a comida
   * (`RETURNED_TO_STORE`). Ela cobre o que a pergunta de baixo nao alcanca:
   * a presenca registrada por OUTRA parada (o retorno unitario da entregue
   * promove a volta da corrida) enquanto a comida da parada cancelada na rua
   * ainda nao foi recebida — quem a recebe e o Recolher. Parada legada (sem
   * corrida) nao ganha custodia: nao ha Recolher para recebe-la (regra do 5.1).
   */
  const custody = await tx.deliveryIncident.count({
    where: {
      tenantId,
      branchId,
      courierId,
      goodsCustody: 'WITH_COURIER',
    },
  });
  if (custody > 0) return false;
  // Primeiro a pergunta barata: ha parada cancelada NA RUA numa corrida sem
  // presenca? Quase sempre zero — e ai a regra de antes vale inteira. So com
  // candidata a corrida inteira e lida, e quem decide e o estado fisico
  // (presenca derivada das paradas, saida posterior que supera a corrida).
  const aboard = await tx.deliveryOrder.count({
    where: {
      tenantId,
      branchId,
      courierId,
      status: 'CANCELLED',
      dispatchedAt: { not: null },
      returnedAt: null,
      run: {
        is: {
          tenantId,
          branchId,
          closedAt: null,
          returnedAt: null,
          courierReportedReturnAt: null,
          collectedAt: null,
        },
      },
    },
  });
  if (aboard > 0 && (await readActiveRun(tx, tenantId, branchId, courierId))) {
    return false;
  }
  // `updateMany` com tenant/filial no WHERE, e nao `update` por id: a decisao e
  // sobre a disponibilidade de uma pessoa, e consulta que decide sobre gente nao
  // e a excecao de escopo do arquivo.
  await tx.courier.updateMany({
    where: { id: courierId, tenantId, branchId },
    data: { status: 'AVAILABLE' },
  });
  return true;
}
