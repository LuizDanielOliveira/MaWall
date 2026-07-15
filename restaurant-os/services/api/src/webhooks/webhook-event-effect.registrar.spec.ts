import { stableEventId } from './webhook-event-effect.registrar';

describe('webhook event effect', () => {
  it('usa a identidade lógica estável do Event Store', () => {
    expect(
      stableEventId({
        id: 'delivery-1',
        metadata: { eventStoreEntryId: 'event-1' },
      }),
    ).toBe('event-1');
  });

  it('mantém compatibilidade explícita para linhas legadas', () => {
    expect(stableEventId({ id: 'delivery-legacy', metadata: null })).toBe(
      'delivery-legacy',
    );
  });
});
