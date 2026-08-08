import { OrderItemStatus, Prisma, UnitOfMeasure } from '@prisma/client';
import { StockService } from './stock.service';

/**
 * CONGELAMENTO DE RECEITA, TIMING E CUSTO NO ITEM (P0-05, item 9).
 *
 * O defeito: a baixa lia `item.product.recipe` e
 * `BranchSettings.stockConsumptionTiming` VIVOS. Trocar qualquer um dos dois
 * no meio do turno reescrevia o passado de um item JÁ ENVIADO — a receita nova
 * baixava ingredientes que não foram usados, e o timing novo apontava para um
 * evento que aquele item já tinha atravessado, de modo que ele nunca baixava.
 *
 * Estes specs são o RED que reprovava antes do congelamento: cada um deles
 * falha contra a implementação anterior (`recipeItem.ingredient.*` +
 * `settings.stockConsumptionTiming !== event`) e passa contra a atual.
 *
 * Sem banco de propósito: o duplo de transação é suficiente para provar QUAL
 * receita, QUAL custo e QUAL momento a baixa escolheu. A jornada ponta a ponta
 * (envia → troca cadastro → fecha a conta) está em
 * `order-item-cost-snapshot.integration.spec.ts`.
 */
describe('StockService — congelamento no envio', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };

  function ingredient(id: string, name: string, cost: number) {
    return {
      id,
      name,
      unit: UnitOfMeasure.KG,
      currentStock: new Prisma.Decimal(50),
      minimumStock: new Prisma.Decimal(1),
      averageCostCents: cost,
    };
  }

  function createService(settings: Record<string, unknown>) {
    const settingsService = {
      ensureBranchSettings: jest.fn().mockResolvedValue(settings),
    };
    const service = new StockService(
      { $transaction: jest.fn() } as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      settingsService as never,
    );
    return { service, settingsService };
  }

  /** Duplo de transação: registra o que a baixa escreveu. */
  function createTx(item: Record<string, unknown>) {
    const updates: Array<Record<string, unknown>> = [];
    const movements: Array<Record<string, unknown>> = [];
    return {
      updates,
      movements,
      tx: {
        orderItem: {
          findFirst: jest.fn().mockResolvedValue(item),
          findMany: jest.fn().mockImplementation(() =>
            Promise.resolve([
              {
                id: item.id,
                stockTimingSnapshot: item.stockTimingSnapshot ?? null,
              },
            ]),
          ),
          update: jest.fn().mockImplementation((argument: unknown) => {
            updates.push(argument as Record<string, unknown>);
            return Promise.resolve({});
          }),
        },
        ingredient: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest
            .fn()
            .mockImplementation(({ where }: { where: { id: string } }) =>
              Promise.resolve(ingredient(where.id, where.id, 0)),
            ),
        },
        stockMovement: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation((argument: unknown) => {
            movements.push(
              (argument as { data: Record<string, unknown> }).data,
            );
            return Promise.resolve({ id: `movement-${movements.length}` });
          }),
        },
        operationalAlert: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn(),
        },
        product: {
          findMany: jest.fn().mockResolvedValue([]),
          updateMany: jest.fn(),
        },
      },
    };
  }

  /**
   * RED #1 — RECEITA TROCADA DEPOIS DO ENVIO.
   *
   * Item enviado com pão + carne. A cozinha reescreve a ficha técnica para
   * pão + frango. Na implementação antiga a baixa lia a receita VIVA e dava
   * baixa em FRANGO — um ingrediente que nunca entrou naquele prato — enquanto
   * a carne que saiu do estoque físico ficava eternamente no sistema.
   */
  it('baixa a receita CONGELADA no envio, não a que está no cadastro agora', async () => {
    const { service } = createService({
      allowNegativeStock: true,
      stockConsumptionTiming: 'ON_BILL_CLOSED',
    });
    const { tx, movements } = createTx({
      id: 'item-1',
      status: OrderItemStatus.DELIVERED,
      quantity: 2,
      stockConsumedAt: null,
      // Congelado no envio: pão + carne, custos da época.
      recipeSnapshot: [
        {
          ingredientId: 'pao',
          ingredientName: 'Pão',
          quantityPerUnit: '1',
          unitCostCents: 50,
        },
        {
          ingredientId: 'carne',
          ingredientName: 'Carne',
          quantityPerUnit: '0.15',
          unitCostCents: 3_000,
        },
      ],
      stockTimingSnapshot: 'ON_BILL_CLOSED',
      unitCostSnapshotCents: 500,
      costSourceSnapshot: 'RECIPE',
      // Cadastro de AGORA: trocaram carne por frango e o pão encareceu.
      product: {
        name: 'Hambúrguer',
        recipe: {
          items: [
            {
              ingredientId: 'pao',
              quantity: new Prisma.Decimal(1),
              ingredient: ingredient('pao', 'Pão', 90),
            },
            {
              ingredientId: 'frango',
              quantity: new Prisma.Decimal(0.15),
              ingredient: ingredient('frango', 'Frango', 1_800),
            },
          ],
        },
      },
    });

    await service.consumeOrderItems(tx as never, user as never, ['item-1']);

    const baixados = movements.map((movement) => movement.ingredientId).sort();
    expect(baixados).toEqual(['carne', 'pao']);
    expect(baixados).not.toContain('frango');
  });

  /**
   * RED #2 — O CUSTO DO RAZÃO É O CONGELADO.
   *
   * `StockMovement.unitCostCents` vira o CMV do relatório. Se ele usasse a
   * média móvel de HOJE enquanto a margem por produto usa o custo congelado,
   * os dois números nunca fechariam — que é exatamente a divergência do item 8.
   */
  it('grava no razão o custo congelado, não a média móvel de hoje', async () => {
    const { service } = createService({
      allowNegativeStock: true,
      stockConsumptionTiming: 'ON_BILL_CLOSED',
    });
    const { tx, movements } = createTx({
      id: 'item-1',
      status: OrderItemStatus.DELIVERED,
      quantity: 2,
      stockConsumedAt: null,
      recipeSnapshot: [
        {
          ingredientId: 'carne',
          ingredientName: 'Carne',
          quantityPerUnit: '0.15',
          unitCostCents: 3_000,
        },
      ],
      stockTimingSnapshot: 'ON_BILL_CLOSED',
      unitCostSnapshotCents: 450,
      costSourceSnapshot: 'RECIPE',
      product: {
        name: 'Hambúrguer',
        recipe: {
          items: [
            {
              ingredientId: 'carne',
              quantity: new Prisma.Decimal(0.15),
              // Compra cara chegou depois do envio: a média móvel dobrou.
              ingredient: ingredient('carne', 'Carne', 6_000),
            },
          ],
        },
      },
    });

    await service.consumeOrderItems(tx as never, user as never, ['item-1']);

    expect(movements).toHaveLength(1);
    expect(movements[0].unitCostCents).toBe(3_000);
    // 0,30 kg × 30,00 = 9,00 — o custo do momento da venda.
    expect(movements[0].totalCostCents).toBe(900);
  });

  /**
   * RED #3 — TIMING TROCADO DEPOIS DO ENVIO.
   *
   * Item vendido sob ON_ORDER_SENT (e por isso já baixado, ou ao menos já
   * fotografado com esse momento). O dono troca a filial para ON_BILL_CLOSED.
   * Na implementação antiga o gate era da FILIAL: no fechamento a config viva
   * casava com o evento e o item baixava DE NOVO o que já tinha baixado —
   * ou, no caminho inverso, nunca baixava.
   */
  it('o momento da baixa é o congelado no item, não a configuração de agora', async () => {
    const { service } = createService({
      allowNegativeStock: true,
      // Configuração ATUAL da filial mudou para o fechamento da conta.
      stockConsumptionTiming: 'ON_BILL_CLOSED',
    });
    const { tx } = createTx({
      id: 'item-1',
      status: OrderItemStatus.DELIVERED,
      quantity: 1,
      stockConsumedAt: null,
      // Este item foi vendido quando a filial baixava no ENVIO.
      stockTimingSnapshot: 'ON_ORDER_SENT',
      recipeSnapshot: [
        {
          ingredientId: 'carne',
          ingredientName: 'Carne',
          quantityPerUnit: '0.15',
          unitCostCents: 3_000,
        },
      ],
      unitCostSnapshotCents: 450,
      costSourceSnapshot: 'RECIPE',
      product: { name: 'Hambúrguer', recipe: { items: [] } },
    });

    const changes = await service.consumeOrderItemsAtTiming(
      tx as never,
      user as never,
      ['item-1'],
      'ON_BILL_CLOSED',
    );

    expect(changes).toEqual([]);
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  /**
   * O outro lado da mesma moeda: o item congelado em ON_ORDER_SENT continua
   * respondendo ao SEU evento mesmo depois de a filial mudar de regime. Sem
   * isto, o ingrediente sumiria do razão para sempre.
   */
  it('o item congelado responde ao próprio evento mesmo após a filial mudar', async () => {
    const { service } = createService({
      allowNegativeStock: true,
      stockConsumptionTiming: 'ON_BILL_CLOSED',
    });
    const { tx, movements } = createTx({
      id: 'item-1',
      status: OrderItemStatus.IN_PREPARATION,
      quantity: 1,
      stockConsumedAt: null,
      costFrozenAt: new Date('2026-08-07T12:00:00Z'),
      stockTimingSnapshot: 'ON_ORDER_SENT',
      recipeSnapshot: [
        {
          ingredientId: 'carne',
          ingredientName: 'Carne',
          quantityPerUnit: '0.15',
          unitCostCents: 3_000,
        },
      ],
      unitCostSnapshotCents: 450,
      costSourceSnapshot: 'RECIPE',
      product: { name: 'Hambúrguer', recipe: { items: [] } },
    });

    await service.consumeOrderItemsAtTiming(
      tx as never,
      user as never,
      ['item-1'],
      'ON_ORDER_SENT',
    );

    expect(movements).toHaveLength(1);
    expect(movements[0].ingredientId).toBe('carne');
  });

  /**
   * COMPATIBILIDADE: item anterior à migração (snapshot todo nulo) continua
   * lido pelo caminho antigo — receita viva e timing da filial. Não há
   * backfill honesto possível: ninguém sabe qual era a receita de ontem.
   */
  it('item sem snapshot cai para a receita viva e o timing da filial', async () => {
    const { service } = createService({
      allowNegativeStock: true,
      stockConsumptionTiming: 'ON_BILL_CLOSED',
    });
    const { tx, movements } = createTx({
      id: 'item-legado',
      status: OrderItemStatus.DELIVERED,
      quantity: 1,
      stockConsumedAt: null,
      recipeSnapshot: null,
      stockTimingSnapshot: null,
      unitCostSnapshotCents: null,
      costSourceSnapshot: null,
      costFrozenAt: null,
      product: {
        name: 'Hambúrguer',
        recipe: {
          items: [
            {
              ingredientId: 'carne',
              quantity: new Prisma.Decimal(0.2),
              ingredient: ingredient('carne', 'Carne', 4_000),
            },
          ],
        },
      },
    });

    const changes = await service.consumeOrderItemsAtTiming(
      tx as never,
      user as never,
      ['item-legado'],
      'ON_BILL_CLOSED',
    );

    expect(changes).toHaveLength(1);
    expect(movements[0].ingredientId).toBe('carne');
    expect(movements[0].unitCostCents).toBe(4_000);
  });

  /** Snapshot malformado não derruba a venda: cai para a receita viva. */
  it('snapshot corrompido não derruba a baixa', async () => {
    const { service } = createService({
      allowNegativeStock: true,
      stockConsumptionTiming: 'ON_BILL_CLOSED',
    });
    const { tx, movements } = createTx({
      id: 'item-1',
      status: OrderItemStatus.DELIVERED,
      quantity: 1,
      stockConsumedAt: null,
      recipeSnapshot: [{ ingredientId: 'carne' }],
      stockTimingSnapshot: 'ON_BILL_CLOSED',
      product: {
        name: 'Hambúrguer',
        recipe: {
          items: [
            {
              ingredientId: 'carne',
              quantity: new Prisma.Decimal(0.2),
              ingredient: ingredient('carne', 'Carne', 4_000),
            },
          ],
        },
      },
    });

    await service.consumeOrderItems(tx as never, user as never, ['item-1']);

    expect(movements).toHaveLength(1);
    expect(movements[0].ingredientId).toBe('carne');
  });

  describe('freezeConsumptionSnapshot', () => {
    function freezeTx(item: Record<string, unknown> | null) {
      const updates: Array<{ where: unknown; data: Record<string, unknown> }> =
        [];
      return {
        updates,
        tx: {
          orderItem: {
            findFirst: jest.fn().mockResolvedValue(item),
            update: jest.fn().mockImplementation((argument: unknown) => {
              updates.push(
                argument as { where: unknown; data: Record<string, unknown> },
              );
              return Promise.resolve({});
            }),
          },
        },
      };
    }

    it('congela receita, timing e custo derivado da receita', async () => {
      const { service } = createService({
        stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      });
      const { tx, updates } = freezeTx({
        id: 'item-1',
        costFrozenAt: null,
        product: {
          costCents: 999,
          recipe: {
            items: [
              {
                ingredientId: 'carne',
                quantity: new Prisma.Decimal(0.15),
                ingredient: { name: 'Carne', averageCostCents: 3_000 },
              },
              {
                ingredientId: 'pao',
                quantity: new Prisma.Decimal(1),
                ingredient: { name: 'Pão', averageCostCents: 50 },
              },
            ],
          },
        },
      });

      await service.freezeConsumptionSnapshot(tx as never, user as never, [
        'item-1',
      ]);

      expect(updates).toHaveLength(1);
      const data = updates[0].data;
      expect(data.stockTimingSnapshot).toBe('ON_ITEM_DELIVERED');
      // 0,15 × 3000 + 1 × 50 = 500. A receita vence o custo manual de 999.
      expect(data.unitCostSnapshotCents).toBe(500);
      expect(data.costSourceSnapshot).toBe('RECIPE');
      expect(data.recipeSnapshot).toEqual([
        {
          ingredientId: 'carne',
          ingredientName: 'Carne',
          quantityPerUnit: '0.15',
          unitCostCents: 3_000,
        },
        {
          ingredientId: 'pao',
          ingredientName: 'Pão',
          quantityPerUnit: '1',
          unitCostCents: 50,
        },
      ]);
    });

    it('sem receita, congela o custo manual', async () => {
      const { service } = createService({
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });
      const { tx, updates } = freezeTx({
        id: 'item-1',
        costFrozenAt: null,
        product: { costCents: 1_250, recipe: null },
      });

      await service.freezeConsumptionSnapshot(tx as never, user as never, [
        'item-1',
      ]);

      expect(updates[0].data.unitCostSnapshotCents).toBe(1_250);
      expect(updates[0].data.costSourceSnapshot).toBe('MANUAL');
    });

    it('sem receita e sem custo manual, congela DESCONHECIDO — nunca zero', async () => {
      const { service } = createService({
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });
      const { tx, updates } = freezeTx({
        id: 'item-1',
        costFrozenAt: null,
        product: { costCents: 0, recipe: null },
      });

      await service.freezeConsumptionSnapshot(tx as never, user as never, [
        'item-1',
      ]);

      expect(updates[0].data.unitCostSnapshotCents).toBeNull();
      expect(updates[0].data.costSourceSnapshot).toBe('UNKNOWN');
    });

    /**
     * RED — NUNCA FOSSILIZAR UM ZERO COMO VERDADE.
     *
     * Receita cadastrada, ingredientes ainda sem preço (o padrão de quem monta
     * a ficha técnica antes de precificar o estoque). O congelamento gravava
     * `costSourceSnapshot = 'RECIPE'` com `unitCostSnapshotCents = 0` — e como
     * FROZEN é autoridade PERMANENTE, o item nunca mais caía para a receita
     * corrigida. O zero virava a verdade eterna daquela venda.
     */
    it('receita sem preço nenhum congela o custo MANUAL, não um zero de receita', async () => {
      const { service } = createService({
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });
      const { tx, updates } = freezeTx({
        id: 'item-1',
        costFrozenAt: null,
        product: {
          costCents: 1_200,
          recipe: {
            items: [
              {
                ingredientId: 'carne',
                quantity: new Prisma.Decimal(0.2),
                ingredient: { name: 'Carne', averageCostCents: 0 },
              },
              {
                ingredientId: 'pao',
                quantity: new Prisma.Decimal(1),
                ingredient: { name: 'Pão', averageCostCents: 0 },
              },
            ],
          },
        },
      });

      await service.freezeConsumptionSnapshot(tx as never, user as never, [
        'item-1',
      ]);

      expect(updates[0].data.unitCostSnapshotCents).toBe(1_200);
      expect(updates[0].data.costSourceSnapshot).toBe('MANUAL');
    });

    it('receita sem preço e sem manual congela DESCONHECIDO, nunca RECIPE zero', async () => {
      const { service } = createService({
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });
      const { tx, updates } = freezeTx({
        id: 'item-1',
        costFrozenAt: null,
        product: {
          costCents: 0,
          recipe: {
            items: [
              {
                ingredientId: 'carne',
                quantity: new Prisma.Decimal(0.2),
                ingredient: { name: 'Carne', averageCostCents: 0 },
              },
            ],
          },
        },
      });

      await service.freezeConsumptionSnapshot(tx as never, user as never, [
        'item-1',
      ]);

      expect(updates[0].data.unitCostSnapshotCents).toBeNull();
      expect(updates[0].data.costSourceSnapshot).toBe('UNKNOWN');
      // As LINHAS continuam congeladas — é a receita daquele momento, e é ela
      // que a baixa de estoque usa. O que se recusa a gravar é o CUSTO zero
      // travestido de verdade.
      expect(updates[0].data.recipeSnapshot).toHaveLength(1);
    });

    /** Recongelar seria o próprio bug: o primeiro congelamento vence. */
    it('não recongela item já congelado', async () => {
      const { service } = createService({
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });
      const { tx, updates } = freezeTx({
        id: 'item-1',
        costFrozenAt: new Date('2026-08-07T10:00:00Z'),
        product: { costCents: 700, recipe: null },
      });

      await service.freezeConsumptionSnapshot(tx as never, user as never, [
        'item-1',
      ]);

      expect(updates).toHaveLength(0);
    });
  });
});
