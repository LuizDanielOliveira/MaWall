import { DeliveryService } from './delivery.service';

/**
 * DL-02 — TODA ESCRITA DO DELIVERY USA `$transaction` NA FORMA DE CALLBACK.
 *
 * Em 17/08/2026 nenhuma entrega podia ser atribuída em produção: cada POST
 * `/delivery/:id/assign` devolvia 500 e a entrega voltava para "pendentes".
 *
 * A causa não estava no `assign`, e sim em `optimizeCourierRoute`, que roda
 * logo depois dele e usava a forma de LOTE — `$transaction([...])`. Toda
 * mutação HTTP corre dentro de uma transação AMBIENTE aberta pela camada de
 * idempotência; o proxy do `PrismaService` intercepta `$transaction` nesse
 * contexto e, se o argumento não for função, lança
 * `IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK`. O erro derrubava a
 * transação ambiente inteira, desfazendo até o `updateMany` que já havia
 * marcado a entrega como ASSIGNED.
 *
 * POR QUE NENHUM TESTE PEGOU. Os unitários chamam o serviço direto, sem o
 * interceptor — logo, sem ambiente — e o dublê de `$transaction` nas suítes
 * existentes é `jest.fn((run) => run(tx))`, que aceita qualquer coisa sem
 * reclamar. O dublê era mais permissivo que a produção, e a diferença entre os
 * dois era exatamente o defeito.
 *
 * Este teste dubla o CONTRATO REAL: recusa argumento que não seja função,
 * como o proxy faz.
 */

type AnyRecord = Record<string, any>;

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const COURIER = 'courier-1';

/** Dublê fiel ao proxy do `PrismaService` sob transação ambiente. */
function prismaComAmbiente(paradas: AnyRecord[]) {
  const updates: AnyRecord[] = [];
  const tx: AnyRecord = {
    deliveryOrder: {
      // A escrita da fila e um CAS escopado (Entregas V3, 5.1).
      updateMany: jest.fn((args: AnyRecord) => {
        updates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const prisma: AnyRecord = {
    branch: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ latitude: -23.5, longitude: -47.4 }),
    },
    deliveryOrder: { findMany: jest.fn().mockResolvedValue(paradas) },
    $transaction: jest.fn((operacao: unknown) => {
      if (typeof operacao !== 'function') {
        throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
      }
      return (operacao as (client: AnyRecord) => Promise<unknown>)(tx);
    }),
  };
  return { prisma, updates };
}

function servico(prisma: AnyRecord) {
  return new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { createWithin: jest.fn() } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
}

describe('delivery — escrita compatível com transação ambiente', () => {
  it('otimiza a rota sem quebrar dentro de uma transação ambiente', async () => {
    const { prisma, updates } = prismaComAmbiente([
      { id: 'd1', latitude: -23.51, longitude: -47.41 },
      { id: 'd2', latitude: -23.52, longitude: -47.42 },
    ]);

    await expect(
      servico(prisma).optimizeCourierRoute(TENANT, BRANCH, COURIER),
    ).resolves.toBeDefined();

    // Uma escrita por parada, e a ordem da rota gravada em `routeSeq`.
    expect(updates).toHaveLength(2);
    const sequencias = updates.map(
      (escrita) => (escrita.data as { routeSeq: number }).routeSeq,
    );
    expect([...sequencias].sort()).toEqual([1, 2]);
  });

  it('passa uma FUNÇÃO para $transaction, nunca um lote', async () => {
    const { prisma } = prismaComAmbiente([
      { id: 'd1', latitude: -23.51, longitude: -47.41 },
    ]);

    await servico(prisma).optimizeCourierRoute(TENANT, BRANCH, COURIER);

    // A asserção é sobre a FORMA da chamada: é ela que a produção recusa.
    const transacao = prisma.$transaction as jest.Mock<unknown, [unknown]>;
    for (const [argumento] of transacao.mock.calls) {
      expect(typeof argumento).toBe('function');
    }
  });

  it('sem paradas, não abre transação nenhuma', async () => {
    const { prisma } = prismaComAmbiente([]);

    const rota = await servico(prisma).optimizeCourierRoute(
      TENANT,
      BRANCH,
      COURIER,
    );

    expect(rota.order).toEqual([]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
