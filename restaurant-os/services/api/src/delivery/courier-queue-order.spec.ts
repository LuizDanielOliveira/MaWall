import {
  persistQueueOrder,
  planQueueOrder,
  type QueueStop,
  type QueueWrite,
} from './courier-queue-order';

/**
 * A FILA EM DOIS TEMPOS (Entregas V3 5.2): o plano e puro, a escrita e um CAS.
 * O despacho planeja sem gravar e so grava na transacao da saida, depois de
 * roteirizar — a trava das linhas ASSIGNED deixa de durar a roteirizacao.
 */
const LOJA = { lat: -23.55, lng: -46.63 };

function parada(
  id: string,
  status: 'ASSIGNED' | 'DISPATCHED',
  latitude: number,
  routeSeq: number | null = null,
): QueueStop {
  return { id, status, latitude, longitude: -46.63, routeSeq };
}

describe('planQueueOrder (puro)', () => {
  it('ordena a fila a partir da LOJA e numera de 1 quando ninguem saiu', () => {
    const plano = planQueueOrder(LOJA, [
      parada('longe', 'ASSIGNED', -23.4),
      parada('perto', 'ASSIGNED', -23.54),
    ]);
    expect(plano.alreadyOut).toEqual([]);
    expect(plano.queue).toEqual(['perto', 'longe']);
    expect(plano.writes.map((w) => [w.id, w.routeSeq])).toEqual([
      ['perto', 1],
      ['longe', 2],
    ]);
    for (const write of plano.writes) {
      expect(write.plannedLegMeters).toBeGreaterThan(0);
      expect(write.plannedEtaMinutes).toBeGreaterThan(0);
      // Planejamento nunca carrega a distancia cobrada nem a ETA medida.
      expect(write).not.toHaveProperty('distanceMeters');
      expect(write).not.toHaveProperty('etaMinutes');
    }
  });

  it('quem ja saiu nao e reordenado nem reescrito; a fila numera depois do MAIOR routeSeq', () => {
    const plano = planQueueOrder(LOJA, [
      parada('fila', 'ASSIGNED', -23.54),
      parada('rua-3', 'DISPATCHED', -23.4, 3),
      parada('rua-1', 'DISPATCHED', -23.3, 1),
    ]);
    expect(plano.alreadyOut).toEqual(['rua-1', 'rua-3']);
    expect(plano.order).toEqual(['rua-1', 'rua-3', 'fila']);
    // Vao deixado pelo despacho parcial: a fila nasce em 4, nao em 3.
    expect(plano.writes).toEqual([
      expect.objectContaining({ id: 'fila', routeSeq: 4 }),
    ]);
  });

  it('linha legada sem sequencia vale uma posicao', () => {
    const plano = planQueueOrder(LOJA, [
      parada('fila', 'ASSIGNED', -23.54),
      parada('legado-a', 'DISPATCHED', -23.4, null),
      parada('legado-b', 'DISPATCHED', -23.3, null),
    ]);
    expect(plano.writes[0].routeSeq).toBe(3);
  });

  it('sem fila, nenhuma escrita', () => {
    const plano = planQueueOrder(LOJA, [parada('rua', 'DISPATCHED', -23.4, 1)]);
    expect(plano.writes).toEqual([]);
    expect(plano.order).toEqual(['rua']);
  });

  it('e deterministico: as mesmas paradas dao o mesmo plano', () => {
    const paradas = [
      parada('a', 'ASSIGNED', -23.52),
      parada('b', 'ASSIGNED', -23.51),
      parada('c', 'ASSIGNED', -23.5),
    ];
    expect(planQueueOrder(LOJA, paradas)).toEqual(
      planQueueOrder(LOJA, [...paradas].reverse()),
    );
  });
});

describe('persistQueueOrder (CAS)', () => {
  it('escreve com tenant, filial, entregador e ASSIGNED no WHERE e sobe a versao; devolve so as reescritas', async () => {
    const chamadas: Array<{
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }> = [];
    const tx = {
      deliveryOrder: {
        updateMany: jest.fn(
          (args: {
            where: Record<string, unknown>;
            data: Record<string, unknown>;
          }) => {
            chamadas.push(args);
            // A segunda linha saiu da fila entre o plano e a escrita.
            return Promise.resolve({ count: args.where.id === 'b' ? 0 : 1 });
          },
        ),
      },
    };
    const writes: QueueWrite[] = [
      { id: 'a', routeSeq: 1, plannedLegMeters: 100, plannedEtaMinutes: 4 },
      { id: 'b', routeSeq: 2, plannedLegMeters: 200, plannedEtaMinutes: 8 },
    ];
    const reescritas = await persistQueueOrder(
      tx as never,
      { tenantId: 't', branchId: 'f', courierId: 'c' },
      writes,
    );
    expect(reescritas).toEqual(['a']);
    expect(chamadas[0]).toEqual({
      where: {
        id: 'a',
        tenantId: 't',
        branchId: 'f',
        courierId: 'c',
        status: 'ASSIGNED',
      },
      data: {
        routeSeq: 1,
        plannedLegMeters: 100,
        plannedEtaMinutes: 4,
        version: { increment: 1 },
      },
    });
  });
});
