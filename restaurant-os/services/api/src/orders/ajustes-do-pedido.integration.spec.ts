import { OrderChannel, OrderOrigin } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { ApprovalGrantService } from '../auth/approval-grant.service';
import type { JwtPayload } from '../auth/auth.types';
import { loadTicketCharge } from '../documents/ticket-charge';
import { ReportQueryDto } from '../reports/dto/report-query.dto';
import { defineTenantIntegrationTest } from '../testing/tenant-integration-harness';
import {
  createJourneyWorld,
  JOURNEY_MENU,
  seatTableWithDraftOrder,
  type JourneyWorld,
} from '../journey/journey-harness';
import { panelAdjustmentsFrom } from './panel-adjustments-input';
import {
  discountApprovalReason,
  discountApprovalRefusal,
} from './order-adjustments';
import type { PanelOrderAdjustmentsDto } from './dto/order-adjustments.dto';

jest.setTimeout(240_000);

/**
 * AJUSTES DO PEDIDO NO BANCO (10/11/2026): desconto com motivo sobre os itens,
 * acrescimo, comprovante do gerente de uso unico, servico da conta e o motivo
 * no desconto da conta. Tudo pelos servicos reais, no banco descartavel, com o
 * CAIXA da jornada (que tem `bill.discount.apply` e nao tem
 * `bill.discount.high`) e o GERENTE (que tem tudo).
 */
const BURGER = JOURNEY_MENU.burger.priceCents; // 2500
const SUCO = JOURNEY_MENU.suco.priceCents; // 1200

describe('ajustes do pedido', () => {
  let world: JourneyWorld;
  let approvals: ApprovalGrantService;
  let caixaPermissions: string[];
  let gerentePermissions: string[];
  let gerenteName: string;
  const ti = defineTenantIntegrationTest(() => world);

  beforeAll(async () => {
    world = await createJourneyWorld();
    // O `beforeAll` roda fora do `ti`: o escopo do tenant vem da jornada.
    await world.runInTenant(() => setupWorld());
  });

  async function setupWorld() {
    approvals = new ApprovalGrantService(
      world.services.prisma,
      world.services.users,
      {} as never,
      // O step-up do proprio gerente: a prova de segundo fator ja e coberta
      // pelos specs do MFA; aqui so interessa a autoridade.
      { require: () => Promise.resolve() } as never,
    );
    const caixa = await world.services.users.findAuthUserById(
      world.actors.caixa.userId,
    );
    const gerente = await world.services.users.findAuthUserById(
      world.actors.gerente.userId,
    );
    caixaPermissions = caixa?.permissions ?? [];
    gerentePermissions = gerente?.permissions ?? [];
    gerenteName = gerente?.name ?? '';
    // Estoque nao e o assunto aqui: varios pedidos de balcao seguidos nao
    // podem cair por falta de pao.
    await world.services.settings.updateBranchSettings(
      world.actors.gerente.payload,
      { blockSaleWithoutStock: false, allowNegativeStock: true },
    );
  }

  afterAll(async () => {
    if (world) await world.dispose();
  });

  const caixa = () => world.actors.caixa.payload;
  const isHigh = (cents: number) => cents >= 5_000;

  /** Um comprovante do gerente, como `POST /auth/step-up/approve` grava. */
  async function grant(
    action: string,
    maxAmountCents: number,
    requester: JwtPayload = caixa(),
    expiresInMs = 300_000,
  ) {
    const token = randomBytes(32).toString('base64url');
    await world.services.prisma.approvalGrant.create({
      data: {
        tenantId: world.tenantId,
        branchId: world.branchId,
        action,
        maxAmountCents,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        approverUserId: world.actors.gerente.userId,
        approverName: gerenteName,
        requestedByUserId: requester.sub,
        expiresAt: new Date(Date.now() + expiresInMs),
      },
    });
    return token;
  }

  function balcao(
    dto: PanelOrderAdjustmentsDto,
    extra: Record<string, unknown> = {},
    actor: JwtPayload = caixa(),
    permissions: string[] = caixaPermissions,
  ) {
    return world.services.directOrders.create(actor, {
      channel: OrderChannel.COUNTER,
      customerName: 'Cliente do balcao',
      items: [
        { productId: world.menu.products.burgerId, quantity: 2 },
        { productId: world.menu.products.sucoId, quantity: 1 },
      ],
      panelAdjustments: panelAdjustmentsFrom(
        dto,
        actor,
        permissions,
        approvals,
        isHigh,
      ),
      ...extra,
    });
  }

  async function refusal(promise: Promise<unknown>) {
    const error = await promise.then(
      () => null,
      (caught: unknown) => caught,
    );
    const body = (
      error as { getResponse?: () => unknown } | null
    )?.getResponse?.() as { code?: string } | undefined;
    return body?.code ?? (error as Error | null)?.message ?? 'PASSOU';
  }

  async function orderCount() {
    return world.services.prisma.order.count({
      where: { tenantId: world.tenantId, branchId: world.branchId },
    });
  }

  ti(
    'caixa: 10% sobre os itens com motivo e embalagem; a conta fecha no centavo',
    async () => {
      const items = 2 * BURGER + SUCO; // 6200
      const { order } = await balcao({
        discountCents: 620,
        discountPercentTenths: 100,
        discountReason: 'CLIENTE_FREQUENTE',
        surcharges: [{ name: 'Embalagem', amountCents: 300 }],
      });
      const orderId = order!.id;
      const saved = await world.services.prisma.order.findFirstOrThrow({
        where: { id: orderId, tenantId: world.tenantId },
        include: { bill: { include: { items: true } } },
      });
      expect(saved).toMatchObject({
        subtotalCents: items,
        discountCents: 620,
        discountReason: 'CLIENTE_FREQUENTE',
        discountApprovedByName: null,
        surchargeName: 'Embalagem',
        surchargeCents: 300,
        totalCents: items + 300 - 620,
      });
      const bill = saved.bill!;
      // As duas invariantes da conta: subtotal = soma das linhas, total =
      // subtotal + servico - desconto. O desconto nao alcanca o acrescimo.
      expect(bill.subtotalCents).toBe(
        bill.items.reduce((sum, item) => sum + item.totalCents, 0),
      );
      expect(bill.subtotalCents).toBe(items + 300);
      expect(bill.discountCents).toBe(620);
      expect(bill.discountReason).toBe('CLIENTE_FREQUENTE');
      expect(bill.totalCents).toBe(items + 300 - 620);
      expect(
        bill.items.find((item) => item.nameSnapshot === 'Embalagem'),
      ).toMatchObject({ orderItemId: null, totalCents: 300 });

      // A comanda com valores: DESCONTO (CLIENTE FREQUENTE) e a embalagem.
      const ticket = await world.services.prisma.kitchenTicket.findFirstOrThrow(
        {
          where: { tenantId: world.tenantId, orderId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      );
      const charge = await loadTicketCharge(world.services.prisma, {
        tenantId: world.tenantId,
        ticketId: ticket.id,
        ticketItemCount: 3,
        order: {
          id: orderId,
          origin: OrderOrigin.INTERNAL,
          channel: OrderChannel.COUNTER,
          subtotalCents: saved.subtotalCents,
          totalCents: saved.totalCents,
        },
      });
      expect(charge).toMatchObject({
        kind: 'FULL',
        subtotalCents: items,
        extras: [{ label: 'Embalagem', cents: 300 }],
        discountCents: 620,
        discountReasonText: 'CLIENTE FREQUENTE',
        approvedBy: [],
        totalCents: items + 300 - 620,
      });
    },
  );

  ti(
    'o percentual que nao bate e o desconto maior que os itens nao nascem',
    async () => {
      const before = await orderCount();
      expect(
        await refusal(
          balcao({
            discountCents: 621,
            discountPercentTenths: 100,
            discountReason: 'CORTESIA',
          }),
        ),
      ).toBe('DISCOUNT_PERCENT_MISMATCH');
      // Os itens (6200) e o limite da filial (20%) deixam o teto em 1240; acima
      // dos itens a recusa e a do desconto, nao a do limite.
      expect(
        await refusal(
          balcao({ discountCents: 6_201, discountReason: 'CORTESIA' }),
        ),
      ).toBe('DISCOUNT_OVER_ITEMS');
      expect(await refusal(balcao({ discountCents: 100 }))).toBe(
        'ADJUSTMENT_REASON_REQUIRED',
      );
      expect(await orderCount()).toBe(before);
    },
  );

  ti(
    'R$ 50,00 ou mais: sem o gerente nao nasce; com o comprovante nasce uma vez',
    async () => {
      // A filial do teste aceita ate 100% para o caso do gerente caber.
      await world.services.settings.updateBranchSettings(
        world.actors.gerente.payload,
        { defaultDiscountLimitPercent: 100 },
      );
      try {
        const before = await orderCount();
        expect(
          await refusal(
            balcao({ discountCents: 5_000, discountReason: 'ERRO_DA_CASA' }),
          ),
        ).toBe('APPROVAL_REQUIRED');
        expect(await orderCount()).toBe(before);

        const token = await grant('bill.discount.high', 6_000);
        const { order } = await balcao({
          discountCents: 5_500,
          discountReason: 'ERRO_DA_CASA',
          approvalToken: token,
        });
        const bill = await world.services.prisma.bill.findFirstOrThrow({
          where: { tenantId: world.tenantId, orderId: order!.id },
        });
        expect(bill).toMatchObject({
          discountCents: 5_500,
          discountReason: 'ERRO_DA_CASA',
          discountApprovedById: world.actors.gerente.userId,
          discountApprovedByName: gerenteName,
          totalCents: 2 * BURGER + SUCO - 5_500,
        });
        const used = await world.services.prisma.approvalGrant.findFirstOrThrow(
          {
            where: {
              tenantId: world.tenantId,
              tokenHash: createHash('sha256').update(token).digest('hex'),
            },
          },
        );
        expect(used.consumedAt).not.toBeNull();
        expect(used.consumedRef).toBe(`order:${order!.id}`);

        // O MESMO comprovante de novo: recusado, e o pedido nao nasce.
        const after = await orderCount();
        expect(
          await refusal(
            balcao({
              discountCents: 5_500,
              discountReason: 'ERRO_DA_CASA',
              approvalToken: token,
            }),
          ),
        ).toBe('APPROVAL_INVALID');
        // Acima do teto aprovado e comprovante vencido: recusados.
        const small = await grant('bill.discount.high', 5_000);
        expect(
          await refusal(
            balcao({
              discountCents: 5_001,
              discountReason: 'ERRO_DA_CASA',
              approvalToken: small,
            }),
          ),
        ).toBe('APPROVAL_INVALID');
        const expired = await grant('bill.discount.high', 6_000, caixa(), -1);
        expect(
          await refusal(
            balcao({
              discountCents: 5_000,
              discountReason: 'ERRO_DA_CASA',
              approvalToken: expired,
            }),
          ),
        ).toBe('APPROVAL_INVALID');
        // Comprovante pedido por OUTRA pessoa nao vale para o caixa.
        const other = await grant(
          'bill.discount.high',
          6_000,
          world.actors.garcom.payload,
        );
        expect(
          await refusal(
            balcao({
              discountCents: 5_000,
              discountReason: 'ERRO_DA_CASA',
              approvalToken: other,
            }),
          ),
        ).toBe('APPROVAL_INVALID');
        expect(await orderCount()).toBe(after);

        // O gerente no teclado aprova o proprio (permissao + step-up).
        const { order: own } = await balcao(
          { discountCents: 5_000, discountReason: 'CORTESIA' },
          {},
          world.actors.gerente.payload,
          gerentePermissions,
        );
        const ownBill = await world.services.prisma.bill.findFirstOrThrow({
          where: { tenantId: world.tenantId, orderId: own!.id },
        });
        expect(ownBill.discountApprovedById).toBe(world.actors.gerente.userId);
      } finally {
        await world.services.settings.updateBranchSettings(
          world.actors.gerente.payload,
          { defaultDiscountLimitPercent: 20 },
        );
      }
    },
  );

  ti(
    'pedido que nao nasce devolve o comprovante (troco impossivel depois da aprovacao)',
    async () => {
      await world.services.settings.updateBranchSettings(
        world.actors.gerente.payload,
        { defaultDiscountLimitPercent: 100 },
      );
      try {
        const token = await grant('bill.discount.high', 6_000);
        expect(
          await refusal(
            balcao(
              {
                discountCents: 5_000,
                discountReason: 'CORTESIA',
                approvalToken: token,
              },
              {
                // R$ 1,00 em dinheiro para pagar R$ 12,00: recusado DEPOIS da
                // aprovacao, dentro da mesma transacao.
                paymentIntent: {
                  paymentIntent: 'CASH_ON_DELIVERY',
                  cashTenderedCents: 100,
                },
              },
            ),
          ),
        ).not.toBe('PASSOU');
        const row = await world.services.prisma.approvalGrant.findFirstOrThrow({
          where: {
            tenantId: world.tenantId,
            tokenHash: createHash('sha256').update(token).digest('hex'),
          },
        });
        expect(row.consumedAt).toBeNull();
        // E ele ainda serve para o pedido certo.
        const { order } = await balcao({
          discountCents: 5_000,
          discountReason: 'CORTESIA',
          approvalToken: token,
        });
        expect(order?.id).toBeTruthy();
      } finally {
        await world.services.settings.updateBranchSettings(
          world.actors.gerente.payload,
          { defaultDiscountLimitPercent: 20 },
        );
      }
    },
  );

  ti(
    'desconto na conta do pedido nao passa dos itens nem come o acrescimo',
    async () => {
      await world.services.settings.updateBranchSettings(
        world.actors.gerente.payload,
        { defaultDiscountLimitPercent: 100 },
      );
      try {
        const items = 2 * BURGER + SUCO; // 6200
        const { order } = await balcao({
          surcharges: [{ name: 'Embalagem', amountCents: 300 }],
        });
        const bill = await world.services.prisma.bill.findFirstOrThrow({
          where: { tenantId: world.tenantId, orderId: order!.id },
        });
        expect(
          await refusal(
            world.services.bills.applyDiscount(caixa(), bill.id, {
              discountCents: items + 1,
              reason: 'CORTESIA',
            }),
          ),
        ).toBe('DISCOUNT_OVER_ITEMS');
        await world.services.bills.applyDiscount(caixa(), bill.id, {
          discountCents: items,
          reason: 'CORTESIA',
        });
        const after = await world.services.prisma.bill.findFirstOrThrow({
          where: { id: bill.id, tenantId: world.tenantId },
        });
        // Itens zerados; a embalagem continua cobrada.
        expect(after).toMatchObject({ discountCents: items, totalCents: 300 });
      } finally {
        await world.services.settings.updateBranchSettings(
          world.actors.gerente.payload,
          { defaultDiscountLimitPercent: 20 },
        );
      }
    },
  );

  ti(
    'duas transacoes ao mesmo tempo com o mesmo comprovante: so uma gasta',
    async () => {
      const token = await grant('bill.discount.high', 6_000);
      /*
       * A corrida no banco de verdade: duas transacoes abertas juntas, cada
       * uma gastando o MESMO comprovante. A segunda espera a trava da linha
       * e, quando a primeira confirma, o `consumedAt: null` ja nao casa.
       * (Pedidos inteiros em paralelo esgotam o pool de 2 conexoes do teste;
       * o que se prova aqui e a garantia do comprovante.)
       */
      const spend = (ref: string) =>
        world.services.prisma
          .$transaction(async (tx) => {
            const approver = await approvals.consumeWithin(tx, caixa(), {
              token,
              action: 'bill.discount.high',
              amountCents: 5_000,
              ref,
            });
            // Segura a transacao aberta para a outra chegar na mesma linha.
            await new Promise((resolve) => setTimeout(resolve, 300));
            return approver;
          })
          .then(
            () => 'PASSOU',
            (caught: unknown) => {
              const body = (
                caught as { getResponse?: () => unknown }
              ).getResponse?.() as { code?: string } | undefined;
              return body?.code ?? (caught as Error).message;
            },
          );
      const results = await Promise.all([spend('order:a'), spend('order:b')]);
      expect([...results].sort()).toEqual(['APPROVAL_INVALID', 'PASSOU']);
      const row = await world.services.prisma.approvalGrant.findFirstOrThrow({
        where: {
          tenantId: world.tenantId,
          tokenHash: createHash('sha256').update(token).digest('hex'),
        },
      });
      expect(row.consumedAt).not.toBeNull();
      expect(
        await world.services.prisma.auditLog.count({
          where: {
            tenantId: world.tenantId,
            action: 'auth.approval_used',
            entityId: row.id,
          },
        }),
      ).toBe(1);
    },
  );

  /*
   * Uma conta de MESA de verdade (a trava `Bill_origin_check` exige a sessao):
   * abre uma mesa livre pelo servico real e poe uma linha "Rodada" com o valor.
   */
  let mesasUsadas = 0;
  async function contaDaMesa(subtotalCents: number) {
    mesasUsadas += 1;
    const table = world.tables[world.tables.length - mesasUsadas];
    const session = await world.services.tableSessions.open(
      world.actors.garcom.payload,
      { tableId: table.id, partySize: 2 },
    );
    const { id: billId } = await world.services.prisma.bill.findFirstOrThrow({
      where: { tenantId: world.tenantId, tableSessionId: session.id },
      select: { id: true },
    });
    await world.services.prisma.billItem.create({
      data: {
        tenantId: world.tenantId,
        branchId: world.branchId,
        billId,
        nameSnapshot: 'Rodada',
        quantity: 1,
        unitPriceCents: subtotalCents,
        totalCents: subtotalCents,
      },
    });
    await world.services.prisma.bill.updateMany({
      where: { id: billId, tenantId: world.tenantId },
      data: { subtotalCents, totalCents: subtotalCents },
    });
    return billId;
  }

  /** `PATCH /bills/:id/discount` como o controller monta (alto = R$ 50). */
  const descontoConta = (
    billId: string,
    dto: {
      discountCents: number;
      reason?: string;
      note?: string;
      approvalToken?: string;
    },
    actor: JwtPayload = caixa(),
    permissions: string[] = caixaPermissions,
  ) => {
    const high = isHigh(dto.discountCents);
    return world.services.bills.applyDiscount(
      actor,
      billId,
      dto,
      (tx, check) =>
        approvals.authorizeWithin(tx, actor, permissions, {
          action: 'bill.discount.high',
          amountCents: dto.discountCents,
          token: dto.approvalToken ?? null,
          ref: `bill:${billId}`,
          refusal: () =>
            discountApprovalRefusal(
              discountApprovalReason(check, high, true) ?? 'HIGH_AMOUNT',
              check,
            ),
        }),
      { high },
    );
  };

  async function refusalBody(promise: Promise<unknown>) {
    const error = await promise.then(
      () => null,
      (caught: unknown) => caught,
    );
    return (
      (error as { getResponse?: () => unknown } | null)?.getResponse?.() ?? {
        code: error ? (error as Error).message : 'PASSOU',
      }
    );
  }

  ti(
    'gerente pode passar do limite: conta da mesa (PATCH /bills/:id/discount)',
    async () => {
      // Limite da filial da jornada: 20% dos itens.
      const billId = await contaDaMesa(10_000);
      // Acima do limite sem o gerente: pedir ao gerente, com o porque.
      expect(
        await refusalBody(
          descontoConta(billId, { discountCents: 2_500, reason: 'CORTESIA' }),
        ),
      ).toMatchObject({
        code: 'APPROVAL_REQUIRED',
        reason: 'OVER_BRANCH_LIMIT',
        limitPercent: 20,
        discountPercent: 25,
        message:
          'Desconto de 25% passa do limite de 20% da filial: precisa do gerente.',
      });
      // Dentro do limite o caixa da sozinho.
      await descontoConta(billId, { discountCents: 2_000, reason: 'CORTESIA' });
      // Comprovante com teto menor que o desconto: recusado.
      const pequeno = await grant('bill.discount.high', 2_000);
      expect(
        await refusalBody(
          descontoConta(billId, {
            discountCents: 2_500,
            reason: 'CORTESIA',
            approvalToken: pequeno,
          }),
        ),
      ).toMatchObject({ code: 'APPROVAL_INVALID' });
      // Com o comprovante, ate 100% dos itens; a conta guarda a marca.
      const cheio = await grant('bill.discount.high', 10_000);
      await descontoConta(billId, {
        discountCents: 10_000,
        reason: 'ERRO_DA_CASA',
        approvalToken: cheio,
      });
      expect(
        await world.services.prisma.bill.findFirstOrThrow({
          where: { id: billId, tenantId: world.tenantId },
        }),
      ).toMatchObject({
        discountCents: 10_000,
        discountOverLimit: true,
        discountApprovedByName: gerenteName,
        totalCents: 0,
      });
      // O gerente no teclado, com o step-up dele, tambem passa.
      const outra = await contaDaMesa(10_000);
      await descontoConta(
        outra,
        { discountCents: 3_000, reason: 'CORTESIA' },
        world.actors.gerente.payload,
        gerentePermissions,
      );
      // Descontos desligados: nem com o comprovante.
      await world.services.settings.updateBranchSettings(
        world.actors.gerente.payload,
        { allowDiscounts: false },
      );
      try {
        const token = await grant('bill.discount.high', 10_000);
        expect(
          await refusalBody(
            descontoConta(outra, {
              discountCents: 5_000,
              reason: 'CORTESIA',
              approvalToken: token,
            }),
          ),
        ).toMatchObject({ code: 'BILL_DISCOUNTS_DISABLED' });
      } finally {
        await world.services.settings.updateBranchSettings(
          world.actors.gerente.payload,
          { allowDiscounts: true },
        );
      }
    },
  );

  ti('gerente pode passar do limite: criacao do pedido', async () => {
    const items = 2 * BURGER + SUCO; // 6200; 20% = 1240
    const before = await orderCount();
    expect(
      await refusalBody(
        balcao({ discountCents: 1_241, discountReason: 'CORTESIA' }),
      ),
    ).toMatchObject({
      code: 'APPROVAL_REQUIRED',
      reason: 'OVER_BRANCH_LIMIT',
      limitPercent: 20,
    });
    const pequeno = await grant('bill.discount.high', 2_000);
    expect(
      await refusal(
        balcao({
          discountCents: 3_000,
          discountReason: 'CORTESIA',
          approvalToken: pequeno,
        }),
      ),
    ).toBe('APPROVAL_INVALID');
    expect(await orderCount()).toBe(before);

    // Dentro do limite: o caixa sozinho.
    await balcao({ discountCents: 1_240, discountReason: 'CORTESIA' });
    // Com o comprovante: 100% dos itens.
    const cheio = await grant('bill.discount.high', items);
    const { order } = await balcao({
      discountCents: items,
      discountReason: 'ERRO_DA_CASA',
      approvalToken: cheio,
    });
    expect(
      await world.services.prisma.bill.findFirstOrThrow({
        where: { tenantId: world.tenantId, orderId: order!.id },
      }),
    ).toMatchObject({
      discountCents: items,
      discountOverLimit: true,
      discountApprovedByName: gerenteName,
      totalCents: 0,
    });
    // O gerente com o step-up dele.
    await balcao(
      { discountCents: 3_000, discountReason: 'CORTESIA' },
      {},
      world.actors.gerente.payload,
      gerentePermissions,
    );
    // Descontos desligados: nem com o comprovante.
    await world.services.settings.updateBranchSettings(
      world.actors.gerente.payload,
      { allowDiscounts: false },
    );
    try {
      const token = await grant('bill.discount.high', items);
      expect(
        await refusal(
          balcao({
            discountCents: 3_000,
            discountReason: 'CORTESIA',
            approvalToken: token,
          }),
        ),
      ).toBe('BILL_DISCOUNTS_DISABLED');
    } finally {
      await world.services.settings.updateBranchSettings(
        world.actors.gerente.payload,
        { allowDiscounts: true },
      );
    }
  });

  const servico = (
    billId: string,
    dto: {
      servicePercent: number | null;
      reason?: string;
      note?: string;
      approvalToken?: string;
    },
    actor: JwtPayload = caixa(),
    permissions: string[] = caixaPermissions,
  ) =>
    world.services.bills.adjustService(actor, billId, dto, (tx, percent) =>
      approvals.authorizeWithin(tx, actor, permissions, {
        action: 'bill.service.adjust',
        amountCents: percent,
        token: dto.approvalToken ?? null,
        ref: `bill:${billId}`,
      }),
    );

  ti(
    'servico da conta: o caixa tira com motivo; outro % e do gerente',
    async () => {
      const billId = await contaDaMesa(12_990);

      expect(await refusal(servico(billId, { servicePercent: 0 }))).toBe(
        'ADJUSTMENT_REASON_REQUIRED',
      );
      const semServico = await servico(billId, {
        servicePercent: 0,
        reason: 'CORTESIA',
      });
      expect(semServico).toMatchObject({
        serviceFeeOverridePercent: 0,
        serviceFeeCents: 0,
        serviceReason: 'CORTESIA',
        serviceApprovedByName: null,
        totalCents: 12_990,
      });

      // 15% pelo caixa sozinho: precisa do gerente.
      expect(
        await refusal(
          servico(billId, { servicePercent: 15, reason: 'CLIENTE_FREQUENTE' }),
        ),
      ).toBe('APPROVAL_REQUIRED');
      // Comprovante de 10% nao vale para 15% (o servico e valor exato).
      const ten = await grant('bill.service.adjust', 10);
      expect(
        await refusal(
          servico(billId, {
            servicePercent: 15,
            reason: 'CLIENTE_FREQUENTE',
            approvalToken: ten,
          }),
        ),
      ).toBe('APPROVAL_INVALID');
      const fifteen = await grant('bill.service.adjust', 15);
      const comServico = await servico(billId, {
        servicePercent: 15,
        reason: 'CLIENTE_FREQUENTE',
        approvalToken: fifteen,
      });
      // round(12990 * 15%) = 1948,5 -> 1949 (meio centavo sobe).
      expect(comServico).toMatchObject({
        serviceFeeOverridePercent: 15,
        serviceFeeCents: 1_949,
        serviceApprovedByName: gerenteName,
        totalCents: 12_990 + 1_949,
      });

      // Volta ao da casa (a filial da jornada cobra 0%), sem motivo.
      const daCasa = await servico(billId, { servicePercent: null });
      expect(daCasa).toMatchObject({
        serviceFeeOverridePercent: null,
        serviceReason: null,
        serviceFeeCents: 0,
        totalCents: 12_990,
      });
    },
  );

  ti(
    'servico tirado pelo caixa continua tirado quando o garcom lanca outro item',
    async () => {
      // A casa cobra 10%: e o que o recalculo do pedido aplicaria por cima.
      await world.services.settings.updateBranchSettings(
        world.actors.gerente.payload,
        { serviceFeePercent: 10 },
      );
      try {
        const garcom = world.actors.garcom;
        const seated = await seatTableWithDraftOrder(
          world,
          garcom,
          world.tables[0].code,
          [{ productId: world.menu.products.burgerId, quantity: 1 }],
        );
        await world.services.orders.send(garcom.payload, seated.orderId, {});
        const comServico = await world.services.prisma.bill.findFirstOrThrow({
          where: { id: seated.billId, tenantId: world.tenantId },
        });
        expect(comServico.serviceFeeCents).toBe(Math.round(BURGER * 0.1));

        await servico(seated.billId, { servicePercent: 0, reason: 'CORTESIA' });

        // O garcom lanca mais um item NA MESMA MESA, pela rota do pedido.
        const order = await world.services.orders.create(garcom.payload, {
          tableSessionId: seated.sessionId,
        });
        await world.services.orders.addItem(garcom.payload, order.id, {
          productId: world.menu.products.sucoId,
          quantity: 1,
        });
        await world.services.orders.send(garcom.payload, order.id, {});

        const depois = await world.services.prisma.bill.findFirstOrThrow({
          where: { id: seated.billId, tenantId: world.tenantId },
        });
        expect(depois).toMatchObject({
          subtotalCents: BURGER + SUCO,
          serviceFeeOverridePercent: 0,
          serviceFeeCents: 0,
          totalCents: BURGER + SUCO,
        });
      } finally {
        await world.services.settings.updateBranchSettings(
          world.actors.gerente.payload,
          { serviceFeePercent: 0 },
        );
      }
    },
  );

  ti(
    'repetir o servico e o desconto da conta e seguro: valor absoluto, nunca soma',
    async () => {
      const billId = await contaDaMesa(10_000);
      const primeira = await servico(billId, {
        servicePercent: 0,
        reason: 'CORTESIA',
      });
      const repetida = await servico(billId, {
        servicePercent: 0,
        reason: 'CORTESIA',
      });
      expect(repetida).toMatchObject({
        serviceFeeOverridePercent: 0,
        serviceFeeCents: 0,
        totalCents: primeira.totalCents,
      });
      // Com o gerente: a primeira gasta o comprovante; repetir com ELE de novo
      // (sem o recibo da idempotencia) e recusado e a conta nao muda.
      const doze = await grant('bill.service.adjust', 12);
      const com = await servico(billId, {
        servicePercent: 12,
        reason: 'CLIENTE_FREQUENTE',
        approvalToken: doze,
      });
      expect(com).toMatchObject({ serviceFeeCents: 1_200, totalCents: 11_200 });
      expect(
        await refusal(
          servico(billId, {
            servicePercent: 12,
            reason: 'CLIENTE_FREQUENTE',
            approvalToken: doze,
          }),
        ),
      ).toBe('APPROVAL_INVALID');
      expect(
        await world.services.prisma.bill.findFirstOrThrow({
          where: { id: billId, tenantId: world.tenantId },
        }),
      ).toMatchObject({ serviceFeeCents: 1_200, totalCents: 11_200 });

      // O desconto da conta tambem e absoluto: repetir nao desconta duas vezes.
      await descontoConta(billId, { discountCents: 1_000, reason: 'CORTESIA' });
      await descontoConta(billId, { discountCents: 1_000, reason: 'CORTESIA' });
      expect(
        await world.services.prisma.bill.findFirstOrThrow({
          where: { id: billId, tenantId: world.tenantId },
        }),
      ).toMatchObject({ discountCents: 1_000, totalCents: 10_200 });
    },
  );

  ti('desconto da conta guarda o motivo e o gerente que aprovou', async () => {
    const billId = await contaDaMesa(30_000);
    const token = await grant('bill.discount.high', 6_000);
    await descontoConta(billId, {
      discountCents: 6_000,
      reason: 'OUTRO',
      note: 'Aniversario',
      approvalToken: token,
    });
    const bill = await world.services.prisma.bill.findFirstOrThrow({
      where: { id: billId, tenantId: world.tenantId },
    });
    expect(bill).toMatchObject({
      discountCents: 6_000,
      discountReason: 'OUTRO',
      discountNote: 'Aniversario',
      discountApprovedByName: gerenteName,
      totalCents: 24_000,
    });
    // OUTRO sem nota de 3 letras: recusado, a conta fica como estava.
    expect(
      await refusal(
        world.services.bills.applyDiscount(caixa(), billId, {
          discountCents: 1_000,
          reason: 'OUTRO',
          note: 'ok',
        }),
      ),
    ).toBe('ADJUSTMENT_NOTE_REQUIRED');

    // Fechada, ela entra no relatorio de descontos por motivo e por gerente.
    await world.services.prisma.bill.updateMany({
      where: { id: billId, tenantId: world.tenantId },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    const report = await world.services.reports.discounts(
      world.actors.gerente.payload,
      new ReportQueryDto(),
    );
    expect(report.byReason).toContainEqual({
      reason: 'OUTRO',
      cents: 6_000,
      count: 1,
    });
    expect(
      report.byApprover.find((row) => row.approverName === gerenteName)?.cents,
    ).toBeGreaterThanOrEqual(6_000);
    expect(report.totalCents).toBe(
      report.byReason.reduce((total, row) => total + row.cents, 0),
    );
  });
});
