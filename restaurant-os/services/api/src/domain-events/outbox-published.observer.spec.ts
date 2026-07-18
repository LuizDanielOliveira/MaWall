import { OutboxPublishedObserver } from './outbox-published.observer';

const event = {
  tenantId: 'tenant-1',
  branchId: null,
  aggregateType: 'Order',
  eventType: 'order.created',
};

describe('OutboxPublishedObserver', () => {
  it('entrega o lote a todos os listeners', () => {
    const observer = new OutboxPublishedObserver();
    const first = jest.fn();
    const second = jest.fn();
    observer.subscribe(first);
    observer.subscribe(second);

    observer.notify([event]);

    expect(first).toHaveBeenCalledWith([event]);
    expect(second).toHaveBeenCalledWith([event]);
  });

  it('isola erro de listener: os demais continuam recebendo', () => {
    const observer = new OutboxPublishedObserver();
    const explosive = jest.fn(() => {
      throw new Error('listener quebrado');
    });
    const healthy = jest.fn();
    observer.subscribe(explosive);
    observer.subscribe(healthy);

    expect(() => observer.notify([event])).not.toThrow();
    expect(healthy).toHaveBeenCalledTimes(1);
  });

  it('unsubscribe remove o listener', () => {
    const observer = new OutboxPublishedObserver();
    const listener = jest.fn();
    const unsubscribe = observer.subscribe(listener);

    unsubscribe();
    observer.notify([event]);

    expect(listener).not.toHaveBeenCalled();
  });

  it('lote vazio nao notifica ninguem', () => {
    const observer = new OutboxPublishedObserver();
    const listener = jest.fn();
    observer.subscribe(listener);

    observer.notify([]);

    expect(listener).not.toHaveBeenCalled();
  });
});
