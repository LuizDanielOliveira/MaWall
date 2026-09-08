import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { EventEmitter } from 'node:events';
import Redis from 'ioredis';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { UsersService } from '../users/users.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

jest.mock('ioredis', () => ({ __esModule: true, default: jest.fn() }));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Socket.IO, seu Redis adapter e os hooks Nest são reais. Só o transporte Redis
// é controlado: comandos após quit rejeitam como o ioredis do incidente.
class RedisTransport extends EventEmitter {
  status = 'wait';
  duplicate = jest.fn<RedisTransport, []>();
  connect = jest.fn(() => {
    this.status = 'ready';
    return Promise.resolve();
  });
  disconnect = jest.fn(() => {
    this.events.push(`${this.name}:disconnect`);
    this.status = 'end';
  });
  quit = jest.fn(() => {
    this.events.push(`${this.name}:quit`);
    this.status = 'end';
    return Promise.resolve('OK');
  });
  psubscribe = jest.fn(() => this.command('psubscribe'));
  subscribe = jest.fn(() => this.command('subscribe'));
  punsubscribe = jest.fn(() => this.command('punsubscribe'));
  unsubscribe = jest.fn(() => this.command('unsubscribe'));

  constructor(
    private readonly name: string,
    private readonly events: string[],
  ) {
    super();
  }

  private command(name: string) {
    this.events.push(`${this.name}:${name}`);
    return this.status === 'ready'
      ? Promise.resolve(1)
      : Promise.reject(new Error('Connection is closed.'));
  }
}

function fixture(mode = 'true') {
  const events: string[] = [];
  const pub = new RedisTransport('pub', events);
  const sub = new RedisTransport('sub', events);
  pub.duplicate.mockReturnValue(sub);
  jest.mocked(Redis).mockImplementation(() => pub as never);
  const config = {
    get: (key: string, fallback?: string) =>
      key === 'REALTIME_REDIS_ADAPTER_ENABLED'
        ? mode
        : key === 'REDIS_HOST'
          ? '127.0.0.1'
          : key === 'REDIS_PORT'
            ? '6379'
            : fallback,
  };
  const realtime = new RealtimeService();
  const namespace = {
    server: { adapter: jest.fn() },
    sockets: new Map(),
  };
  const gateway = new RealtimeGateway(
    realtime,
    {} as never,
    config as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { events, pub, sub, config, realtime, namespace, gateway };
}

describe('RealtimeGateway shutdown', () => {
  beforeEach(() => jest.clearAllMocks());

  it('preserves the bootstrap failure and lets Nest unsubscribe before Redis quit', async () => {
    const { events, pub, sub, config, realtime } = fixture();
    const bound = deferred();
    jest.spyOn(realtime, 'bindNamespace').mockImplementation(() => {
      bound.resolve();
    });
    const bootstrapFailure = new Error('Kafka broker refused the connection');
    const module = await Test.createTestingModule({
      providers: [
        RealtimeGateway,
        { provide: RealtimeService, useValue: realtime },
        { provide: ConfigService, useValue: config },
        { provide: JwtService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: PrismaService, useValue: {} },
        { provide: TenantContextService, useValue: {} },
        {
          provide: 'failed-bootstrap',
          useValue: {
            async onApplicationBootstrap() {
              await bound.promise;
              throw bootstrapFailure;
            },
          },
        },
      ],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    const gateway = app.get(RealtimeGateway);

    await expect(app.listen(0)).rejects.toBe(bootstrapFailure);
    const closeServer = jest.spyOn(gateway.server.server, 'close');
    await expect(app.close()).resolves.toBeUndefined();
    await expect(app.close()).resolves.toBeUndefined();
    // Flush rejected command promises too; an extra close after quit would
    // create the same unhandled rejection as the user's screenshot.
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(closeServer).toHaveBeenCalledTimes(1);
    expect(sub.punsubscribe).toHaveBeenCalledTimes(2); // / and /realtime
    expect(sub.unsubscribe).toHaveBeenCalledTimes(2);
    expect(events.lastIndexOf('sub:unsubscribe')).toBeLessThan(
      events.indexOf('sub:quit'),
    );
    expect(pub.quit).toHaveBeenCalledTimes(1);
    expect(sub.quit).toHaveBeenCalledTimes(1);
  });

  it.each(['true', 'auto'])(
    'releases both clients after a partial Redis connection failure (%s)',
    async (mode) => {
      const { gateway, pub, sub, namespace } = fixture(mode);
      sub.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));

      const init = gateway.afterInit(namespace as never);
      if (mode === 'true') {
        await expect(init).rejects.toThrow('ECONNREFUSED');
      } else {
        await expect(init).resolves.toBeUndefined();
      }

      expect(pub.disconnect).toHaveBeenCalledTimes(1);
      expect(sub.disconnect).toHaveBeenCalledTimes(1);
      expect(namespace.server.adapter).not.toHaveBeenCalled();
      gateway.onModuleDestroy();
      await gateway.onApplicationShutdown();
      expect(pub.quit).not.toHaveBeenCalled();
      expect(sub.quit).not.toHaveBeenCalled();
    },
  );

  it('does not install an adapter or restart timers when connection finishes during shutdown', async () => {
    const { gateway, pub, sub, namespace, realtime } = fixture();
    const connecting = deferred();
    sub.connect.mockReturnValueOnce(connecting.promise);
    const bind = jest.spyOn(realtime, 'bindNamespace');
    const init = gateway.afterInit(namespace as never);

    gateway.onModuleDestroy();
    await gateway.onApplicationShutdown();
    connecting.resolve();
    await init;

    expect(pub.quit).toHaveBeenCalledTimes(1);
    expect(sub.disconnect).toHaveBeenCalledTimes(1);
    expect(sub.quit).not.toHaveBeenCalled();
    expect(namespace.server.adapter).not.toHaveBeenCalled();
    expect(bind).not.toHaveBeenCalled();
  });

  it('disconnects on failed QUIT once even when shutdown is requested concurrently', async () => {
    const { gateway, pub, sub, namespace } = fixture();
    await gateway.afterInit(namespace as never);
    sub.quit.mockRejectedValueOnce(new Error('Connection is closed.'));

    gateway.onModuleDestroy();
    expect(pub.quit).not.toHaveBeenCalled();
    expect(sub.quit).not.toHaveBeenCalled();
    await Promise.all([
      gateway.onApplicationShutdown(),
      gateway.onApplicationShutdown(),
    ]);

    expect(pub.quit).toHaveBeenCalledTimes(1);
    expect(sub.quit).toHaveBeenCalledTimes(1);
    expect(sub.disconnect).toHaveBeenCalledTimes(1);
  });
});
