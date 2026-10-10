import { CashMovementType } from '@prisma/client';
import { DELIVERY_CUSTODY_REASON, recordCustodyInWithin } from './cash-custody';

/*
 * A CUSTODIA NA GAVETA — dinheiro que entra e NAO e receita.
 *
 * Ate a auditoria de testes (item 12, 10/10/2026) nenhum teste chamava
 * `recordCustodyInWithin`: o mutante que aceitava valor zero (C2) sobrevivia a
 * toda a suite. Zero aqui e defeito de quem chamou — um movimento de custodia
 * sem dinheiro poe na trilha do financeiro uma ocorrencia que nao existe.
 */
describe('recordCustodyInWithin', () => {
  const input = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    cashRegisterId: 'register-1',
    amountCents: 7_000,
    incidentId: 'incident-1',
    deliveryId: 'delivery-1',
    collectionReceiptId: 'receipt-1',
    createdBy: 'user-1',
  };

  function fixture() {
    const tx = {
      cashMovement: {
        create: jest.fn().mockResolvedValue({ id: 'movement-1' }),
      },
    };
    const domainEvents = {
      appendWithin: jest.fn().mockResolvedValue(undefined),
    };
    return { tx, domainEvents };
  }

  it.each([0, -100, 12.5, Number.NaN])(
    'recusa valor %p sem gravar movimento nem evento',
    async (amountCents) => {
      const { tx, domainEvents } = fixture();

      await expect(
        recordCustodyInWithin(tx as never, domainEvents, {
          ...input,
          amountCents,
        }),
      ).rejects.toThrow('cash_custody_amount_invalid');
      expect(tx.cashMovement.create).not.toHaveBeenCalled();
      expect(domainEvents.appendWithin).not.toHaveBeenCalled();
    },
  );

  it('grava uma entrada de custodia com o motivo codificado, e o evento do mesmo movimento na mesma transacao', async () => {
    const { tx, domainEvents } = fixture();

    await expect(
      recordCustodyInWithin(tx as never, domainEvents, input),
    ).resolves.toEqual({ id: 'movement-1' });

    expect(tx.cashMovement.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        cashRegisterId: 'register-1',
        type: CashMovementType.IN,
        amountCents: 7_000,
        reason: DELIVERY_CUSTODY_REASON,
        note: 'incident-1',
        createdBy: 'user-1',
      },
      select: { id: true },
    });
    expect(domainEvents.appendWithin).toHaveBeenCalledTimes(1);
    const [eventTx, event] = domainEvents.appendWithin.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(eventTx).toBe(tx);
    expect(event).toMatchObject({
      aggregateType: 'CashMovement',
      aggregateId: 'movement-1',
      eventType: 'cash_register.movement_created',
      payload: {
        cashRegisterId: 'register-1',
        movementId: 'movement-1',
        type: CashMovementType.IN,
        amountCents: 7_000,
        reason: DELIVERY_CUSTODY_REASON,
      },
    });
  });
});
