import type { ConfigService } from '@nestjs/config';
import { MemoryQuoteQuotaStore } from '../../common/quota-window.store';
import {
  ArrivalMatrixProvider,
  MATRIX_CIRCUIT_BASE_MS,
  MATRIX_CIRCUIT_MAX_MS,
  MatrixTransportError,
  neededCells,
  planRequests,
  type BranchMatrixSettings,
  type MatrixClock,
  type MatrixHttpResponse,
  type MatrixHttpTransport,
} from './arrival-matrix-provider';

/**
 * O ADAPTADOR DE MATRIZ SOB ROTEIRO (Entregas V3 8.6, V3-AI02): transporte
 * roteirizado e relogio de teste. Nenhuma chamada de rede de verdade.
 */

const T = 'tenant-m';
const B = 'branch-m';
const ON: BranchMatrixSettings = {
  provider: 'MAPBOX',
  dailyElementBudget: 500,
};
const POINTS = [
  { lat: -23.55, lng: -46.63 },
  { lat: -23.552, lng: -46.632 },
  { lat: -23.554, lng: -46.629 },
];

function config(values: Record<string, string | number | undefined>) {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

class FakeClock implements MatrixClock {
  constructor(public ms = Date.parse('2026-09-28T12:00:00.000Z')) {}
  sleeps: number[] = [];
  now() {
    return this.ms;
  }
  sleep(ms: number) {
    this.sleeps.push(ms);
    this.ms += ms;
    return Promise.resolve();
  }
  random() {
    return 0.5;
  }
}

type Step = MatrixHttpResponse | 'network' | 'timeout';

class ScriptedMatrix implements MatrixHttpTransport {
  urls: string[] = [];
  constructor(private readonly script: Step[]) {}
  get(url: string): Promise<MatrixHttpResponse> {
    this.urls.push(url);
    const step = this.script.length > 1 ? this.script.shift()! : this.script[0];
    if (step === 'network')
      return Promise.reject(new MatrixTransportError(false));
    if (step === 'timeout')
      return Promise.reject(new MatrixTransportError(true));
    return Promise.resolve(step);
  }
}

const ok = (durations: (number | null)[][]): MatrixHttpResponse => ({
  status: 200,
  headers: {},
  body: {
    code: 'Ok',
    durations,
    distances: durations.map((row) =>
      row.map((d) => (d === null ? null : d * 8)),
    ),
  },
});

const FULL = [
  [0, 120, 300],
  [600, 0, 90],
  [240, 480, 0],
];

function build(
  script: Step[],
  env: Record<string, string | number | undefined> = {
    SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE: 1000,
    MAPBOX_TOKEN: 'tk-teste',
  },
) {
  const clock = new FakeClock();
  const transport = new ScriptedMatrix(script);
  const quota = new MemoryQuoteQuotaStore();
  const provider = new ArrivalMatrixProvider(
    config(env),
    quota,
    transport,
    clock,
  );
  return { provider, transport, clock, quota };
}

describe('ArrivalMatrixProvider — desligado nao chama nada', () => {
  it.each([
    [
      'filial em OFF',
      { provider: 'OFF', dailyElementBudget: 500 },
      undefined,
      'BRANCH',
    ],
    [
      'filial sem orcamento',
      { provider: 'MAPBOX', dailyElementBudget: 0 },
      undefined,
      'BRANCH',
    ],
    ['teto do ambiente 0', ON, { MAPBOX_TOKEN: 'tk' }, 'ENV'],
    ['sem token', ON, { SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE: 100 }, 'TOKEN'],
  ] as const)('%s', async (_label, settings, env, disabledBy) => {
    const { provider, transport } = build([ok(FULL)], env);
    const view = provider.view(T, B, POINTS, settings);
    expect(view.blocks).toEqual([]);
    expect(view.state).toMatchObject({ status: 'DISABLED', disabledBy });
    await provider.pending(T, B);
    expect(transport.urls).toEqual([]);
  });
});

describe('ArrivalMatrixProvider — fora do caminho do GET', () => {
  it('a primeira leitura nao espera: nada no cache, PARTIAL; a proxima traz as celulas DIRIGIDAS do provedor', async () => {
    const { provider, transport } = build([ok(FULL)]);
    const first = provider.view(T, B, POINTS, ON);
    expect(first.blocks).toEqual([]);
    expect(first.state.status).toBe('PARTIAL');
    await provider.pending(T, B);
    expect(transport.urls).toHaveLength(1);
    const url = new URL(transport.urls[0]);
    expect(url.pathname).toContain('/directions-matrix/v1/mapbox/driving/');
    expect(url.searchParams.get('annotations')).toBe('duration,distance');
    expect(url.searchParams.has('fallback_speed')).toBe(false);
    const second = provider.view(T, B, POINTS, ON);
    expect(second.state).toMatchObject({ status: 'OK', oldestCellAgeSec: 0 });
    const cell = (i: number, j: number) =>
      second.blocks.find((b) => b.sources[0] === i && b.destinations[0] === j)
        ?.durations[0][0];
    // Mao unica: ida e volta diferentes, cada uma como o provedor disse.
    expect(cell(0, 1)).toBe(120);
    expect(cell(1, 0)).toBe(600);
    expect(second.blocks).toHaveLength(6);
  });

  it('null do provedor fica null (sem rota), nunca estimativa', async () => {
    const { provider } = build([
      ok([
        [0, null, 300],
        [600, 0, 90],
        [240, 480, 0],
      ]),
    ]);
    provider.view(T, B, POINTS, ON);
    await provider.pending(T, B);
    const view = provider.view(T, B, POINTS, ON);
    const block = view.blocks.find(
      (b) => b.sources[0] === 0 && b.destinations[0] === 1,
    );
    expect(block?.durations).toEqual([[null]]);
    expect(block?.distances).toEqual([[null]]);
  });

  it('100 leituras simultaneas da mesma filial: um fetch so', async () => {
    const { provider, transport } = build([ok(FULL)]);
    for (let k = 0; k < 100; k++) provider.view(T, B, POINTS, ON);
    await provider.pending(T, B);
    expect(transport.urls).toHaveLength(1);
  });

  it('acima de 25 pontos: so a linha e a coluna da loja, em pedidos dentro do limite', () => {
    expect(neededCells(3)).toHaveLength(6);
    expect(neededCells(30)).toHaveLength(58);
    const requests = planRequests(30);
    expect(requests.every((r) => r.points.length <= 25)).toBe(true);
    expect(requests.reduce((sum, r) => sum + r.elements, 0)).toBe(58);
  });
});

describe('ArrivalMatrixProvider — orcamento, retentativa e circuito', () => {
  it('orcamento esgotado: zero chamadas e QUOTA_EXHAUSTED com o prazo', async () => {
    const { provider, transport } = build([ok(FULL)]);
    const tight: BranchMatrixSettings = {
      provider: 'MAPBOX',
      dailyElementBudget: 8,
    };
    // 3 pontos = 9 elementos > 8.
    await provider.refresh(T, B, POINTS, tight);
    expect(transport.urls).toEqual([]);
    const view = provider.view(T, B, POINTS, tight);
    expect(view.state.status).toBe('QUOTA_EXHAUSTED');
    expect(view.state.until).not.toBeNull();
  });

  it('o teto global por minuto tambem segura: 9 elementos com teto 5', async () => {
    const { provider, transport } = build([ok(FULL)], {
      SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE: 5,
      MAPBOX_TOKEN: 'tk',
    });
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe(
      'QUOTA_EXHAUSTED',
    );
    expect(transport.urls).toEqual([]);
  });

  it('503 e repetido UMA vez com espera sorteada; o segundo 503 e UNAVAILABLE', async () => {
    const down: MatrixHttpResponse = { status: 503, headers: {}, body: null };
    const { provider, transport, clock } = build([down, down, ok(FULL)]);
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe(
      'UNAVAILABLE',
    );
    expect(transport.urls).toHaveLength(2);
    expect(clock.sleeps).toHaveLength(1);
    expect(clock.sleeps[0]).toBeGreaterThanOrEqual(250);
    expect(clock.sleeps[0]).toBeLessThanOrEqual(750);
    expect(provider.view(T, B, POINTS, ON).state.status).toBe('UNAVAILABLE');
  });

  it('prazo estourado nao repete (sem tempestade de retentativa)', async () => {
    const { provider, transport } = build(['timeout']);
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe(
      'UNAVAILABLE',
    );
    expect(transport.urls).toHaveLength(1);
  });

  it('4xx nunca repete', async () => {
    const { provider, transport } = build([
      { status: 422, headers: {}, body: {} },
    ]);
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe(
      'UNAVAILABLE',
    );
    expect(transport.urls).toHaveLength(1);
  });

  it('corpo malformado e UNAVAILABLE e nunca lanca', async () => {
    const { provider } = build([
      { status: 200, headers: {}, body: { code: 'Ok', durations: [[0, 1]] } },
    ]);
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe(
      'UNAVAILABLE',
    );
  });

  it('429 com Retry-After abre o circuito: nenhuma chamada ate reabrir, e o prazo e preso entre 60 s e 15 min', async () => {
    const { provider, transport, clock } = build([
      { status: 429, headers: { 'retry-after': '120' }, body: null },
      ok(FULL),
    ]);
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe(
      'CIRCUIT_OPEN',
    );
    expect(transport.urls).toHaveLength(1);
    const view = provider.view(T, B, POINTS, ON);
    expect(view.state.status).toBe('CIRCUIT_OPEN');
    expect(Date.parse(view.state.until!) - clock.ms).toBe(120_000);
    await provider.refresh(T, B, POINTS, ON);
    expect(transport.urls).toHaveLength(1);
    clock.ms += 120_000;
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe('OK');
    expect(transport.urls).toHaveLength(2);

    const huge = build([
      { status: 429, headers: { 'retry-after': '99999' }, body: null },
    ]);
    await huge.provider.refresh(T, B, POINTS, ON);
    const held = huge.provider.view(T, B, POINTS, ON).state;
    expect(Date.parse(held.until!) - huge.clock.ms).toBe(MATRIX_CIRCUIT_MAX_MS);
  });

  it('tres falhas seguidas abrem por 60 s; a sonda que falha dobra; a que passa fecha', async () => {
    const bad: MatrixHttpResponse = { status: 400, headers: {}, body: null };
    const { provider, transport, clock } = build([
      bad,
      bad,
      bad,
      bad,
      ok(FULL),
    ]);
    for (let k = 0; k < 3; k++) await provider.refresh(T, B, POINTS, ON);
    expect(transport.urls).toHaveLength(3);
    expect(provider.view(T, B, POINTS, ON).state.status).toBe('CIRCUIT_OPEN');
    await provider.refresh(T, B, POINTS, ON);
    expect(transport.urls).toHaveLength(3);
    clock.ms += MATRIX_CIRCUIT_BASE_MS;
    // Meio-aberto: uma sonda; falha e dobra.
    await provider.refresh(T, B, POINTS, ON);
    expect(transport.urls).toHaveLength(4);
    const held = provider.view(T, B, POINTS, ON).state;
    expect(Date.parse(held.until!) - clock.ms).toBe(2 * MATRIX_CIRCUIT_BASE_MS);
    clock.ms += 2 * MATRIX_CIRCUIT_BASE_MS;
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe('OK');
    expect(provider.view(T, B, POINTS, ON).state.status).toBe('OK');
  });

  it('rede cai uma vez e volta: uma retentativa e o cache enche', async () => {
    const { provider, transport } = build(['network', ok(FULL)]);
    await expect(provider.refresh(T, B, POINTS, ON)).resolves.toBe('OK');
    expect(transport.urls).toHaveLength(2);
  });

  it('o cache e da filial: outra filial nao ve as celulas', async () => {
    const { provider } = build([ok(FULL)]);
    await provider.refresh(T, B, POINTS, ON);
    expect(provider.view(T, 'outra', POINTS, ON).blocks).toEqual([]);
  });

  it('o uso do dia da filial conta elementos reservados', async () => {
    const { provider } = build([ok(FULL)]);
    await provider.refresh(T, B, POINTS, ON);
    await expect(provider.usageToday(T, B)).resolves.toMatchObject({ used: 9 });
  });
});
