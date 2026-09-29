import {
  DEFAULT_PICKUP_SLACK_SEC,
  DEFAULT_SERVICE_SEC,
  evaluateCapacity,
  type CapacityInput,
} from './capacity-evaluator';
import type { PrepSampleInput } from './prep-forecast';

const NOW = '2026-09-26T12:00:00.000Z';
const at = (minutes: number): string =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

function input(partial: Partial<CapacityInput> = {}): CapacityInput {
  return {
    now: NOW,
    address: { travelSec: 600, source: 'matrix' },
    basket: {
      items: [
        {
          id: 'i1',
          categoryId: 'pizza',
          stationId: 'forno',
          quantity: 1,
          ruleMinutes: 10,
        },
      ],
    },
    kitchen: {
      stations: [
        { id: 'forno', parallelism: 4, queueAhead: 0, avgTicketMinutes: null },
      ],
      samples: [],
      config: { fallbackMinutes: 25, quantileP80: true },
    },
    fleet: [{ courierId: 'c1', availableAt: NOW, capacityUnitsFree: 5 }],
    promiseWindow: { minMinutes: 30, maxMinutes: 45 },
    mode: 'OBSERVE',
    collect: { pickupSlackSec: 60, serviceSec: 120 },
    ...partial,
  };
}

function withRule(minutes: number): CapacityInput['basket'] {
  return {
    items: [
      {
        id: 'i1',
        categoryId: 'pizza',
        stationId: 'forno',
        quantity: 1,
        ruleMinutes: minutes,
      },
    ],
  };
}

function observedSamples(minutes: (i: number) => number): PrepSampleInput[] {
  return Array.from({ length: 20 }, (_, i) => ({
    categoryId: 'pizza',
    stationId: 'forno',
    minutes: minutes(i),
  }));
}

describe('capacidade — caminho feliz', () => {
  it('cozinha 10 + folga 1 + trajeto 10 + atendimento 2 = chega em 23 min; promessa de 45 cabe', () => {
    const out = evaluateCapacity(input());
    expect(out.earliestArrivalAt).toBe(at(23));
    expect(out.earliestArrivalAtP80).toBe(at(23));
    expect(out.canPromise).toBe(true);
    expect(out.withinPromise).toBe(true);
    expect(out.limiting).toBeNull();
    expect(out.confidence).toBe('RULE');
    expect(out.chosenCourierId).toBe('c1');
    expect(out.missing).toEqual([]);
    expect(out.mode).toBe('OBSERVE');
    expect(out.recommendation).toBeNull();
  });

  it('em RECOMMEND, quando cabe, devolve KEEP_PROMISE e nao muda nada', () => {
    const out = evaluateCapacity(input({ mode: 'RECOMMEND' }));
    expect(out.recommendationDetail).toMatchObject({
      code: 'KEEP_PROMISE',
      suggestedMaxMinutes: 45,
      limiting: null,
    });
    expect(out.recommendation).toContain('Nada foi alterado');
  });

  it('padroes de coleta e atendimento sao regra configurada e ficam anotados quando nao informados', () => {
    const out = evaluateCapacity(input({ collect: undefined }));
    expect(out.notes).toContain(
      `folga de coleta padrao de ${DEFAULT_PICKUP_SLACK_SEC}s (regra configurada)`,
    );
    expect(out.notes).toContain(
      `atendimento na porta padrao de ${DEFAULT_SERVICE_SEC}s (regra configurada)`,
    );
    expect(out.earliestArrivalAt).toBe(
      at(10 + (DEFAULT_PICKUP_SLACK_SEC + 600 + DEFAULT_SERVICE_SEC) / 60),
    );
  });
});

describe('capacidade — DATA: ausencia nunca vira "provavelmente sim"', () => {
  it('sem travelSec: canPromise null, limiting DATA, confidence INSUFFICIENT, missing nomeia o campo', () => {
    const out = evaluateCapacity(
      input({ address: { travelSec: null, source: null } }),
    );
    expect(out.canPromise).toBeNull();
    expect(out.withinPromise).toBeNull();
    expect(out.limiting).toBe('DATA');
    expect(out.confidence).toBe('INSUFFICIENT');
    expect(out.earliestArrivalAt).toBeNull();
    expect(out.missing).toContain('address.travelSec');
    // A cozinha continua prevista: so a chegada depende do trajeto.
    expect(out.prep?.readyAtP50).toBe(at(10));
    expect(out.recommendation).toBeNull();
  });

  it('frota com bau livre mas sem hora de disponibilidade e DADO FALTANTE (DATA), nao frota (FLEET)', () => {
    const out = evaluateCapacity(
      input({
        fleet: [{ courierId: 'c1', availableAt: null, capacityUnitsFree: 5 }],
      }),
    );
    expect(out.canPromise).toBeNull();
    expect(out.limiting).toBe('DATA');
    expect(out.missing).toContain('fleet.availableAt');
    expect(out.chosenCourierId).toBeNull();
  });

  it('cesta vazia: DATA com missing basket.items', () => {
    const out = evaluateCapacity(input({ basket: { items: [] } }));
    expect(out.canPromise).toBeNull();
    expect(out.limiting).toBe('DATA');
    expect(out.missing).toContain('basket.items');
    expect(out.prep).toBeNull();
  });

  it('em RECOMMEND com dado faltante, a recomendacao e COLLECT_DATA (nunca um prazo inventado)', () => {
    const out = evaluateCapacity(
      input({
        mode: 'RECOMMEND',
        address: { travelSec: null, source: null },
      }),
    );
    expect(out.recommendationDetail?.code).toBe('COLLECT_DATA');
    expect(out.recommendationDetail?.suggestedMaxMinutes).toBeNull();
    expect(out.recommendation).toContain('address.travelSec');
  });
});

describe('capacidade — frota como FATO', () => {
  it('frota vazia: ninguem para entregar -> FLEET, canPromise false (nao e dado faltante)', () => {
    const out = evaluateCapacity(input({ fleet: [] }));
    expect(out.canPromise).toBe(false);
    expect(out.limiting).toBe('FLEET');
    expect(out.earliestArrivalAt).toBeNull();
    expect(out.missing).toEqual([]);
    expect(out.notes).toContain(
      'frota vazia: nenhum entregador cadastrado para esta loja',
    );
  });

  it('nenhum entregador com bau livre para as unidades da cesta -> FLEET', () => {
    const out = evaluateCapacity(
      input({
        basket: { ...withRule(10), units: 3 },
        fleet: [{ courierId: 'c1', availableAt: NOW, capacityUnitsFree: 2 }],
        mode: 'RECOMMEND',
      }),
    );
    expect(out.canPromise).toBe(false);
    expect(out.limiting).toBe('FLEET');
    expect(out.recommendationDetail?.code).toBe('DO_NOT_PROMISE');
  });

  it('escolhe o entregador com bau livre que fica disponivel antes e anota quem ficou sem hora', () => {
    const out = evaluateCapacity(
      input({
        fleet: [
          { courierId: 'tarde', availableAt: at(30), capacityUnitsFree: 5 },
          { courierId: 'cedo', availableAt: at(5), capacityUnitsFree: 5 },
          { courierId: 'semHora', availableAt: null, capacityUnitsFree: 5 },
          { courierId: 'cheio', availableAt: NOW, capacityUnitsFree: 0 },
        ],
      }),
    );
    expect(out.chosenCourierId).toBe('cedo');
    expect(
      out.notes.some((n) => n.includes('sem hora de disponibilidade')),
    ).toBe(true);
  });
});

describe('capacidade — OBSERVE nunca recomenda; RECOMMEND recomenda sem executar', () => {
  it('OBSERVE: promessa de 15 min nao cabe (chega em 23) e mesmo assim recommendation e null', () => {
    const out = evaluateCapacity(
      input({ promiseWindow: { minMinutes: 10, maxMinutes: 15 } }),
    );
    expect(out.canPromise).toBe(false);
    expect(out.withinPromise).toBe(false);
    expect(out.limiting).toBe('KITCHEN');
    expect(out.recommendation).toBeNull();
    expect(out.recommendationDetail).toBeNull();
  });

  it('RECOMMEND: EXTEND_PROMISE com minutos sugeridos pelo P80 em blocos de 5 e limitante nomeado', () => {
    const out = evaluateCapacity(
      input({
        mode: 'RECOMMEND',
        promiseWindow: { minMinutes: 10, maxMinutes: 15 },
      }),
    );
    expect(out.recommendationDetail).toEqual({
      code: 'EXTEND_PROMISE',
      suggestedMaxMinutes: 25,
      limiting: 'KITCHEN',
      text: expect.stringContaining('Nada foi alterado') as string,
    });
    expect(out.recommendation).toContain('limitante cozinha');
    expect(out.recommendation).toContain('informar ate 25 min');
  });
});

describe('capacidade — isocrona NAO e capacidade; limitante por contrafactual', () => {
  it('trajeto de 10 min cabe na isocrona de 30, mas cozinha 25 + entregador voltando em 20 estouram -> KITCHEN', () => {
    const out = evaluateCapacity(
      input({
        basket: withRule(25),
        fleet: [{ courierId: 'c1', availableAt: at(20), capacityUnitsFree: 5 }],
        promiseWindow: { minMinutes: 20, maxMinutes: 30 },
      }),
    );
    expect(600).toBeLessThanOrEqual(30 * 60);
    expect(out.earliestArrivalAt).toBe(at(38));
    expect(out.canPromise).toBe(false);
    expect(out.limiting).toBe('KITCHEN');
  });

  it('FLEET quando so a volta do entregador impede: cozinha 5, entregador em 35, promessa 30', () => {
    const out = evaluateCapacity(
      input({
        basket: withRule(5),
        fleet: [{ courierId: 'c1', availableAt: at(35), capacityUnitsFree: 5 }],
        promiseWindow: { minMinutes: 20, maxMinutes: 30 },
      }),
    );
    expect(out.earliestArrivalAt).toBe(at(48));
    expect(out.limiting).toBe('FLEET');
  });

  it('DISTANCE quando so o trajeto impede: cozinha 5, entregador na loja, trajeto 40, promessa 30', () => {
    const out = evaluateCapacity(
      input({
        basket: withRule(5),
        address: { travelSec: 2400, source: 'matrix' },
        promiseWindow: { minMinutes: 20, maxMinutes: 30 },
      }),
    );
    expect(out.earliestArrivalAt).toBe(at(48));
    expect(out.limiting).toBe('DISTANCE');
  });

  it('quando nenhum trecho sozinho explica, aponta o maior deles', () => {
    // cozinha 20, entregador em 20 (espera 0), trajeto 20, atendimento 2, folga 1: chega em 43.
    // Promessa 10: tirar qualquer trecho nao basta; o maior e a cozinha (20 = trajeto 20, empate vai para cozinha).
    const out = evaluateCapacity(
      input({
        basket: withRule(20),
        address: { travelSec: 1200, source: 'matrix' },
        promiseWindow: { minMinutes: 5, maxMinutes: 10 },
      }),
    );
    expect(out.earliestArrivalAt).toBe(at(43));
    expect(out.limiting).toBe('KITCHEN');
  });
});

describe('capacidade — confianca e faixa alta', () => {
  it('confidence OBSERVED so com preparo observado E trajeto de matriz; trajeto estimado rebaixa para RULE', () => {
    const kitchen: CapacityInput['kitchen'] = {
      ...input().kitchen,
      samples: observedSamples(() => 10),
    };
    const matrix = evaluateCapacity(input({ kitchen }));
    expect(matrix.prep?.basis).toBe('observed');
    expect(matrix.confidence).toBe('OBSERVED');

    const estimated = evaluateCapacity(
      input({ kitchen, address: { travelSec: 600, source: 'estimate' } }),
    );
    expect(estimated.confidence).toBe('RULE');
  });

  it('promessa e feita com o P80: mediana cabe (withinPromise) mas a faixa alta nao (canPromise false)', () => {
    // 15 observacoes de 10 min e 5 de 40: posto 9 -> 10 (mediana), posto 15 -> 40 (P80).
    const kitchen: CapacityInput['kitchen'] = {
      ...input().kitchen,
      samples: observedSamples((i) => (i < 15 ? 10 : 40)),
    };
    const out = evaluateCapacity(
      input({
        kitchen,
        promiseWindow: { minMinutes: 20, maxMinutes: 30 },
        mode: 'RECOMMEND',
      }),
    );
    expect(out.earliestArrivalAt).toBe(at(23));
    expect(out.earliestArrivalAtP80).toBe(at(53));
    expect(out.withinPromise).toBe(true);
    expect(out.canPromise).toBe(false);
    expect(out.limiting).toBe('KITCHEN');
    expect(out.recommendationDetail?.suggestedMaxMinutes).toBe(55);
  });

  it('chegada antes do minimo prometido nao restringe, so registra', () => {
    const out = evaluateCapacity(
      input({ promiseWindow: { minMinutes: 40, maxMinutes: 60 } }),
    );
    expect(out.canPromise).toBe(true);
    expect(
      out.notes.some((n) => n.startsWith('chegada estimada antes do minimo')),
    ).toBe(true);
  });
});
