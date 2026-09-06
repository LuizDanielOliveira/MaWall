import { RedisConnectionFactory } from '../config/redis-connection';
import { IfoodOrderReadLedger } from './ifood-order-read-ledger';

jest.mock('../config/redis-connection', () => ({
  RedisConnectionFactory: jest.fn(),
}));

/**
 * O SOCKET QUE SOBREVIVIA AO SHUTDOWN (PR #202, 03/09/2026). Com REDIS_URL
 * exportado a suite unitaria passava e o Jest nunca encerrava: `quit()` num
 * cliente `lazyConnect` que nunca abriu e o que ABRE o socket, a rejeicao
 * (fila offline desligada) era engolida e o socket ficava ESTABLISHED. O
 * mesmo caminho roda no SIGTERM da API. Aqui o cliente e falso: o que se
 * prova e a regra de fechamento, nao o ioredis.
 */
function fakeRedis(status: string, quitOutcome: 'rejects' | 'resolves') {
  return {
    status,
    on: jest.fn(),
    quit:
      quitOutcome === 'rejects'
        ? jest
            .fn()
            .mockRejectedValue(
              new Error(
                "Stream isn't writeable and enableOfflineQueue options is false",
              ),
            )
        : jest.fn().mockResolvedValue('OK'),
    disconnect: jest.fn(),
  };
}

function ledgerWith(redis: ReturnType<typeof fakeRedis>) {
  (RedisConnectionFactory as unknown as jest.Mock).mockImplementation(() => ({
    createClient: () => redis,
  }));
  return new IfoodOrderReadLedger({ get: jest.fn() } as never);
}

describe('IfoodOrderReadLedger.close', () => {
  it('derruba o socket quando o QUIT nao pode ser entregue (cliente que nunca abriu)', async () => {
    const redis = fakeRedis('wait', 'rejects');
    await ledgerWith(redis).close();
    expect(redis.quit).toHaveBeenCalledTimes(1);
    expect(redis.disconnect).toHaveBeenCalledTimes(1);
  });

  it('encerra de forma limpa quando o QUIT e aceito, sem disconnect a mais', async () => {
    const redis = fakeRedis('ready', 'resolves');
    await ledgerWith(redis).close();
    expect(redis.quit).toHaveBeenCalledTimes(1);
    expect(redis.disconnect).not.toHaveBeenCalled();
  });

  it('nao toca num cliente ja terminado nem num livro-caixa sem Redis', async () => {
    const ended = fakeRedis('end', 'rejects');
    await ledgerWith(ended).close();
    expect(ended.quit).not.toHaveBeenCalled();
    expect(ended.disconnect).not.toHaveBeenCalled();

    const local = new IfoodOrderReadLedger();
    await expect(local.close()).resolves.toBeUndefined();
    expect(local.sharedMirror).toEqual({ configured: false, error: null });
  });
});
