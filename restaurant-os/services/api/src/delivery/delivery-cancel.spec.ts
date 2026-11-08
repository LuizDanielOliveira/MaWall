import { DeliveryStatus, Prisma } from '@prisma/client';
import { DeliveryService } from './delivery.service';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

/**
 * A ENTREGA PRESA GANHA DUAS SAIDAS: cancelar e tirar o entregador.
 *
 * `DeliveryStatus.CANCELLED` estava no enum e nao tinha UM escritor em `src`, e
 * `courierId: null` nunca era gravado fora de fixture. Cliente desiste, endereco
 * nao existe, moto quebra: a corrida ficava em `stats.pending` e em
 * `awaitingSettlement` para sempre, e a unica saida era a baixa — que exige
 * receber dinheiro e fechar a conta.
 *
 * O QUE ESTE SPEC PROTEGE DE VERDADE e a REGRA DE DINHEIRO: cancelar uma
 * entrega cuja conta ja recebeu pagamento seria um caminho novo para dinheiro
 * perder o dono. O teste do estorno falha com a implementacao "simples" (um
 * update de status) e e o motivo de esta frente existir com esse tamanho.
 */

type AnyRecord = Record<string, any>;

/** Uma escrita capturada do Prisma, com os dois campos que o teste confere. */
interface EscritaPrisma {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const COURIER_ID = 'courier-1';
const MOTIVO = 'Cliente desistiu pelo telefone';

interface CenarioOpcoes {
  status?: DeliveryStatus;
  settledAt?: Date | null;
  courierId?: string | null;
  cancelledAt?: Date | null;
  orderId?: string | null;
  bill?: { id: string; status: string; paidCents: number; totalCents: number };
  partnerDriver?: { status: string } | null;
  /** Quantas OUTRAS entregas ativas o entregador ainda tem. */
  outrasAtivas?: number;
  cancelCount?: number;
}

function cenario(options: CenarioOpcoes = {}) {
  const delivery = {
    id: DELIVERY_ID,
    tenantId: TENANT,
    branchId: BRANCH,
    status: options.status ?? DeliveryStatus.DISPATCHED,
    courierId: options.courierId === undefined ? COURIER_ID : options.courierId,
    settledAt: options.settledAt ?? null,
    cancelledAt: options.cancelledAt ?? null,
    orderId: options.orderId === undefined ? 'order-1' : options.orderId,
    order:
      options.orderId === null
        ? null
        : { bill: { id: options.bill?.id ?? 'bill-1' } },
    version: 0,
    routeGeometry: [
      [-46.63, -23.55],
      [-46.63, -23.52],
    ],
    distanceMeters: 4_200,
  };
  /*
   * As escritas sao capturadas por closure, e nao lidas de `mock.calls`: assim
   * elas chegam TIPADAS ao teste. Ler `mock.calls[0][0].data` devolve `any` e
   * cada acesso vira divida no orcamento de lint da API — divida que sai do
   * teto compartilhado com todo mundo por causa de um spec.
   */
  const escritasDaEntrega: EscritaPrisma[] = [];
  const escritasDoEntregador: EscritaPrisma[] = [];
  const updateManyEntrega = jest.fn((args: EscritaPrisma) => {
    escritasDaEntrega.push(args);
    return Promise.resolve({ count: options.cancelCount ?? 1 });
  });
  const updateManyEntregador = jest.fn((args: EscritaPrisma) => {
    escritasDoEntregador.push(args);
    return Promise.resolve({ count: 1 });
  });
  const findFirstNoTx = jest.fn().mockResolvedValue(delivery);
  // As travas pedidas, na ordem, capturadas TIPADAS pelo mesmo motivo das
  // escritas acima.
  const travas: Prisma.Sql[] = [];
  const tx: AnyRecord = {
    $queryRaw: jest.fn((sql: Prisma.Sql) => {
      travas.push(sql);
      return Promise.resolve([{ id: DELIVERY_ID }]);
    }),
    // A retratacao do R1 le o pedido; sem pedido da loja publica aqui, ela
    // nao tem o que reverter (a reversao de verdade e provada no Postgres, em
    // `physical-completion-concurrency.integration.spec.ts`).
    order: { findFirst: jest.fn().mockResolvedValue(null) },
    deliveryOrder: {
      updateMany: updateManyEntrega,
      count: jest.fn().mockResolvedValue(options.outrasAtivas ?? 0),
      findFirst: findFirstNoTx,
    },
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: { updateMany: updateManyEntregador },
    channelDriverRequest: {
      findFirst: jest.fn().mockResolvedValue(options.partnerDriver ?? null),
    },
    bill: {
      findFirst: jest.fn().mockResolvedValue(
        options.bill ?? {
          id: 'bill-1',
          status: 'PAYMENT_REQUESTED',
          paidCents: 0,
          totalCents: 5_000,
        },
      ),
    },
  };
  /*
   * A BANCADA GANHOU FILIAL E FILA (19/09/2026).
   *
   * `unassign` e `cancelDelivery` passaram a RE-OTIMIZAR o entregador afetado
   * depois do commit: tirar uma parada do meio da corrida deixa `routeSeq` com
   * um vao, e desde que as pernas sao encadeadas esse vao e um buraco na
   * cadeia. `optimizeCourierRoute` le a filial (a origem) e a fila do
   * entregador — por isso os dois dubles abaixo. Fila VAZIA e o caso real do
   * cenario: tirada esta entrega, o entregador nao tem mais nada, e a
   * otimizacao sai pela porta de cima sem escrever nada.
   */
  /*
   * A ORIGEM DA FILIAL E A AUDITORIA saem daqui TIPADAS, e nao por
   * `h.prisma.branch...` / `h.audit.create as jest.Mock` no caso. Atravessar o
   * `AnyRecord` devolve `any` a cada salto, e cada salto vira divida no
   * orcamento de lint COMPARTILHADO da API — o teto de todo mundo pagando um
   * spec. E a mesma razao das escritas por closure, la em cima.
   */
  const origemDaFilial = jest
    .fn()
    .mockResolvedValue({ latitude: -23.55, longitude: -46.63 });
  const registrosDeAuditoria: { action: string }[] = [];
  const auditCreate = jest.fn((registro: { action: string }) => {
    registrosDeAuditoria.push(registro);
    return Promise.resolve(undefined);
  });
  const filasLidas: string[] = [];
  const filaDoEntregador = jest.fn((args: { where: { courierId: string } }) => {
    // Capturado TIPADO por closure, como as escritas acima: ler
    // `mock.calls[0][0]` devolveria `any` e cada acesso viraria divida no
    // orcamento de lint compartilhado da API.
    filasLidas.push(args.where.courierId);
    return Promise.resolve([]);
  });
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue(delivery),
      findMany: filaDoEntregador,
      updateMany: updateManyEntrega,
      count: jest.fn().mockResolvedValue(options.outrasAtivas ?? 0),
    },
    branch: { findFirst: origemDaFilial },
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: { updateMany: updateManyEntregador },
    channelDriverRequest: {
      findFirst: jest.fn().mockResolvedValue(options.partnerDriver ?? null),
    },
    bill: {
      findFirst: jest.fn().mockResolvedValue(
        options.bill ?? {
          id: 'bill-1',
          status: 'PAYMENT_REQUESTED',
          paidCents: 0,
          totalCents: 5_000,
        },
      ),
    },
    $transaction: jest.fn((run: (client: AnyRecord) => Promise<unknown>) =>
      run(tx),
    ),
    // O aviso das ocorrencias depois do commit (Entregas V3 4.5): sem kernel
    // aqui, ele sai na hora.
    hasAmbientTransaction: () => false,
    deferAfterCommit: jest.fn(),
  };
  const audit: AnyRecord = {
    create: auditCreate,
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
  const createForPaidDeliveryWithin = jest
    .fn()
    .mockImplementation((_tx: AnyRecord, input: { paidCents: number }) =>
      Promise.resolve(input.paidCents > 0 ? { id: 'refund-intent-1' } : null),
    );
  const emitToBranch = jest.fn();
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch } as never,
    {} as never,
    undefined,
    { createForPaidDeliveryWithin } as never,
  );
  return {
    service,
    tx,
    audit,
    origemDaFilial,
    registrosDeAuditoria,
    emitToBranch,
    delivery,
    escritasDaEntrega,
    escritasDoEntregador,
    updateManyEntrega,
    updateManyEntregador,
    filasLidas,
    createForPaidDeliveryWithin,
    travas,
    trocarBuscaNoTx: (valor: unknown) => findFirstNoTx.mockResolvedValue(valor),
  };
}

describe('cancelar a corrida', () => {
  /*
   * MUDOU NO 4.5 (Entregas V3, §2.3): o caso de liberar o entregador passou a
   * ser a entrega AINDA NA LOJA (ASSIGNED). Cancelar a despachada — a comida
   * na garupa — abre a custodia e NAO libera: esse e o caso logo abaixo.
   */
  it('grava CANCELLED com motivo e autor, e libera o entregador', async () => {
    const h = cenario({ status: DeliveryStatus.ASSIGNED });

    const resultado = await h.service.cancelDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      { reason: MOTIVO },
      'gerente-1',
    );

    const escrita = h.escritasDaEntrega[0];
    // O CAS do cancelamento pergunta pelo carimbo do DINHEIRO: `settledAt`
    // nulo e o que autoriza, e a lista branca so tira CANCELLED do caminho.
    // `DELIVERED` entrou nela porque a marca de entrega nao prova acerto — e
    // o guard la em cima ja passa a deixar cancelar entrega sem acerto.
    expect(escrita.where).toMatchObject({
      id: DELIVERY_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      status: { in: ['PENDING', 'ASSIGNED', 'DISPATCHED', 'DELIVERED'] },
      settledAt: null,
    });
    expect(escrita.data).toMatchObject({
      status: 'CANCELLED',
      cancelReason: MOTIVO,
      cancelledById: 'gerente-1',
    });
    expect(escrita.data.cancelledAt).toBeInstanceOf(Date);
    expect(h.updateManyEntregador).toHaveBeenCalledWith({
      where: { id: COURIER_ID, tenantId: TENANT, branchId: BRANCH },
      data: { status: 'AVAILABLE' },
    });
    expect(resultado.courierReleased).toBe(true);
    expect(h.emitToBranch).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      'delivery.updated',
      { deliveryOrderId: DELIVERY_ID, transition: 'cancel' },
    );
  });

  it('cancelar NA RUA abre a custodia da comida e NAO libera o entregador (Entregas V3 4.5)', async () => {
    const h = cenario();

    const resultado = await h.service.cancelDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      { reason: MOTIVO },
      'gerente-1',
    );

    expect(resultado.courierReleased).toBe(false);
    expect(h.updateManyEntregador).not.toHaveBeenCalled();
    const incidents = (
      h.tx.deliveryIncident as { rows: Array<Record<string, unknown>> }
    ).rows;
    expect(incidents).toEqual([
      expect.objectContaining({
        deliveryId: DELIVERY_ID,
        courierId: COURIER_ID,
        kind: 'STORE_CANCELLED_IN_ROUTE',
        source: 'OPERATOR',
        status: 'RESOLVED',
        resolution: 'CANCELLED',
        goodsCustody: 'WITH_COURIER',
      }),
    ]);
  });

  it('nao libera o entregador que ainda tem outra entrega na mao', async () => {
    const h = cenario({ outrasAtivas: 1 });

    const resultado = await h.service.cancelDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      { reason: MOTIVO },
    );

    expect(resultado.courierReleased).toBe(false);
    expect(h.updateManyEntregador).not.toHaveBeenCalled();
  });

  /*
   * A PORTA DO DINHEIRO. Sem ela, "cancelar" numa conta ja paga tira a corrida
   * da lista e deixa o pagamento sem dono: o cliente pagou e ninguem devolveu.
   * Devolver dinheiro tem caminho canonico (estorno da conta, no caixa, com
   * permissao e chave propria) e ele nao pode ser reimplementado aqui.
   */
  it('cancela conta paga somente com RefundIntent atomico', async () => {
    const h = cenario({
      bill: {
        id: 'bill-1',
        status: 'CLOSED',
        paidCents: 5_000,
        totalCents: 5_000,
      },
    });

    await expect(
      h.service.cancelDelivery(TENANT, BRANCH, DELIVERY_ID, { reason: MOTIVO }),
    ).resolves.toMatchObject({ refundIntentId: 'refund-intent-1' });

    expect(h.createForPaidDeliveryWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        billId: 'bill-1',
        deliveryOrderId: DELIVERY_ID,
        paidCents: 5_000,
      }),
    );
    expect(h.updateManyEntrega).toHaveBeenCalledTimes(1);
    expect(h.audit.createWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        metadata: expect.objectContaining({
          refundIntentId: 'refund-intent-1',
        }),
      }),
    );
  });

  it('recusa cancelar entrega ja baixada', async () => {
    const h = cenario({
      status: DeliveryStatus.DELIVERED,
      settledAt: new Date(),
    });

    await expect(
      h.service.cancelDelivery(TENANT, BRANCH, DELIVERY_ID, { reason: MOTIVO }),
    ).rejects.toMatchObject({
      response: { code: 'DELIVERY_ALREADY_SETTLED' },
    });

    expect(h.updateManyEntrega).not.toHaveBeenCalled();
  });

  it('recusa cancelar com entregador do parceiro em rota', async () => {
    const h = cenario({ partnerDriver: { status: 'ASSIGNED' } });

    await expect(
      h.service.cancelDelivery(TENANT, BRANCH, DELIVERY_ID, { reason: MOTIVO }),
    ).rejects.toMatchObject({
      response: { code: 'DELIVERY_PARTNER_DRIVER_LIVE' },
    });

    expect(h.updateManyEntrega).not.toHaveBeenCalled();
  });

  it('o segundo clique nao explode nem cancela de novo', async () => {
    const cancelledAt = new Date('2026-08-11T12:00:00.000Z');
    const h = cenario({ status: DeliveryStatus.CANCELLED, cancelledAt });

    const resultado = await h.service.cancelDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      { reason: MOTIVO },
    );

    expect(resultado).toMatchObject({
      ok: true,
      cancelledAt: cancelledAt.toISOString(),
      courierReleased: false,
    });
    expect(h.updateManyEntrega).not.toHaveBeenCalled();
  });

  it('perde a corrida do CAS e devolve conflito em vez de mentir', async () => {
    const h = cenario({ cancelCount: 0 });

    await expect(
      h.service.cancelDelivery(TENANT, BRANCH, DELIVERY_ID, { reason: MOTIVO }),
    ).rejects.toThrow(/mudou de estado/);
  });

  /*
   * DL-01: a releitura DENTRO da transacao decide, nao o preflight. Se a conta
   * da entrega trocou entre a leitura de fora e o lock Bill -> Delivery, a
   * trava foi tirada na conta ERRADA — cancelar assim poderia gravar
   * CANCELLED ao lado de um pagamento que entrou na conta nova.
   */
  it('conta trocada entre o preflight e o lock derruba o cancelamento', async () => {
    const h = cenario();
    h.trocarBuscaNoTx({
      ...h.delivery,
      order: { bill: { id: 'bill-2' } },
    });

    await expect(
      h.service.cancelDelivery(TENANT, BRANCH, DELIVERY_ID, { reason: MOTIVO }),
    ).rejects.toMatchObject({ response: { code: 'DELIVERY_BILL_CHANGED' } });

    expect(h.updateManyEntrega).not.toHaveBeenCalled();
    expect(h.createForPaidDeliveryWithin).not.toHaveBeenCalled();
  });
});

describe('tirar o entregador', () => {
  it('devolve a entrega para PENDING e tira dela a perna da corrida', async () => {
    const h = cenario();

    const resultado = await h.service.unassign(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      'gerente-1',
    );

    const escrita = h.escritasDaEntrega[0];
    /*
     * O CAS E O ESTADO DECIDIDO SOB A TRAVA (27/09/2026).
     *
     * Ele foi uma lista branca (`ASSIGNED`/`DISPATCHED`) e depois dois ramos
     * (`OR` com `DELIVERED` sem acerto). O segundo formato era o defeito da
     * corrida com o "Entreguei": a retirada decidia "nao ha fato a desfazer"
     * lendo DISPATCHED fora da transacao, e o `OR` casava do mesmo jeito a
     * linha que o toque acabara de entregar — a parada voltava para a fila com
     * o pedido ENTREGUE. Agora a decisao e da releitura travada, e o CAS repete
     * EXATAMENTE o estado decidido: aqui, DISPATCHED e nada mais. A asserção
     * nao afrouxou: e `toEqual` sobre o WHERE inteiro.
     */
    expect(escrita.where).toEqual({
      id: DELIVERY_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      status: 'DISPATCHED',
    });
    expect(escrita.data).toEqual({
      status: 'PENDING',
      courierId: null,
      assignedAt: null,
      dispatchedAt: null,
      routeSeq: null,
      // A CORRIDA SAI COM O ENTREGADOR (26/09/2026): a parada retirada deixa a
      // `DeliveryRun` daquela saida, senao o recolhimento cobraria do motoboy
      // uma parada que voltou para a fila e saira com outra pessoa.
      runId: null,
      arrivedAt: null,
      arrivedLatitude: null,
      arrivedLongitude: null,
      courierReportedDeliveredAt: null,
      courierReportedReturnAt: null,
      returnDueAt: null,
      // O RELOGIO DA PORTA SAI COM A PESSOA que o gravou. Desde que o toque
      // do motoboy marca a entrega, deixa-lo aqui faria a entrega voltar para
      // a fila carregando uma hora de entrega — e o acerto do entregador, que
      // conta e PAGA por `deliveredAt`, contaria e pagaria uma entrega que
      // ninguem fez.
      deliveredAt: null,
      /*
       * O ESTADO DO CODIGO DA PORTA TAMBEM SAI COM O ENTREGADOR (19/09/2026).
       *
       * O codigo e da CORRIDA, nao da entrega: ele e sorteado no despacho,
       * para aquela saida, com aquela pessoa. Enquanto estas sete colunas
       * ficavam de fora do reset, a entrega reatribuida nascia com
       * `deliveryCodeAttempts` em 5 e o novo motoboy lia "as tentativas
       * acabaram" antes de dar a partida na moto — num codigo que nem era
       * dele, e sem saida pela tela: a unica porta seria gastar a liberacao
       * de emergencia da loja.
       *
       * Nada afrouxou aqui: a assercao continua sendo `toEqual` sobre o
       * objeto INTEIRO, e por isso ela e que denuncia quem somar ou tirar uma
       * coluna do reset sem pensar. O despacho reescreve `deliveryCode` e
       * `deliveryCodeReason` com a decisao recem tomada logo depois de
       * espalhar este reset, entao nao ha corrida perdendo codigo.
       */
      deliveryCode: null,
      deliveryCodeReason: null,
      deliveryCodeAttempts: 0,
      deliveryCodeVerifiedAt: null,
      deliveryCodeWaivedAt: null,
      deliveryCodeWaivedBy: null,
      deliveryCodeWaiveReason: null,
      /*
       * A PERNA SAI COM A PARADA (19/09/2026) — E ESTA ASSERCAO FOI REANCORADA,
       * nao afrouxada.
       *
       * O QUE ELA DIZIA ATE ONTEM: "Origem e destino nao mudaram: recalcular
       * rota so gastaria cota paga", e exigia que `routeGeometry` NAO fosse
       * tocada. Aquilo era verdade enquanto `routeGeometry` era a ida
       * loja->esta casa: o mesmo tracado servia para o proximo entregador.
       *
       * DEIXOU DE SER VERDADE quando o despacho passou a encadear as pernas.
       * Hoje `routeGeometry` e O TRECHO QUE VEM DA PARADA ANTERIOR daquele
       * entregador. Deixa-lo aqui devolveria para a fila uma entrega
       * carregando o caminho da casa de outro cliente, e o mapa desenharia uma
       * linha que ninguem vai percorrer. O mesmo vale para os cumulativos
       * (`etaMinutes`, `plannedEtaMinutes`), que so significam alguma coisa
       * dentro da corrida de onde sairam.
       *
       * O QUE CONTINUA DE FORA, e por isso a proxima assercao: `distanceMeters`.
       * Ela e a distancia COBRADA do cliente, congelada, e nao tem nada a ver
       * com a perna.
       */
      routeGeometry: Prisma.DbNull,
      returnGeometry: Prisma.DbNull,
      routeDurationSec: null,
      routeSource: null,
      routeChoiceIndex: null,
      routeLabel: null,
      routeCongestion: null,
      routeComputedAt: null,
      plannedLegMeters: null,
      plannedEtaMinutes: null,
      etaMinutes: null,
      returnRouteDurationSec: null,
      // A PROVENIENCIA da perna e da volta (Entregas V3 5.2) sai com elas: a
      // entrega que volta para a fila nao carrega a origem de um tracado que
      // ela nao tem mais. A revisao do plano guarda o historico.
      returnRouteSource: null,
      legFromKind: null,
      legFromDeliveryId: null,
      legPlanRevision: null,
      legTargetLatitude: null,
      legTargetLongitude: null,
      version: { increment: 1 },
    });
    // A PROVA DO PRECO NAO E PERNA. `distanceMeters` sustentou a taxa que o
    // cliente pagou e continua intocada por este caminho.
    expect(escrita.data).not.toHaveProperty('distanceMeters');
    /*
     * E O QUILOMETRO RODADO TAMBEM NAO (19/09/2026).
     *
     * As duas colunas de viagem saiam neste `data` ate hoje, e o `toEqual`
     * acima as exigia — ou seja, a asserção prendia o defeito. A coorte que
     * PAGA o entregador (`delivered`, em `courierSummary`) e recortada por
     * `deliveredAt`, nao por status: a entrega levada ate a porta e depois
     * cancelada continua com o carimbo e com o `courierId`, e continua
     * contando os km dela. `ROUTE_LEG_RESET` e o mesmo objeto nos dois
     * caminhos, entao apaga-las aqui apagava viagem feita la.
     *
     * Nada afrouxou: o `toEqual` acima continua exato, e estas duas linhas
     * dizem em voz alta qual e a regra que ele esta guardando.
     */
    expect(escrita.data).not.toHaveProperty('returnDistanceMeters');
    expect(escrita.data).not.toHaveProperty('totalTravelMeters');
    expect(resultado).toMatchObject({
      status: 'PENDING',
      courierReleased: true,
    });
  });

  /*
   * O BURACO NO MEIO DA CADEIA (19/09/2026).
   *
   * Limpar a perna da entrega retirada nao basta: quem FICOU com o entregador
   * continua numerado como se ela ainda estivesse ali. Sem re-otimizar, o
   * proximo despacho encadearia as pernas na ordem antiga, com um vao.
   *
   * A re-otimizacao acontece DEPOIS do commit de proposito — a entrega precisa
   * ja estar fora da lista do entregador quando a fila for lida.
   */
  it('re-otimiza o entregador afetado, depois do commit', async () => {
    const h = cenario();

    await h.service.unassign(TENANT, BRANCH, DELIVERY_ID, 'gerente-1');

    expect(h.filasLidas).toEqual([COURIER_ID]);
  });

  /*
   * A RE-OTIMIZACAO QUE FALHA NAO APAGA O QUE JA ACONTECEU (19/09/2026).
   *
   * Ela rodava ANTES do `audit.create`, e ela lanca por motivo que nao e
   * desta operacao: `optimizeCourierRoute` comeca exigindo coordenada na
   * filial e responde 400 sem ela. O retirar ja tinha COMMITADO — a excecao
   * so apagava o registro de auditoria, matava o aviso de tempo real e
   * devolvia erro ao operador por um fato que aconteceu. Ele recarregava, via
   * a entrega ja na fila, e nao tinha como saber se o clique valeu.
   *
   * O vao em `routeSeq` se cura sozinho: `dispatch` e `assign` reotimizam como
   * primeira coisa que fazem. O registro de quem tirou o entregador, nao.
   */
  it('a fila que nao pode ser reotimizada nao derruba o retirar', async () => {
    const h = cenario();
    // Filial sem coordenada: a origem das rotas nao existe.
    h.origemDaFilial.mockResolvedValue(null);

    const resultado = await h.service.unassign(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      'gerente-1',
    );

    expect(resultado).toMatchObject({ ok: true, status: 'PENDING' });
    expect(h.registrosDeAuditoria).toHaveLength(1);
    expect(h.registrosDeAuditoria[0].action).toBe('delivery.unassigned');
    // E o operador soube na hora, nos outros tablets.
    expect(h.emitToBranch).toHaveBeenCalled();
  });

  /*
   * O MOTIVO DA TROCA DEPOIS DA SAIDA (07/11/2026, Tela de Tudo).
   *
   * Trocar quem leva um pedido que ja saiu e tirar + atribuir. So o
   * `reassign` guardava o motivo, e ele nao vale depois da saida: o "problema
   * na moto" escrito pelo operador tem de chegar a auditoria por aqui. Sem
   * texto, a auditoria diz `null` (ninguem escreveu), nunca "".
   */
  it('o motivo de quem tirou chega a auditoria, aparado', async () => {
    const h = cenario();

    await h.service.unassign(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      'gerente-1',
      '  Problema na moto  ',
    );

    expect(h.registrosDeAuditoria[0]).toMatchObject({
      action: 'delivery.unassigned',
      metadata: { reason: 'Problema na moto' },
    });
  });

  it('sem motivo a auditoria grava null, e o retirar continua valendo', async () => {
    const h = cenario();

    const resultado = await h.service.unassign(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      'gerente-1',
      '   ',
    );

    expect(resultado).toMatchObject({ ok: true, status: 'PENDING' });
    expect(h.registrosDeAuditoria[0].metadata).toMatchObject({ reason: null });
  });

  /*
   * 18/09/2026 — O RELATO SAI COM O ENTREGADOR.
   *
   * `unassign` aceita DISPATCHED: a entrega ja esta na rua quando o operador
   * tira o entregador. Ate aqui ele zerava `courierId` e `dispatchedAt` e
   * DEIXAVA os carimbos do relato.
   *
   * O dia real: D sai com A, A toca "Entreguei" por engano, o operador tira A
   * e redespacha para B. O painel mostra "Entregue pelo motoboy · confirmar"
   * numa entrega que acabou de sair — ao lado do botao que registra dinheiro —
   * e no portal de B a parada nasce relatada, sem botao nenhum. Os carimbos
   * sao de uma PESSOA, nao da entrega, e viajavam com a entrega errada.
   */
  it('leva junto o que o entregador anterior relatou', async () => {
    const h = cenario();

    await h.service.unassign(TENANT, BRANCH, DELIVERY_ID, 'gerente-1');

    const escrita = h.escritasDaEntrega[0];
    for (const campo of [
      'arrivedAt',
      'arrivedLatitude',
      'arrivedLongitude',
      'courierReportedDeliveredAt',
      'courierReportedReturnAt',
      'returnDueAt',
      // ENTROU EM 19/09/2026, quando "Entreguei" virou a entrega: o relogio
      // da porta tambem passou a nascer do relato, e relato que sai com a
      // pessoa leva o relogio dele junto.
      'deliveredAt',
    ]) {
      expect(escrita.data).toHaveProperty(campo, null);
    }
    // O DINHEIRO E DO OPERADOR e nunca e desfeito por aqui: uma entrega
    // baixada nao volta para a rua, e apagar estes dois seria apagar dinheiro.
    // O guarda que sustenta isso esta no CAS (`settledAt: null` no ramo
    // DELIVERED), provado no caso acima.
    expect(escrita.data).not.toHaveProperty('settledAt');
    expect(escrita.data).not.toHaveProperty('returnedAt');
  });

  /*
   * R1 SOB CORRIDA (27/09/2026): a leitura de fora viu DISPATCHED, mas o
   * "Entreguei" commitou antes da trava. Quem decide e a releitura travada —
   * ela ve DELIVERED sem acerto, e a retirada toma o caminho da retratacao,
   * com o CAS amarrado a ESSE fato (e nunca o ramo da retirada simples).
   */
  it('trava conta -> entrega ANTES de decidir, e decide pela releitura: o toque que entrou no meio e desfeito', async () => {
    const h = cenario();
    const porta = new Date('2026-09-27T20:10:00.000Z');
    h.trocarBuscaNoTx({
      ...h.delivery,
      status: DeliveryStatus.DELIVERED,
      settledAt: null,
      deliveredAt: porta,
    });

    await h.service.unassign(TENANT, BRANCH, DELIVERY_ID, 'gerente-1');

    // A conta primeiro, depois a entrega — mesmo a leitura de fora tendo
    // visto uma entrega ainda na rua.
    expect(h.travas).toHaveLength(2);
    expect(h.travas[0].strings.join('?')).toMatch(/FROM "Bill"/);
    expect(h.travas[0].values).toEqual(['bill-1', TENANT, BRANCH]);
    expect(h.travas[1].strings.join('?')).toMatch(/FROM "DeliveryOrder"/);
    expect(h.travas[1].values).toEqual([DELIVERY_ID, TENANT, BRANCH]);
    expect(h.escritasDaEntrega).toHaveLength(1);
    expect(h.escritasDaEntrega[0].where).toEqual({
      id: DELIVERY_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      status: 'DELIVERED',
      settledAt: null,
      deliveredAt: porta,
    });
    expect(h.registrosDeAuditoria[0]).toMatchObject({
      action: 'delivery.unassigned',
      metadata: { previousStatus: 'DELIVERED', courierId: COURIER_ID },
    });
  });

  it('a entrega baixada entre a leitura e a trava faz a retirada perder (409), sem escrita', async () => {
    const h = cenario();
    h.trocarBuscaNoTx({
      ...h.delivery,
      status: DeliveryStatus.DELIVERED,
      settledAt: new Date('2026-09-27T20:15:00.000Z'),
    });

    await expect(
      h.service.unassign(TENANT, BRANCH, DELIVERY_ID, 'gerente-1'),
    ).rejects.toThrow(/mudou de estado/);
    expect(h.updateManyEntrega).not.toHaveBeenCalled();
    expect(h.updateManyEntregador).not.toHaveBeenCalled();
  });

  it('a conta trocada entre a leitura e a trava derruba a retirada (DELIVERY_BILL_CHANGED)', async () => {
    const h = cenario();
    h.trocarBuscaNoTx({
      ...h.delivery,
      order: { bill: { id: 'bill-2' } },
    });

    await expect(
      h.service.unassign(TENANT, BRANCH, DELIVERY_ID, 'gerente-1'),
    ).rejects.toMatchObject({ response: { code: 'DELIVERY_BILL_CHANGED' } });
    expect(h.updateManyEntrega).not.toHaveBeenCalled();
  });

  it('recusa tirar entregador de entrega que nao tem entregador', async () => {
    const h = cenario({ status: DeliveryStatus.PENDING, courierId: null });

    await expect(
      h.service.unassign(TENANT, BRANCH, DELIVERY_ID),
      // A FRASE MUDOU PORQUE O CONJUNTO ACEITO MUDOU: entrou a entrega
      // marcada como entregue e ainda sem acerto.
    ).rejects.toThrow(
      /atribuída, despachada ou marcada como entregue sem acerto/,
    );

    expect(h.updateManyEntrega).not.toHaveBeenCalled();
  });
});

describe('propagacao: pedido cancelado derruba a corrida na MESMA transacao', () => {
  it('cancela a corrida do pedido e devolve o entregador', async () => {
    const h = cenario();

    const resultado = await h.service.cancelDeliveryWithin(
      h.tx as never,
      { tenantId: TENANT, branchId: BRANCH, orderId: 'order-1' },
      { reason: 'Pedido cancelado no caixa', cancelledById: 'gerente-1' },
    );

    expect(resultado).toEqual({
      deliveryId: DELIVERY_ID,
      courierReleased: true,
    });
    expect(h.updateManyEntrega).toHaveBeenCalled();
  });

  it('devolve null quando o pedido nao tem corrida', async () => {
    const h = cenario();
    h.trocarBuscaNoTx(null);

    const resultado = await h.service.cancelDeliveryWithin(
      h.tx as never,
      { tenantId: TENANT, branchId: BRANCH, orderId: 'order-sem-entrega' },
      { reason: 'Pedido cancelado no caixa', cancelledById: null },
    );

    expect(resultado).toBeNull();
    expect(h.updateManyEntrega).not.toHaveBeenCalled();
  });

  /*
   * Cancelar um pedido cuja entrega JA FOI BAIXADA mexe com dinheiro recebido e
   * mercadoria entregue. Isso precisa parar a transacao inteira de quem
   * cancelou — virar aviso deixaria a venda cancelada com o dinheiro no caixa.
   */
  it('explode a transacao quando a corrida ja foi baixada', async () => {
    const h = cenario();
    h.trocarBuscaNoTx({
      id: DELIVERY_ID,
      status: DeliveryStatus.DELIVERED,
      courierId: COURIER_ID,
      settledAt: new Date(),
    });

    await expect(
      h.service.cancelDeliveryWithin(
        h.tx as never,
        { tenantId: TENANT, branchId: BRANCH, orderId: 'order-1' },
        { reason: 'Pedido cancelado no caixa', cancelledById: null },
      ),
    ).rejects.toMatchObject({ response: { code: 'DELIVERY_ALREADY_SETTLED' } });
  });
});
