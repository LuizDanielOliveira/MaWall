import {
  forecastPrep,
  makespanMinutes,
  quantileNearestRank,
  type PrepForecastInput,
  type PrepItemInput,
  type PrepSampleInput,
  type PrepStationInput,
} from './prep-forecast';

const NOW = '2026-09-26T12:00:00.000Z';
const at = (minutes: number): string =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

function item(id: string, extra: Partial<PrepItemInput> = {}): PrepItemInput {
  return {
    id,
    categoryId: 'pizza',
    stationId: 'forno',
    quantity: 1,
    ruleMinutes: 10,
    ...extra,
  };
}

function station(
  id: string,
  extra: Partial<PrepStationInput> = {},
): PrepStationInput {
  return {
    id,
    parallelism: 4,
    queueAhead: 0,
    avgTicketMinutes: null,
    ...extra,
  };
}

/** N observacoes de `minutes` para (categoria, estacao). */
function samples(
  count: number,
  minutes: (i: number) => number,
  extra: Partial<PrepSampleInput> = {},
): PrepSampleInput[] {
  return Array.from({ length: count }, (_, i) => ({
    categoryId: 'pizza',
    stationId: 'forno',
    minutes: minutes(i),
    ...extra,
  }));
}

function input(partial: Partial<PrepForecastInput> = {}): PrepForecastInput {
  return {
    now: NOW,
    items: [],
    stations: [station('forno')],
    samples: [],
    config: { fallbackMinutes: 25, quantileP80: true },
    ...partial,
  };
}

describe('previsao de preparo — escalonamento por estacao', () => {
  it('itens em paralelo NAO se somam: paralelismo 4 cobre tres itens e o pronto e o maior (12)', () => {
    const out = forecastPrep(
      input({
        items: [
          item('a', { ruleMinutes: 10 }),
          item('b', { ruleMinutes: 12 }),
          item('c', { ruleMinutes: 8 }),
        ],
      }),
    );
    expect(out.readyAtP50).toBe(at(12));
    expect(out.readyAtP80).toBe(at(12));
    expect(out.basis).toBe('rule');
    expect(out.perStation).toHaveLength(1);
    expect(out.perStation[0].stationId).toBe('forno');
    expect(out.perStation[0].startsAt).toBe(NOW);
    expect(out.perStation[0].readyAt).toBe(at(12));
    expect(out.perStation[0].itemIds).toEqual(['a', 'b', 'c']);
    // Regra configurada nao tem faixa observada: 0 e "sem faixa", nao certeza.
    expect(out.uncertaintySec).toBe(0);
  });

  it('paralelismo 1 forma fila (10+12+8 = 30); paralelismo 2 distribui em slots (12 | 10+8 = 18)', () => {
    const items = [
      item('a', { ruleMinutes: 10 }),
      item('b', { ruleMinutes: 12 }),
      item('c', { ruleMinutes: 8 }),
    ];
    const serial = forecastPrep(
      input({ items, stations: [station('forno', { parallelism: 1 })] }),
    );
    expect(serial.readyAtP50).toBe(at(30));
    const pair = forecastPrep(
      input({ items, stations: [station('forno', { parallelism: 2 })] }),
    );
    expect(pair.readyAtP50).toBe(at(18));
  });

  it('quantidade vira trabalhos: 3 unidades de 10 min em paralelismo 2 levam 20, nao 30 nem 10', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { quantity: 3, ruleMinutes: 10 })],
        stations: [station('forno', { parallelism: 2 })],
      }),
    );
    expect(out.readyAtP50).toBe(at(20));
  });

  it('estacoes distintas trabalham em paralelo: pronto do pedido = estacao mais tardia', () => {
    const out = forecastPrep(
      input({
        items: [
          item('pizza', { ruleMinutes: 12 }),
          item('batata', {
            categoryId: 'fritos',
            stationId: 'fritadeira',
            ruleMinutes: 8,
          }),
        ],
        stations: [station('forno'), station('fritadeira', { parallelism: 2 })],
      }),
    );
    expect(out.readyAtP50).toBe(at(12));
    expect(out.perStation.map((s) => [s.stationId, s.readyAt])).toEqual([
      ['forno', at(12)],
      ['fritadeira', at(8)],
    ]);
  });

  it('fila a frente COM medicao vira espera antes de comecar: 4 tickets x 5 min / paralelismo 2 = 10 min', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { ruleMinutes: 10 })],
        stations: [
          station('forno', {
            parallelism: 2,
            queueAhead: 4,
            avgTicketMinutes: 5,
          }),
        ],
      }),
    );
    expect(out.perStation[0].waitSec).toBe(600);
    expect(out.perStation[0].startsAt).toBe(at(10));
    expect(out.readyAtP50).toBe(at(20));
  });

  it('fila SEM medicao nao vira zero calado: waitSec null, comeca "agora" e nota "fila sem medicao"', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { ruleMinutes: 10 })],
        stations: [station('forno', { queueAhead: 3, avgTicketMinutes: null })],
      }),
    );
    expect(out.perStation[0].waitSec).toBeNull();
    expect(out.perStation[0].startsAt).toBe(NOW);
    expect(out.readyAtP50).toBe(at(10));
    expect(out.notes.some((n) => n.startsWith('fila sem medicao'))).toBe(true);
  });

  it('id repetido na cesta conta uma vez (nunca contar preparo duas vezes)', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { ruleMinutes: 10 }), item('a', { ruleMinutes: 10 })],
        stations: [station('forno', { parallelism: 1 })],
      }),
    );
    expect(out.readyAtP50).toBe(at(10));
    expect(out.perStation[0].itemIds).toEqual(['a']);
    expect(out.notes).toContain('item a repetido na cesta: contado uma vez');
  });

  it('estacao nao cadastrada: itens tratados em serie (paralelismo 1), agrupados em stationId null, com nota', () => {
    const out = forecastPrep(
      input({
        items: [
          item('a', { stationId: 'grelha', quantity: 2, ruleMinutes: 10 }),
        ],
      }),
    );
    expect(out.perStation[0].stationId).toBeNull();
    expect(out.perStation[0].waitSec).toBeNull();
    expect(out.readyAtP50).toBe(at(20));
    expect(out.notes.some((n) => n.includes('grelha'))).toBe(true);
  });
});

describe('previsao de preparo — origem da estimativa (observado / regra / fallback)', () => {
  it('abaixo de minSamples usa a regra configurada; com 20 amostras usa mediana e P80 observados', () => {
    const items = [item('a', { ruleMinutes: 7 })];
    const few = forecastPrep(
      input({ items, samples: samples(19, (i) => i + 1) }),
    );
    expect(few.basis).toBe('rule');
    expect(few.readyAtP50).toBe(at(7));
    expect(few.sampleSize).toBe(0);

    // 1..20: posto ceil(20*0.5)-1 = 9 -> 10; posto ceil(20*0.8)-1 = 15 -> 16.
    const enough = forecastPrep(
      input({ items, samples: samples(20, (i) => i + 1) }),
    );
    expect(enough.basis).toBe('observed');
    expect(enough.readyAtP50).toBe(at(10));
    expect(enough.readyAtP80).toBe(at(16));
    expect(enough.uncertaintySec).toBe(360);
    expect(enough.sampleSize).toBe(20);
    expect(enough.perStation[0].sampleSize).toBe(20);
  });

  it('minSamples e configuravel: com minSamples 5, cinco amostras ja bastam', () => {
    const out = forecastPrep(
      input({
        items: [item('a')],
        samples: samples(5, () => 30),
        config: { minSamples: 5, fallbackMinutes: 25, quantileP80: true },
      }),
    );
    expect(out.basis).toBe('observed');
    expect(out.readyAtP50).toBe(at(30));
  });

  it('chave (categoria) serve quando (categoria, estacao) nao tem amostra suficiente', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { stationId: 'forno', ruleMinutes: 7 })],
        samples: samples(20, () => 15, { stationId: 'forno-2' }),
      }),
    );
    expect(out.basis).toBe('observed');
    expect(out.readyAtP50).toBe(at(15));
  });

  it('chave mais especifica vence: (categoria, estacao) com amostra suficiente ignora a (categoria) mais larga', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { stationId: 'forno', ruleMinutes: 7 })],
        samples: [
          ...samples(20, () => 12, { stationId: 'forno' }),
          ...samples(40, () => 30, { stationId: 'forno-2' }),
        ],
      }),
    );
    expect(out.readyAtP50).toBe(at(12));
    expect(out.sampleSize).toBe(20);
  });

  it('item sem categoria nunca usa observacao (nao se casa desconhecido com desconhecido)', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { categoryId: null, ruleMinutes: 7 })],
        samples: samples(20, () => 15, { categoryId: null }),
      }),
    );
    expect(out.basis).toBe('rule');
    expect(out.readyAtP50).toBe(at(7));
  });

  it('sem amostra e sem regra: fallback conservador, rotulado como tal', () => {
    const out = forecastPrep(
      input({ items: [item('a', { ruleMinutes: null })] }),
    );
    expect(out.basis).toBe('fallback');
    expect(out.readyAtP50).toBe(at(25));
    expect(out.readyAtP80).toBe(at(25));
    expect(
      out.notes.some((n) => n.includes('fallback conservador de 25 min')),
    ).toBe(true);
  });

  it('bases diferentes viram "mixed" e sampleSize e o elo mais fraco entre os observados', () => {
    const out = forecastPrep(
      input({
        items: [
          item('a'),
          item('b', { categoryId: 'bebida', stationId: 'bar', ruleMinutes: 2 }),
        ],
        stations: [station('forno'), station('bar')],
        samples: samples(20, () => 10),
      }),
    );
    expect(out.basis).toBe('mixed');
    expect(out.sampleSize).toBe(20);
    expect(out.perStation.map((s) => s.basis)).toEqual(['observed', 'rule']);
  });

  it('quantileP80 desligado: readyAtP80 repete readyAtP50 e a nota diz por que', () => {
    const out = forecastPrep(
      input({
        items: [item('a')],
        samples: samples(20, (i) => i + 1),
        config: { fallbackMinutes: 25, quantileP80: false },
      }),
    );
    expect(out.readyAtP80).toBe(out.readyAtP50);
    expect(out.uncertaintySec).toBe(0);
    expect(out.notes.some((n) => n.startsWith('faixa P80 desligada'))).toBe(
      true,
    );
  });

  it('faixa P80 por estacao usa o P80 de cada item; o pedido fica pronto pela estacao mais tardia em cada trilha', () => {
    // pizza: p50 10 / p80 16 (1..20); fritos: regra 14 (sem faixa).
    const out = forecastPrep(
      input({
        items: [
          item('a'),
          item('b', {
            categoryId: 'fritos',
            stationId: 'fritadeira',
            ruleMinutes: 14,
          }),
        ],
        stations: [station('forno'), station('fritadeira')],
        samples: samples(20, (i) => i + 1),
      }),
    );
    expect(out.readyAtP50).toBe(at(14));
    expect(out.readyAtP80).toBe(at(16));
    expect(out.uncertaintySec).toBe(120);
  });
});

describe('previsao de preparo — bordas', () => {
  it('cesta vazia: pronto = agora, basis fallback e nota (nao ha base observada)', () => {
    const out = forecastPrep(input({ items: [] }));
    expect(out.readyAtP50).toBe(NOW);
    expect(out.readyAtP80).toBe(NOW);
    expect(out.basis).toBe('fallback');
    expect(out.perStation).toEqual([]);
    expect(out.notes[0]).toMatch(/sem itens/);
  });

  it('quantidade invalida ignora o item com nota; amostras invalidas nao entram', () => {
    const out = forecastPrep(
      input({
        items: [item('a', { quantity: 0 }), item('b', { ruleMinutes: 5 })],
        samples: [
          ...samples(19, () => 10),
          { categoryId: 'pizza', stationId: 'forno', minutes: Number.NaN },
          { categoryId: 'pizza', stationId: 'forno', minutes: -3 },
        ],
      }),
    );
    expect(out.perStation[0].itemIds).toEqual(['b']);
    expect(out.basis).toBe('rule');
    expect(
      out.notes.some((n) => n.includes('item a com quantidade invalida')),
    ).toBe(true);
  });

  it('now invalido lanca em vez de produzir horas NaN', () => {
    expect(() => forecastPrep(input({ now: 'ontem' }))).toThrow(/now/);
  });

  it('basedOnNow ecoa o now recebido', () => {
    expect(forecastPrep(input({ items: [item('a')] })).basedOnNow).toBe(NOW);
  });
});

describe('utilidades: makespan e quantil por posto', () => {
  it('makespanMinutes: paralelo cobre -> maior; serie -> soma; vazio -> 0', () => {
    expect(makespanMinutes([10, 12, 8], 4)).toBe(12);
    expect(makespanMinutes([10, 12, 8], 1)).toBe(30);
    expect(makespanMinutes([10, 12, 8], 2)).toBe(18);
    expect(makespanMinutes([], 3)).toBe(0);
    // Paralelismo invalido e tratado como 1 (nunca divide por zero).
    expect(makespanMinutes([5, 5], 0)).toBe(10);
  });

  it('quantileNearestRank devolve sempre uma observacao real, sem interpolar', () => {
    expect(quantileNearestRank([3, 1, 2], 0.5)).toBe(2);
    expect(quantileNearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.8)).toBe(8);
    expect(quantileNearestRank([4], 0.8)).toBe(4);
    expect(() => quantileNearestRank([], 0.5)).toThrow(/vazio/);
  });
});
