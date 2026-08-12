import {
  DatabaseStartupUnavailableError,
  PrismaService,
  waitForDatabaseReadiness,
} from './prisma.service';
import { TenantContextService } from './tenant-context.service';

describe('waitForDatabaseReadiness', () => {
  it('repete com backoff limitado ate a consulta funcionar', async () => {
    const probe = jest
      .fn<Promise<void>, []>()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValue(undefined);
    const sleep = jest
      .fn<Promise<void>, [number]>()
      .mockResolvedValue(undefined);

    await waitForDatabaseReadiness(probe, {
      maxAttempts: 5,
      initialDelayMs: 100,
      maxDelayMs: 150,
      sleep,
    });

    expect(probe).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[100], [150]]);
  });

  it('encerra apos o limite com erro sanitizado e sem encadear o erro Prisma', async () => {
    const leakedDatabaseUrl =
      'postgresql://admin@database.internal:5432/restaurant_os';
    const prismaFailure = new Error(
      `Invalid prisma query against ${leakedDatabaseUrl}`,
    );
    prismaFailure.stack = `PrismaClientKnownRequestError: ${leakedDatabaseUrl}\n at PrismaClient.query`;
    const probe = jest.fn<Promise<void>, []>().mockRejectedValue(prismaFailure);
    const sleep = jest
      .fn<Promise<void>, [number]>()
      .mockResolvedValue(undefined);

    let received: unknown;
    try {
      await waitForDatabaseReadiness(probe, {
        maxAttempts: 3,
        initialDelayMs: 10,
        maxDelayMs: 20,
        sleep,
      });
    } catch (error) {
      received = error;
    }

    expect(received).toBeInstanceOf(DatabaseStartupUnavailableError);
    expect(received).toMatchObject({
      name: 'DatabaseStartupUnavailableError',
      message: 'PostgreSQL indisponivel apos 3 tentativas de inicializacao.',
    });
    expect(String(received)).not.toContain(leakedDatabaseUrl);
    expect((received as Error).stack).not.toContain('PrismaClient');
    expect((received as Error & { cause?: unknown }).cause).toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[10], [20]]);
  });
});

describe('PrismaService bootstrap', () => {
  it('so conclui a inicializacao depois de executar SELECT 1', async () => {
    const connect = jest.fn<Promise<void>, []>().mockResolvedValue(undefined);
    const query = jest
      .fn<Promise<Array<{ '?column?': number }>>, [TemplateStringsArray]>()
      .mockResolvedValue([{ '?column?': 1 }]);
    const prisma = {
      $connect: connect,
      $queryRaw: query,
      tenantContext: new TenantContextService(),
    } as unknown as PrismaService;

    await PrismaService.prototype.onModuleInit.call(prisma);

    expect(connect).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toEqual(['SELECT 1']);
  });
});
