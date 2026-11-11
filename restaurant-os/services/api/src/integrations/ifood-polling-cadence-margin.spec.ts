import { IfoodAdapter } from './adapters/ifood.adapter';
import type {
  AdapterContext,
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
  IntegrationSecretResolver,
} from './contracts/integration-adapter';
import type { IfoodRequestObservation } from './ifood-misuse-metrics';
import {
  POLLING_MIN_INTERVAL_MS,
  POLLING_SCHEDULE_MARGIN_MS,
  POLLING_STREAM_RETRY_FLOOR_MS,
  pollInstantOf,
  renewRunLease,
  scheduledAvailableAt,
} from './integration-sync.service';

/*
 * 09/11/2026: as 3 lojas da Caserita acenderam "polling abaixo de 30 s" todo
 * dia (1 a 8 vezes por loja, minimo de 27 s). Duas causas, as duas aqui:
 *  1. `lastPollAt` era carimbado ANTES do `pull`, e o `pull` busca o token
 *     antes do GET. Token frio (depois de implantar, a cada vencimento) = 1 a
 *     3 s de atraso no GET, e a leitura seguinte saia cedo. Agora o adapter
 *     devolve `polledAtMs` (o GET de fato) e e ele que vira `lastPollAt`.
 *  2. O medidor datava a amostra pela RESPOSTA; o iFood mede a chegada do
 *     pedido. Agora a amostra e datada pela SAIDA.
 * E uma folga de 1 s no agendamento cobre o tremor da rede.
 */

const context: AdapterContext = {
  tenantId: 't1',
  branchId: 'b1',
  connectionId: 'conn-cadence',
  secretRef: 'secret-1',
  config: { merchantId: 'merchant-1' },
};

function adapterWithClock(steps: { tokenMs: number; pollMs: number }) {
  let now = 1_000_000;
  const spy = jest.spyOn(Date, 'now').mockImplementation(() => now);
  const observations: IfoodRequestObservation[] = [];
  const request = jest.fn(async (input: HttpRequest): Promise<HttpResponse> => {
    if (input.url.includes('/oauth/token')) {
      now += steps.tokenMs;
      return { status: 200, body: { accessToken: 'tok', expiresIn: 3600 } };
    }
    if (input.url.includes('events:polling')) {
      now += steps.pollMs;
      return { status: 204, body: null };
    }
    throw new Error(`sem stub para ${input.url}`);
  });
  const transport: IntegrationHttpTransport = { request };
  const secrets: IntegrationSecretResolver = {
    resolve: jest
      .fn()
      .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
  };
  const adapter = new IfoodAdapter(secrets, transport, {
    record: (observation) => observations.push(observation),
  });
  return {
    adapter,
    observations,
    startedAt: now,
    restore: () => spy.mockRestore(),
  };
}

describe('cadencia do polling do iFood: folga e instante real do GET', () => {
  afterEach(() => jest.restoreAllMocks());

  it('o pull devolve o instante do GET DEPOIS do token frio', async () => {
    const { adapter, startedAt } = adapterWithClock({
      tokenMs: 3_000,
      pollMs: 800,
    });
    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });
    // O token levou 3 s: o GET saiu aos +3 s, nao no inicio do pull.
    expect(page.polledAtMs).toBe(startedAt + 3_000);
  });

  it('a amostra do medidor e datada pela SAIDA do pedido, nao pela resposta', async () => {
    const { adapter, observations, startedAt } = adapterWithClock({
      tokenMs: 3_000,
      pollMs: 2_500,
    });
    await adapter.pull(context, { stream: 'orders', cursor: null, limit: 50 });
    const poll = observations.find((entry) =>
      entry.url.includes('events:polling'),
    );
    expect(poll?.atMs).toBe(startedAt + 3_000);
    const token = observations.find((entry) =>
      entry.url.includes('/oauth/token'),
    );
    expect(token?.atMs).toBe(startedAt);
  });

  it('pollInstantOf aceita so instante valido e nao futuro', () => {
    const now = 5_000_000;
    expect(pollInstantOf({ polledAtMs: now - 10 }, now)).toEqual(
      new Date(now - 10),
    );
    expect(pollInstantOf({ polledAtMs: now + 1 }, now)).toBeNull();
    expect(pollInstantOf({ polledAtMs: 'x' }, now)).toBeNull();
    expect(pollInstantOf({ polledAtMs: Number.NaN }, now)).toBeNull();
    expect(pollInstantOf({}, now)).toBeNull();
    expect(pollInstantOf(null, now)).toBeNull();
  });

  it('renewRunLease grava o instante do GET quando recebe `pollAt`, e nada quando nao', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const db = { integrationSyncRun: { updateMany } } as never;
    const pollAt = new Date('2026-11-09T12:00:03.000Z');

    await renewRunLease(db, 'run-1', 'lease', 60_000, { pollAt });
    expect(updateMany.mock.calls[0][0].data.lastPollAt).toEqual(pollAt);

    await renewRunLease(db, 'run-1', 'lease', 60_000);
    expect(updateMany.mock.calls[1][0].data).not.toHaveProperty('lastPollAt');

    await renewRunLease(db, 'run-1', 'lease', 60_000, { markPoll: true });
    expect(updateMany.mock.calls[2][0].data.lastPollAt).toBeInstanceOf(Date);
  });

  it('o agendamento espera o piso MAIS a folga, e a retentativa tambem', () => {
    expect(POLLING_SCHEDULE_MARGIN_MS).toBeGreaterThan(0);
    const lastPoll = new Date('2026-11-09T12:00:00.000Z');
    const now = new Date(lastPoll.getTime() + POLLING_MIN_INTERVAL_MS);
    // Aos 30,0 s exatos ainda NAO pode: o tremor da rede vira 29,9 s no iFood.
    expect(scheduledAvailableAt('orders', lastPoll, now)).toEqual(
      new Date(
        lastPoll.getTime() +
          POLLING_MIN_INTERVAL_MS +
          POLLING_SCHEDULE_MARGIN_MS,
      ),
    );
    expect(POLLING_STREAM_RETRY_FLOOR_MS).toBe(
      POLLING_MIN_INTERVAL_MS + POLLING_SCHEDULE_MARGIN_MS,
    );
  });
});
