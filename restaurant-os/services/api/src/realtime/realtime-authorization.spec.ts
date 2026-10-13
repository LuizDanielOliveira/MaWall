import type { AuthUser } from '../auth/auth.types';
import { RealtimeGateway } from './realtime.gateway';

describe('Bounded realtime authorization sweep', () => {
  const user: AuthUser = {
    id: 'one',
    tenantId: 'tenant',
    branchId: 'branch',
    email: 'one@example.invalid',
    name: 'One',
    authVersion: 1,
    roles: ['staff'],
    permissions: ['order.view'],
  };
  function harness(count = 30, distinct = 3) {
    const lookup = jest.fn((id: string): Promise<AuthUser | null> =>
      Promise.resolve({
        ...user,
        id,
      }),
    );
    const gateway = new RealtimeGateway(
      {} as never,
      {} as never,
      {} as never,
      { findAuthUserById: lookup } as never,
      {} as never,
      {} as never,
    );
    const access = gateway as unknown as {
      authorizationFingerprint(value: AuthUser): string;
      revalidateConnectedClients(): Promise<void>;
    };
    const sockets = Array.from({ length: count }, (_, index) => {
      const identity = { ...user, id: String(index % distinct) };
      return {
        id: `socket-${index}`,
        data: {
          user: identity,
          tokenExpiresAtMs: Date.now() + 30_000,
          authorizationFingerprint: access.authorizationFingerprint(identity),
        },
        emit: jest.fn(),
        disconnect: jest.fn(),
      };
    });
    gateway.server = {
      sockets: new Map(sockets.map((socket) => [socket.id, socket])),
    } as never;
    return {
      lookup,
      sockets,
      sweep: () => access.revalidateConnectedClients(),
    };
  }
  afterEach(() => jest.useRealTimers());

  it('deduplicates only within a sweep and compares each socket fingerprint', async () => {
    const h = harness();
    h.sockets[0].data.authorizationFingerprint = 'stale';
    await h.sweep();
    expect(h.lookup).toHaveBeenCalledTimes(3);
    expect(h.sockets[0].disconnect).toHaveBeenCalledWith(true);
    expect(h.sockets[3].disconnect).not.toHaveBeenCalled();
    await h.sweep();
    expect(h.lookup).toHaveBeenCalledTimes(6);
  });

  it('fails closed on query error, deleted identity or revoked permissions', async () => {
    const h = harness();
    h.lookup.mockImplementation((id) => {
      if (id === '0') return Promise.reject(new Error('unavailable'));
      return Promise.resolve(
        id === '1' ? null : { ...user, id, permissions: [] },
      );
    });
    await h.sweep();
    expect(
      h.sockets.every((client) => client.disconnect.mock.calls.length === 1),
    ).toBe(true);
  });

  it('caps unresolved queries across timeout and the following sweep', async () => {
    jest.useFakeTimers();
    const h = harness(60, 20);
    const releases: Array<() => void> = [];
    h.lookup.mockImplementation(
      (id) =>
        new Promise((resolve) => releases.push(() => resolve({ ...user, id }))),
    );
    const first = h.sweep();
    await jest.advanceTimersByTimeAsync(1_000);
    await first;
    expect(h.lookup).toHaveBeenCalledTimes(4);
    expect(
      h.sockets.every((client) => client.disconnect.mock.calls.length === 1),
    ).toBe(true);
    await h.sweep();
    expect(h.lookup).toHaveBeenCalledTimes(4);
    releases.forEach((release) => release());
    await jest.advanceTimersByTimeAsync(0);
    h.lookup.mockImplementation((id) => Promise.resolve({ ...user, id }));
    await h.sweep();
    expect(h.lookup).toHaveBeenCalledTimes(24);
  });

  it('does not accept a token which expires while its lookup runs', async () => {
    jest.useFakeTimers();
    const h = harness(1, 1);
    h.sockets[0].data.tokenExpiresAtMs = Date.now() + 100;
    h.lookup.mockImplementation(
      (id) =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ ...user, id }), 200),
        ),
    );
    const sweep = h.sweep();
    await jest.advanceTimersByTimeAsync(200);
    await sweep;
    expect(h.sockets[0].disconnect).toHaveBeenCalledWith(true);
  });
});
