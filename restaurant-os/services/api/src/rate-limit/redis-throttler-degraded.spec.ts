import type { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { MetricsService } from '../observability/metrics.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';

/**
 * A DEGRADACAO SILENCIOSA DO TETO POR IP (AF7, buraco critico).
 *
 * Quando o Redis nao responde, este armazenamento cai para a memoria DO
 * PROCESSO e devolve a resposta normalmente. A decisao esta certa — falhar
 * fechado derrubaria toda rota protegida por causa de um contador —, mas ela
 * era invisivel: com N instancias da API, "5 pedidos por 10 minutos por IP"
 * vira 5xN, e nada no painel dizia que aconteceu. Quem lia a configuracao
 * acreditava num teto que nao estava mais valendo.
 *
 * A cota de cotacao ja resolvia isso do lado dela
 * (`restaurant_os_public_quote_quota_degraded_total`); aqui nao havia nada.
 */
describe('degradacao do throttler por IP vira metrica', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  function build() {
    const metrics = new MetricsService();
    const config = {
      get: jest.fn((key: string) =>
        key === 'REDIS_URL' ? 'redis://127.0.0.1:6379' : undefined,
      ),
    } as unknown as ConfigService;
    const storage = new RedisThrottlerStorage(config, metrics);

    // O cliente real e substituido por um que sempre falha: o teste e sobre o
    // caminho degradado, e uma conexao TCP de verdade tornaria a prova
    // dependente de rede — inclusive do TEMPO da rede, que e como um gate
    // determinista vira sorteio.
    (storage as unknown as { redis: unknown }).redis = {
      status: 'wait',
      connect: () => Promise.reject(new Error('ECONNREFUSED')),
      eval: () => Promise.reject(new Error('ECONNREFUSED')),
      quit: () => Promise.resolve(),
      disconnect: () => undefined,
    };
    return { metrics, storage };
  }

  it('conta cada requisicao servida pela memoria do processo', async () => {
    const { metrics, storage } = build();

    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_rate_limit_degraded_total 0',
    );

    await storage.increment('1.2.3.4', 600_000, 5, 0, 'default');
    await storage.increment('1.2.3.4', 600_000, 5, 0, 'default');

    // Duas, e nao uma: o que dimensiona o estrago e quantas requisicoes
    // passaram por um teto enfraquecido, nao quantas vezes o Redis caiu.
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_rate_limit_degraded_total 2',
    );

    await storage.close();
  });

  it('conta na mesma cadencia em que o teto local conta, sem porta aberta', async () => {
    // Duas afirmacoes que so valem juntas: a degradacao NAO abre a porta (o
    // fallback continua contando) e a metrica anda no mesmo passo. Separadas,
    // a primeira sozinha passaria sem a mudanca — e um teste que passa antes
    // nao prova nada.
    const { metrics, storage } = build();

    const primeira = await storage.increment(
      '9.9.9.9',
      600_000,
      5,
      0,
      'default',
    );
    const segunda = await storage.increment(
      '9.9.9.9',
      600_000,
      5,
      0,
      'default',
    );

    expect(primeira.totalHits).toBe(1);
    expect(segunda.totalHits).toBe(2);
    expect(metrics.renderPrometheus()).toContain(
      `restaurant_os_rate_limit_degraded_total ${segunda.totalHits}`,
    );

    await storage.close();
  });

  it('resume o log a uma linha por queda, sem resumir a metrica', async () => {
    // O caminho degradado e exatamente o caminho de volume alto: uma linha de
    // log por requisicao afogaria a coleta bem na hora em que ela e util.
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const { metrics, storage } = build();

    await storage.increment('7.7.7.7', 600_000, 5, 0, 'default');
    await storage.increment('7.7.7.7', 600_000, 5, 0, 'default');
    await storage.increment('7.7.7.7', 600_000, 5, 0, 'default');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_rate_limit_degraded_total 3',
    );

    await storage.close();
  });

  it('nunca ecoa endpoint ou credencial recebidos no erro do Redis', async () => {
    const sentinel = 'redis://user:DO_NOT_LOG@redis.internal:6379';
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const { storage } = build();
    (
      storage as unknown as {
        redis: {
          status: string;
          connect(): Promise<void>;
          quit(): Promise<void>;
          disconnect(): void;
        };
      }
    ).redis = {
      status: 'wait',
      connect: () => Promise.reject(new Error(`ECONNREFUSED ${sentinel}`)),
      quit: () => Promise.resolve(),
      disconnect: () => undefined,
    };

    await storage.increment('8.8.8.8', 600_000, 5, 0, 'default');

    const serialized = JSON.stringify(warn.mock.calls);
    expect(serialized).toContain('errorFingerprint');
    expect(serialized).not.toContain(sentinel);
    expect(serialized).not.toContain('DO_NOT_LOG');
    await storage.close();
  });
});
