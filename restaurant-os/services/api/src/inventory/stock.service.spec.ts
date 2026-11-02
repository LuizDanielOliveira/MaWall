import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
} from '@prisma/client';
import { StockService } from './stock.service';

describe('StockService', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(
    settings: Record<string, unknown> = { allowNegativeStock: true },
  ) {
    const auditLogService = { create: jest.fn() };
    const realtimeService = { emitToBranch: jest.fn() };
    // Efeitos adiados para DEPOIS do commit: guardados em vez de executados, e
    // e o teste que decide quando "o commit aconteceu". Rodar na hora esconderia
    // exatamente o defeito — um drain disparado dentro da transacao le o diario
    // por outra conexao e nao acha o comando.
    const afterCommit: Array<() => void | Promise<void>> = [];
    const prisma = {
      $transaction: jest.fn(),
      deferAfterCommit: jest.fn((operation: () => void | Promise<void>) => {
        afterCommit.push(operation);
      }),
    };
    const settingsService = {
      ensureBranchSettings: jest.fn().mockResolvedValue(settings),
    };
    const channelAvailability = { propagate: jest.fn(), drainNow: jest.fn() };
    const service = new StockService(
      prisma as never,
      auditLogService as never,
      realtimeService as never,
      settingsService as never,
      channelAvailability as never,
    );

    return {
      service,
      prisma,
      afterCommit,
      auditLogService,
      realtimeService,
      settingsService,
      channelAvailability,
    };
  }

  it('leva a observacao da perda para o motivo da movimentacao', () => {
    const { service } = createService();
    const reason = (
      service as unknown as {
        wasteMovementReason(reason: string, note?: string | null): string;
      }
    ).wasteMovementReason.bind(service);

    expect(reason('SPILLAGE', '  caiu no chao  ')).toBe(
      'Derramamento: caiu no chao',
    );
    expect(reason('EXPIRED', '   ')).toBe('Produto vencido');
    expect(reason('OTHER')).toBe('Outra perda');
  });

  it('consumes each recipe ingredient proportionally to the delivered item', async () => {
    const { service } = createService();
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 2,
          stockConsumedAt: null,
          product: {
            name: 'Hambúrguer',
            recipe: {
              items: [
                {
                  ingredientId: 'ingredient-1',
                  quantity: new Prisma.Decimal(0.15),
                  ingredient: {
                    id: 'ingredient-1',
                    name: 'Carne',
                    unit: UnitOfMeasure.KG,
                    currentStock: new Prisma.Decimal(10),
                    minimumStock: new Prisma.Decimal(1),
                    averageCostCents: 3_000,
                  },
                },
              ],
            },
          },
        }),
        update: jest.fn(),
      },
      ingredient: {
        // Mesmo sem piso a baixa e escopada por tenant/filial, entao o duplo
        // precisa do par `updateMany` (decide) + `findFirstOrThrow` (le a linha
        // que o UPDATE deixou travada).
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'ingredient-1',
          name: 'Carne',
          unit: UnitOfMeasure.KG,
          currentStock: new Prisma.Decimal(9.7),
          minimumStock: new Prisma.Decimal(1),
          averageCostCents: 3_000,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'ingredient-1',
          name: 'Carne',
          unit: UnitOfMeasure.KG,
          currentStock: new Prisma.Decimal(9.7),
          minimumStock: new Prisma.Decimal(1),
          averageCostCents: 3_000,
        }),
      },
      stockMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'movement-1' }),
      },
      operationalAlert: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    const result = await service.consumeOrderItems(tx as never, user, [
      'item-1',
    ]);

    // Incremento atomico: o saldo novo e calculado pelo Postgres sobre a linha
    // travada pelo UPDATE, nao por uma constante vinda de leitura que pode ter
    // envelhecido (lost update). Sem piso nao ha clausula de saldo no WHERE —
    // mas o escopo de tenant/filial fica, porque um id sozinho nao prova posse.
    expect(tx.ingredient.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'ingredient-1',
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
      data: { currentStock: { decrement: new Prisma.Decimal(0.3) } },
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: StockMovementType.SALE_CONSUMPTION,
        quantity: new Prisma.Decimal(-0.3),
        referenceType: 'ORDER_ITEM',
        referenceId: 'item-1',
      }) as unknown,
    });
    expect(tx.orderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { stockConsumedAt: expect.any(Date) as unknown },
    });
    expect(result).toEqual([
      expect.objectContaining({
        ingredientId: 'ingredient-1',
        quantity: 0.3,
        currentStock: 9.7,
      }),
    ]);
  });

  /**
   * O PISO. Com blockSaleWithoutStock ligado a baixa e CONDICIONAL: o UPDATE
   * carrega o `currentStock >= consumido` e, se nao afetar linha, a venda e
   * recusada — sem movimento no razao e sem marcar o item como consumido, para
   * que a transacao inteira do chamador role para tras.
   */
  it('recusa a baixa quando o piso do estoque bloqueia a venda', async () => {
    const { service } = createService({
      allowNegativeStock: false,
      blockSaleWithoutStock: true,
    });
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 1,
          stockConsumedAt: null,
          product: {
            name: 'Hambúrguer',
            recipe: {
              items: [
                {
                  ingredientId: 'ingredient-1',
                  quantity: new Prisma.Decimal(1),
                  ingredient: {
                    id: 'ingredient-1',
                    name: 'Carne',
                    unit: UnitOfMeasure.KG,
                    // A leitura ainda diz que ha lastro; quem manda e o UPDATE.
                    currentStock: new Prisma.Decimal(1),
                    minimumStock: new Prisma.Decimal(0),
                    averageCostCents: 3_000,
                  },
                },
              ],
            },
          },
        }),
        update: jest.fn(),
      },
      ingredient: {
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirstOrThrow: jest.fn(),
      },
      stockMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      operationalAlert: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    await expect(
      service.consumeOrderItems(tx as never, user as never, ['item-1']),
    ).rejects.toThrow('Estoque insuficiente');

    expect(tx.ingredient.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'ingredient-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        currentStock: { gte: new Prisma.Decimal(1) },
      },
      data: { currentStock: { decrement: new Prisma.Decimal(1) } },
    });
    expect(tx.ingredient.update).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.orderItem.update).not.toHaveBeenCalled();
  });

  it('does not consume stock again when the order item was already processed', async () => {
    const { service } = createService();
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 1,
          stockConsumedAt: new Date(),
          product: { name: 'Produto', recipe: null },
        }),
        update: jest.fn(),
      },
      ingredient: { update: jest.fn() },
      stockMovement: { findFirst: jest.fn(), create: jest.fn() },
      operationalAlert: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    await expect(
      service.consumeOrderItems(tx as never, user as never, ['item-1']),
    ).resolves.toEqual([]);
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.orderItem.update).not.toHaveBeenCalled();
  });

  it('marks products without a recipe as processed without creating movements', async () => {
    const { service } = createService();
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 1,
          stockConsumedAt: null,
          product: { name: 'Serviço', recipe: null },
        }),
        update: jest.fn(),
      },
      ingredient: { update: jest.fn() },
      stockMovement: { findFirst: jest.fn(), create: jest.fn() },
      operationalAlert: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    await expect(
      service.consumeOrderItems(tx as never, user as never, ['item-1']),
    ).resolves.toEqual([]);
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.orderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { stockConsumedAt: expect.any(Date) as unknown },
    });
  });

  /**
   * O 86 ATRAVESSA A PORTA.
   *
   * A blindagem de estoque ja marcava o produto como indisponivel no cardapio
   * local, e o marketplace seguia vendendo o mesmo prato ate alguem republicar
   * o cardapio a mao: o pedido entrava, a cozinha nao tinha o que produzir e a
   * loja pagava cancelamento.
   */
  describe('propagacao do 86 para os canais', () => {
    function txWithoutStock(affected: Array<{ id: string }>) {
      return {
        orderItem: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'item-1',
            status: OrderItemStatus.DELIVERED,
            quantity: 1,
            stockConsumedAt: null,
            product: {
              name: 'Hambúrguer',
              recipe: {
                items: [
                  {
                    ingredientId: 'ingredient-1',
                    quantity: new Prisma.Decimal(1),
                    ingredient: {
                      id: 'ingredient-1',
                      name: 'Carne',
                      unit: UnitOfMeasure.KG,
                      currentStock: new Prisma.Decimal(1),
                      minimumStock: new Prisma.Decimal(1),
                      averageCostCents: 3_000,
                    },
                  },
                ],
              },
            },
          }),
          update: jest.fn(),
        },
        ingredient: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest.fn().mockResolvedValue({
            id: 'ingredient-1',
            name: 'Carne',
            unit: UnitOfMeasure.KG,
            currentStock: new Prisma.Decimal(0),
            minimumStock: new Prisma.Decimal(1),
            averageCostCents: 3_000,
          }),
          update: jest.fn(),
        },
        stockMovement: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'movement-1' }),
        },
        operationalAlert: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn(),
        },
        product: {
          findMany: jest.fn().mockResolvedValue(affected),
          updateMany: jest.fn().mockResolvedValue({ count: affected.length }),
        },
      };
    }

    it('produto que fica sem lastro sai do ar tambem no canal', async () => {
      const { service, channelAvailability } = createService({
        allowNegativeStock: true,
        autoMarkProductUnavailableWithoutStock: true,
      });
      const tx = txWithoutStock([{ id: 'produto-1' }, { id: 'produto-2' }]);

      await service.consumeOrderItems(tx as never, user, ['item-1']);

      expect(channelAvailability.propagate).toHaveBeenCalledTimes(1);
      const [db, scope, productIds, available, context] = channelAvailability
        .propagate.mock.calls[0] as unknown[];
      // Na MESMA transacao da baixa: se a baixa der rollback, a pausa some
      // junto e nunca pausamos no iFood um produto que continuou disponivel.
      expect(db).toBe(tx);
      expect(scope).toEqual({ tenantId: 'tenant-1', branchId: 'branch-1' });
      expect(productIds).toEqual(['produto-1', 'produto-2']);
      expect(available).toBe(false);
      expect(context).toMatchObject({ requestedBy: 'estoque-sem-lastro' });
    });

    /**
     * E ESCOA EM ATE 2 s, NAO EM 5.
     *
     * A pausa nascia atomica com a baixa e ficava esperando a varredura de ~5 s
     * do escoamento. A homologacao do catalogo cobra reflexo em ate 2 s — a
     * exigencia esta escrita no construtor da `IntegrationSyncService`, onde o
     * dreno imediato e registrado. Os caminhos MANUAIS do cardapio ja chamavam
     * `drainNow` logo apos a escrita; o caminho do ESTOQUE, que e o automatico
     * e o que tira o prato do ar no meio do rush, nunca chamava.
     */
    describe('escoamento imediato do 86 do estoque', () => {
      function serviceComPropagacao(enqueued: number) {
        const harness = createService({
          allowNegativeStock: true,
          autoMarkProductUnavailableWithoutStock: true,
        });
        const result = {
          enqueued,
          outcomes: [
            {
              productId: 'produto-1',
              connectionId: 'conn-1',
              decision: 'ENQUEUED',
            },
          ],
        };
        harness.channelAvailability.propagate.mockResolvedValue(result);
        return { ...harness, result };
      }

      it('agenda o drain para DEPOIS do commit, nunca dentro da transacao', async () => {
        const h = serviceComPropagacao(1);
        const tx = txWithoutStock([{ id: 'produto-1' }]);

        await h.service.consumeOrderItems(tx as never, user, ['item-1']);

        // Dentro da transacao: NADA saiu. O comando ainda nao e visivel para a
        // conexao do drain e um rollback o faria desaparecer.
        expect(h.channelAvailability.drainNow).not.toHaveBeenCalled();
        expect(h.prisma.deferAfterCommit).toHaveBeenCalledTimes(1);

        // O commit acontece: o gancho roda e o comando escoa agora.
        for (const operation of h.afterCommit) await operation();
        expect(h.channelAvailability.drainNow).toHaveBeenCalledWith(
          h.result,
          user,
        );
      });

      it('propagacao que nao enfileirou nada nao agenda drain', async () => {
        // `ALREADY_IN_STATE`, `NOT_PUBLISHED_BY_US`, freio de oscilacao: sem
        // comando novo, escoar seria uma chamada a conexao por nada.
        const h = serviceComPropagacao(0);
        const tx = txWithoutStock([{ id: 'produto-1' }]);

        await h.service.consumeOrderItems(tx as never, user, ['item-1']);

        expect(h.prisma.deferAfterCommit).not.toHaveBeenCalled();
        expect(h.channelAvailability.drainNow).not.toHaveBeenCalled();
      });

      it('sem o gancho do PrismaService o drain ainda acontece', async () => {
        // Duplo de teste antigo (ou porta sem unidade de trabalho ambiente):
        // cair para a chamada direta e melhor que nao escoar. A varredura de
        // 5 s continua sendo a rede por baixo dos dois caminhos.
        const h = serviceComPropagacao(1);
        delete (h.prisma as { deferAfterCommit?: unknown }).deferAfterCommit;
        const tx = txWithoutStock([{ id: 'produto-1' }]);

        await h.service.consumeOrderItems(tx as never, user, ['item-1']);

        expect(h.channelAvailability.drainNow).toHaveBeenCalledTimes(1);
      });
    });

    it('com a blindagem DESLIGADA nada e propagado', async () => {
      const { service, channelAvailability } = createService({
        allowNegativeStock: true,
        autoMarkProductUnavailableWithoutStock: false,
      });
      const tx = txWithoutStock([{ id: 'produto-1' }]);

      await service.consumeOrderItems(tx as never, user, ['item-1']);

      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(channelAvailability.propagate).not.toHaveBeenCalled();
    });

    it('nenhum produto afetado nao chama a propagacao', async () => {
      const { service, channelAvailability } = createService({
        allowNegativeStock: true,
        autoMarkProductUnavailableWithoutStock: true,
      });
      const tx = txWithoutStock([]);

      await service.consumeOrderItems(tx as never, user, ['item-1']);

      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(channelAvailability.propagate).not.toHaveBeenCalled();
    });
  });

  it('updates the weighted average cost on a manual stock entry', async () => {
    const { service, prisma } = createService();
    const ingredient = {
      id: 'ingredient-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      name: 'Carne',
      unit: UnitOfMeasure.KG,
      currentStock: new Prisma.Decimal(10),
      minimumStock: new Prisma.Decimal(1),
      averageCostCents: 1_000,
      isActive: true,
    };
    const updatedIngredient = {
      ...ingredient,
      currentStock: new Prisma.Decimal(20),
      averageCostCents: 1_500,
    };
    const movement = {
      id: 'movement-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      ingredientId: ingredient.id,
      type: StockMovementType.MANUAL_IN,
      quantity: new Prisma.Decimal(10),
      unitCostCents: 2_000,
      totalCostCents: 20_000,
      reason: 'Compra local',
      referenceType: 'MANUAL_ADJUSTMENT',
      referenceId: null,
      createdBy: user.sub,
      createdAt: new Date(),
    };
    const tx = {
      // getIngredient tranca a linha antes de ler (FOR UPDATE).
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ingredient-1' }]),
      ingredient: {
        findFirst: jest.fn().mockResolvedValue(ingredient),
        update: jest.fn().mockResolvedValue(updatedIngredient),
      },
      stockMovement: {
        create: jest.fn().mockResolvedValue(movement),
      },
      operationalAlert: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );

    await service.manualIn(user as never, {
      ingredientId: ingredient.id,
      quantity: 10,
      unitCostCents: 2_000,
      reason: 'Compra local',
    });

    expect(tx.ingredient.update).toHaveBeenCalledWith({
      where: { id: ingredient.id },
      data: {
        currentStock: new Prisma.Decimal(20),
        averageCostCents: 1_500,
      },
    });
  });
  describe('pre-trava dos insumos de um lote de pedidos (27/09/2026, R1-4)', () => {
    type LockSql = { strings: readonly string[]; values: readonly unknown[] };

    function item(
      snapshot: Array<{ ingredientId: string }> | null,
      live: string[] = [],
    ) {
      return {
        recipeSnapshot: snapshot
          ? snapshot.map((line) => ({
              ingredientId: line.ingredientId,
              ingredientName: `Insumo ${line.ingredientId}`,
              quantityPerUnit: '1',
              unitCostCents: 100,
            }))
          : null,
        product: {
          recipe:
            live.length > 0
              ? {
                  items: live.map((ingredientId) => ({
                    ingredientId,
                    quantity: new Prisma.Decimal(1),
                    ingredient: {
                      name: `Insumo ${ingredientId}`,
                      averageCostCents: 100,
                    },
                  })),
                }
              : null,
        },
      };
    }

    it('trava TODOS os ingredientes dos pedidos, cada um UMA vez, na ordem global do estoque — nao na da rua nem na da receita', async () => {
      const { service } = createService();
      const findMany = jest.fn().mockResolvedValue([
        // Parada 1 da corrida: Y antes de X na receita congelada.
        item([{ ingredientId: 'ing-y' }, { ingredientId: 'ing-x' }]),
        // Parada 2: item antigo, sem snapshot -> receita viva (Z, X).
        item(null, ['ing-z', 'ing-x']),
        // Parada 3: W, que vem ANTES de todos na ordem global.
        item([{ ingredientId: 'ing-w' }]),
      ]);
      const locked: string[] = [];
      const queryRaw = jest.fn((sql: LockSql) => {
        locked.push(String(sql.values[0]));
        return Promise.resolve([{ id: sql.values[0] }]);
      });
      const tx = { orderItem: { findMany }, $queryRaw: queryRaw };

      const ordem = await service.lockPendingIngredientsWithin(
        tx as never,
        user,
        ['order-2', 'order-1', 'order-2', 'order-3'],
      );

      expect(ordem).toEqual(['ing-w', 'ing-x', 'ing-y', 'ing-z']);
      expect(locked).toEqual(['ing-w', 'ing-x', 'ing-y', 'ing-z']);
      // A trava e a do estoque: FOR UPDATE na linha, escopada por
      // tenant/filial (o mesmo `lockIngredientForUpdate` de sempre).
      for (const [sql] of queryRaw.mock.calls) {
        const text = sql.strings.join('?');
        expect(text).toContain('"Ingredient"');
        expect(text).toContain('FOR UPDATE');
        expect(sql.values.slice(1)).toEqual([user.tenantId, user.branchId]);
      }
      // Uma leitura so para o lote inteiro, com os pedidos sem repeticao e
      // so os itens que ainda podem baixar.
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenantId: user.tenantId,
            branchId: user.branchId,
            orderId: { in: ['order-2', 'order-1', 'order-3'] },
            stockConsumedAt: null,
            status: {
              notIn: [OrderItemStatus.DRAFT, OrderItemStatus.CANCELLED],
            },
          },
        }),
      );
    });

    it('sem pedido, ou sem receita, nao trava nada e nao consome nada', async () => {
      const { service } = createService();
      const findMany = jest.fn().mockResolvedValue([item(null)]);
      const queryRaw = jest.fn();
      const tx = { orderItem: { findMany }, $queryRaw: queryRaw };

      await expect(
        service.lockPendingIngredientsWithin(tx as never, user as never, []),
      ).resolves.toEqual([]);
      expect(findMany).not.toHaveBeenCalled();

      await expect(
        service.lockPendingIngredientsWithin(tx as never, user as never, [
          'order-1',
        ]),
      ).resolves.toEqual([]);
      expect(queryRaw).not.toHaveBeenCalled();
    });
  });
});
