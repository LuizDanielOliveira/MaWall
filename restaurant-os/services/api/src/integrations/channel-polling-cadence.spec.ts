import {
  channelPollingSilence,
  channelSyncIntervalSeconds,
  CHANNEL_POLLING_SILENT_CRITICAL_MS,
  CHANNEL_POLLING_SILENT_MIN_MS,
} from './channel-polling-cadence';

const now = new Date('2026-11-04T12:00:00.000Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

describe('channelPollingSilence', () => {
  it('leitura dentro do limite nao e silencio', () => {
    expect(
      channelPollingSilence({
        lastPollAt: ago(CHANNEL_POLLING_SILENT_MIN_MS - 1),
        liveSince: null,
        now,
        intervalSeconds: 30,
      }),
    ).toBeNull();
  });

  it('passou do limite: avisa; passou de 3 minutos: vira urgencia', () => {
    expect(
      channelPollingSilence({
        lastPollAt: ago(CHANNEL_POLLING_SILENT_MIN_MS),
        liveSince: null,
        now,
        intervalSeconds: 30,
      }),
    ).toEqual({ silentMs: CHANNEL_POLLING_SILENT_MIN_MS, critical: false });
    expect(
      channelPollingSilence({
        lastPollAt: ago(CHANNEL_POLLING_SILENT_CRITICAL_MS),
        liveSince: null,
        now,
        intervalSeconds: 30,
      })?.critical,
    ).toBe(true);
  });

  it('o limite acompanha a cadencia: webhook saudavel le a cada 2 min', () => {
    expect(
      channelPollingSilence({
        lastPollAt: ago(3 * 60_000),
        liveSince: null,
        now,
        intervalSeconds: 120,
      }),
    ).toBeNull();
    expect(
      channelPollingSilence({
        lastPollAt: ago(4 * 60_000),
        liveSince: null,
        now,
        intervalSeconds: 120,
      }),
    ).toEqual({ silentMs: 4 * 60_000, critical: false });
  });

  it('autorizacao emitida agora nao acusa a loja que ainda nao teve a primeira leitura', () => {
    expect(
      channelPollingSilence({
        lastPollAt: ago(60 * 60_000),
        liveSince: ago(10_000),
        now,
        intervalSeconds: 30,
      }),
    ).toBeNull();
  });

  it('nunca leu e a leitura era devida: acusa pela data da autorizacao', () => {
    expect(
      channelPollingSilence({
        lastPollAt: null,
        liveSince: ago(2 * 60_000),
        now,
        intervalSeconds: 30,
      }),
    ).toEqual({ silentMs: 2 * 60_000, critical: false });
  });

  it('sem nenhuma data nao ha o que medir', () => {
    expect(
      channelPollingSilence({
        lastPollAt: null,
        liveSince: null,
        now,
        intervalSeconds: 30,
      }),
    ).toBeNull();
  });
});

describe('channelSyncIntervalSeconds', () => {
  it('fica entre 30 s e 5 min, e valor invalido vira 30 s', () => {
    expect(channelSyncIntervalSeconds({})).toBe(30);
    expect(
      channelSyncIntervalSeconds({ CHANNEL_SYNC_INTERVAL_SECONDS: '5' }),
    ).toBe(30);
    expect(
      channelSyncIntervalSeconds({ CHANNEL_SYNC_INTERVAL_SECONDS: '900' }),
    ).toBe(300);
    expect(
      channelSyncIntervalSeconds({ CHANNEL_SYNC_INTERVAL_SECONDS: 'x' }),
    ).toBe(30);
  });
});
