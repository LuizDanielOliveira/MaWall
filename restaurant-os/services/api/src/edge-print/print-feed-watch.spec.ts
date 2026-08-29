import { BadRequestException } from '@nestjs/common';
import {
  PRINT_FEED_ARRIVAL_WINDOW_MS,
  PRINT_FEED_HEARTBEAT_INTERVAL_MS,
  PRINT_FEED_WATCH_TTL_MS,
  isValidPrintFeedDeviceId,
  parseWatcherBeat,
  printFeedArrivalFloor,
  printFeedLastBeatKey,
  printFeedWatchBeatsKey,
  serializeWatcherBeat,
  summarizePrintFeedWatch,
} from './print-feed-watch';
import { PrintFeedWatchController } from './print-feed-watch.controller';
import { PrintFeedWatchService } from './print-feed-watch.service';

const NOW = Date.parse('2026-08-29T20:00:00.000Z');

/**
 * O VIGIA DO FEED DE IMPRESSAO.
 *
 * O que se prova aqui: o sinal so afirma o que consegue saber. Batimento velho
 * nao conta como vigia, ambiente sem espelho declara que o retrato e local, e
 * a leitura que falhou nunca se disfarca de "ninguem imprimindo" — os dois
 * diagnosticos levam a acoes opostas de quem opera.
 */
describe('vigia do feed de impressao (logica pura)', () => {
  it('batimento fora do TTL nao conta como vigia', () => {
    const status = summarizePrintFeedWatch(
      {
        watchers: [
          {
            deviceId: 'caixa-1',
            atMs: NOW - PRINT_FEED_WATCH_TTL_MS - 1,
            watchingSinceMs: null,
          },
        ],
        lastBeatAtMs: NOW - PRINT_FEED_WATCH_TTL_MS - 1,
      },
      NOW,
    );

    expect(status.attended).toBe(false);
    expect(status.watchers).toEqual([]);
    // O rastro do ultimo batimento SOBREVIVE ao vigia: e ele que responde
    // "desde quando ninguem imprime".
    expect(status.unattendedSinceMs).toBe(NOW - PRINT_FEED_WATCH_TTL_MS - 1);
  });

  it('publica o intervalo esperado e ordena os vigias do mais recente', () => {
    const status = summarizePrintFeedWatch(
      {
        watchers: [
          { deviceId: 'antigo', atMs: NOW - 60_000, watchingSinceMs: null },
          {
            deviceId: 'novo',
            atMs: NOW - 5_000,
            watchingSinceMs: NOW - 3_600_000,
          },
        ],
        lastBeatAtMs: null,
      },
      NOW,
    );

    expect(status.attended).toBe(true);
    expect(status.watchers.map((watcher) => watcher.deviceId)).toEqual([
      'novo',
      'antigo',
    ]);
    expect(status.unattendedSinceMs).toBeNull();
    expect(status.heartbeatIntervalMs).toBe(PRINT_FEED_HEARTBEAT_INTERVAL_MS);
    // O ultimo batimento conhecido nunca fica atras de um vigia vivo.
    expect(status.lastBeatAtMs).toBe(NOW - 5_000);
  });

  it('a janela de chegada comeca no ultimo batimento, limitada ao horizonte', () => {
    const recente = summarizePrintFeedWatch(
      { watchers: [], lastBeatAtMs: NOW - 4 * 60_000 },
      NOW,
    );
    expect(printFeedArrivalFloor(recente, NOW)).toBe(NOW - 4 * 60_000);

    // Feed abandonado ontem nao autoriza varrer o acervo do dia: a janela
    // fecha no horizonte, e o alerta continua falando de pedido chegando AGORA.
    const antigo = summarizePrintFeedWatch(
      { watchers: [], lastBeatAtMs: NOW - 24 * 60 * 60_000 },
      NOW,
    );
    expect(printFeedArrivalFloor(antigo, NOW)).toBe(
      NOW - PRINT_FEED_ARRIVAL_WINDOW_MS,
    );

    const nunca = summarizePrintFeedWatch(
      { watchers: [], lastBeatAtMs: null },
      NOW,
    );
    expect(printFeedArrivalFloor(nunca, NOW)).toBe(
      NOW - PRINT_FEED_ARRIVAL_WINDOW_MS,
    );
  });

  it('a identidade do aparelho e fechada: nada que quebre a chave entra', () => {
    expect(isValidPrintFeedDeviceId('caixa-frente-01')).toBe(true);
    expect(isValidPrintFeedDeviceId('curto')).toBe(false);
    expect(isValidPrintFeedDeviceId('tem:dois:pontos')).toBe(false);
    expect(isValidPrintFeedDeviceId('a'.repeat(65))).toBe(false);
    expect(isValidPrintFeedDeviceId(42)).toBe(false);
  });

  it('uma chave por filial, e filial vizinha nunca cai na mesma', () => {
    expect(printFeedWatchBeatsKey('t1', 'b1')).toBe(
      'restaurant-os:print-feed-watch:t1:b1:beats',
    );
    expect(printFeedLastBeatKey('t1', 'b1')).toBe(
      'restaurant-os:print-feed-watch:t1:b1:last',
    );
    // Chave conhecida (e nao `SCAN MATCH`) e o que mantem a leitura barata num
    // keyspace compartilhado com o BullMQ.
    expect(printFeedWatchBeatsKey('t1', 'b2')).not.toBe(
      printFeedWatchBeatsKey('t1', 'b1'),
    );
    expect(printFeedWatchBeatsKey('t2', 'b1')).not.toBe(
      printFeedWatchBeatsKey('t1', 'b1'),
    );
  });

  it('corpo corrompido no registro vira ausencia, nao excecao', () => {
    expect(parseWatcherBeat('caixa-1', null)).toBeNull();
    expect(parseWatcherBeat('caixa-1', 'nao e json')).toBeNull();
    expect(parseWatcherBeat('caixa-1', '{"atMs":"ontem"}')).toBeNull();
    expect(
      parseWatcherBeat(
        'caixa-1',
        serializeWatcherBeat({
          deviceId: 'ignorado',
          atMs: NOW,
          watchingSinceMs: null,
        }),
      ),
    ).toEqual({ deviceId: 'caixa-1', atMs: NOW, watchingSinceMs: null });
  });
});

describe('registro de vigia (servico)', () => {
  it('sem Redis o retrato vale so para este processo e diz isso', async () => {
    const service = new PrintFeedWatchService();

    const afterBeat = await service.beat({
      tenantId: 't1',
      branchId: 'b1',
      deviceId: 'caixa-1',
      nowMs: NOW,
    });

    expect(afterBeat.attended).toBe(true);
    // `configured: false` e a diferenca entre "ninguem imprime nesta filial" e
    // "este processo nao tem como saber da filial inteira".
    expect(afterBeat.configured).toBe(false);
    expect(afterBeat.error).toBeNull();

    const later = await service.status(
      't1',
      'b1',
      NOW + PRINT_FEED_WATCH_TTL_MS + 1,
    );
    expect(later.attended).toBe(false);
    expect(later.unattendedSinceMs).toBe(NOW);
  });

  /**
   * O caminho que IMPORTA em producao: quem recebe o batimento e a API, quem
   * pergunta "tem alguem imprimindo?" e o worker do motor de alertas. Sao
   * processos diferentes, entao o registro precisa atravessar o Redis — um Map
   * em memoria responderia "ninguem" com a loja imprimindo o dia inteiro.
   */
  function withFakeRedis(service: PrintFeedWatchService) {
    const hashes = new Map<string, Map<string, string>>();
    const strings = new Map<string, string>();
    const redis = {
      status: 'ready',
      on: () => undefined,
      hset: (key: string, field: string, value: string) => {
        const hash = hashes.get(key) ?? new Map<string, string>();
        hash.set(field, value);
        hashes.set(key, hash);
        return Promise.resolve(1);
      },
      hgetall: (key: string) =>
        Promise.resolve(Object.fromEntries(hashes.get(key) ?? new Map())),
      hdel: (key: string, ...fields: string[]) => {
        const hash = hashes.get(key);
        for (const field of fields) hash?.delete(field);
        return Promise.resolve(fields.length);
      },
      pexpire: () => Promise.resolve(1),
      set: (key: string, value: string) => {
        strings.set(key, value);
        return Promise.resolve('OK');
      },
      get: (key: string) => Promise.resolve(strings.get(key) ?? null),
      scan: () => Promise.reject(new Error('SCAN e proibido nesta leitura')),
    };
    (service as unknown as { redis: unknown }).redis = redis;
    return { hashes, strings, redis };
  }

  it('atravessa processos pelo Redis, sem varrer o keyspace', async () => {
    const escritor = new PrintFeedWatchService();
    const leitor = new PrintFeedWatchService();
    const shared = withFakeRedis(escritor);
    (leitor as unknown as { redis: unknown }).redis = shared.redis;

    await escritor.beat({
      tenantId: 't1',
      branchId: 'b1',
      deviceId: 'caixa-1',
      nowMs: NOW,
    });

    // O leitor NAO viu o batimento na propria memoria: ele o encontra no
    // registro compartilhado, que e a unica prova que o worker consegue ler.
    const status = await leitor.status('t1', 'b1', NOW + 10_000);
    expect(status.configured).toBe(true);
    expect(status.error).toBeNull();
    expect(status.attended).toBe(true);
    expect(status.watchers.map((watcher) => watcher.deviceId)).toEqual([
      'caixa-1',
    ]);
    expect(status.lastBeatAtMs).toBe(NOW);
  });

  it('poda o aparelho que parou de bater, sem derrubar quem esta batendo', async () => {
    const service = new PrintFeedWatchService();
    const { hashes } = withFakeRedis(service);

    await service.beat({
      tenantId: 't1',
      branchId: 'b1',
      deviceId: 'caixa-antigo',
      nowMs: NOW,
    });
    await service.beat({
      tenantId: 't1',
      branchId: 'b1',
      deviceId: 'caixa-novo',
      nowMs: NOW + PRINT_FEED_WATCH_TTL_MS + 1_000,
    });

    const beats = hashes.get(printFeedWatchBeatsKey('t1', 'b1'))!;
    expect([...beats.keys()]).toEqual(['caixa-novo']);
  });

  it('leitura que falha diz que falhou, e nao que ninguem imprime', async () => {
    const service = new PrintFeedWatchService();
    withFakeRedis(service);
    (
      service as unknown as { redis: { hgetall: () => Promise<never> } }
    ).redis.hgetall = () => Promise.reject(new Error('redis fora'));

    const status = await service.status('t1', 'b1', NOW);

    expect(status.attended).toBe(false);
    expect(status.configured).toBe(true);
    // O motor de alertas usa exatamente este campo para NAO acender: alarme
    // falso de impressao parada ensina o operador a ignorar o proximo.
    expect(status.error).toBeTruthy();
  });

  it('nao vaza vigia de uma filial para a outra', async () => {
    const service = new PrintFeedWatchService();
    await service.beat({
      tenantId: 't1',
      branchId: 'b1',
      deviceId: 'caixa-1',
      nowMs: NOW,
    });

    expect((await service.status('t1', 'b2', NOW)).attended).toBe(false);
    expect((await service.status('t2', 'b1', NOW)).attended).toBe(false);
  });
});

describe('rota do batimento', () => {
  function controller(watch: Partial<PrintFeedWatchService>) {
    return new PrintFeedWatchController(watch as PrintFeedWatchService);
  }

  it('leva tenant e filial do token, nunca do corpo', async () => {
    const beat = jest.fn().mockResolvedValue({ attended: true });
    const status = jest.fn().mockResolvedValue({ attended: true });

    await controller({ beat, status }).heartbeat(
      { tenantId: 't1', branchId: 'b1', sub: 'u1' } as never,
      { deviceId: 'caixa-frente-01', watchingSinceMs: 123 },
    );

    expect(beat).toHaveBeenCalledWith({
      tenantId: 't1',
      branchId: 'b1',
      deviceId: 'caixa-frente-01',
      watchingSinceMs: 123,
    });
  });

  it('recusa usuario sem filial ativa em vez de gravar num escopo vazio', async () => {
    const beat = jest.fn();

    await expect(
      controller({ beat }).heartbeat(
        { tenantId: 't1', branchId: null, sub: 'u1' } as never,
        { deviceId: 'caixa-frente-01' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(beat).not.toHaveBeenCalled();
  });
});
