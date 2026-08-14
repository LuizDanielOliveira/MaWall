import {
  realtimePermissionsForEvent,
  RedisRealtimeEffectPublisher,
} from './redis-realtime-effect.publisher';

describe('realtime publisher readiness', () => {
  type PublisherInternals = {
    client: { status: string } | null;
    connected: boolean;
  };

  function publisher(): {
    instance: RedisRealtimeEffectPublisher;
    internals: PublisherInternals;
  } {
    const instance = new RedisRealtimeEffectPublisher(
      { get: jest.fn().mockReturnValue(undefined) } as never,
      {} as never,
    );
    return {
      instance,
      internals: instance as unknown as PublisherInternals,
    };
  }

  it('whenReady resolve imediatamente com o client pronto', async () => {
    const { instance, internals } = publisher();
    internals.client = { status: 'ready' };
    internals.connected = true;

    await expect(instance.whenReady(50)).resolves.toBeUndefined();
  });

  it('whenReady falha imediatamente sem client (desabilitado/destruido)', async () => {
    const { instance } = publisher();

    await expect(instance.whenReady(5_000)).rejects.toThrow(
      'Realtime Redis effect publisher is not ready.',
    );
  });

  it('whenReady espera o ready-check tardio do ioredis dentro do prazo', async () => {
    const { instance, internals } = publisher();
    internals.client = { status: 'connecting' };
    internals.connected = false;
    setTimeout(() => {
      internals.client = { status: 'ready' };
      internals.connected = true;
    }, 80);

    await expect(instance.whenReady(2_000)).resolves.toBeUndefined();
  });

  it('whenReady falha fail-closed quando o prazo expira', async () => {
    const { instance, internals } = publisher();
    internals.client = { status: 'connecting' };
    internals.connected = false;

    await expect(instance.whenReady(120)).rejects.toThrow(
      'Realtime Redis effect publisher is not ready.',
    );
  });
});

describe('realtime integration event routing', () => {
  it.each([
    ['order.created', ['order.view']],
    ['payment.confirmed', ['bill.view', 'cash_register.view']],
    ['stock.adjusted', ['inventory.view']],
    ['operational_alert.created', ['alert.view']],
    ['table.updated', ['table.view']],
  ])('roteia %s para permissoes minimas', (event, expected) => {
    expect(realtimePermissionsForEvent(event)).toEqual(expected);
  });

  it('usa a sala da filial para eventos sem mapeamento', () => {
    expect(realtimePermissionsForEvent('custom.changed')).toEqual([]);
  });
});
