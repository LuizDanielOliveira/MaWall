import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AlertSeverity,
  AlertStatus,
  OrderItemStatus,
  Prisma,
  StockMovementType,
  WasteReason,
} from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS, assertCents } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  freezeRecipeLines,
  liveRecipeLines,
  resolveUnitCogs,
  thawRecipeLines,
  type FrozenCogsSource,
} from '../costing/cogs';
import { PrismaService } from '../database/prisma.service';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { lockIngredientForUpdate } from '../database/transaction-locks';
import { ChannelAvailabilityService } from '../integrations/channel-availability.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  compareIngredientLockOrder,
  consumeIfAvailable,
} from './consume-if-available';
import {
  CreateWasteDto,
  ManualStockInDto,
  ManualStockOutDto,
  StockAdjustmentDto,
} from './dto/stock-action.dto';
import { StockMovementQueryDto } from './dto/stock-movement-query.dto';
import {
  releaseOrderItemsWithin,
  type ReleaseOrderItemsOutcome,
  type ReleaseOrderItemsScope,
} from './release-order-items';
import {
  aggregateByIngredient,
  enforcesStockFloor,
  stockShortages,
  type StockShortage,
} from './stock-consumption-plan';

type TransactionClient = Prisma.TransactionClient;

/**
 * QUEM BAIXA O ESTOQUE, NO MINIMO QUE AS ROTINAS DE BAIXA LEEM (V3, 27/09/2026).
 *
 * As rotinas de baixa de venda so leem `sub` (autoria em `StockMovement.
 * createdBy`, `AuditLog.userId`, `resolvedBy` do alerta — todos `String?` sem
 * chave estrangeira), `tenantId` e `branchId`. Estreitar o tipo AQUI, e so
 * aqui, e o que deixa o "Entreguei" do motoboy (um `DomainActor`, nunca um JWT
 * fabricado) baixar o `ON_ITEM_DELIVERED` pela mesma regra do passe, enquanto
 * todo chamador que ja passava um `JwtPayload` continua compilando igual. O que
 * exige o token inteiro (fechar conta, saida manual) continua exigindo.
 */
export type StockActor = Pick<JwtPayload, 'sub' | 'tenantId' | 'branchId'>;

export type StockChange = {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  previousStock: number;
  currentStock: number;
  minimumStock: number;
  quantity: number;
  movementId: string;
};

/** Uma baixa de venda ja resolvida na leitura, esperando a ordem de escrita. */
export type PendingConsumption = {
  orderItemId: string;
  productName: string;
  ingredientId: string;
  ingredientName: string;
  averageCostCents: number;
  consumed: Prisma.Decimal;
};

@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly settingsService: SettingsService,
    // OPCIONAL e no FIM: os specs constroem o servico com quatro argumentos
    // posicionais e continuam validos. Sem ele injetado a blindagem local segue
    // igual — o que se perde e a propagacao do 86 para o marketplace, nunca a
    // baixa de estoque.
    @Optional()
    private readonly channelAvailability?: ChannelAvailabilityService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
  ) {}

  /** Bloqueia baixa que deixaria o saldo negativo, se a filial não permitir. */
  private async assertStockNotNegative(
    tenantId: string,
    branchId: string,
    resulting: Prisma.Decimal,
    ingredientName: string,
  ) {
    if (resulting.greaterThanOrEqualTo(0)) return;
    const settings = await this.settingsService.ensureBranchSettings(
      tenantId,
      branchId,
    );
    if (!settings.allowNegativeStock) {
      throw new BadRequestException(
        `Saldo insuficiente de "${ingredientName}". Estoque negativo está desabilitado nas configurações.`,
      );
    }
  }

  async findMovements(
    user: JwtPayload,
    query: StockMovementQueryDto = new StockMovementQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const where: Prisma.StockMovementWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.ingredientId ? { ingredientId: query.ingredientId } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const skip = (query.page - 1) * query.limit;
    const [records, total] = await this.prisma.$transaction([
      this.prisma.stockMovement.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { createdAt: 'desc' },
        include: { ingredient: true },
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return {
      data: records.map((movement) => this.serializeMovement(movement)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async refreshIngredientAlert(user: JwtPayload, ingredientId: string) {
    const branchId = this.getBranchId(user);
    await this.prisma.$transaction(async (tx) => {
      const ingredient = await this.getIngredient(
        tx,
        user.tenantId,
        branchId,
        ingredientId,
        true,
      );
      await this.syncLowStockAlert(tx, user, ingredient);
    });
  }

  async manualIn(user: JwtPayload, dto: ManualStockInDto) {
    const branchId = this.getBranchId(user);
    const result = await this.prisma.$transaction(async (tx) => {
      const ingredient = await this.getIngredient(
        tx,
        user.tenantId,
        branchId,
        dto.ingredientId,
      );
      const quantity = new Prisma.Decimal(dto.quantity);
      const previousStock = ingredient.currentStock;
      const currentStock = previousStock.plus(quantity);
      const averageCostCents =
        dto.unitCostCents === undefined
          ? ingredient.averageCostCents
          : this.weightedAverageCost(
              previousStock,
              ingredient.averageCostCents,
              quantity,
              dto.unitCostCents,
            );
      const updated = await tx.ingredient.update({
        where: { id: ingredient.id },
        data: { currentStock, averageCostCents },
      });
      const movement = await tx.stockMovement.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          ingredientId: ingredient.id,
          type: StockMovementType.MANUAL_IN,
          quantity,
          unitCostCents: dto.unitCostCents ?? null,
          totalCostCents:
            dto.unitCostCents === undefined
              ? null
              : this.calculateTotalCost(quantity, dto.unitCostCents),
          reason: this.normalizeText(dto.reason) ?? 'Entrada manual',
          referenceType: 'MANUAL_ADJUSTMENT',
          createdBy: user.sub,
        },
      });

      await this.syncLowStockAlert(tx, user, updated);
      return { ingredient: updated, movement };
    });

    await this.auditAndEmit(user, branchId, 'stock.manual_in', result);
    return this.serializeMovement({
      ...result.movement,
      ingredient: result.ingredient,
    });
  }

  async manualOut(user: JwtPayload, dto: ManualStockOutDto) {
    const branchId = this.getBranchId(user);
    const result = await this.prisma.$transaction(async (tx) => {
      const ingredient = await this.getIngredient(
        tx,
        user.tenantId,
        branchId,
        dto.ingredientId,
      );
      const quantity = new Prisma.Decimal(dto.quantity);
      const resulting = ingredient.currentStock.minus(quantity);
      await this.assertStockNotNegative(
        user.tenantId,
        branchId,
        resulting,
        ingredient.name,
      );
      const updated = await tx.ingredient.update({
        where: { id: ingredient.id },
        data: { currentStock: resulting },
      });
      const movement = await tx.stockMovement.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          ingredientId: ingredient.id,
          type: StockMovementType.MANUAL_OUT,
          quantity: quantity.negated(),
          unitCostCents: ingredient.averageCostCents,
          totalCostCents: this.calculateTotalCost(
            quantity,
            ingredient.averageCostCents,
          ),
          reason: dto.reason.trim(),
          referenceType: 'MANUAL_ADJUSTMENT',
          createdBy: user.sub,
        },
      });

      await this.syncLowStockAlert(tx, user, updated);
      return { ingredient: updated, movement };
    });

    await this.auditAndEmit(user, branchId, 'stock.manual_out', result);
    return this.serializeMovement({
      ...result.movement,
      ingredient: result.ingredient,
    });
  }

  async adjust(user: JwtPayload, dto: StockAdjustmentDto) {
    const branchId = this.getBranchId(user);
    const result = await this.prisma.$transaction(async (tx) => {
      const ingredient = await this.getIngredient(
        tx,
        user.tenantId,
        branchId,
        dto.ingredientId,
      );
      const newQuantity = new Prisma.Decimal(dto.newQuantity);
      const difference = newQuantity.minus(ingredient.currentStock);
      const updated = await tx.ingredient.update({
        where: { id: ingredient.id },
        data: { currentStock: newQuantity },
      });
      const movement = await tx.stockMovement.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          ingredientId: ingredient.id,
          type: StockMovementType.ADJUSTMENT,
          quantity: difference,
          unitCostCents: ingredient.averageCostCents,
          totalCostCents: this.calculateTotalCost(
            difference.abs(),
            ingredient.averageCostCents,
          ),
          reason: dto.reason.trim(),
          referenceType: 'MANUAL_ADJUSTMENT',
          createdBy: user.sub,
        },
      });

      await this.syncLowStockAlert(tx, user, updated);
      return { ingredient: updated, movement };
    });

    await this.auditAndEmit(user, branchId, 'stock.adjusted', result);
    return this.serializeMovement({
      ...result.movement,
      ingredient: result.ingredient,
    });
  }

  async createWaste(user: JwtPayload, dto: CreateWasteDto) {
    const branchId = this.getBranchId(user);
    const result = await this.prisma.$transaction(async (tx) => {
      const ingredient = await this.getIngredient(
        tx,
        user.tenantId,
        branchId,
        dto.ingredientId,
      );
      const quantity = new Prisma.Decimal(dto.quantity);
      const costCents = this.calculateTotalCost(
        quantity,
        ingredient.averageCostCents,
      );
      const resulting = ingredient.currentStock.minus(quantity);
      await this.assertStockNotNegative(
        user.tenantId,
        branchId,
        resulting,
        ingredient.name,
      );
      const waste = await tx.wasteRecord.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          ingredientId: ingredient.id,
          quantity,
          reason: dto.reason,
          note: this.normalizeText(dto.note),
          costCents,
          createdBy: user.sub,
        },
      });
      const updated = await tx.ingredient.update({
        where: { id: ingredient.id },
        data: { currentStock: resulting },
      });
      const movement = await tx.stockMovement.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          ingredientId: ingredient.id,
          type: StockMovementType.WASTE,
          quantity: quantity.negated(),
          unitCostCents: ingredient.averageCostCents,
          totalCostCents: costCents,
          // A observacao vive em WasteRecord, mas quem le o historico ve a
          // movimentacao: sem ela, "caiu no chao" sumia da auditoria.
          reason: this.wasteMovementReason(dto.reason, dto.note),
          referenceType: 'WASTE_RECORD',
          referenceId: waste.id,
          createdBy: user.sub,
        },
      });

      await this.syncLowStockAlert(tx, user, updated);
      return { ingredient: updated, movement, waste };
    });

    await this.auditAndEmit(user, branchId, 'waste.created', result);
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'waste.created',
      {
        waste: result.waste,
      },
    );
    return {
      ...result.waste,
      quantity: Number(result.waste.quantity),
      ingredient: this.serializeIngredient(result.ingredient),
    };
  }

  async consumeOrderItems(
    tx: TransactionClient,
    user: StockActor,
    orderItemIds: string[],
  ) {
    const branchId = this.getBranchId(user);
    const changes: StockChange[] = [];
    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    // O PISO. Quando a filial bloqueia a venda sem lastro, o decremento deixa
    // de ser incondicional: quem decide se cabe passa a ser o proprio UPDATE
    // (consumeIfAvailable), e nao a leitura que aconteceu la atras, na
    // composicao do pedido, em outra transacao.
    //
    // As DUAS regras contam, porque as duas dizem a mesma coisa sobre o saldo.
    // `assertStockNotNegative` (saida manual, perda, ajuste) sempre recusou
    // cruzar o zero por `allowNegativeStock`; a venda olhava so para
    // `blockSaleWithoutStock`. A combinacao permitida
    // `allowNegativeStock=false` + `blockSaleWithoutStock=false` produzia uma
    // filial esquizofrenica: a saida manual do mesmo ingrediente era recusada e
    // a venda passava, deixando o saldo negativo que a configuracao proibia.
    const enforceFloor = enforcesStockFloor(settings);
    let autoMarkedProducts = false;
    // Quem ficou sem lastro AGORA. Os ids (e nao so o `count`) porque e por
    // produto que o 86 atravessa para o canal: sem eles, a blindagem local
    // acontecia e o marketplace seguia vendendo o mesmo prato.
    const autoMarkedProductIds = new Set<string>();

    // FASE 1 — LEITURA. Resolve tudo que sera baixado ANTES de escrever
    // qualquer coisa, para que a fase 2 possa impor uma ordem global de trava.
    // Extraida em `resolvePendingConsumptionWithin` (V3): o PLANO da conclusao
    // fisica le exatamente o mesmo conjunto antes de decidir se a baixa cabe.
    const { pending, consumedOrderItemIds } =
      await this.resolvePendingConsumptionWithin(tx, user, orderItemIds);

    // A ordem da receita e a ordem do lote sao arbitrarias — a de trava nao
    // pode ser. Sem isto, dois consumos que dividem os mesmos ingredientes em
    // ordens opostas fecham um ciclo e o Postgres mata um dos dois (40P01).
    pending.sort((left, right) =>
      left.ingredientId === right.ingredientId
        ? compareIngredientLockOrder(left.orderItemId, right.orderItemId)
        : compareIngredientLockOrder(left.ingredientId, right.ingredientId),
    );

    // FASE 2 — ESCRITA, na ordem global.
    for (const consumption of pending) {
      const updatedIngredient = await consumeIfAvailable(tx, {
        tenantId: user.tenantId,
        branchId,
        ingredientId: consumption.ingredientId,
        ingredientName: consumption.ingredientName,
        quantity: consumption.consumed,
        enforceFloor,
      });
      const currentStock = updatedIngredient.currentStock;
      const previousStock = currentStock.plus(consumption.consumed);
      const movement = await tx.stockMovement.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          ingredientId: consumption.ingredientId,
          type: StockMovementType.SALE_CONSUMPTION,
          quantity: consumption.consumed.negated(),
          unitCostCents: consumption.averageCostCents,
          totalCostCents: this.calculateTotalCost(
            consumption.consumed,
            consumption.averageCostCents,
          ),
          reason: `Consumo de ${consumption.productName}`,
          referenceType: 'ORDER_ITEM',
          referenceId: consumption.orderItemId,
          createdBy: user.sub,
        },
      });

      await this.syncLowStockAlert(tx, user, updatedIngredient);

      // Blindagem: zera a disponibilidade dos produtos que dependem deste
      // ingrediente quando ele acaba (apenas se a filial exigir).
      if (
        settings.autoMarkProductUnavailableWithoutStock &&
        currentStock.lessThanOrEqualTo(0)
      ) {
        // Os ids ANTES do updateMany: `updateMany` devolve contagem, e
        // contagem nao diz QUAL produto sair do ar no canal.
        const affected = await tx.product.findMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            isAvailable: true,
            recipe: {
              items: { some: { ingredientId: consumption.ingredientId } },
            },
          },
          select: { id: true },
        });
        if (affected.length > 0) {
          const marked = await tx.product.updateMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              id: { in: affected.map((product) => product.id) },
              isAvailable: true,
            },
            data: { isAvailable: false },
          });
          if (marked.count > 0) autoMarkedProducts = true;
          for (const product of affected) {
            autoMarkedProductIds.add(product.id);
          }
        }
      }

      changes.push({
        ingredientId: updatedIngredient.id,
        ingredientName: updatedIngredient.name,
        unit: updatedIngredient.unit,
        previousStock: Number(previousStock),
        currentStock: Number(currentStock),
        minimumStock: Number(updatedIngredient.minimumStock),
        quantity: Number(consumption.consumed),
        movementId: movement.id,
      });
    }

    for (const orderItemId of consumedOrderItemIds) {
      await tx.orderItem.update({
        where: { id: orderItemId },
        data: { stockConsumedAt: new Date() },
      });
    }

    // O 86 ATRAVESSA A PORTA: o que saiu do ar aqui sai do ar no marketplace.
    //
    // Dentro da MESMA transação de propósito — o comando nasce atômico com a
    // causa. Se a baixa der rollback, a pausa desaparece junto e nunca pausamos
    // no iFood um produto que continuou disponível aqui. Produto que nenhuma
    // conexão publicou não faz nada.
    if (autoMarkedProductIds.size > 0) {
      const availabilityResult = await this.channelAvailability?.propagate(
        tx,
        { tenantId: user.tenantId, branchId },
        [...autoMarkedProductIds],
        false,
        {
          reason: 'Estoque zerado (blindagem da filial)',
          actorId: user.sub,
          requestedBy: 'estoque-sem-lastro',
        },
      );

      // E ESCOA DEPOIS DO COMMIT (29/08/2026). Ate aqui a pausa nascia atomica
      // com a baixa e ficava esperando a varredura de ~5 s do escoamento — mas
      // a homologacao do catalogo cobra reflexo em ate 2 s, e a propria
      // `IntegrationSyncService` escreve essa exigencia no construtor, ao
      // registrar o dreno imediato. Os caminhos MANUAIS do cardapio
      // (`products.service.ts`) ja chamavam `drainNow` logo apos a escrita; o
      // caminho do ESTOQUE — o unico automatico, e o que de fato tira o prato
      // do ar no meio do rush — nunca chamava. O 86 do estoque saia ate 3x mais
      // devagar que o 86 da tela, e ninguem media a diferenca.
      //
      // POR QUE `deferAfterCommit` E NAO A CHAMADA DIRETA: aqui dentro a
      // transacao e do CHAMADOR (`bills`, `channel-order-review`, ...) e ainda
      // nao fechou. `drainNow` abre OUTRA conexao para ler o diario; disparado
      // agora ele nao enxergaria o comando (e, se a baixa der rollback, o
      // comando nem existe). O gancho do `PrismaService` e o mesmo que
      // `public-order.service.ts` usa, com a mesma guarda de `typeof`: sem
      // unidade de trabalho ambiente ele cai num microtask, e sem o metodo
      // (duplo de teste antigo) nada quebra — nos dois casos a varredura de 5 s
      // continua sendo a rede de seguranca, como sempre foi.
      if (availabilityResult?.enqueued) {
        const escoar = () =>
          this.channelAvailability?.drainNow(availabilityResult, user);
        if (typeof this.prisma.deferAfterCommit === 'function') {
          this.prisma.deferAfterCommit(escoar);
        } else {
          escoar();
        }
      }
    }

    // Avisa o frontend para recarregar o cardápio (disponibilidade mudou).
    if (autoMarkedProducts) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'menu.updated',
        { reason: 'auto_unavailable_no_stock' },
      );
    }

    return changes;
  }

  /**
   * FASE 1 da baixa de venda, isolada (V3, 27/09/2026): o que cada item AINDA
   * baixaria, pela receita congelada no envio, sem os movimentos que o razao
   * ja tem. Nao escreve nada. `consumeOrderItems` escreve em seguida; o plano
   * da conclusao fisica (`planOrderItemsAtTimingWithin`) le o MESMO conjunto
   * para decidir, antes de qualquer escrita, se a baixa cabe.
   */
  async resolvePendingConsumptionWithin(
    tx: TransactionClient,
    user: StockActor,
    orderItemIds: readonly string[],
  ): Promise<{
    pending: PendingConsumption[];
    consumedOrderItemIds: string[];
  }> {
    const branchId = this.getBranchId(user);
    const pending: PendingConsumption[] = [];
    const consumedOrderItemIds: string[] = [];
    // Id repetido no lote significaria dois movimentos com a mesma chave unica
    // (ingrediente + tipo + referencia). Antes o `stockConsumedAt` gravado na
    // primeira passagem absorvia isso; com as fases separadas, a deduplicacao
    // precisa ser explicita.
    const seenOrderItemIds = new Set<string>();

    for (const orderItemId of orderItemIds) {
      if (seenOrderItemIds.has(orderItemId)) continue;
      seenOrderItemIds.add(orderItemId);
      const item = await tx.orderItem.findFirst({
        where: {
          id: orderItemId,
          tenantId: user.tenantId,
          branchId,
          // Pode baixar em qualquer etapa não-cancelada (o momento é decidido
          // por stockConsumptionTiming no chamador). Idempotente via
          // stockConsumedAt + checagem de movimento duplicado.
          status: { notIn: [OrderItemStatus.DRAFT, OrderItemStatus.CANCELLED] },
        },
        include: {
          product: {
            include: {
              recipe: {
                include: {
                  items: {
                    include: { ingredient: true },
                  },
                },
              },
            },
          },
        },
      });

      if (!item || item.stockConsumedAt) continue;

      // A RECEITA QUE BAIXA É A CONGELADA NO ENVIO, não a de agora.
      //
      // Ler `item.product.recipe` aqui deixava a cozinha reescrever o passado:
      // trocar a ficha técnica às 20h fazia o prato enviado às 19h baixar os
      // ingredientes da receita nova (e, se um ingrediente saísse da receita,
      // nunca baixar). O snapshot é gravado por `freezeConsumptionSnapshot` no
      // envio. Item anterior à migração (snapshot nulo) cai para a receita
      // viva — mesmo comportamento de antes, que é o melhor possível para um
      // pedido cuja receita de origem ninguém registrou.
      const lines =
        thawRecipeLines(item.recipeSnapshot) ??
        liveRecipeLines(item.product.recipe);

      for (const line of lines ?? []) {
        const duplicate = await tx.stockMovement.findFirst({
          where: {
            // Escopo LITERAL (V3): a chave unica do razao ja impediria a
            // duplicata, mas a leitura sem tenant era divida do gate de escopo.
            tenantId: user.tenantId,
            branchId,
            ingredientId: line.ingredientId,
            type: StockMovementType.SALE_CONSUMPTION,
            referenceType: 'ORDER_ITEM',
            referenceId: item.id,
          },
          select: { id: true },
        });
        if (duplicate) continue;

        pending.push({
          orderItemId: item.id,
          productName: item.product.name,
          ingredientId: line.ingredientId,
          ingredientName: line.ingredientName,
          // O CUSTO TAMBÉM É O CONGELADO. Sem isto, `StockMovement` (que vira
          // o CMV do relatório) continuaria com a média móvel de HOJE,
          // enquanto a margem por produto lê o snapshot: o MESMO item teria
          // dois custos unitários. Igualar a base unitária é o que se garante
          // aqui — os AGREGADOS (Σ margem × CMV) continuam diferindo por
          // escopo e cobertura, como o cabeçalho de `src/costing/cogs.ts`
          // detalha.
          averageCostCents: line.unitCostCents,
          consumed: line.quantityPerUnit.mul(item.quantity),
        });
      }

      consumedOrderItemIds.push(item.id);
    }

    return { pending, consumedOrderItemIds };
  }

  /**
   * O PLANO DA BAIXA DE UM MOMENTO, SEM ESCREVER (V3, 27/09/2026).
   *
   * A conclusao fisica de uma entrega (o "Entreguei") aceita o FATO antes de
   * baixar o estoque, e o fato nao pode ser desfeito por uma recusa da regra
   * de estoque. Este metodo responde, sobre as linhas de insumo ja travadas
   * `FOR UPDATE` pela pre-trava (`lockPendingIngredientsWithin`), se a baixa
   * `event` dos itens cabe: quais itens estao DEVIDOS nesse momento (o timing
   * congelado no item, como em `consumeOrderItemsAtTiming`), se o piso da
   * filial vale e o que falta por insumo, SOMADO por insumo.
   *
   * As linhas sao (re)travadas aqui na ordem global antes da leitura do saldo.
   * Quando a pre-trava ja as segura, isso nao espera nada; quando um chamador
   * esqueceu a pre-trava, a leitura continua sendo a do saldo corrente, e nao
   * um retrato envelhecido que a escrita desmentiria.
   *
   * Nao escreve, nem congela snapshot: o momento `ON_ORDER_SENT` (o unico que
   * congela) nao passa por aqui.
   */
  async planOrderItemsAtTimingWithin(
    tx: TransactionClient,
    user: StockActor,
    orderItemIds: readonly string[],
    event: 'ON_ITEM_READY' | 'ON_ITEM_DELIVERED' | 'ON_BILL_CLOSED',
  ): Promise<{
    dueItemIds: string[];
    enforceFloor: boolean;
    shortages: StockShortage[];
  }> {
    const branchId = this.getBranchId(user);
    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    // A MESMA regra do piso de `consumeOrderItems`: qualquer uma das duas
    // configuracoes que proibem saldo negativo liga o piso da venda.
    const enforceFloor = enforcesStockFloor(settings);
    const uniqueIds = [...new Set(orderItemIds)];
    if (uniqueIds.length === 0) {
      return { dueItemIds: [], enforceFloor, shortages: [] };
    }
    const frozen = await tx.orderItem.findMany({
      where: {
        id: { in: uniqueIds },
        tenantId: user.tenantId,
        branchId,
      },
      select: { id: true, stockTimingSnapshot: true },
    });
    const dueItemIds = frozen
      .filter(
        (item) =>
          (item.stockTimingSnapshot ?? settings.stockConsumptionTiming) ===
          event,
      )
      .map((item) => item.id);
    if (dueItemIds.length === 0) {
      return { dueItemIds, enforceFloor, shortages: [] };
    }

    const { pending } = await this.resolvePendingConsumptionWithin(
      tx,
      user,
      dueItemIds,
    );
    const requirements = aggregateByIngredient(pending);
    for (const requirement of requirements) {
      await lockIngredientForUpdate(
        tx,
        user.tenantId,
        branchId,
        requirement.ingredientId,
      );
    }
    const rows =
      requirements.length === 0
        ? []
        : await tx.ingredient.findMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              id: { in: requirements.map((item) => item.ingredientId) },
            },
            select: { id: true, currentStock: true },
          });
    const shortages = stockShortages(
      requirements,
      new Map(rows.map((row) => [row.id, row.currentStock])),
      enforceFloor,
    );
    return { dueItemIds, enforceFloor, shortages };
  }

  /**
   * PRE-TRAVA, EM ORDEM GLOBAL, DOS INSUMOS QUE UM LOTE DE PEDIDOS AINDA PODE
   * BAIXAR (27/09/2026, R1-4).
   *
   * `consumeOrderItems` ordena as travas de ingrediente DENTRO de uma chamada.
   * Quem baixa varios pedidos na MESMA transacao chamando-o varias vezes (o
   * recolhimento da corrida: uma baixa por parada) trava em ordem por chamada,
   * nao no total: a corrida 1 trava Y (parada A) e depois quer X (parada B); a
   * corrida 2, ao mesmo tempo, trava X e depois quer Y — ciclo, e o Postgres
   * mata uma das duas (40P01). Sem dupla contagem (a transacao morta nao
   * grava nada), mas o clique unico do operador vira erro.
   *
   * O remedio e o mesmo que ja vale dentro da chamada, levado ao lote: travar
   * TODOS os ingredientes que as baixas seguintes podem tocar, uma vez, antes
   * delas, na ordem de `compareIngredientLockOrder`, com a trava de linha que o
   * estoque ja usa (`lockIngredientForUpdate`). Depois disso cada baixa so
   * escreve em linha que esta transacao ja segura — nenhuma trava nova de
   * ingrediente e pedida fora de ordem.
   *
   * NAO BAIXA NADA e nao muda a semantica da baixa: quem consome continua
   * sendo `consumeOrderItemsAtTiming`, com o momento congelado no item e a
   * idempotencia por `stockConsumedAt`/movimento. O conjunto travado e um
   * SUPERCONJUNTO do que sera baixado — todo item do pedido ainda nao baixado
   * e nao cancelado, pela MESMA receita que a baixa usa (a congelada no envio,
   * ou a viva no item antigo) —, porque travar a mais so serializa; travar a
   * menos deixaria uma trava fora de ordem.
   *
   * Devolve os ingredientes travados, na ordem em que foram travados.
   */
  async lockPendingIngredientsWithin(
    tx: TransactionClient,
    user: StockActor,
    orderIds: readonly string[],
  ): Promise<string[]> {
    const uniqueOrderIds = [...new Set(orderIds)];
    if (uniqueOrderIds.length === 0) return [];
    const branchId = this.getBranchId(user);
    const items = await tx.orderItem.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        orderId: { in: uniqueOrderIds },
        stockConsumedAt: null,
        status: { notIn: [OrderItemStatus.DRAFT, OrderItemStatus.CANCELLED] },
      },
      select: {
        recipeSnapshot: true,
        product: {
          select: {
            recipe: {
              select: {
                items: {
                  select: {
                    ingredientId: true,
                    quantity: true,
                    ingredient: {
                      select: { name: true, averageCostCents: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const ingredientIds = new Set<string>();
    for (const item of items) {
      const lines =
        thawRecipeLines(item.recipeSnapshot) ??
        liveRecipeLines(item.product.recipe);
      for (const line of lines ?? []) ingredientIds.add(line.ingredientId);
    }
    const ordered = [...ingredientIds].sort(compareIngredientLockOrder);
    for (const ingredientId of ordered) {
      await lockIngredientForUpdate(tx, user.tenantId, branchId, ingredientId);
    }
    return ordered;
  }

  /**
   * DEVOLVE ao estoque a baixa dos itens de um pedido cancelado ANTES do
   * preparo (CAN do parceiro sobre pedido que ninguem comecou a fazer).
   *
   * Delega a `releaseOrderItemsWithin`: o CAN roda dentro da transacao do
   * polling, numa funcao sem DI, e uma segunda implementacao aqui divergiria
   * na primeira correcao. Ver o cabecalho de `release-order-items.ts` para as
   * tres regras (inverso do movimento congelado, idempotente pela chave
   * unica, pedido em preparo nao devolve).
   *
   * Nao mexe no alerta de estoque baixo nem reativa produto auto-indisponivel:
   * a devolucao so AUMENTA saldo, e o proximo movimento do ingrediente
   * reconcilia o alerta. Reativar produto e decisao humana.
   */
  releaseOrderItems(
    tx: TransactionClient,
    scope: ReleaseOrderItemsScope,
    orderItemIds: readonly string[],
    reason: string,
  ): Promise<ReleaseOrderItemsOutcome> {
    return releaseOrderItemsWithin(tx, scope, orderItemIds, reason);
  }

  /**
   * CONGELA receita, momento da baixa e custo nos itens, no ENVIO.
   *
   * Mesmo princípio que já valia para modificadores (`nameSnapshot`): o que a
   * operação já vendeu não pode mudar quando o cadastro muda. Congela três
   * coisas, porque as três eram lidas vivas e as três reescreviam o passado:
   *
   *   * a RECEITA — trocar a ficha técnica fazia o item já enviado baixar
   *     ingredientes que não foram usados;
   *   * o TIMING — trocar `stockConsumptionTiming` de ON_ORDER_SENT para
   *     ON_BILL_CLOSED (ou o inverso) fazia o item já enviado nunca baixar,
   *     porque o evento que ele atravessou não volta;
   *   * o CUSTO — o COGS unitário resolvido pela autoridade única
   *     (`src/costing/cogs.ts`), que é o que a baixa grava no razão e o que os
   *     relatórios leem. Congelar aqui é o que faz CMV e margem por produto
   *     partirem da MESMA BASE POR UNIDADE (os agregados ainda divergem por
   *     escopo e cobertura — ver o cabeçalho de `src/costing/cogs.ts`).
   *
   * Um custo ZERO nunca é congelado como conhecido: vira `UNKNOWN`. Ver o
   * bloco "NUNCA FOSSILIZAR UM ZERO COMO VERDADE", abaixo.
   *
   * PRIMEIRO CONGELAMENTO VENCE: reenvio, retentativa e reentrada por outra
   * porta encontram `costFrozenAt` preenchido e não tocam em nada. Congelar de
   * novo seria exatamente o bug que este método fecha.
   *
   * Não lança: um item que sumiu no meio do envio simplesmente não congela — a
   * baixa dele cai no caminho legado (receita viva), que é o comportamento
   * anterior, nunca uma transação de venda derrubada.
   */
  async freezeConsumptionSnapshot(
    tx: TransactionClient,
    user: StockActor,
    orderItemIds: string[],
  ): Promise<void> {
    if (orderItemIds.length === 0) return;
    const branchId = this.getBranchId(user);
    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    const timing = settings.stockConsumptionTiming;
    const frozenAt = new Date();

    for (const orderItemId of new Set(orderItemIds)) {
      const item = await tx.orderItem.findFirst({
        where: { id: orderItemId, tenantId: user.tenantId, branchId },
        select: {
          id: true,
          costFrozenAt: true,
          product: {
            select: {
              costCents: true,
              recipe: {
                select: {
                  items: {
                    select: {
                      ingredientId: true,
                      quantity: true,
                      ingredient: {
                        select: { name: true, averageCostCents: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      if (!item || item.costFrozenAt) continue;

      const lines = liveRecipeLines(item.product.recipe);
      const verdict = resolveUnitCogs({
        recipeLines: lines,
        manualCostCents: item.product.costCents,
      });
      // NUNCA FOSSILIZAR UM ZERO COMO VERDADE.
      //
      // `costSourceSnapshot` é PERMANENTE: `resolveUnitCogs` trata FROZEN como
      // autoridade máxima e não volta atrás. Gravar `RECIPE` com custo zero
      // (receita cadastrada, ingredientes ainda sem preço) condenaria o item a
      // "custa nada, e eu sei disso" para sempre — nem a receita corrigida
      // amanhã o alcançaria. `UNKNOWN` é o único registro honesto de "no envio
      // ninguém sabia", e `resolveUnitCogs` já o entende assim.
      //
      // Rede dupla de propósito: o degrau RECIPE de `resolveUnitCogs` já
      // recusa responder zero, mas esta é a escrita IRREVERSÍVEL — ela não
      // pode depender de um invariante mantido em outro arquivo.
      const known = verdict.known && verdict.unitCostCents > 0;
      // `source` aqui nunca é FROZEN (não passamos snapshot), então é
      // exatamente o que a coluna aceita.
      const source: FrozenCogsSource = known
        ? (verdict.source as FrozenCogsSource)
        : 'UNKNOWN';
      // As LINHAS continuam congeladas mesmo sem custo conhecido: é a receita
      // daquele momento, e é ela que a baixa de estoque usa para saber O QUE
      // consumir. O que se recusa a gravar é o CUSTO.
      const snapshot = freezeRecipeLines(lines);

      await tx.orderItem.update({
        // Chave COMPOSTA, não o id sozinho: a posse é do par tenant+filial, e
        // um `where: { id }` cru é um write sem escopo (o gate
        // `check-tenant-query-scoping` recusa, com razão).
        where: {
          tenantId_branchId_id: {
            tenantId: user.tenantId,
            branchId,
            id: item.id,
          },
        },
        data: {
          recipeSnapshot: snapshot
            ? (snapshot as unknown as Prisma.InputJsonValue)
            : Prisma.DbNull,
          stockTimingSnapshot: timing,
          unitCostSnapshotCents: known ? verdict.unitCostCents : null,
          costSourceSnapshot: source,
          costFrozenAt: frozenAt,
        },
      });
    }
  }

  /**
   * Baixa o estoque dos itens SOMENTE se o momento CONGELADO NO ITEM for o
   * evento atual. Chamado em cada transição (envio/pronto/entrega/fechamento
   * da conta). Idempotente.
   *
   * O gate deixou de ser da FILIAL e passou a ser do ITEM. Antes, um único
   * `settings.stockConsumptionTiming !== event` decidia pelo lote inteiro
   * lendo a configuração VIVA: um item enviado sob ON_ORDER_SENT já tinha
   * atravessado o envio quando o dono mudava para ON_BILL_CLOSED, e o
   * fechamento também não baixava (o item nasceu sob outra regra) — o
   * ingrediente sumia do razão para sempre. Agora cada item responde pelo
   * momento sob o qual foi vendido, e um mesmo lote pode ter itens de dois
   * regimes sem que nenhum se perca.
   */
  async consumeOrderItemsAtTiming(
    tx: TransactionClient,
    user: StockActor,
    orderItemIds: string[],
    event:
      | 'ON_ORDER_SENT'
      | 'ON_ITEM_READY'
      | 'ON_ITEM_DELIVERED'
      | 'ON_BILL_CLOSED',
  ): Promise<StockChange[]> {
    if (orderItemIds.length === 0) return [];
    const branchId = this.getBranchId(user);

    // O ENVIO É O INSTANTE DO CONGELAMENTO. Todo caminho de venda do sistema
    // (salão, balcão, venda direta, canal externo) passa por aqui com
    // ON_ORDER_SENT no momento em que o item vira produção — é o único ponto
    // comum, e por isso é aqui que a foto é tirada, e não em cada chamador.
    if (event === 'ON_ORDER_SENT') {
      await this.freezeConsumptionSnapshot(tx, user, orderItemIds);
    }

    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    const frozen = await tx.orderItem.findMany({
      where: {
        id: { in: [...new Set(orderItemIds)] },
        tenantId: user.tenantId,
        branchId,
      },
      select: { id: true, stockTimingSnapshot: true },
    });
    const due = frozen
      // Item anterior à migração não tem timing congelado: cai para a
      // configuração viva, que é o comportamento de antes.
      .filter(
        (item) =>
          (item.stockTimingSnapshot ?? settings.stockConsumptionTiming) ===
          event,
      )
      .map((item) => item.id);

    if (due.length === 0) return [];
    return this.consumeOrderItems(tx, user, due);
  }

  async receivePurchaseItem(
    tx: TransactionClient,
    user: JwtPayload,
    input: {
      purchaseOrderId: string;
      purchaseOrderItemId: string;
      ingredientId: string;
      quantity: Prisma.Decimal;
      unitCostCents: number;
    },
  ) {
    const branchId = this.getBranchId(user);
    const ingredient = await this.getIngredient(
      tx,
      user.tenantId,
      branchId,
      input.ingredientId,
    );
    const currentStock = ingredient.currentStock.plus(input.quantity);
    const averageCostCents = this.weightedAverageCost(
      ingredient.currentStock,
      ingredient.averageCostCents,
      input.quantity,
      input.unitCostCents,
    );
    const updated = await tx.ingredient.update({
      where: { id: ingredient.id },
      data: { currentStock, averageCostCents },
    });
    const movement = await tx.stockMovement.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        ingredientId: ingredient.id,
        type: StockMovementType.PURCHASE,
        quantity: input.quantity,
        unitCostCents: input.unitCostCents,
        totalCostCents: this.calculateTotalCost(
          input.quantity,
          input.unitCostCents,
        ),
        reason: 'Recebimento de compra',
        referenceType: 'PURCHASE_ORDER_ITEM',
        referenceId: input.purchaseOrderItemId,
        createdBy: user.sub,
      },
    });

    await this.syncLowStockAlert(tx, user, updated);
    return { ingredient: updated, movement };
  }

  async auditConsumption(
    user: StockActor,
    changes: StockChange[],
    context:
      | { ticketId: string; scope: string }
      // A baixa na porta da entrega da loja tambem consome (11/09/2026).
      | { deliveryId: string; scope: string },
  ) {
    if (changes.length === 0) return;
    const branchId = this.getBranchId(user);

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'stock.consumed_by_order',
      entity: 'ticketId' in context ? 'KitchenTicket' : 'DeliveryOrder',
      entityId: 'ticketId' in context ? context.ticketId : context.deliveryId,
      metadata: this.toJson({ ...context, changes }),
    });

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'stock.updated',
      {
        reason: 'SALE_CONSUMPTION',
        changes,
      },
    );
  }

  private async auditAndEmit(
    user: JwtPayload,
    branchId: string,
    action: string,
    result: {
      ingredient: { id: string };
      movement: { id: string };
    },
  ) {
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action,
      entity: 'StockMovement',
      entityId: result.movement.id,
      after: this.toJson(result),
    });
    await this.domainEventsService.append({
      tenantId: user.tenantId,
      branchId,
      aggregateType: 'Ingredient',
      aggregateId: result.ingredient.id,
      eventType: action,
      payload: this.toJson({
        ingredientId: result.ingredient.id,
        movementId: result.movement.id,
        action,
      }),
      metadata: this.toJson({ source: 'StockService.auditAndEmit' }),
      createdBy: user.sub,
    });
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'stock.updated',
      {
        ingredientId: result.ingredient.id,
        movementId: result.movement.id,
        action,
      },
    );
  }

  private async syncLowStockAlert(
    tx: TransactionClient,
    user: StockActor,
    ingredient: {
      id: string;
      name: string;
      unit: string;
      currentStock: Prisma.Decimal;
      minimumStock: Prisma.Decimal;
      isActive: boolean;
      brandId?: string | null;
    },
  ) {
    const isLow =
      ingredient.isActive &&
      ingredient.currentStock.lte(ingredient.minimumStock);
    const existing = await tx.operationalAlert.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId: this.getBranchId(user),
        type: 'LOW_STOCK',
        entity: 'Ingredient',
        entityId: ingredient.id,
        status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
      },
    });

    if (isLow) {
      // Duas marcas separadas podem ter o mesmo insumo: o aviso diz de qual.
      const owner = ingredient.brandId
        ? await tx.brand.findFirst({
            where: {
              tenantId: user.tenantId,
              branchId: this.getBranchId(user),
              id: ingredient.brandId,
            },
            select: { name: true },
          })
        : null;
      const data = {
        severity: ingredient.currentStock.lte(0)
          ? AlertSeverity.CRITICAL
          : AlertSeverity.WARNING,
        title: owner
          ? `Estoque baixo: ${ingredient.name} (${owner.name})`
          : `Estoque baixo: ${ingredient.name}`,
        message: `${Number(ingredient.currentStock)} ${ingredient.unit} em estoque; mínimo ${Number(ingredient.minimumStock)} ${ingredient.unit}.`,
        metadata: this.toJson({
          ingredientId: ingredient.id,
          currentStock: Number(ingredient.currentStock),
          minimumStock: Number(ingredient.minimumStock),
          unit: ingredient.unit,
        }),
      };

      if (existing) {
        await tx.operationalAlert.update({
          where: { id: existing.id },
          data,
        });
      } else {
        await tx.operationalAlert.create({
          data: {
            tenantId: user.tenantId,
            branchId: this.getBranchId(user),
            status: AlertStatus.OPEN,
            type: 'LOW_STOCK',
            entity: 'Ingredient',
            entityId: ingredient.id,
            ...data,
          },
        });
      }
      return;
    }

    if (existing) {
      await tx.operationalAlert.update({
        where: { id: existing.id },
        data: {
          status: AlertStatus.RESOLVED,
          resolvedBy: user.sub,
          resolvedAt: new Date(),
        },
      });
    }
  }

  private async getIngredient(
    tx: TransactionClient,
    tenantId: string,
    branchId: string,
    ingredientId: string,
    includeInactive = false,
  ) {
    // O saldo lido aqui e reescrito por VALOR ABSOLUTO pelo chamador (entrada,
    // saida, ajuste, perda, recebimento) e ainda decide `assertStockNotNegative`
    // e o custo medio ponderado. Sem trancar a LINHA, duas transacoes leem o
    // mesmo saldo e a segunda sobrescreve a primeira: os dois movimentos ficam
    // no razao e uma das baixas some do estoque.
    await lockIngredientForUpdate(tx, tenantId, branchId, ingredientId);
    const ingredient = await tx.ingredient.findFirst({
      where: {
        id: ingredientId,
        tenantId,
        branchId,
        ...(!includeInactive ? { isActive: true } : {}),
      },
    });
    if (!ingredient) {
      throw new NotFoundException('Ingrediente não encontrado');
    }
    return ingredient;
  }

  private weightedAverageCost(
    currentStock: Prisma.Decimal,
    currentCostCents: number,
    incomingQuantity: Prisma.Decimal,
    incomingCostCents: number,
  ) {
    const positiveCurrent = Prisma.Decimal.max(currentStock, 0);
    const totalQuantity = positiveCurrent.plus(incomingQuantity);
    if (totalQuantity.lte(0)) return incomingCostCents;
    const currentValue = positiveCurrent.mul(currentCostCents);
    const incomingValue = incomingQuantity.mul(incomingCostCents);
    return Number(
      currentValue
        .plus(incomingValue)
        .div(totalQuantity)
        .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP),
    );
  }

  private calculateTotalCost(quantity: Prisma.Decimal, unitCostCents: number) {
    return assertCents(
      Number(
        quantity
          .mul(unitCostCents)
          .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP),
      ),
      { maxCents: MAX_MONEY_INPUT_CENTS },
      'stock movement total',
    );
  }

  private serializeMovement(movement: {
    id: string;
    tenantId: string;
    branchId: string;
    ingredientId: string;
    type: StockMovementType;
    quantity: Prisma.Decimal;
    unitCostCents: number | null;
    totalCostCents: number | null;
    reason: string | null;
    referenceType: string | null;
    referenceId: string | null;
    createdBy: string | null;
    createdAt: Date;
    ingredient: {
      id: string;
      name: string;
      unit: string;
      currentStock: Prisma.Decimal;
      minimumStock: Prisma.Decimal;
      averageCostCents: number;
      isActive: boolean;
    };
  }) {
    return {
      ...movement,
      quantity: Number(movement.quantity),
      ingredient: this.serializeIngredient(movement.ingredient),
    };
  }

  private serializeIngredient(ingredient: {
    currentStock: Prisma.Decimal;
    minimumStock: Prisma.Decimal;
    [key: string]: unknown;
  }) {
    return {
      ...ingredient,
      currentStock: Number(ingredient.currentStock),
      minimumStock: Number(ingredient.minimumStock),
    };
  }

  private wasteReasonLabel(reason: WasteReason) {
    return {
      EXPIRED: 'Produto vencido',
      DAMAGED: 'Produto danificado',
      PRODUCTION_ERROR: 'Erro de produção',
      CUSTOMER_RETURN: 'Devolução do cliente',
      SPILLAGE: 'Derramamento',
      OTHER: 'Outra perda',
    }[reason];
  }

  private wasteMovementReason(reason: WasteReason, note?: string | null) {
    const label = this.wasteReasonLabel(reason);
    const detail = this.normalizeText(note);
    return detail ? `${label}: ${detail}` : label;
  }

  private normalizeText(value?: string | null) {
    const normalized = value?.trim();
    return normalized || null;
  }

  private getBranchId(user: StockActor) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
