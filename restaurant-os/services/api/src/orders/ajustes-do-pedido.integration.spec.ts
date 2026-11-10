import { OrderChannel, OrderOrigin } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ApprovalGrantService } from '../auth/approval-grant.service';
import type { JwtPayload } from '../auth/auth.types';
import { loadTicketCharge } from '../documents/ticket-charge';
import { ReportQueryDto } from '../reports/dto/report-query.dto';
import { defineTenantIntegrationTest } from '../testing/tenant-integration-harness';
import {
  createJourneyWorld,
  JOURNEY_MENU,
  type JourneyWorld,
} from '../journey/journey-harness';
import { panelAdjustmentsFrom } from './panel-adjustments-input';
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
  });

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

  async function contaDaMesa(subtotalCents: number) {
    const billId = randomUUID();
    await world.services.prisma.bill.create({
      data: {
        id: billId,
        tenantId: world.tenantId,
        branchId: world.branchId,
        channel: OrderChannel.DINE_IN,
        subtotalCents,
        totalCents: subtotalCents,
        items: {
          create: [
            {
              tenantId: world.tenantId,
              branchId: world.branchId,
              nameSnapshot: 'Rodada',
              quantity: 1,
              unitPriceCents: subtotalCents,
              totalCents: subtotalCents,
            },
          ],
        },
      },
    });
    return billId;
  }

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

  ti('desconto da conta guarda o motivo e o gerente que aprovou', async () => {
    const billId = await contaDaMesa(30_000);
    const token = await grant('bill.discount.high', 6_000);
    await world.services.bills.applyDiscount(
      caixa(),
      billId,
      { discountCents: 6_000, reason: 'OUTRO', note: 'Aniversario' },
      (tx) =>
        approvals.consumeWithin(tx, caixa(), {
          token,
          action: 'bill.discount.high',
          amountCents: 6_000,
          ref: `bill:${billId}`,
        }),
    );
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
