import { buildBrainFlow } from './brain-flow';

describe('buildBrainFlow', () => {
  it('mapeia eventos para sinapses e soma a intensidade', () => {
    const flow = buildBrainFlow([
      { eventType: 'order.sent', count: 3 },
      { eventType: 'order.item.ready', count: 2 },
      { eventType: 'order.item.ready', count: 1 }, // mesma aresta, soma
    ]);
    expect(flow.pulse).toBe(6);
    const ready = flow.edges.find(
      (e) => e.from === 'cozinha' && e.to === 'prontos',
    );
    expect(ready?.intensity).toBe(3);
    // ordenado por intensidade desc
    expect(flow.edges[0].intensity).toBeGreaterThanOrEqual(
      flow.edges[1].intensity,
    );
  });

  it('conta eventos sem sinapse no pulse mas não vira aresta', () => {
    const flow = buildBrainFlow([
      { eventType: 'deadline.breached', count: 5 }, // sem edge
      { eventType: 'order.sent', count: 1 },
    ]);
    expect(flow.pulse).toBe(6);
    expect(flow.edges).toHaveLength(1);
  });

  it('sem eventos → pulse 0, sem arestas', () => {
    const flow = buildBrainFlow([]);
    expect(flow).toEqual({ edges: [], pulse: 0 });
  });
});
