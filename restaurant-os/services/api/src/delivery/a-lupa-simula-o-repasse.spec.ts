import { CourierPayModel } from '@prisma/client';

import { DeliveryService } from './delivery.service';
import { courierPayForDelivery } from './courier-pay';

/**
 * O ENSAIO DE ROTA PAGA PELA MESMA REGUA DO FECHAMENTO.
 *
 * PEDIDO DO DONO, 18/09/2026: "quero saber como ficaria rotas, para meu
 * restaurante ate algum lugar eu faco essa pesquisa". Simular a corrida sem
 * dizer quanto o entregador receberia por ela deixaria de fora justamente a
 * metade que decide se a entrega vale a pena.
 *
 * E AQUI MORA O RISCO DESTE ARQUIVO INTEIRO. Um ensaio que calcula o repasse
 * por conta propria vira uma SEGUNDA regua: ela concorda com o fechamento no
 * dia em que nasce e diverge no primeiro dia em que alguem mexe numa das
 * duas. O dono veria um numero na lupa e outro no acerto do fim do dia, os
 * dois com a cara de verdade, e nao teria como saber qual e o certo.
 *
 * Por isso o ensaio chama `courierPayForDelivery` — a MESMA funcao do
 * fechamento — com os MESMOS argumentos, copiados um a um do chamador do
 * relatorio. Dois deles sao faceis de errar, e os casos 5 e 8 existem so para
 * travar isso:
 *
 *  - O terceiro argumento e a COLUNA CRUA `branch.deliveryConfig`. Passar a
 *    versao normalizada seria a escolha obvia (e a que dois dos tres desenhos
 *    propuseram), e quebraria em silencio: `normalizeConfig` NUNCA devolve
 *    nulo, entao a guarda de faixas ausentes nunca dispararia. O ensaio
 *    inventaria uma faixa padrao de 3/6/10 km onde o fechamento se recusa a
 *    responder.
 *  - O `switch` de `courierPayForDelivery` nao tem `default`. Um modelo de
 *    pagamento fora do enum sai de la como `undefined`, e sem guarda esse
 *    `undefined` viaja pela resposta HTTP vestido de resultado.
 *
 * E O ENSAIO NAO INVENTA NADA. Sem origem cadastrada nao ha distancia, e sem
 * distancia quase nenhum modelo de pagamento fecha conta: o repasse sai
 * `null` inteiro em vez de responder por um modelo e calar sobre os outros.
 */

type AnyRecord = Record<string, any>;

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const ENTREGADOR = 'courier-1';

/** Sorocaba: a loja e um destino a poucos quilometros dela. */
const ORIGEM = { latitude: -23.5015, longitude: -47.4526 };
const DESTINO = { lat: -23.4967, lng: -47.4381 };

const CONFIG = {
  maxKm: 10,
  zones: [
    { maxKm: 3, feeCents: 500 },
    { maxKm: 6, feeCents: 800 },
    { maxKm: 10, feeCents: 1200 },
  ],
};

/** 4,2 km cai na SEGUNDA faixa (indice 1) e a taxa e 800. */
const METROS_MEDIDOS = 4_200;

const REGIAO = {
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

const SEM_ENTREGADOR = {
  payModel: CourierPayModel.UNSET,
  payFixedCents: null,
  payPerKmCents: null,
  payPercentBps: null,
  payZoneCents: [] as number[],
};

function rotaMedida() {
  return jest.fn().mockResolvedValue({
    geometry: [
      [-47.4526, -23.5015],
      [-47.4381, -23.4967],
    ],
    durationSec: 600,
    distanceMeters: METROS_MEDIDOS,
    source: 'mapbox',
    liveTraffic: false,
  });
}

/**
 * O prisma falso carrega SO o que o caminho deveria tocar. `courier` e
 * montado com `findFirst` apenas quando o caso espera que ele seja lido — nos
 * outros, qualquer acesso estoura, e e assim que este arquivo prova que a
 * consulta ficou atras da guarda em vez de rodar sempre.
 */
function buildService(
  routing: AnyRecord,
  opcoes: {
    branch?: AnyRecord;
    courier?: AnyRecord | null;
    comTabelaDeEntregador?: boolean;
  } = {},
) {
  const prisma: AnyRecord = {
    branch: {
      findFirst: jest.fn().mockResolvedValue(
        opcoes.branch ?? {
          latitude: ORIGEM.latitude,
          longitude: ORIGEM.longitude,
          deliveryConfig: CONFIG,
          ...REGIAO,
        },
      ),
    },
  };
  /*
   * O mock do entregador e devolvido TIPADO, em vez de o teste alcanca-lo por
   * dentro do prisma falso: `prisma` e deliberadamente solto (e assim que
   * qualquer acesso inesperado estoura), e ler `.findFirst` atraves dele
   * custaria uma linha de divida de lint por leitura.
   */
  let courierFindFirst: jest.Mock | null = null;
  if (opcoes.comTabelaDeEntregador) {
    courierFindFirst = jest.fn().mockResolvedValue(opcoes.courier ?? null);
    prisma.courier = { findFirst: courierFindFirst };
  }
  const service = new DeliveryService(
    prisma as never,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, courierFindFirst };
}

describe('o ensaio de rota paga pela regua do fechamento', () => {
  it('sem entregador escolhido nao consulta a tabela de entregadores', async () => {
    // `comTabelaDeEntregador` fica FALSO: `prisma.courier` nem existe. Se a
    // consulta rodasse fora da guarda, este teste estouraria com TypeError.
    const { service } = buildService({ route: rotaMedida() });

    const cotacao = await service.quote(TENANT, BRANCH, 'destino', DESTINO);

    expect(cotacao.courierPay).toBeNull();
  });

  it('diz em QUE faixa a taxa caiu, e qual e o raio da filial', async () => {
    const { service } = buildService({ route: rotaMedida() });

    const cotacao = await service.quote(TENANT, BRANCH, 'destino', DESTINO);

    // 4,2 km: passou dos 3 da primeira faixa, cabe nos 6 da segunda.
    expect(cotacao.zoneIndex).toBe(1);
    expect(cotacao.feeCents).toBe(800);
    // O raio e configuracao, nao medicao: a tela pode dizer "de 10 km".
    expect(cotacao.maxKm).toBe(10);
  });

  it('sem o ponto da loja nao mede, nao cobra faixa e nao paga repasse', async () => {
    const route = jest.fn();
    const { service } = buildService(
      { route },
      {
        branch: {
          latitude: null,
          longitude: null,
          deliveryConfig: CONFIG,
          ...REGIAO,
        },
        comTabelaDeEntregador: true,
        courier: {
          payModel: CourierPayModel.FIXED_PER_DELIVERY,
          payFixedCents: 700,
          payPerKmCents: null,
          payPercentBps: null,
          payZoneCents: [],
        },
      },
    );

    // O entregador VEM escolhido, e mesmo assim o repasse sai nulo.
    const cotacao = await service.quote(
      TENANT,
      BRANCH,
      'destino',
      DESTINO,
      ENTREGADOR,
    );

    expect(route).not.toHaveBeenCalled();
    expect(cotacao.courierPay).toBeNull();
    // Sem medicao nao ha faixa — e `null` nao e o `-1` de "fora do raio".
    expect(cotacao.zoneIndex).toBeNull();
    // Mas o raio continua sabivel: e configuracao da filial.
    expect(cotacao.maxKm).toBe(10);
    // "Nao medido" continua nao sendo "estimado".
    expect(cotacao.estimated).toBe(false);
    expect(cotacao.feeCents).toBeNull();
  });

  it('entregador sem forma de pagamento nao vira R$ 0,00: vira motivo', async () => {
    const { service } = buildService(
      { route: rotaMedida() },
      { comTabelaDeEntregador: true, courier: SEM_ENTREGADOR },
    );

    const cotacao = await service.quote(
      TENANT,
      BRANCH,
      'destino',
      DESTINO,
      ENTREGADOR,
    );

    const pay = cotacao.courierPay;
    expect(pay).not.toBeNull();
    expect(pay?.estado).toBe('nada');
    expect(pay?.motivos[0]?.codigo).toBe('PAY_MODEL_UNSET');
    /*
     * A assercao que importa: NAO HA a chave `cents`. Um zero aqui viajaria
     * ate a tela e seria lido como "este entregador trabalha de graca" — o
     * mesmo defeito que ja custou um PR proprio nas outras duas telas.
     */
    expect('cents' in (pay as object)).toBe(false);
  });

  it('por faixa, com a filial sem faixas configuradas, RECUSA o numero', async () => {
    const { service } = buildService(
      { route: rotaMedida() },
      {
        // A coluna do banco vem NULA: o dono nunca configurou as faixas.
        branch: {
          latitude: ORIGEM.latitude,
          longitude: ORIGEM.longitude,
          deliveryConfig: null,
          ...REGIAO,
        },
        comTabelaDeEntregador: true,
        courier: {
          payModel: CourierPayModel.PER_ZONE,
          payFixedCents: null,
          payPerKmCents: null,
          payPercentBps: null,
          payZoneCents: [300, 500],
        },
      },
    );

    const cotacao = await service.quote(
      TENANT,
      BRANCH,
      'destino',
      DESTINO,
      ENTREGADOR,
    );

    /*
     * ESTE E O CASO QUE SEPARA O CERTO DO QUASE-CERTO.
     *
     * Ele so passa se o terceiro argumento for a coluna CRUA. Com a versao
     * normalizada, `normalizeConfig(null)` devolve as faixas PADRAO de
     * 3/6/10 km, a guarda nunca dispara, e o ensaio pagaria R$ 5,00 por uma
     * faixa que o dono nunca configurou — enquanto o fechamento do dia, no
     * mesmo minuto, diria que nao sabe.
     */
    expect(cotacao.courierPay?.estado).toBe('nada');
    expect(cotacao.courierPay?.motivos[0]?.codigo).toBe('BRANCH_ZONES_MISSING');
  });

  it('por km, devolve exatamente o que o fechamento devolveria', async () => {
    const courier = {
      payModel: CourierPayModel.PER_KM,
      payFixedCents: null,
      payPerKmCents: 120,
      payPercentBps: null,
      payZoneCents: [] as number[],
    };
    const { service } = buildService(
      { route: rotaMedida() },
      { comTabelaDeEntregador: true, courier },
    );

    const cotacao = await service.quote(
      TENANT,
      BRANCH,
      'destino',
      DESTINO,
      ENTREGADOR,
    );

    /*
     * A paridade e verificada contra a PROPRIA funcao do fechamento, chamada
     * aqui do lado com a mesma entrada. Escrever o numero esperado a mao
     * (504) provaria menos: ele continuaria verde no dia em que alguem
     * mudasse a regra do fechamento e esquecesse o ensaio.
     *
     * Repare em `totalTravelMeters: null`: a corrida nao aconteceu, entao nao
     * ha volta para pagar. O fechamento subestima a ida de proposito quando o
     * retorno ainda nao foi registrado, e o ensaio HERDA essa subestimacao em
     * vez de "consertar" so aqui.
     */
    const doFechamento = courierPayForDelivery(
      courier,
      {
        totalTravelMeters: null,
        outboundMeters: METROS_MEDIDOS,
        deliveryFeeCents: 800,
      },
      CONFIG as never,
      { currency: REGIAO.currency, locale: REGIAO.locale },
    );
    expect(doFechamento.calculado).toBe(true);
    expect(cotacao.courierPay?.estado).toBe('completo');
    expect((cotacao.courierPay as { cents: number } | null)?.cents).toBe(
      doFechamento.calculado ? doFechamento.cents : null,
    );
  });

  it('entregador de outra loja nao existe para esta cotacao', async () => {
    const { service, courierFindFirst } = buildService(
      { route: rotaMedida() },
      // `findFirst` escopado por { id, tenantId, branchId } nao acha nada.
      { comTabelaDeEntregador: true, courier: null },
    );

    const cotacao = await service.quote(
      TENANT,
      BRANCH,
      'destino',
      DESTINO,
      'courier-de-outra-loja',
    );

    // A consulta foi feita com os tres campos, nao so com o id.
    expect(courierFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'courier-de-outra-loja',
          tenantId: TENANT,
          branchId: BRANCH,
        },
      }),
    );
    expect(cotacao.courierPay).toBeNull();
  });

  it('modelo de pagamento fora do enum nao vaza undefined pela resposta', async () => {
    const { service } = buildService(
      { route: rotaMedida() },
      {
        comTabelaDeEntregador: true,
        courier: {
          // Um valor que o `switch` nao cobre — por exemplo, um enum novo
          // gravado por uma versao mais nova do servidor durante um deploy.
          payModel: 'MODELO_QUE_AINDA_NAO_EXISTE',
          payFixedCents: 700,
          payPerKmCents: null,
          payPercentBps: null,
          payZoneCents: [],
        },
      },
    );

    const cotacao = await service.quote(
      TENANT,
      BRANCH,
      'destino',
      DESTINO,
      ENTREGADOR,
    );

    // `null` e uma ausencia que a tela sabe tratar; `undefined` viajando como
    // resultado seria lido como objeto vazio e imprimiria nada, sem dizer por que.
    expect(cotacao.courierPay).toBeNull();
  });
});
