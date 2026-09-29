import { estimateArrival, type ArrivalEstimateInput } from './arrival-estimate';
import type { PrepBasis, PrepForecast } from './prep-forecast';

const NOW = '2026-09-26T12:00:00.000Z';
const at = (minutes: number): string =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
const sec = (fromIso: string, toIso: string): number =>
  Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000);

function prep(
  p50Min: number,
  p80Min: number = p50Min,
  basis: PrepBasis = 'rule',
): PrepForecast {
  return {
    basedOnNow: NOW,
    readyAtP50: at(p50Min),
    readyAtP80: at(p80Min),
    basis,
    sampleSize: basis === 'observed' ? 20 : 0,
    perStation: [],
    uncertaintySec: (p80Min - p50Min) * 60,
    notes: [],
  };
}

function input(
  partial: Partial<ArrivalEstimateInput> = {},
): ArrivalEstimateInput {
  return {
    now: NOW,
    prep: prep(15),
    collectWindow: { courierAvailableAt: at(5), pickupSlackSec: 60 },
    travelSec: 600,
    travelSource: 'matrix',
    serviceSec: 120,
    ...partial,
  };
}

describe('estimativa de chegada — encadeamento sem contar trecho duas vezes', () => {
  it('pronto 12:15, entregador ja na loja: sai 12:16 (folga), chega 12:28 (10 trajeto + 2 atendimento)', () => {
    const out = estimateArrival(input());
    expect(out.readyAtP50).toBe(at(15));
    expect(out.departAt).toBe('2026-09-26T12:16:00.000Z');
    expect(out.arriveAtP50).toBe('2026-09-26T12:28:00.000Z');
    expect(out.arriveAtP80).toBe(out.arriveAtP50);
    expect(out.holdSec).toBe(60);
    expect(out.components).toEqual({
      prepSec: 900,
      waitForCourierSec: 0,
      pickupSlackSec: 60,
      travelSec: 600,
      serviceSec: 120,
    });
    expect(out.missing).toEqual([]);
    expect(out.basis).toEqual([
      'prep:rule',
      'courier:availableAt',
      'travel:matrix',
      'service:configured',
    ]);
    // A chegada e saida + trajeto + atendimento; holdSec NAO entra de novo.
    expect(sec(out.departAt as string, out.arriveAtP50 as string)).toBe(720);
  });

  it('entregador so volta depois do pronto: a espera vira waitForCourier e entra no holdSec UMA vez', () => {
    const out = estimateArrival(
      input({
        prep: prep(10),
        collectWindow: { courierAvailableAt: at(20), pickupSlackSec: 60 },
      }),
    );
    expect(out.components.waitForCourierSec).toBe(600);
    expect(out.departAt).toBe('2026-09-26T12:21:00.000Z');
    expect(out.holdSec).toBe(660);
    expect(out.arriveAtP50).toBe('2026-09-26T12:33:00.000Z');
    expect(sec(out.departAt as string, out.arriveAtP50 as string)).toBe(720);
  });

  it('faixa P80 segue readyAtP80: mediana 12:10 -> chega 12:20; P80 12:16 -> chega 12:26', () => {
    const out = estimateArrival(
      input({
        prep: prep(10, 16, 'observed'),
        collectWindow: { courierAvailableAt: NOW, pickupSlackSec: 0 },
        travelSec: 600,
        serviceSec: 0,
      }),
    );
    expect(out.departAt).toBe(at(10));
    expect(out.departAtP80).toBe(at(16));
    expect(out.arriveAtP50).toBe(at(20));
    expect(out.arriveAtP80).toBe(at(26));
    expect(out.basis[0]).toBe('prep:observed');
  });
});

describe('estimativa de chegada — readyAt (fato) e horas no passado', () => {
  it('readyAt vence a previsao; pronto ha 10 min nao gera preparo negativo e a saida nunca fica no passado', () => {
    const out = estimateArrival(
      input({
        prep: prep(15),
        readyAt: at(-10),
        collectWindow: { courierAvailableAt: at(-5), pickupSlackSec: 60 },
      }),
    );
    expect(out.readyAtP50).toBe(at(-10));
    expect(out.components.prepSec).toBe(0);
    expect(out.departAt).toBe('2026-09-26T12:01:00.000Z');
    // Espera decorrida (10 min) + folga (60s): o alimento esta esperando ha 11 min.
    expect(out.holdSec).toBe(660);
    expect(out.components.waitForCourierSec).toBe(0);
    expect(out.basis).toContain('readyAt:observed');
    expect(out.basis).not.toContain('prep:rule');
  });

  it('readyAt no futuro (agendado) e rotulado como tal', () => {
    const out = estimateArrival(input({ prep: null, readyAt: at(30) }));
    expect(out.basis).toContain('readyAt:scheduled');
    expect(out.departAt).toBe('2026-09-26T12:31:00.000Z');
  });
});

describe('estimativa de chegada — ausencia vira `missing`, nunca zero', () => {
  it('sem trajeto: chegada null e missing ["travelSec"]; a saida ainda e calculada', () => {
    const out = estimateArrival(input({ travelSec: null }));
    expect(out.departAt).not.toBeNull();
    expect(out.arriveAtP50).toBeNull();
    expect(out.arriveAtP80).toBeNull();
    expect(out.components.travelSec).toBeNull();
    expect(out.missing).toEqual(['travelSec']);
    expect(out.basis.some((b) => b.startsWith('travel:'))).toBe(false);
  });

  it('sem entregador com hora conhecida: nao inventa saida nem espera', () => {
    const out = estimateArrival(
      input({
        collectWindow: { courierAvailableAt: null, pickupSlackSec: 60 },
      }),
    );
    expect(out.departAt).toBeNull();
    expect(out.arriveAtP50).toBeNull();
    expect(out.holdSec).toBeNull();
    expect(out.components.waitForCourierSec).toBeNull();
    // A prontidao continua conhecida: so o que depende do entregador fica null.
    expect(out.readyAtP50).toBe(at(15));
    expect(out.components.prepSec).toBe(900);
    expect(out.missing).toEqual(['courierAvailableAt']);
  });

  it('sem previsao e sem readyAt: missing ["readyAt"] e nada derivado', () => {
    const out = estimateArrival(input({ prep: null }));
    expect(out.missing).toEqual(['readyAt']);
    expect(out.readyAtP50).toBeNull();
    expect(out.departAt).toBeNull();
    expect(out.arriveAtP50).toBeNull();
    expect(out.components.prepSec).toBeNull();
  });

  it('serviceSec / pickupSlackSec invalidos vao para missing em vez de virarem zero', () => {
    const out = estimateArrival(
      input({
        serviceSec: Number.NaN,
        collectWindow: { courierAvailableAt: NOW, pickupSlackSec: -1 },
      }),
    );
    expect(out.missing).toEqual(['pickupSlackSec', 'serviceSec']);
    expect(out.departAt).toBeNull();
    expect(out.arriveAtP50).toBeNull();
    expect(out.components.serviceSec).toBeNull();
    expect(out.components.pickupSlackSec).toBeNull();
  });

  it('now invalido lanca', () => {
    expect(() => estimateArrival(input({ now: 'x' }))).toThrow(/now/);
  });
});
