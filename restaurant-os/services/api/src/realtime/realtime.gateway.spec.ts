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
    permissions: [
      'table.view',
      'order.view',
      'bill.view',
      'kitchen.queue.view',
      'bar.queue.view',
    ],
  };

  function createGateway(user: AuthUser = authUser) {
    const realtimeService = new RealtimeService();
    const jwtService = {
      verifyAsync: jest.fn().mockResolvedValue({ sub: user.id }),
    };
    const configService = {
      getOrThrow: jest.fn().mockReturnValue('test-secret'),
      get: jest.fn().mockReturnValue(undefined),
    };
    const usersService = {
      findAuthUserById: jest.fn().mockResolvedValue(user),
    };
    const prisma = {
      restaurantTable: {
        count: jest.fn().mockResolvedValue(1),
      },
      tableSession: {
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const gateway = new RealtimeGateway(
      realtimeService,
      jwtService as never,
      configService as never,
      usersService as never,
      prisma as never,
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
      prisma,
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
      { ok: true },
    );
    expect(client.emit).not.toHaveBeenCalledWith(
      'realtime.connected',
      expect.objectContaining({
        user: expect.anything(),
        rooms: expect.anything(),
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

  it('requires table.view and validates the table before joining a table room', async () => {
    const { gateway, prisma } = createGateway();
    const client = createClient();
    client.data = { user: authUser };

    await expect(
      gateway.joinTable(client as never, { tableId: 'table-1' }),
    ).resolves.toEqual({ ok: true });

    expect(prisma.restaurantTable.count).toHaveBeenCalledWith({
      where: {
        id: 'table-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      },
    });
    expect(client.join).toHaveBeenCalledWith(
      'tenant:tenant-1:branch:branch-1:table:table-1',
    );
  });

  it('rejects table room joins without table.view', async () => {
    const user = { ...authUser, permissions: ['order.view'] };
    const { gateway, prisma } = createGateway(user);
    const client = createClient();
    client.data = { user };

    await expect(
      gateway.joinTable(client as never, { tableId: 'table-1' }),
    ).resolves.toEqual({
      ok: false,
      message: 'Sem permissao para acompanhar a mesa',
    });

    expect(prisma.restaurantTable.count).not.toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
  });

  it('rejects table room joins for tables outside the user scope', async () => {
    const { gateway, prisma } = createGateway();
    prisma.restaurantTable.count.mockResolvedValueOnce(0);
    const client = createClient();
    client.data = { user: authUser };

    await expect(
      gateway.joinTable(client as never, { tableId: 'other-table' }),
    ).resolves.toEqual({
      ok: false,
      message: 'Mesa nao encontrada',
    });

    expect(client.join).not.toHaveBeenCalled();
  });

  it('joins only permission-scoped session rooms', async () => {
    const { gateway, prisma } = createGateway();
    const client = createClient();
    client.data = { user: authUser };

    await expect(
      gateway.joinSession(client as never, { tableSessionId: 'session-1' }),
    ).resolves.toEqual({ ok: true });

    expect(prisma.tableSession.count).toHaveBeenCalledWith({
      where: {
        id: 'session-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      },
    });
    expect(client.join).toHaveBeenCalledWith(
      'tenant:tenant-1:branch:branch-1:session:session-1:permission:table.view',
    );
    expect(client.join).toHaveBeenCalledWith(
      'tenant:tenant-1:branch:branch-1:session:session-1:permission:order.view',
    );
    expect(client.join).toHaveBeenCalledWith(
      'tenant:tenant-1:branch:branch-1:session:session-1:permission:bill.view',
    );
    expect(client.join).not.toHaveBeenCalledWith(
      'tenant:tenant-1:branch:branch-1:session:session-1',
    );
  });

  it('rejects session room joins when the session is outside the user scope', async () => {
    const { gateway, prisma } = createGateway();
    prisma.tableSession.count.mockResolvedValueOnce(0);
    const client = createClient();
    client.data = { user: authUser };

    await expect(
      gateway.joinSession(client as never, { tableSessionId: 'other-session' }),
    ).resolves.toEqual({
      ok: false,
      message: 'Sessao nao encontrada',
    });

    expect(client.join).not.toHaveBeenCalled();
  });
});
