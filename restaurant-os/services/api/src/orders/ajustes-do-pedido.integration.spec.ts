import { OrderChannel, OrderOrigin, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { ApprovalGrantService } from '../auth/approval-grant.service';
import { MfaService } from '../auth/mfa.service';
import { MfaFactorType } from '../auth/dto/mfa.dto';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { BillsController } from '../bills/bills.controller';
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
  /** As mesas desta suite, uma por teste de mesa (`proximaMesa`). */
  const mesasLivres: Array<{ id: string; code: string }> = [];
  const proximaMesa = () => {
    const mesa = mesasLivres.shift();
    if (!mesa) throw new Error('Acabaram as mesas da suite de ajustes.');
    return mesa;
  };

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
    // Mesas proprias desta suite: a jornada semeia poucas, e cada teste de
    // mesa precisa de uma livre.
    await world.services.prisma.restaurantTable.createMany({
      data: Array.from({ length: 16 }, (_, index) => ({
        tenantId: world.tenantId,
        branchId: world.branchId,
        code: `AJ-${String(index + 1).padStart(2, '0')}`,
        capacity: 4,
      })),
    });
    const extras = await world.services.prisma.restaurantTable.findMany({
      where: {
        tenantId: world.tenantId,
        branchId: world.branchId,
        code: { startsWith: 'AJ-' },
      },
      orderBy: { code: 'asc' },
      select: { id: true, code: true },
    });
    world.tables.push(...extras);
    mesasLivres.push(...extras);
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
  ti(
    'POST /auth/step-up/approve de verdade: codigo errado trava so as aprovacoes, nunca o login do gerente',
    async () => {
      const prisma = world.services.prisma;
      const gerenteId = world.actors.gerente.userId;
      // O app do gerente: so o TOTP e a cifra sao dublados (o relogio do
      // TOTP nao e deterministico); a trava, o passo de tempo e o comprovante
      // vao ao banco de verdade.
      const CODE = CODES.agora;
      const { real } = await gerenteDeVerdade();

      // A lista: so id, nome e cargo; o gerente (com app) aparece.
      const approvers = await real.listApprovers(caixa(), 'bill.discount.high');
      const row = approvers.find((item) => item.id === gerenteId);
      expect(row).toBeDefined();
      expect(Object.keys(row!).sort()).toEqual(['id', 'name', 'role']);

      const before = await prisma.user.findFirstOrThrow({
        where: { tenantId: world.tenantId, id: gerenteId },
        select: { failedLoginAttempts: true, loginLockedUntil: true },
      });
      const input = {
        approverUserId: gerenteId,
        action: 'bill.discount.high',
        amountCents: 6_000,
      };
      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect(
          await refusal(real.approve(caixa(), { ...input, code: '000000' })),
        ).toBe('MFA_FACTOR_INVALID');
      }
      // O sexto, mesmo com o codigo CERTO: o par caixa x gerente travou.
      const locked = (await refusalBody(
        real.approve(caixa(), { ...input, code: CODE }),
      )) as { code: string; retryAfterSeconds: number };
      expect(locked.code).toBe('APPROVALS_TEMPORARILY_LOCKED');
      expect(locked.retryAfterSeconds).toBeGreaterThan(0);

      // O login do gerente nao mudou nada.
      expect(
        await prisma.user.findFirstOrThrow({
          where: { tenantId: world.tenantId, id: gerenteId },
          select: { failedLoginAttempts: true, loginLockedUntil: true },
        }),
      ).toEqual(before);
      // A trilha diz quem digitou: as 5 falhas sao do caixa, contra o gerente.
      const falhas = await prisma.auditLog.findMany({
        where: {
          tenantId: world.tenantId,
          action: 'auth.approval_failed',
          entityId: gerenteId,
        },
        select: { userId: true, metadata: true },
      });
      expect(falhas).toHaveLength(5);
      expect(
        falhas.every((item) => item.userId === world.actors.caixa.userId),
      ).toBe(true);
      expect(falhas[0].metadata).toMatchObject({
        action: 'bill.discount.high',
        amountCents: 6_000,
        approverUserId: gerenteId,
        requestedByUserId: world.actors.caixa.userId,
      });

      // Outra pessoa pedindo ao mesmo gerente nao esta travada (so o par).
      const gerente = world.actors.gerente.payload;
      const ok = await real.approve(gerente, { ...input, code: CODE });
      expect(ok).toMatchObject({
        action: 'bill.discount.high',
        maxAmountCents: 6_000,
        approver: { id: gerenteId },
      });
      // O mesmo codigo nao aprova duas vezes (passo de tempo consumido): e
      // REPETICAO, nao palpite - MFA_CODE_ALREADY_USED, sem contar na trava.
      // Seis repeticoes seguidas nao travam o par (gerente x gerente).
      for (let attempt = 0; attempt < 6; attempt += 1) {
        expect(
          await refusal(real.approve(gerente, { ...input, code: CODE })),
        ).toBe('MFA_CODE_ALREADY_USED');
      }
      const reused = await prisma.auditLog.count({
        where: {
          tenantId: world.tenantId,
          action: 'auth.approval_code_reused',
          entityId: gerenteId,
          userId: gerenteId,
        },
      });
      expect(reused).toBe(6);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId: world.tenantId,
            action: 'auth.approval_failed',
            entityId: gerenteId,
            userId: gerenteId,
          },
        }),
      ).toBe(0);
      // Nenhuma das repeticoes aprovou: so o primeiro comprovante existe.
      expect(
        await prisma.approvalGrant.count({
          where: {
            tenantId: world.tenantId,
            approverUserId: gerenteId,
            // So os pedidos DESTE teste (o gerente pedindo a si mesmo); os
            // outros testes semeiam comprovantes pedidos pelo caixa/garcom.
            requestedByUserId: gerenteId,
          },
        }),
      ).toBe(1);
      const granted = await prisma.auditLog.findFirstOrThrow({
        where: { tenantId: world.tenantId, action: 'auth.approval_granted' },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      });
      expect(granted.metadata).toMatchObject({ selfApproved: true });
    },
  );

  /**
   * O app do gerente de verdade: so o TOTP e a cifra sao dublados (o relogio
   * do TOTP nao e deterministico). Cada codigo vale num passo de tempo (o app
   * mostra o proximo a cada 30 s): `agora` e o passo atual, os outros sao os
   * proximos. A trava, o passo consumido e o comprovante vao ao banco.
   */
  const CODES = {
    agora: '246810',
    proximo: '135791',
    depois: '975310',
    maisTarde: '864200',
    amanha: '111222',
    depoisDeAmanha: '333444',
    ultimo: '555666',
    semana: '777888',
  } as const;
  const OFFSET: Record<string, number> = {
    [CODES.agora]: 0,
    [CODES.proximo]: 1,
    [CODES.depois]: 2,
    [CODES.maisTarde]: 3,
    [CODES.amanha]: 4,
    [CODES.depoisDeAmanha]: 5,
    [CODES.ultimo]: 6,
    [CODES.semana]: 7,
  };
  let gerenteMfa: { real: ApprovalGrantService; mfa: MfaService } | null = null;
  async function gerenteDeVerdade() {
    if (gerenteMfa) return gerenteMfa;
    const prisma = world.services.prisma;
    const gerenteId = world.actors.gerente.userId;
    const totp = {
      verify: ({
        token,
        afterTimeStep,
      }: {
        token: string;
        afterTimeStep?: number;
      }) => {
        const offset = OFFSET[token];
        const timeStep = Math.floor(Date.now() / 30_000) + (offset ?? 0);
        return Promise.resolve(
          offset !== undefined && (afterTimeStep ?? -1) < timeStep
            ? { valid: true, timeStep }
            : { valid: false },
        );
      },
    };
    const crypto = { decrypt: () => 'segredo', needsRotation: () => false };
    const mfa = new MfaService(
      prisma,
      { get: (_key: string, fallback?: unknown) => fallback } as never,
      crypto as never,
      totp as never,
    );
    const real = new ApprovalGrantService(prisma, world.services.users, mfa, {
      require: () => Promise.resolve(),
    } as never);
    await prisma.multiFactorCredential.deleteMany({
      where: { userId: gerenteId },
    });
    await prisma.multiFactorCredential.create({
      data: {
        userId: gerenteId,
        secretCiphertext: Buffer.from('x'),
        secretIv: Buffer.alloc(12),
        secretAuthTag: Buffer.alloc(16),
        keyVersion: 1,
      },
    });
    gerenteMfa = { real, mfa };
    return gerenteMfa;
  }

  /** Envelhece TODAS as falhas de aprovacao do gerente (fora das janelas). */
  async function envelhecerFalhas(ms: number) {
    await world.services.prisma.auditLog.updateMany({
      where: {
        tenantId: world.tenantId,
        action: 'auth.approval_failed',
        entityId: world.actors.gerente.userId,
      },
      data: { createdAt: new Date(Date.now() - ms) },
    });
  }

  const pedidoDeAprovacao = (code: string) => ({
    approverUserId: world.actors.gerente.userId,
    action: 'bill.discount.high',
    amountCents: 6_000,
    code,
  });

  ti(
    'a trava do par destrava sozinha depois de 15 min (a janela vale de verdade)',
    async () => {
      const { real } = await gerenteDeVerdade();
      await envelhecerFalhas(25 * 60 * 60_000);
      // 5 falhas do caixa AGORA: o par trava.
      await world.services.prisma.auditLog.createMany({
        data: Array.from({ length: 5 }, () => ({
          tenantId: world.tenantId,
          branchId: world.branchId,
          userId: world.actors.caixa.userId,
          action: 'auth.approval_failed',
          entity: 'User',
          entityId: world.actors.gerente.userId,
        })),
      });
      expect(
        await refusalBody(
          real.approve(caixa(), pedidoDeAprovacao(CODES.proximo)),
        ),
      ).toMatchObject({ code: 'APPROVALS_TEMPORARILY_LOCKED', lock: 'PAIR' });
      // As mesmas 5 falhas, 16 min atras: fora da janela, o par destrava.
      await envelhecerFalhas(16 * 60_000);
      await expect(
        real.approve(caixa(), pedidoDeAprovacao(CODES.proximo)),
      ).resolves.toMatchObject({ action: 'bill.discount.high' });
    },
  );

  ti(
    'rajada paralela de 30 tentativas para o mesmo gerente: ninguem espera a trava, nenhuma conexao presa (T1)',
    async () => {
      const { real } = await gerenteDeVerdade();
      await envelhecerFalhas(25 * 60 * 60_000);
      const inicio = new Date();
      const quem = [
        world.actors.caixa.payload,
        world.actors.garcom.payload,
        world.actors.cozinha.payload,
        world.actors.gerente.payload,
      ];
      const medidas = await Promise.all(
        Array.from({ length: 30 }, async (_, index) => {
          const t0 = Date.now();
          const code = await refusal(
            real.approve(quem[index % 4], pedidoDeAprovacao('000000')),
          );
          return { code, ms: Date.now() - t0 };
        }),
      );
      const codes = medidas.map((row) => row.code);
      // Toda resposta e uma das tres; nenhuma e erro de conexao ou de pool.
      for (const code of codes) {
        expect([
          'MFA_FACTOR_INVALID',
          'APPROVAL_IN_PROGRESS',
          'APPROVALS_TEMPORARILY_LOCKED',
        ]).toContain(code);
      }
      // Quem nao pegou a trava saiu na hora: ha 409, e ninguem esperou.
      expect(codes).toContain('APPROVAL_IN_PROGRESS');
      const maisLenta = Math.max(...medidas.map((row) => row.ms));
      expect(maisLenta).toBeLessThan(1_500);
      // So as verificadas e erradas contam.
      const verificadas = codes.filter((code) => code === 'MFA_FACTOR_INVALID');
      expect(verificadas.length).toBeLessThanOrEqual(10);
      expect(
        await world.services.prisma.auditLog.count({
          where: {
            tenantId: world.tenantId,
            action: 'auth.approval_failed',
            entityId: world.actors.gerente.userId,
            createdAt: { gte: inicio },
          },
        }),
      ).toBe(verificadas.length);
      console.log(
        `[T1] 30 em paralelo: ${verificadas.length} verificadas, ` +
          `${codes.filter((code) => code === 'APPROVAL_IN_PROGRESS').length} em andamento (409), ` +
          `${codes.filter((code) => code === 'APPROVALS_TEMPORARILY_LOCKED').length} travadas; a mais lenta ${maisLenta} ms`,
      );
    },
  );

  ti(
    'duas aprovacoes legitimas ao mesmo tempo: a segunda leva 409 e passa na repeticao (T1)',
    async () => {
      const { real } = await gerenteDeVerdade();
      await envelhecerFalhas(25 * 60 * 60_000);
      const chave = `approval:${world.tenantId}:${world.actors.gerente.userId}`;
      // A outra aprovacao, em andamento: segura a trava do gerente.
      let liberar!: () => void;
      const segura = new Promise<void>((resolve) => {
        liberar = resolve;
      });
      let pegou!: () => void;
      const pegouATrava = new Promise<void>((resolve) => {
        pegou = resolve;
      });
      const outra = world.services.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${chave}, 0)) IS NULL AS "locked"`,
          );
          pegou();
          await segura;
        },
        { timeout: 10_000 },
      );
      await pegouATrava;
      const t0 = Date.now();
      expect(
        await refusalBody(
          real.approve(
            world.actors.garcom.payload,
            pedidoDeAprovacao(CODES.depois),
          ),
        ),
      ).toMatchObject({ code: 'APPROVAL_IN_PROGRESS', retryAfterSeconds: 1 });
      expect(Date.now() - t0).toBeLessThan(1_000);
      liberar();
      await outra;
      // O mesmo codigo nao foi gasto: a repeticao passa.
      await expect(
        real.approve(
          world.actors.garcom.payload,
          pedidoDeAprovacao(CODES.depois),
        ),
      ).resolves.toMatchObject({ action: 'bill.discount.high' });
    },
  );

  ti(
    'teto diario: aprovacao concedida NAO zera; so a presenca do gerente zera; a trava grava uma linha so (T2, T3)',
    async () => {
      const { real, mfa } = await gerenteDeVerdade();
      const gerenteId = world.actors.gerente.userId;
      await envelhecerFalhas(25 * 60 * 60_000);
      // Presenca do gerente ha 1 h (step-up proprio), e depois dela 19 erros
      // ha 30 min (fora da janela de 15 min, dentro das 24 h).
      await mfa.stepUp(world.actors.gerente.payload, {
        type: MfaFactorType.TOTP,
        code: CODES.maisTarde,
      });
      await world.services.prisma.auditLog.updateMany({
        where: {
          tenantId: world.tenantId,
          userId: gerenteId,
          action: 'auth.mfa_step_up',
        },
        data: { createdAt: new Date(Date.now() - 60 * 60_000) },
      });
      await world.services.prisma.auditLog.createMany({
        data: Array.from({ length: 19 }, () => ({
          tenantId: world.tenantId,
          branchId: world.branchId,
          userId: world.actors.garcom.userId,
          action: 'auth.approval_failed',
          entity: 'User',
          entityId: gerenteId,
          createdAt: new Date(Date.now() - 30 * 60_000),
        })),
      });
      // Uma aprovacao LEGITIMA concedida no meio (o gerente digita o codigo).
      await expect(
        real.approve(caixa(), pedidoDeAprovacao(CODES.amanha)),
      ).resolves.toMatchObject({ action: 'bill.discount.high' });
      // Ela nao zerou o teto: o 20o erro trava (DAILY).
      const inicio = new Date();
      expect(
        await refusal(real.approve(caixa(), pedidoDeAprovacao('000000'))),
      ).toBe('MFA_FACTOR_INVALID');
      expect(
        await refusalBody(
          real.approve(
            world.actors.garcom.payload,
            pedidoDeAprovacao('000000'),
          ),
        ),
      ).toMatchObject({
        code: 'APPROVALS_TEMPORARILY_LOCKED',
        lock: 'DAILY',
        message:
          'Aprovações deste gerente travadas por segurança. Ele destrava entrando na conta dele.',
      });
      // Mais 10 tentativas com a trava ativa: a trilha da trava continua com
      // UMA linha (a da transicao), e nenhuma falha a mais.
      for (let attempt = 0; attempt < 10; attempt += 1) {
        expect(
          await refusal(
            real.approve(
              world.actors.cozinha.payload,
              pedidoDeAprovacao('000000'),
            ),
          ),
        ).toBe('APPROVALS_TEMPORARILY_LOCKED');
      }
      expect(
        await world.services.prisma.auditLog.count({
          where: {
            tenantId: world.tenantId,
            action: 'auth.approvals_locked',
            entityId: gerenteId,
            createdAt: { gte: inicio },
          },
        }),
      ).toBe(1);
      expect(
        await world.services.prisma.auditLog.count({
          where: {
            tenantId: world.tenantId,
            action: 'auth.approval_failed',
            entityId: gerenteId,
            createdAt: { gte: inicio },
          },
        }),
      ).toBe(1);
      // O gerente prova presenca na conta dele (step-up proprio): destrava.
      await mfa.stepUp(world.actors.gerente.payload, {
        type: MfaFactorType.TOTP,
        code: CODES.depoisDeAmanha,
      });
      await expect(
        real.approve(caixa(), pedidoDeAprovacao(CODES.ultimo)),
      ).resolves.toMatchObject({ action: 'bill.discount.high' });
    },
  );

  ti(
    'o teto diario vale 24 h corridas: 20 falhas ha 25 h nao travam; 20 ha 23 h travam',
    async () => {
      const { real } = await gerenteDeVerdade();
      const gerenteId = world.actors.gerente.userId;
      const prisma = world.services.prisma;
      const longe = new Date(Date.now() - 48 * 60 * 60_000);
      // Estado limpo: nenhuma falha e nenhuma presenca do gerente nas
      // ultimas 48 h (sem presenca, so o limite de 24 h decide).
      await envelhecerFalhas(48 * 60 * 60_000);
      await prisma.auditLog.updateMany({
        where: {
          tenantId: world.tenantId,
          userId: gerenteId,
          action: { in: ['auth.mfa_step_up', 'auth.login'] },
        },
        data: { createdAt: longe },
      });
      const falhas = (horas: number) =>
        prisma.auditLog.createMany({
          data: Array.from({ length: 20 }, () => ({
            tenantId: world.tenantId,
            branchId: world.branchId,
            userId: world.actors.garcom.userId,
            action: 'auth.approval_failed',
            entity: 'User',
            entityId: gerenteId,
            createdAt: new Date(Date.now() - horas * 60 * 60_000),
          })),
        });
      // 20 falhas ha 25 h: fora das 24 h, o gerente NAO esta travado.
      await falhas(25);
      await expect(
        real.approve(caixa(), pedidoDeAprovacao(CODES.semana)),
      ).resolves.toMatchObject({ action: 'bill.discount.high' });
      // O espelho: 20 falhas ha 23 h, dentro das 24 h: travado (DAILY).
      await falhas(23);
      expect(
        await refusalBody(real.approve(caixa(), pedidoDeAprovacao('000000'))),
      ).toMatchObject({ code: 'APPROVALS_TEMPORARILY_LOCKED', lock: 'DAILY' });
    },
  );

  /*
   * N11 (revisao do #527): a propria permissao do gerente para trocar a taxa
   * e o servico pede o step-up recente dele, com a POLITICA REAL (na conta
   * real todos operam com o login do dono; so o codigo prova que e ele).
   */
  ti(
    'taxa e servico pela propria permissao: sem step-up recusa; com step-up ou comprovante proprio passa',
    async () => {
      const { mfa, real } = await gerenteDeVerdade();
      const policy = new FinancialStepUpPolicy(
        { get: (_key: string, fallback?: unknown) => fallback } as never,
        mfa,
      );
      const comPolitica = new ApprovalGrantService(
        world.services.prisma,
        world.services.users,
        mfa,
        policy,
      );
      const gerente = world.actors.gerente.payload;
      const comStepUp = {
        ...gerente,
        mfaVerifiedAt: Math.floor(Date.now() / 1000),
        amr: ['pwd', 'mfa'],
      } as JwtPayload;
      const gerenteId = world.actors.gerente.userId;

      // A lista de quem aprova traz o proprio gerente logado (conta de um
      // login so: ele aprova a si mesmo pela rota, com `selfApproved`).
      expect(
        (await real.listApprovers(gerente, 'order.delivery_fee.override')).map(
          (row) => row.id,
        ),
      ).toContain(gerenteId);

      // TAXA: dentro da transacao do pedido, como `POST /delivery` faz.
      const taxa = (actor: JwtPayload, token: string | null) =>
        world.services.prisma.$transaction((tx) =>
          comPolitica.authorizeWithin(tx, actor, gerentePermissions, {
            action: 'order.delivery_fee.override',
            amountCents: 0,
            token,
            ref: 'order:prova-n11',
          }),
        );
      expect(await refusal(taxa(gerente, null))).toBe('MFA_STEP_UP_REQUIRED');
      await expect(taxa(comStepUp, null)).resolves.toMatchObject({
        id: gerenteId,
      });
      const proprio = await grant('order.delivery_fee.override', 0, gerente);
      await expect(taxa(gerente, proprio)).resolves.toMatchObject({
        id: gerenteId,
      });

      // SERVICO: outro % que nao e o da casa (a jornada cobra 0%).
      const billId = await contaDaMesa(10_000);
      const servicoProprio = (
        actor: JwtPayload,
        percent: number,
        approvalToken?: string,
      ) =>
        world.services.bills.adjustService(
          actor,
          billId,
          {
            servicePercent: percent,
            reason: 'CLIENTE_FREQUENTE',
            approvalToken,
          },
          (tx, value) =>
            comPolitica.authorizeWithin(tx, actor, gerentePermissions, {
              action: 'bill.service.adjust',
              amountCents: value,
              token: approvalToken ?? null,
              ref: `bill:${billId}`,
            }),
        );
      expect(await refusal(servicoProprio(gerente, 15))).toBe(
        'MFA_STEP_UP_REQUIRED',
      );
      await expect(servicoProprio(comStepUp, 15)).resolves.toMatchObject({
        serviceFeeOverridePercent: 15,
        serviceApprovedById: gerenteId,
      });
      const doze = await grant('bill.service.adjust', 12, gerente);
      await expect(servicoProprio(gerente, 12, doze)).resolves.toMatchObject({
        serviceFeeOverridePercent: 12,
      });
      // "Sem servico" continua do caixa, sem codigo.
      await expect(servicoProprio(gerente, 0)).resolves.toMatchObject({
        serviceFeeOverridePercent: 0,
      });
      expect(
        await world.services.prisma.auditLog.count({
          where: {
            tenantId: world.tenantId,
            action: 'auth.approval_self',
            userId: gerenteId,
            metadata: { path: ['ref'], equals: 'order:prova-n11' },
          },
        }),
      ).toBe(1);
    },
  );

  ti(
    'a trilha dos ajustes na criacao passa pela redacao: a nota livre sai redigida',
    async () => {
      const { order } = await balcao({
        discountCents: 620,
        discountReason: 'OUTRO',
        discountNote: 'Aniversario do Joao da Silva',
      });
      const trilha = await world.services.prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId: world.tenantId,
          action: 'order.adjustments_applied',
          entityId: order!.id,
        },
        select: { metadata: true },
      });
      expect(JSON.stringify(trilha.metadata)).not.toContain('Joao');
      expect(trilha.metadata).toMatchObject({
        discountReason: 'OUTRO',
        note: '<redigido>',
      });
    },
  );

  ti(
    'pagar e fechar NUNCA recusam por desconto, mesmo com subtotal gravado defasado',
    async () => {
      const billId = await contaDaMesa(10_000);
      // Dado antigo/correcao manual: subtotal gravado maior que as linhas e
      // desconto maior que os itens. Pedir a conta e fechar passam.
      await world.services.prisma.bill.updateMany({
        where: { id: billId, tenantId: world.tenantId },
        data: { subtotalCents: 50_000, discountCents: 12_000 },
      });
      await world.services.bills.requestPayment(caixa(), billId, {});
      await world.services.bills.close(caixa(), billId, {});
      expect(
        await world.services.prisma.bill.findFirstOrThrow({
          where: { id: billId, tenantId: world.tenantId },
          select: { status: true, subtotalCents: true, totalCents: true },
        }),
      ).toEqual({ status: 'CLOSED', subtotalCents: 10_000, totalCents: 0 });
    },
  );

  async function contaDaMesa(subtotalCents: number) {
    const table = proximaMesa();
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

  /**
   * `PATCH /bills/:id/discount` PELO CONTROLLER de verdade (alto = R$ 50; o
   * step-up do proprio gerente e dublado como valido).
   */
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
  ) =>
    new BillsController(
      world.services.bills,
      undefined,
      {
        isHighDiscount: (cents: number) => isHigh(cents),
        require: () => Promise.resolve(),
      } as never,
      undefined,
      approvals,
    ).applyDiscount(actor, billId, dto, permissions);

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
      // A ordem e a da criacao: maior que os itens recusa ANTES do gerente.
      expect(
        await refusalBody(
          descontoConta(billId, { discountCents: 10_001, reason: 'CORTESIA' }),
        ),
      ).toMatchObject({ code: 'DISCOUNT_OVER_ITEMS' });
      // Alto (R$ 60) E acima do limite: o porque e o limite, com os numeros.
      expect(
        await refusalBody(
          descontoConta(billId, { discountCents: 6_000, reason: 'CORTESIA' }),
        ),
      ).toMatchObject({
        code: 'APPROVAL_REQUIRED',
        reason: 'OVER_BRANCH_LIMIT',
        limitPercent: 20,
        discountPercent: 60,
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
        // Desligado vem ANTES do gerente: sem comprovante, a recusa e esta.
        expect(
          await refusalBody(
            descontoConta(outra, { discountCents: 6_000, reason: 'CORTESIA' }),
          ),
        ).toMatchObject({ code: 'BILL_DISCOUNTS_DISABLED' });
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
    // A trilha da criacao guarda o ajuste inteiro (as colunas mudam depois).
    const trilha = await world.services.prisma.auditLog.findFirstOrThrow({
      where: {
        tenantId: world.tenantId,
        action: 'order.adjustments_applied',
        entityId: order!.id,
      },
      select: { metadata: true },
    });
    expect(trilha.metadata).toMatchObject({
      discountCents: items,
      discountReason: 'ERRO_DA_CASA',
      approvedById: world.actors.gerente.userId,
      overLimit: true,
      limitPercent: 20,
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
          proximaMesa().code,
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

  /** Abre uma mesa livre pelo garcom, com um pedido ja enviado. */
  async function mesaComPedido(
    items: Array<{ productId: string; quantity: number }>,
  ) {
    const garcom = world.actors.garcom;
    const seated = await seatTableWithDraftOrder(
      world,
      garcom,
      proximaMesa().code,
      items,
    );
    await world.services.orders.send(garcom.payload, seated.orderId, {});
    return seated;
  }

  ti(
    'juntar mesas: servico diferente recusa; descontos somam e a trilha guarda os dois',
    async () => {
      const gerente = world.actors.gerente.payload;
      const a = await mesaComPedido([
        { productId: world.menu.products.burgerId, quantity: 1 },
      ]);
      const b = await mesaComPedido([
        { productId: world.menu.products.sucoId, quantity: 1 },
      ]);
      await servico(a.billId, { servicePercent: 0, reason: 'CORTESIA' });
      // "Sem servico" numa mesa e o da casa na outra: nada se junta calado.
      expect(
        await refusal(
          world.services.tableSessions.merge(gerente, a.sessionId, {
            targetSessionId: b.sessionId,
          }),
        ),
      ).toBe('MERGE_SERVICE_MISMATCH');
      await servico(b.billId, { servicePercent: 0, reason: 'CORTESIA' });
      await descontoConta(a.billId, { discountCents: 500, reason: 'CORTESIA' });
      await descontoConta(b.billId, {
        discountCents: 200,
        reason: 'ERRO_DA_CASA',
      });
      await world.services.tableSessions.merge(gerente, a.sessionId, {
        targetSessionId: b.sessionId,
      });
      expect(
        await world.services.prisma.bill.findFirstOrThrow({
          where: { id: b.billId, tenantId: world.tenantId },
        }),
      ).toMatchObject({
        discountCents: 700,
        discountReason: 'ERRO_DA_CASA',
        serviceFeeOverridePercent: 0,
        serviceFeeCents: 0,
        subtotalCents: BURGER + SUCO,
        totalCents: BURGER + SUCO - 700,
      });
      const trilha = await world.services.prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId: world.tenantId,
          action: 'bill.discount_merged',
          entityId: b.billId,
        },
        select: { metadata: true },
      });
      expect(trilha.metadata).toMatchObject({
        source: { billId: a.billId, discountCents: 500, reason: 'CORTESIA' },
        target: {
          billId: b.billId,
          discountCents: 200,
          reason: 'ERRO_DA_CASA',
        },
        discountCents: 700,
      });
    },
  );

  ti('servico so na conta de mesa: balcao recusa', async () => {
    const { order } = await balcao({});
    const bill = await world.services.prisma.bill.findFirstOrThrow({
      where: { tenantId: world.tenantId, orderId: order!.id },
    });
    expect(
      await refusal(
        servico(bill.id, { servicePercent: 0, reason: 'CORTESIA' }),
      ),
    ).toBe('SERVICE_TABLE_ONLY');
  });

  ti(
    'relatorio de descontos agrupa pelo id do gerente, nao pelo nome',
    async () => {
      const um = await contaDaMesa(1_000);
      const outro = await contaDaMesa(1_000);
      for (const [billId, approverId] of [
        [um, world.actors.gerente.userId],
        [outro, world.actors.caixa.userId],
      ]) {
        await world.services.prisma.bill.updateMany({
          where: { id: billId, tenantId: world.tenantId },
          data: {
            discountCents: 100,
            discountReason: 'CORTESIA',
            discountApprovedById: approverId,
            discountApprovedByName: 'Homonimo',
            status: 'CLOSED',
            closedAt: new Date(),
          },
        });
      }
      const report = await world.services.reports.discounts(
        world.actors.gerente.payload,
        new ReportQueryDto(),
      );
      const homonimos = report.byApprover.filter(
        (row) => row.approverName === 'Homonimo',
      );
      expect(homonimos).toHaveLength(2);
      expect(homonimos.map((row) => row.approverId).sort()).toEqual(
        [world.actors.gerente.userId, world.actors.caixa.userId].sort(),
      );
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
    // Pelo ID do gerente (o nome mostrado e o gravado numa das linhas).
    expect(
      report.byApprover.find(
        (row) => row.approverId === world.actors.gerente.userId,
      )?.cents,
    ).toBeGreaterThanOrEqual(6_000);
    expect(report.totalCents).toBe(
      report.byReason.reduce((total, row) => total + row.cents, 0),
    );
  });
});
