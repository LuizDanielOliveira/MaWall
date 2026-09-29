import {
  arrivalOutcomeMetrics,
  buildDecisionRecord,
  canonicalJson,
  digestInputs,
  forecastErrorSec,
  holdAfterReadySec,
  isPiiKey,
  p80Coverage,
  redactPii,
  withinP80,
  withOperatorAction,
  withOutcome,
  type BuildDecisionRecordInput,
} from './decision-log';

const NOW = '2026-09-26T12:00:00.000Z';
const at = (minutes: number): string =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

function record(
  partial: Partial<BuildDecisionRecordInput> = {},
): BuildDecisionRecordInput {
  return {
    kind: 'CAPACITY',
    at: NOW,
    tenantId: 't1',
    branchId: 'b1',
    inputs: { orderId: 'o1', travelSec: 600, promiseMax: 45 },
    recommendation: { code: 'KEEP_PROMISE', suggestedMaxMinutes: 45 },
    mode: 'OBSERVE',
    ...partial,
  };
}

describe('registro de decisao — redacao de PII', () => {
  it('remove nome, telefone, endereco*, customer* e documento em qualquer profundidade, mantendo ids', () => {
    const out = redactPii({
      orderId: 'o1',
      name: 'Fulano',
      phone: '11999990000',
      phoneNumber: '11999990000',
      address: 'Rua X, 1',
      addressLine1: 'Rua X',
      customer: { id: 'c1', name: 'Fulano' },
      customerName: 'Fulano',
      document: '123',
      email: 'x@y.z',
      stops: [
        {
          id: 's1',
          name: 'Fulano',
          lat: -23.5,
          nested: { telefone: '1', ok: 1 },
        },
      ],
    });
    expect(out).toEqual({
      orderId: 'o1',
      stops: [{ id: 's1', lat: -23.5, nested: { ok: 1 } }],
    });
  });

  it('a redacao e por chave: "stationName" fica, "customerId" sai (contrato customer*)', () => {
    expect(isPiiKey('stationName')).toBe(false);
    expect(isPiiKey('Name')).toBe(true);
    expect(isPiiKey('customerId')).toBe(true);
    expect(isPiiKey('enderecoEntrega')).toBe(true);
    expect(isPiiKey('courierId')).toBe(false);
  });

  it('primitivos passam, Date vira ISO e ciclo vira "[circular]" em vez de estourar a pilha', () => {
    expect(redactPii(3)).toBe(3);
    expect(redactPii(null)).toBeNull();
    expect(redactPii(new Date(NOW))).toBe(NOW);
    const cyclic: Record<string, unknown> = { id: 'a' };
    cyclic.self = cyclic;
    expect(redactPii(cyclic)).toEqual({ id: 'a', self: '[circular]' });
  });
});

describe('registro de decisao — digest e id deterministicos', () => {
  it('JSON canonico ordena chaves e omite undefined', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 3 }] })).toBe(
      '{"a":[2,{"c":3}],"b":1}',
    );
  });

  it('digest ignora PII e ordem de chaves; muda quando um dado da pergunta muda', () => {
    const a = digestInputs({ travelSec: 600, orderId: 'o1', name: 'Fulano' });
    const b = digestInputs({
      orderId: 'o1',
      travelSec: 600,
      customer: { phone: '1' },
    });
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
    expect(digestInputs({ orderId: 'o1', travelSec: 601 })).not.toBe(a);
  });

  it('mesma pergunta, mesmo id; o registro nao guarda as entradas cruas nem PII na recomendacao', () => {
    const first = buildDecisionRecord(
      record({
        inputs: { orderId: 'o1', travelSec: 600, customerName: 'Fulano' },
        recommendation: { courierId: 'c1', customerName: 'Fulano' },
        alternatives: [{ courierId: 'c2', address: 'Rua X' }],
        dataQuality: { missingArcs: 0, phone: 'x' },
      }),
    );
    const second = buildDecisionRecord(
      record({
        inputs: { travelSec: 600, orderId: 'o1', customerName: 'Beltrano' },
        recommendation: { courierId: 'c1' },
      }),
    );
    expect(first.id).toBe(second.id);
    expect(first.id).toMatch(/^dec_[0-9a-f]{32}$/);
    expect(first.inputsDigest).toBe(second.inputsDigest);
    expect(first.recommendation).toEqual({ courierId: 'c1' });
    expect(first.alternatives).toEqual([{ courierId: 'c2' }]);
    expect(first.dataQuality).toEqual({ missingArcs: 0 });
    expect(JSON.stringify(first)).not.toContain('Fulano');
    expect('inputs' in first).toBe(false);
  });

  it('id muda com tenant, filial, hora ou tipo', () => {
    const base = buildDecisionRecord(record());
    expect(buildDecisionRecord(record({ tenantId: 't2' })).id).not.toBe(
      base.id,
    );
    expect(buildDecisionRecord(record({ branchId: 'b2' })).id).not.toBe(
      base.id,
    );
    expect(buildDecisionRecord(record({ at: at(1) })).id).not.toBe(base.id);
    expect(buildDecisionRecord(record({ kind: 'QUALITY' })).id).not.toBe(
      base.id,
    );
  });

  it('inputsVersion padrao deriva do tipo; campos opcionais ausentes viram null/vazio, nunca inventados', () => {
    const out = buildDecisionRecord(record({ kind: 'PREP_FORECAST' }));
    expect(out.inputsVersion).toBe('prep-forecast.v1');
    expect(out.alternatives).toEqual([]);
    expect(out.reasons).toEqual([]);
    expect(out.dataQuality).toEqual({});
    expect(out.operatorAction).toBeNull();
    expect(out.overrideReason).toBeNull();
    expect(out.outcome).toBeNull();
    expect(
      buildDecisionRecord(record({ inputsVersion: 'run-plan.v3' }))
        .inputsVersion,
    ).toBe('run-plan.v3');
  });

  it('at invalido lanca', () => {
    expect(() => buildDecisionRecord(record({ at: 'hoje' }))).toThrow(/at/);
  });
});

describe('registro de decisao — acao do operador e resultado, sem mutar', () => {
  it('withOperatorAction devolve novo registro; motivo so acompanha OVERRIDDEN', () => {
    const base = buildDecisionRecord(record());
    const overridden = withOperatorAction(base, 'OVERRIDDEN', 'cliente pediu');
    expect(overridden.operatorAction).toBe('OVERRIDDEN');
    expect(overridden.overrideReason).toBe('cliente pediu');
    const accepted = withOperatorAction(base, 'ACCEPTED', 'ignorado');
    expect(accepted.overrideReason).toBeNull();
    expect(base.operatorAction).toBeNull();
  });

  it('withOutcome copia as metricas e nao compartilha referencia com o original', () => {
    const base = buildDecisionRecord(record());
    const metrics = { arriveErrorSec: 120 };
    const withResult = withOutcome(base, { observedAt: at(30), metrics });
    metrics.arriveErrorSec = 999;
    expect(withResult.outcome).toEqual({
      observedAt: at(30),
      metrics: { arriveErrorSec: 120 },
    });
    expect(base.outcome).toBeNull();
  });
});

describe('registro de decisao — metricas (ausencia e null, nunca 0)', () => {
  it('erro de previsao = observado - estimado, em segundos; positivo quando atrasou', () => {
    expect(forecastErrorSec(at(10), at(13))).toBe(180);
    expect(forecastErrorSec(at(10), at(8))).toBe(-120);
    expect(forecastErrorSec(null, at(1))).toBeNull();
    expect(forecastErrorSec(at(1), undefined)).toBeNull();
    expect(forecastErrorSec('x', at(1))).toBeNull();
  });

  it('withinP80: 1 dentro (inclusive), 0 estourou, null sem hora', () => {
    expect(withinP80(at(20), at(18))).toBe(1);
    expect(withinP80(at(20), at(20))).toBe(1);
    expect(withinP80(at(20), at(25))).toBe(0);
    expect(withinP80(at(20), null)).toBeNull();
  });

  it('cobertura P80 conta so casos com as duas horas; 0/0 e null, nao 0%', () => {
    expect(p80Coverage([])).toEqual({ covered: 0, total: 0, rate: null });
    expect(
      p80Coverage([
        { p80At: at(20), observedAt: at(18) },
        { p80At: at(20), observedAt: at(30) },
        { p80At: at(20), observedAt: null },
        { p80At: null, observedAt: at(10) },
      ]),
    ).toEqual({ covered: 1, total: 2, rate: 0.5 });
  });

  it('espera depois de pronto: saida - pronto; saida antes do pronto e inconsistencia -> null', () => {
    expect(holdAfterReadySec(at(0), at(5))).toBe(300);
    expect(holdAfterReadySec(at(0), at(0))).toBe(0);
    expect(holdAfterReadySec(at(5), at(0))).toBeNull();
    expect(holdAfterReadySec(null, at(0))).toBeNull();
  });

  it('arrivalOutcomeMetrics monta o conjunto padrao; tudo null quando nada foi observado', () => {
    expect(
      arrivalOutcomeMetrics({
        readyAtP50: at(10),
        readyAtP80: at(16),
        arriveAtP50: at(23),
        arriveAtP80: at(29),
        observedReadyAt: at(12),
        observedDepartAt: at(14),
        observedArriveAt: at(31),
      }),
    ).toEqual({
      readyErrorSec: 120,
      readyWithinP80: 1,
      arriveErrorSec: 480,
      arriveWithinP80: 0,
      holdAfterReadySec: 120,
    });
    expect(
      arrivalOutcomeMetrics({
        readyAtP50: at(10),
        readyAtP80: at(16),
        arriveAtP50: at(23),
        arriveAtP80: at(29),
        observedReadyAt: null,
        observedDepartAt: null,
        observedArriveAt: null,
      }),
    ).toEqual({
      readyErrorSec: null,
      readyWithinP80: null,
      arriveErrorSec: null,
      arriveWithinP80: null,
      holdAfterReadySec: null,
    });
  });
});
