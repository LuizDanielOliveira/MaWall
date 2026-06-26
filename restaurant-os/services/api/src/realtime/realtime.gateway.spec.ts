import type { AuthUser } from '../auth/auth.types';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

describe('RealtimeGateway', () => {
  const authUser: AuthUser = {
    id: 'user-1',
    email: 'admin@demo.com',
    name: 'Administrador',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    roles: ['admin'],
    permissions: ['kitchen.queue.view', 'bar.queue.view'],
  };

  function createGateway() {
    const realtimeService = new RealtimeService();
    const jwtService = {
      verifyAsync: jest.fn().mockResolvedValue({ sub: authUser.id }),
    };
    const configService = {
      getOrThrow: jest.fn().mockReturnValue('test-secret'),
      get: jest.fn().mockReturnValue(undefined),
    };
    const usersService = {
      findAuthUserById: jest.fn().mockResolvedValue(authUser),
    };
    const gateway = new RealtimeGateway(
      realtimeService,
      jwtService as never,
      configService as never,
      usersService as never,
    );
    const namespace = {
      server: {
        engine: {
          clientsCount: 1,
        },
      },
      adapter: {
        rooms: new Map(),
      },
      to: jest.fn(),
    };

    gateway.afterInit(namespace as never);

    return {
      gateway,
      jwtService,
      usersService,
      namespace,
    };
  }

  function createClient(token: string | null = 'valid-token') {
    const namespace = {
      server: {
        engine: {
          clientsCount: 1,
        },
      },
    };

    return {
      id: 'socket-1',
      data: {},
      handshake: {
        auth: token ? { token } : {},
        query: {},
        headers: {},
      },
      conn: {
        transport: {
          name: 'websocket',
        },
      },
      nsp: namespace,
      join: jest.fn().mockResolvedValue(undefined),
      emit: jest.fn(),
      disconnect: jest.fn(),
    };
  }

  it('accepts an authenticated client when the gateway server is a namespace', async () => {
    const { gateway } = createGateway();
    const client = createClient();

    await expect(
      gateway.handleConnection(client as never),
    ).resolves.toBeUndefined();

    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.emit).toHaveBeenCalledWith(
      'realtime.connected',
      expect.objectContaining({
        user: authUser,
      }),
    );
    expect(client.join).toHaveBeenCalledWith('tenant:tenant-1');
    expect(client.join).toHaveBeenCalledWith('user:user-1');
    expect(client.join).toHaveBeenCalledWith('tenant:tenant-1:branch:branch-1');
  });

  it('disconnects a rejected client without throwing during disconnect handling', async () => {
    const { gateway, jwtService } = createGateway();
    const client = createClient('invalid-token');
    jwtService.verifyAsync.mockRejectedValueOnce(
      new Error('invalid signature'),
    );

    await expect(
      gateway.handleConnection(client as never),
    ).resolves.toBeUndefined();
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(() => gateway.handleDisconnect(client as never)).not.toThrow();
  });

  it('logs an authenticated disconnect using the namespace server count', () => {
    const { gateway } = createGateway();
    const client = createClient();
    client.data = { user: authUser };

    expect(() => gateway.handleDisconnect(client as never)).not.toThrow();
  });
});
