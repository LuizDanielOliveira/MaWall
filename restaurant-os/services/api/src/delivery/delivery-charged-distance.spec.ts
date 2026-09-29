import { DeliveryStatus, Prisma } from '@prisma/client';
import { DeliveryService } from './delivery.service';

/**
 * A DISTANCIA QUE FOI COBRADA NAO E A DISTANCIA DO PLANO.
 *
 * O pedido do link publico chega com `distanceMeters` congelada na criacao: e a
 * medicao de rota real que sustentou a taxa que o cliente pagou. O otimizador
 * gravava por cima dela `leg.legMeters` (haversine puro) a cada `assign`, e o
 * despacho gravava a distancia do provedor por cima de novo — sem condicao
 * nenhuma sobre o valor anterior. A prova do preco morria no primeiro clique, em
 * silencio, e `courierSummary` passava a somar aquele numero como quilometragem
 * do entregador.
 *
 * A PROVA PRECISA COBRIR O DESPACHO, e nao so a atribuicao: sob a regra "so o
 * despacho escreve", um teste que atribui e rele passa e o dado morre um clique
 * depois. Por isso os dois caminhos estao aqui.
 */

type AnyRecord = Record<string, any>;

/**
 * As escritas do Prisma sao capturadas TIPADAS por closure, e nao lidas de
 * `mock.calls` — que devolve `any` e faz cada acesso do teste consumir o
 * orcamento de lint compartilhado da API.
 */
interface EscritaPrisma {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const COURIER_ID = 'courier-1';
/** A distancia COBRADA do cliente, congelada na cotacao do link publico. */
const COBRADA = 4_200;
/** O que o provedor de rota mede no despacho — outro numero, de proposito. */
const MEDIDA_NO_DESPACHO = 5_100;

const ORIGEM = { latitude: -23.55, longitude: -46.63 };

function buildService(prisma: AnyRecord, routing: AnyRecord = {}) {
  const audit: AnyRecord = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new DeliveryService(
    prisma as never,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, audit };
}

describe('o otimizador nao apaga a distancia cobrada', () => {
  it('grava sequencia e planejamento, e nunca toca em distanceMeters', async () => {
    const updates: EscritaPrisma[] = [];
    const prisma: AnyRecord = {
      branch: { findFirst: jest.fn().mockResolvedValue(ORIGEM) },
      deliveryOrder: {
        findMany: jest.fn().mockResolvedValue([
          { id: DELIVERY_ID, latitude: -23.52, longitude: -46.63 },
          { id: 'delivery-2', latitude: -23.51, longitude: -46.62 },
        ]),
      },
      /*
       * DUBLE FIEL AO PROXY DE PRODUCAO.
       *
       * Ate 17/08/2026 este dublê era `jest.fn((operations: unknown[]) =>
       * Promise.all(operations))` — ou seja, ele ACEITAVA a forma de lote e
       * codificava como esperada justamente a forma que a producao recusa
       * dentro da transacao ambiente da idempotencia. Foi por isso que "nenhuma
       * entrega pode ser atribuida" passou por toda a suite: o teste era mais
       * permissivo que o sistema.
       */
      $transaction: jest.fn((operacao: unknown) => {
        if (typeof operacao !== 'function') {
          throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
        }
        return (operacao as (tx: AnyRecord) => Promise<unknown>)({
          deliveryOrder: {
            // A escrita da fila e um CAS escopado (Entregas V3, 5.1).
            updateMany: jest.fn((args: EscritaPrisma) => {
              updates.push(args);
              return Promise.resolve({ count: 1 });
            }),
          },
        });
      }),
    };
    const h = buildService(prisma);

    await h.service.optimizeCourierRoute(TENANT, BRANCH, COURIER_ID);

    expect(updates).toHaveLength(2);
    for (const update of updates) {
      expect(update.where).toMatchObject({
        tenantId: TENANT,
        branchId: BRANCH,
        courierId: COURIER_ID,
        status: 'ASSIGNED',
      });
      expect(update.data.version).toEqual({ increment: 1 });
      expect(update.data.plannedLegMeters).toBeGreaterThan(0);
      expect(update.data.plannedEtaMinutes).toBeGreaterThan(0);
      expect(update.data.routeSeq).toBeGreaterThan(0);
      // As duas chaves que destruiam a prova do preco.
      expect(update.data).not.toHaveProperty('distanceMeters');
      expect(update.data).not.toHaveProperty('etaMinutes');
    }
  });
});

/** Uma parada da corrida, como o banco a devolve para o despacho. */
interface ParadaFake {
  id: string;
  code: string;
  orderId: string | null;
  latitude: number;
  longitude: number;
  distanceMeters: number | null;
  routeSeq: number;
}

/**
 * ROTEIRIZADOR COM MAPA DE TRECHOS.
 *
 * O stub de uma resposta so nao serve mais: o despacho por corrida pede
 * `loja->parada 1`, `parada 1->parada 2`, `loja->parada 2` (a medicao propria
 * da cobrada) e `parada 2->loja` (a volta) — e a PROVA deste arquivo e
 * justamente que esses numeros NAO se confundem.
 */
function roteirizadorPorTrecho(trechos: Record<string, number[]>) {
  const chave = (p: { lat: number; lng: number }) => `${p.lat},${p.lng}`;
  return {
    routes: jest.fn(
      (
        origem: { lat: number; lng: number },
        destino: { lat: number; lng: number },
      ) => {
        const nome = `${chave(origem)}=>${chave(destino)}`;
        const medida = trechos[nome];
        if (!medida) {
          throw new Error(`trecho nao previsto no teste: ${nome}`);
        }
        const [distanceMeters, durationSec] = medida;
        return Promise.resolve([
          {
            geometry: [
              [origem.lng, origem.lat],
              [destino.lng, destino.lat],
            ],
            durationSec,
            distanceMeters,
            source: 'osrm',
            liveTraffic: false,
            index: 0,
            label: 'Mais rapida',
            congestion: 'LOW',
            trafficDelaySec: null,
          },
        ]);
      },
    ),
  };
}

describe('o despacho mede sem sobrescrever o que foi cobrado', () => {
  /**
   * A bancada do despacho. `paradas` e a corrida INTEIRA do entregador em
   * ASSIGNED, na ordem de `routeSeq`; a primeira e a do clique.
   */
  function dispatchPrisma(
    paradas: ParadaFake[],
    /** Status do PEDIDO de cada parada. Ausente = pronto. */
    statusDoPedido: Record<string, string> = {},
  ) {
    const escritas: EscritaPrisma[] = [];
    const updateMany = jest.fn((args: EscritaPrisma) => {
      // A fila renumerada pelo otimizador antes da saida (CAS escopado,
      // Entregas V3, 5.1) nao e escrita do DESPACHO: so as que carimbam
      // DISPATCHED entram na conta deste arquivo.
      if (args.data.status === DeliveryStatus.DISPATCHED) escritas.push(args);
      return Promise.resolve({ count: 1 });
    });
    const courierUpdate = jest.fn().mockResolvedValue(undefined);
    const clicada = paradas[0];
    const linhaCompleta = (parada: ParadaFake) => ({
      ...parada,
      tenantId: TENANT,
      branchId: BRANCH,
      status: DeliveryStatus.ASSIGNED,
      courierId: COURIER_ID,
      customerName: `Cliente ${parada.id}`,
      totalCents: 5_000,
      paymentStatus: null,
      paymentMethod: null,
    });
    /*
     * UM `findMany` SERVE DOIS LEITORES, e o duble tem de distinguir os dois
     * como o banco distingue: `optimizeCourierRoute` pergunta por
     * `status: { in: [...] }` (fila + quem ja saiu), e o despacho pergunta por
     * `status: 'ASSIGNED'` (a corrida que vai sair agora). Um duble que
     * respondesse a mesma coisa para os dois esconderia a ordem.
     */
    const findMany = jest.fn((args: { where: { status: unknown } }) =>
      Promise.resolve(
        typeof args.where.status === 'string'
          ? paradas.map(linhaCompleta)
          : paradas.map((parada) => ({
              id: parada.id,
              latitude: parada.latitude,
              longitude: parada.longitude,
              status: DeliveryStatus.ASSIGNED,
              routeSeq: parada.routeSeq,
            })),
      ),
    );
    const prisma: AnyRecord = {
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue(linhaCompleta(clicada)),
        findMany,
        update: jest.fn().mockResolvedValue({}),
        updateMany,
      },
      order: {
        // O guard da entrega do CLIQUE (findFirst) e a pergunta do forno para
        // as OUTRAS paradas (findMany) sao consultas diferentes de proposito:
        // a primeira recusa a saida, a segunda so decide quem embarca.
        findFirst: jest.fn().mockResolvedValue({ status: 'READY' }),
        findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            args.where.id.in.map((id) => ({
              id,
              status: statusDoPedido[id] ?? 'READY',
            })),
          ),
        ),
      },
      courier: { updateMany: courierUpdate },
      // Nenhuma corrida aberta: o entregador esta livre para sair (5.1).
      deliveryRun: { findMany: jest.fn().mockResolvedValue([]) },
      branch: { findFirst: jest.fn().mockResolvedValue(ORIGEM) },
      // O DESPACHO PASSOU A DECIDIR O CODIGO DA PORTA (19/09/2026), e para
      // isso le ticket e conta do pedido. A bancada cresce; as asserções
      // deste arquivo nao mudam uma linha — o que elas medem continua sendo a
      // distancia e o aviso.
      publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
      bill: { findFirst: jest.fn().mockResolvedValue(null) },
      /*
       * DUBLE FIEL AO PROXY DE PRODUCAO: forma de CALLBACK, sempre. Ver o
       * comentario gigante em `optimizeCourierRoute` — foi a forma de lote que
       * virou "clico em atribuir e nao acontece nada".
       */
      $transaction: jest.fn((operacao: unknown) => {
        if (typeof operacao !== 'function') {
          throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
        }
        return (operacao as (tx: AnyRecord) => Promise<unknown>)({
          // As travas do nucleo da saida (8.7): entregas por id, depois o
          // entregador. Todas concedidas aqui.
          $queryRaw: jest.fn().mockResolvedValue([{ id: 'travada' }]),
          deliveryOrder: { update: jest.fn(), updateMany },
          courier: { updateMany: courierUpdate },
          // O DESPACHO CRIA A CORRIDA (26/09/2026) na mesma transacao que
          // carimba DISPATCHED, e refaz sob a trava do entregador a checagem
          // da corrida ativa (5.1). A bancada cresce; o que este arquivo mede
          // continua sendo a distancia e o aviso.
          deliveryRun: {
            create: jest.fn().mockResolvedValue(undefined),
            findMany: jest.fn().mockResolvedValue([]),
          },
          // A revisao 1 do plano nasce junto com a corrida (Entregas V3 5.2).
          deliveryRunPlanRevision: {
            create: jest.fn().mockResolvedValue(undefined),
          },
        });
      }),
    };
    return { prisma, escritas, updateMany, courierUpdate };
  }

  const UMA_PARADA: ParadaFake[] = [
    {
      id: DELIVERY_ID,
      code: 'ENT-1',
      orderId: 'order-1',
      latitude: -23.52,
      longitude: -46.63,
      distanceMeters: COBRADA,
      routeSeq: 1,
    },
  ];
  /** Corrida de uma parada: ida medida + a volta, como sempre foi. */
  const TRECHOS_DE_UMA = {
    '-23.55,-46.63=>-23.52,-46.63': [MEDIDA_NO_DESPACHO, 900],
    '-23.52,-46.63=>-23.55,-46.63': [4_800, 840],
  };

  it('mantem a cobrada e guarda a medicao real em plannedLegMeters', async () => {
    const fake = dispatchPrisma(UMA_PARADA);
    const h = buildService(fake.prisma, roteirizadorPorTrecho(TRECHOS_DE_UMA));

    await h.service.dispatch(TENANT, BRANCH, DELIVERY_ID);

    const escrita = fake.escritas[0].data;
    expect(escrita).not.toHaveProperty('distanceMeters');
    expect(escrita.plannedLegMeters).toBe(MEDIDA_NO_DESPACHO);
    expect(escrita.plannedEtaMinutes).toBe(15);
    // O ETA continua sendo o do despacho: a pontualidade ja e medida com ele.
    // Numa corrida de UMA parada, cumulativo desde a loja e o mesmo numero de
    // sempre — e e por isso que a metrica nao deu um salto no dia da troca.
    expect(escrita.etaMinutes).toBe(15);
  });

  it('preenche a cobrada quando ela nunca existiu (pedido sem cotacao previa)', async () => {
    const fake = dispatchPrisma([{ ...UMA_PARADA[0], distanceMeters: null }]);
    const h = buildService(fake.prisma, roteirizadorPorTrecho(TRECHOS_DE_UMA));

    await h.service.dispatch(TENANT, BRANCH, DELIVERY_ID);

    const escrita = fake.escritas[0].data;
    expect(escrita.distanceMeters).toBe(MEDIDA_NO_DESPACHO);
    expect(escrita.plannedLegMeters).toBe(MEDIDA_NO_DESPACHO);
  });

  /*
   * ===================================================================
   * A PERNA NAO E O QUE SE COBRA (19/09/2026) — a prova que faltava
   * ===================================================================
   *
   * O despacho passou a ENCADEAR: a perna da segunda parada sai da PRIMEIRA
   * CASA, nao da loja. A tentacao obvia — e o defeito que este caso prende — e
   * preencher `distanceMeters` da segunda parada com essa perna: seriam 800 m
   * onde o cliente mora a 6,4 km da loja, e a taxa dele nasceria de um trecho
   * que o cliente anterior gerou.
   *
   * A REGRA, escrita: `distanceMeters` so e preenchida quando esta NULA, e
   * SEMPRE com medicao propria LOJA->CASA. O despacho gasta uma chamada a mais
   * de roteirizador so para isso, e gasta de proposito — a alternativa e cobrar
   * errado em silencio.
   */
  it('a distancia cobrada da SEGUNDA parada e loja->casa, nunca a perna', async () => {
    const SEGUNDA_ID = 'delivery-2';
    const fake = dispatchPrisma([
      { ...UMA_PARADA[0] },
      {
        id: SEGUNDA_ID,
        code: 'ENT-2',
        orderId: 'order-2',
        latitude: -23.51,
        longitude: -46.62,
        // Nunca teve cotacao: e ela que o despacho preenche.
        distanceMeters: null,
        routeSeq: 2,
      },
    ]);
    const PERNA_ENTRE_AS_CASAS = 800;
    const LOJA_ATE_A_SEGUNDA = 6_400;
    const VOLTA = 6_000;
    const h = buildService(
      fake.prisma,
      roteirizadorPorTrecho({
        '-23.55,-46.63=>-23.52,-46.63': [MEDIDA_NO_DESPACHO, 900],
        '-23.52,-46.63=>-23.51,-46.62': [PERNA_ENTRE_AS_CASAS, 120],
        '-23.55,-46.63=>-23.51,-46.62': [LOJA_ATE_A_SEGUNDA, 1_080],
        '-23.51,-46.62=>-23.55,-46.63': [VOLTA, 1_000],
      }),
    );

    const resultado = await h.service.dispatch(TENANT, BRANCH, DELIVERY_ID);

    expect(resultado.stops.map((parada) => parada.id)).toEqual([
      DELIVERY_ID,
      SEGUNDA_ID,
    ]);
    const primeira = fake.escritas[0].data;
    const segunda = fake.escritas[1].data;

    // A PROVA. A cobrada da segunda e a medicao loja->casa dela.
    expect(segunda.distanceMeters).toBe(LOJA_ATE_A_SEGUNDA);
    expect(segunda.distanceMeters).not.toBe(PERNA_ENTRE_AS_CASAS);
    // E a perna continua existindo, na coluna de PLANEJAMENTO, que e onde ela
    // mora: e ela que desenha a linha continua no mapa.
    expect(segunda.plannedLegMeters).toBe(PERNA_ENTRE_AS_CASAS);

    // A primeira nao foi tocada: ela tinha cobrada congelada.
    expect(primeira).not.toHaveProperty('distanceMeters');
    expect(primeira.plannedLegMeters).toBe(MEDIDA_NO_DESPACHO);

    // O RELOGIO E CUMULATIVO DESDE A LOJA: 900 s ate a primeira casa, mais
    // 120 s ate a segunda. A moto sai UMA vez, e `dispatchedAt` e o mesmo.
    expect(primeira.etaMinutes).toBe(15);
    expect(segunda.etaMinutes).toBe(17);
    expect(segunda.plannedEtaMinutes).toBe(17);

    /*
     * A VOLTA E DA ULTIMA PARADA, E SO DELA — E A DO MEIO DIZ ISSO COM UM
     * ZERO, NAO COM UM SILENCIO (19/09/2026).
     *
     * Esta asserção pedia AUSENCIA das tres colunas, e a ausencia era o
     * defeito. Coluna nao escrita fica NULA, e `confirmReturn` resolve a
     * volta por `... ?? returnDistanceMeters ?? distanceMeters ?? 0`: no nulo
     * o `??` ATRAVESSA e pousa na ida cobrada. O operador que conferia a
     * volta de uma parada do meio gravava um retorno do tamanho da ida — uma
     * viagem que ninguem fez, paga ao motoboy.
     *
     * A asserção nao afrouxou: ela deixou de medir ausencia e passou a medir
     * VALOR, que e mais forte. `0` afirma "minha volta mede zero metro";
     * `null` em `totalTravelMeters` deixa `travelledMeters` somar ida + 0 e
     * acertar sozinho se a ida cobrada for corrigida depois.
     */
    expect(primeira.returnDistanceMeters).toBe(0);
    expect(primeira.totalTravelMeters).toBeNull();
    expect(primeira.returnGeometry).toBe(Prisma.DbNull);
    expect(segunda.returnDistanceMeters).toBe(VOLTA);
    // O tracado da volta guardado por inteiro: inverter `routeGeometry` da
    // ultima parada mandaria a moto de volta para a casa do cliente ANTERIOR.
    expect(segunda.returnGeometry).toEqual([
      [-46.62, -23.51],
      [-46.63, -23.55],
    ]);
    // O DINHEIRO NAO MUDA DE FORMULA: ida COBRADA + volta, a mesma soma que
    // `confirmReturn` refaz no fim.
    expect(segunda.totalTravelMeters).toBe(LOJA_ATE_A_SEGUNDA + VOLTA);
  });

  /*
   * COMIDA NO FORNO NAO DERRUBA A CORRIDA — decisao do dono. Sai o que esta
   * pronto; quem ficou volta NOMEADO, e continua ASSIGNED para a proxima ida.
   */
  it('a parada cujo pedido nao esta pronto fica, e volta nomeada em skipped', async () => {
    const fake = dispatchPrisma(
      [
        { ...UMA_PARADA[0] },
        {
          id: 'delivery-2',
          code: 'ENT-2',
          orderId: 'order-2',
          latitude: -23.51,
          longitude: -46.62,
          distanceMeters: COBRADA,
          routeSeq: 2,
        },
      ],
      // O pedido da SEGUNDA parada ainda esta no forno. O da primeira (a do
      // clique) passa pelo guard proprio, que nao mudou.
      { 'order-2': 'IN_PROGRESS' },
    );
    const h = buildService(fake.prisma, roteirizadorPorTrecho(TRECHOS_DE_UMA));

    const resultado = await h.service.dispatch(TENANT, BRANCH, DELIVERY_ID);

    expect(resultado.stops.map((parada) => parada.id)).toEqual([DELIVERY_ID]);
    expect(resultado.skipped).toEqual([
      {
        id: 'delivery-2',
        code: 'ENT-2',
        customerName: 'Cliente delivery-2',
        orderStatus: 'IN_PROGRESS',
        reason: 'ORDER_NOT_READY',
      },
    ]);
    // UMA escrita so: quem ficou continua ASSIGNED, sem geometria e sem ETA.
    expect(fake.escritas).toHaveLength(1);
    expect(fake.escritas[0].where).toMatchObject({ id: DELIVERY_ID });
  });

  /*
   * DESPACHO CEGO (F8a). Sem coordenada da filial o despacho gravava so
   * `status` e `dispatchedAt`: entrega na rua sem geometria, sem ETA, sem prazo
   * e fora do calculo de atrasadas. As rotas vizinhas do MESMO arquivo ja
   * recusavam esse caso; o despacho era a excecao que passava.
   */
  it('recusa despachar sem coordenada da filial, sem escrever nada', async () => {
    const fake = dispatchPrisma(UMA_PARADA);
    fake.prisma.branch = {
      findFirst: jest.fn().mockResolvedValue({
        latitude: null,
        longitude: null,
      }),
    };
    const routing = roteirizadorPorTrecho(TRECHOS_DE_UMA);
    const h = buildService(fake.prisma, routing);

    await expect(
      h.service.dispatch(TENANT, BRANCH, DELIVERY_ID),
    ).rejects.toThrow(/Filial sem coordenadas de origem/);

    expect(fake.updateMany).not.toHaveBeenCalled();
    expect(fake.courierUpdate).not.toHaveBeenCalled();
    // Nem gastou cota do roteirizador para descobrir que nao havia origem — e
    // numa corrida de quatro paradas isso seriam cinco chamadas jogadas fora.
    expect(routing.routes).not.toHaveBeenCalled();
  });
});
