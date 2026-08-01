import { EvidenceService } from './evidence.service';

/**
 * Backlog de entregas da Sinapse: uma entrega AGENDADA para o futuro nao e
 * fila parada.
 *
 * O aceite de um pedido de canal agendado cria a `DeliveryOrder` com
 * `placedAt` = hora do aceite (o adiamento da producao protegia so a comanda).
 * Medindo a fila so pelo `placedAt`, tres agendados aceitos de manha viravam
 * "3 entregas pendentes sem entregador, a mais antiga ha 600 min" — e a
 * Sinapse gerava acao sobre um atraso que nao existe. `promisedAt` e o campo
 * que separa "esperando a hora certa" de "parada por descuido".
 */
describe('buildDeliveryEvidence: agendada para o futuro nao entra no backlog', () => {
  type AnyRecord = Record<string, any>;

  function buildService(pendingRows: AnyRecord[]) {
    const findMany = jest.fn(async ({ where }: AnyRecord) =>
      where.status === 'PENDING' ? pendingRows : [],
    );
    const service: AnyRecord = Object.create(EvidenceService.prototype);
    service.prisma = { deliveryOrder: { findMany } };
    return { service, findMany };
  }

  const now = new Date('2026-08-01T20:00:00.000Z');

  it('a consulta EXCLUI as entregas cuja hora prometida ainda nao chegou', async () => {
    const { service, findMany } = buildService([]);

    await service.buildDeliveryEvidence('tenant-1', 'branch-1', now);

    const pendingCall = findMany.mock.calls.find(
      (call) => (call[0] as AnyRecord).where.status === 'PENDING',
    );
    expect((pendingCall?.[0] as AnyRecord).where.OR).toEqual([
      { promisedAt: null },
      { promisedAt: { lte: now } },
    ]);
  });

  it('entrega IMEDIATA (promisedAt null) continua contando normalmente', async () => {
    // Sem esta prova, "excluir agendadas" poderia virar "excluir tudo": o caso
    // comum e `promisedAt` null, e ele NAO pode sumir do backlog.
    const placedAt = new Date(now.getTime() - 40 * 60_000);
    const { service } = buildService([
      { placedAt, promisedAt: null },
      { placedAt, promisedAt: null },
      { placedAt, promisedAt: null },
    ]);

    const evidence = await service.buildDeliveryEvidence(
      'tenant-1',
      'branch-1',
      now,
    );

    expect(evidence).toEqual([
      expect.objectContaining({
        ref: 'delivery:backlog',
        kind: 'delivery_backlog',
        summary: expect.stringContaining('3 entregas pendentes'),
      }),
    ]);
  });
});
