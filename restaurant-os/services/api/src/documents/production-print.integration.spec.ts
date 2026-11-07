import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderChannel,
  OrderStatus,
  OrderOrigin,
  StationType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  TenantIntegrationHarness,
  defineTenantIntegrationTest,
} from '../testing/tenant-integration-harness';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { OrdersService } from '../orders/orders.service';
import { DocumentsService } from './documents.service';
import { ProductionPrintService } from './production-print.service';

jest.setTimeout(90_000);

describe('Production printing durable handoff on PostgreSQL', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantId = randomUUID();
  const foreignId = randomUUID();
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: (callback) => fixture.runInTenant(tenantId, callback),
  }));
  let prisma: PrismaService;
  let printing: ProductionPrintService;
  let documents: DocumentsService;
  let orders: OrdersService;
  let branchId: string;
  let otherBranchId: string;
  let kitchenId: string;
  let barId: string;
  let productId: string;
  const actor = (): JwtPayload => ({
    sub: 'print-actor',
    email: 'print@example.invalid',
    tenantId,
    branchId,
  });
  const device = (id = 'terminal-one') => ({
    deviceId: id,
    printerName: 'Thermal fixture',
  });

  async function createTicket(
    kind: 'KITCHEN' | 'BAR' = 'KITCHEN',
    sharedOrderId?: string,
  ) {
    const order = sharedOrderId
      ? { id: sharedOrderId }
      : await prisma.order.create({
          data: {
            tenantId,
            branchId,
            createdBy: 'print-actor',
            origin: OrderOrigin.INTERNAL,
            status: OrderStatus.IN_PREPARATION,
            sentAt: new Date(),
            code: `#M-${randomUUID().slice(0, 6)}`,
          },
        });
    const stationId = kind === 'BAR' ? barId : kitchenId;
    const item = await prisma.orderItem.create({
      data: {
        tenantId,
        branchId,
        orderId: order.id,
        productId,
        kitchenStationId: stationId,
        quantity: 1,
        unitPriceCents: 1000,
        status: 'IN_PREPARATION',
        notes: 'Sem cebola',
      },
    });
    const ticket = await prisma.kitchenTicket.create({
      data: {
        tenantId,
        branchId,
        orderId: order.id,
        kitchenStationId: stationId,
        status: 'IN_PREPARATION',
      },
    });
    await prisma.kitchenTicketItem.create({
      data: { kitchenTicketId: ticket.id, orderItemId: item.id },
    });
    return { ticket, item, order };
  }

  beforeAll(async () => {
    if (!/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? ''))
      throw new Error('Disposable database required');
    prisma = fixture.createPrisma(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 6 }),
    );
    await prisma.$connect();
    const audit = new AuditLogService(prisma);
    documents = new DocumentsService(prisma, audit, {} as never);
    printing = new ProductionPrintService(prisma, documents, audit);
    orders = new OrdersService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    for (const id of [tenantId, foreignId])
      await fixture.createTenant(prisma, {
        data: { id, name: 'Printing fixture', slug: id },
      });
    await fixture.runInTenant(tenantId, async () => {
      branchId = (
        await prisma.branch.create({
          data: { tenantId, name: 'Print fixture', slug: randomUUID() },
        })
      ).id;
      otherBranchId = (
        await prisma.branch.create({
          data: { tenantId, name: 'Other fixture', slug: randomUUID() },
        })
      ).id;
      kitchenId = (
        await prisma.kitchenStation.create({
          data: {
            tenantId,
            branchId,
            name: 'Cozinha',
            type: StationType.KITCHEN,
          },
        })
      ).id;
      barId = (
        await prisma.kitchenStation.create({
          data: { tenantId, branchId, name: 'Bar', type: StationType.BAR },
        })
      ).id;
      productId = (
        await prisma.product.create({
          data: {
            tenantId,
            branchId,
            name: 'Produto de teste',
            priceCents: 1000,
          },
        })
      ).id;
      await printing.activate(actor(), ['document.print_kitchen']);
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    for (const owner of [tenantId, foreignId])
      await fixture.runInTenant(owner, async () => {
        await prisma.auditLog.deleteMany({ where: { tenantId: owner } });
        await prisma.order.deleteMany({ where: { tenantId: owner } });
        await prisma.tenant.deleteMany({ where: { id: owner } });
      });
    await prisma.$disconnect();
  });

  ti(
    'two computers claim one ticket concurrently: only one gets printable bytes, replay never grants them again',
    async () => {
      const { ticket } = await createTicket();
      const results = await Promise.all([
        printing.claim(actor(), ticket.id, 'KITCHEN', device()),
        printing.claim(actor(), ticket.id, 'KITCHEN', device('terminal-two')),
      ]);
      expect(results.filter((row) => row.claimed)).toHaveLength(1);
      const winner = results.find((row) => row.claimed)!;
      const loser = results.find((row) => !row.claimed)!;
      expect(winner).toHaveProperty('payload.base64');
      expect(loser).not.toHaveProperty('payload');
      expect(loser).not.toHaveProperty('claimToken');
      expect(
        await prisma.productionPrintDispatch.count({
          where: { tenantId, branchId, ticketId: ticket.id },
        }),
      ).toBe(1);
      const replay = await printing.claim(
        actor(),
        ticket.id,
        'KITCHEN',
        device(winner.dispatch.deviceId),
      );
      expect(replay.claimed).toBe(false);
      expect(replay).not.toHaveProperty('payload');
    },
  );

  ti(
    'kitchen, bar and a later round in the same order are independent dispatch units',
    async () => {
      const first = await createTicket();
      const bar = await createTicket('BAR', first.order.id);
      const secondRound = await createTicket('KITCHEN', first.order.id);
      const claims = await Promise.all([
        printing.claim(actor(), first.ticket.id, 'KITCHEN', device()),
        printing.claim(actor(), bar.ticket.id, 'BAR', device()),
        printing.claim(actor(), secondRound.ticket.id, 'KITCHEN', device()),
      ]);
      expect(claims.every((row) => row.claimed)).toBe(true);
      expect(new Set(claims.map((row) => row.dispatch.id)).size).toBe(3);
      for (const claim of claims) {
        if (!('payload' in claim)) throw new Error('Missing grant');
        expect(
          Buffer.from(claim.payload.base64, 'base64')
            .toString('latin1')
            .match(/1x Produto de teste/g),
        ).toHaveLength(1);
      }
    },
  );

  ti(
    'denies wrong tenant, branch and station before reserving or exposing a document',
    async () => {
      const { ticket } = await createTicket();
      await expect(
        printing.claim(
          { ...actor(), branchId: otherBranchId },
          ticket.id,
          'KITCHEN',
          device(),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        printing.claim(actor(), ticket.id, 'BAR', device()),
      ).rejects.toBeInstanceOf(NotFoundException);
      await fixture.runInTenant(foreignId, async () => {
        await expect(
          printing.claim(
            { ...actor(), tenantId: foreignId },
            ticket.id,
            'KITCHEN',
            device(),
          ),
        ).rejects.toBeInstanceOf(NotFoundException);
      });
      expect(
        await prisma.productionPrintDispatch.count({
          where: { tenantId, branchId, ticketId: ticket.id },
        }),
      ).toBe(0);
    },
  );

  ti(
    'cancellation after feed read and before claim produces no print reservation',
    async () => {
      const { ticket, order } = await createTicket();
      await prisma.order.update({
        where: { id: order.id, tenantId, branchId },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await expect(
        printing.claim(actor(), ticket.id, 'KITCHEN', device()),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(
        await prisma.productionPrintDispatch.count({
          where: { tenantId, branchId, ticketId: ticket.id },
        }),
      ).toBe(0);
    },
  );

  ti(
    'spooler submission is not paper confirmation; result replay is monotonic and tokens never leave listings/audit',
    async () => {
      const { ticket } = await createTicket();
      const claim = await printing.claim(
        actor(),
        ticket.id,
        'KITCHEN',
        device(),
      );
      if (!('claimToken' in claim)) throw new Error('Missing grant');
      const receipt = {
        deviceId: device().deviceId,
        claimToken: claim.claimToken,
        outcome: 'SUBMITTED' as const,
      };
      const submitted = await printing.result(
        actor(),
        ticket.id,
        'KITCHEN',
        receipt,
      );
      expect(submitted.state).toBe('SUBMITTED');
      expect(submitted.confirmedAt).toBeNull();
      expect(
        (
          await printing.pending(
            actor(),
            ['document.print_kitchen'],
            'SUBMITTED',
          )
        ).items,
      ).toContainEqual(
        expect.objectContaining({
          ticketId: ticket.id,
          state: 'SUBMITTED',
          confirmedAt: null,
        }),
      );
      expect(
        (await printing.pending(actor(), ['document.print_kitchen'])).items.map(
          (item) => item.ticketId,
        ),
      ).not.toContain(ticket.id);
      expect(
        await printing.result(actor(), ticket.id, 'KITCHEN', receipt),
      ).toEqual(submitted);
      await expect(
        printing.result(actor(), ticket.id, 'KITCHEN', {
          ...receipt,
          outcome: 'UNCERTAIN',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        (
          await printing.confirm(actor(), ticket.id, 'KITCHEN', {
            paperConfirmed: true,
            expectedAttempt: 1,
          })
        ).state,
      ).toBe('CONFIRMED');
      expect(
        (await printing.result(actor(), ticket.id, 'KITCHEN', receipt)).state,
      ).toBe('CONFIRMED');
      const serialized = JSON.stringify(
        await printing.pending(actor(), ['document.print_kitchen']),
      );
      const audit = JSON.stringify(
        await prisma.auditLog.findMany({
          where: { tenantId, branchId, entityId: claim.dispatch.id },
        }),
      );
      expect(serialized + audit).not.toContain(claim.claimToken);
      expect(serialized + audit).not.toContain(claim.payload.base64);
    },
  );

  ti(
    'uncertain handoff stays visible after process restart and never automatically retries; explicit reprint is audited and deduplicated',
    async () => {
      const { ticket } = await createTicket();
      const claim = await printing.claim(
        actor(),
        ticket.id,
        'KITCHEN',
        device(),
      );
      if (!('claimToken' in claim)) throw new Error('Missing grant');
      await printing.result(actor(), ticket.id, 'KITCHEN', {
        deviceId: device().deviceId,
        claimToken: claim.claimToken,
        outcome: 'UNCERTAIN',
        failureCode: 'SPOOLER_TIMEOUT',
      });
      const restarted = new ProductionPrintService(
        prisma,
        documents,
        new AuditLogService(prisma),
      );
      expect(
        (
          await restarted.claim(
            actor(),
            ticket.id,
            'KITCHEN',
            device('other-device'),
          )
        ).claimed,
      ).toBe(false);
      const pending = await restarted.pending(actor(), [
        'document.print_kitchen',
      ]);
      expect(pending.items).toContainEqual(
        expect.objectContaining({ ticketId: ticket.id, state: 'UNCERTAIN' }),
      );
      expect(
        (await restarted.pending(actor(), ['document.print_bar'])).items.map(
          (item) => item.ticketId,
        ),
      ).not.toContain(ticket.id);
      const request = {
        ...device('other-device'),
        requestId: randomUUID(),
        acknowledgeDuplicateRisk: true as const,
        expectedAttempt: 1,
        reason: 'Conferi o papel e preciso da segunda via',
      };
      const again = await restarted.reprint(
        actor(),
        ticket.id,
        'KITCHEN',
        request,
      );
      expect(again.claimed).toBe(true);
      expect(again.dispatch.attempt).toBe(2);
      if (!('payload' in again)) throw new Error('Missing reprint');
      expect(
        Buffer.from(again.payload.base64, 'base64').toString('latin1'),
      ).toContain('REIMPRESSAO');
      expect(
        (await restarted.reprint(actor(), ticket.id, 'KITCHEN', request))
          .claimed,
      ).toBe(false);
      await expect(
        restarted.result(actor(), ticket.id, 'KITCHEN', {
          deviceId: device().deviceId,
          claimToken: claim.claimToken,
          outcome: 'SUBMITTED',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    },
  );

  ti(
    'a live reservation cannot be reprinted, nor expire into an automatic retry',
    async () => {
      const { ticket } = await createTicket();
      await printing.claim(actor(), ticket.id, 'KITCHEN', device());
      await expect(
        printing.reprint(actor(), ticket.id, 'KITCHEN', {
          ...device(),
          requestId: randomUUID(),
          acknowledgeDuplicateRisk: true,
          expectedAttempt: 1,
          reason: 'Verificar impressao',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      await prisma.productionPrintDispatch.updateMany({
        where: { tenantId, branchId, ticketId: ticket.id },
        data: { claimedAt: new Date(Date.now() - 86_400_000) },
      });
      expect(
        (
          await printing.claim(
            actor(),
            ticket.id,
            'KITCHEN',
            device('next-terminal'),
          )
        ).claimed,
      ).toBe(false);
    },
  );

  ti(
    'a primeira impressao sai com as vias da filial; a reimpressao sai com uma',
    async () => {
      const papers = (base64: string) => {
        const text = Buffer.from(base64, 'base64').toString('latin1');
        return { cuts: text.split('\x1dVB\x00').length - 1, text };
      };
      await prisma.branchSettings.updateMany({
        where: { tenantId, branchId },
        data: { autoPrintTicketCopies: 2, autoPrintCourierCopies: 0 },
      });
      try {
        const { ticket } = await createTicket();
        const claim = await printing.claim(
          actor(),
          ticket.id,
          'KITCHEN',
          device(),
        );
        if (!('payload' in claim)) throw new Error('claim esperado');
        const first = papers(claim.payload.base64);
        expect(first.cuts).toBe(2);
        expect(first.text).toContain('VIA 1 DE 2');
        expect(first.text).toContain('VIA 2 DE 2');
        expect(claim.payload.byteLength).toBe(
          Buffer.from(claim.payload.base64, 'base64').length,
        );

        await prisma.productionPrintDispatch.updateMany({
          where: { tenantId, branchId, ticketId: ticket.id },
          data: { claimedAt: new Date(Date.now() - 86_400_000) },
        });
        const again = await printing.reprint(actor(), ticket.id, 'KITCHEN', {
          ...device(),
          requestId: randomUUID(),
          acknowledgeDuplicateRisk: true,
          expectedAttempt: 1,
          reason: 'Papel nao saiu',
        });
        if (!('payload' in again)) throw new Error('reimpressao esperada');
        const reprinted = papers(again.payload.base64);
        expect(reprinted.cuts).toBe(1);
        expect(reprinted.text).not.toContain('DE 2');
        expect(reprinted.text).toContain('REIMPRESSAO');
      } finally {
        await prisma.branchSettings.updateMany({
          where: { tenantId, branchId },
          data: { autoPrintTicketCopies: 1, autoPrintCourierCopies: 1 },
        });
      }
    },
  );

  ti(
    'a automatica que falhou antes do papel sai de novo com as vias da filial, sem aviso de reimpressao',
    async () => {
      const papers = (base64: string) => {
        const text = Buffer.from(base64, 'base64').toString('latin1');
        return { cuts: text.split('\x1dVB\x00').length - 1, text };
      };
      await prisma.branchSettings.updateMany({
        where: { tenantId, branchId },
        data: { autoPrintTicketCopies: 2, autoPrintCourierCopies: 0 },
      });
      try {
        const { ticket } = await createTicket();
        const claim = await printing.claim(
          actor(),
          ticket.id,
          'KITCHEN',
          device(),
        );
        if (!('claimToken' in claim)) throw new Error('Missing grant');
        await printing.result(actor(), ticket.id, 'KITCHEN', {
          deviceId: device().deviceId,
          claimToken: claim.claimToken,
          outcome: 'FAILED',
          failureCode: 'LOCAL_QUEUE_BLOCKED',
        });
        const again = await printing.reprint(actor(), ticket.id, 'KITCHEN', {
          ...device(),
          requestId: randomUUID(),
          acknowledgeDuplicateRisk: true,
          expectedAttempt: 1,
          reason: 'Fila do Windows liberada',
        });
        if (!('payload' in again)) throw new Error('reimpressao esperada');
        const retried = papers(again.payload.base64);
        expect(retried.cuts).toBe(2);
        expect(retried.text).toContain('VIA 2 DE 2');
        expect(retried.text).not.toContain('REIMPRESSAO');

        // Agora algo saiu (ou pode ter saido): reimprimir e uma de cada.
        await printing.result(actor(), ticket.id, 'KITCHEN', {
          deviceId: device().deviceId,
          claimToken: again.claimToken,
          outcome: 'SUBMITTED',
        });
        const third = await printing.reprint(actor(), ticket.id, 'KITCHEN', {
          ...device(),
          requestId: randomUUID(),
          acknowledgeDuplicateRisk: true,
          expectedAttempt: 2,
          reason: 'Papel rasgou na saida',
        });
        if (!('payload' in third)) throw new Error('reimpressao esperada');
        const single = papers(third.payload.base64);
        expect(single.cuts).toBe(1);
        expect(single.text).toContain('REIMPRESSAO');
      } finally {
        await prisma.branchSettings.updateMany({
          where: { tenantId, branchId },
          data: { autoPrintTicketCopies: 1, autoPrintCourierCopies: 1 },
        });
      }
    },
  );

  ti(
    'central feed recovers unclaimed internal waiter tickets older than fifteen minutes and excludes reserved tickets',
    async () => {
      const { ticket } = await createTicket();
      const earlier = new Date(Date.now() - 3_600_000);
      await prisma.kitchenTicket.update({
        where: { id: ticket.id, tenantId, branchId },
        data: { createdAt: earlier },
      });
      const since = new Date(Date.now() - 86_400_000);
      const request = new OpaqueCursorCodec({
        getOrThrow: () => 'printing-integration-cursor-secret-32-bytes',
      } as never).prepare(
        { limit: 100 },
        {
          tenantId,
          branchId,
          resource: 'print-integration',
          filters: { since: since.toISOString() },
        },
        new Date(),
      );
      const before = await orders.findAutoPrintCandidatePage(
        actor(),
        since,
        request,
        true,
      );
      expect(before.map((row) => row.ticketId)).toContain(ticket.id);
      await printing.claim(actor(), ticket.id, 'KITCHEN', device());
      const after = await orders.findAutoPrintCandidatePage(
        actor(),
        since,
        request,
        true,
      );
      expect(after.map((row) => row.ticketId)).not.toContain(ticket.id);
    },
  );

  ti(
    'mixed orders print service lines at the cashier separately, without kitchen lines, previous rounds or automatic bill fees',
    async () => {
      const first = await createTicket();
      const serviceProduct = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Servico manual desta rodada',
          priceCents: 500,
          type: 'SERVICE',
        },
      });
      await prisma.orderItem.create({
        data: {
          tenantId,
          branchId,
          orderId: first.order.id,
          productId: serviceProduct.id,
          quantity: 2,
          unitPriceCents: 500,
          status: 'DELIVERED',
          sentAt: new Date(),
        },
      });
      const bill = await prisma.bill.create({
        data: {
          tenantId,
          branchId,
          orderId: first.order.id,
          channel: 'COUNTER',
          subtotalCents: 2000,
          serviceFeeCents: 999,
          totalCents: 2999,
        },
      });
      await prisma.billItem.create({
        data: {
          tenantId,
          branchId,
          billId: bill.id,
          nameSnapshot: 'Historico antigo da conta',
          quantity: 1,
          unitPriceCents: 1000,
          totalCents: 1000,
        },
      });
      const since = new Date(Date.now() - 86_400_000);
      const request = new OpaqueCursorCodec({
        getOrThrow: () => 'printing-integration-cursor-secret-32-bytes',
      } as never).prepare(
        { limit: 100 },
        {
          tenantId,
          branchId,
          resource: 'print-receipt-integration',
          filters: { since: since.toISOString() },
        },
        new Date(),
      );
      expect(
        (await orders.findAutoPrintReceiptPage(actor(), since, request)).map(
          (row) => row.orderId,
        ),
      ).toContain(first.order.id);
      const cashier = await printing.claim(
        actor(),
        first.order.id,
        'ORDER',
        device(),
      );
      const kitchen = await printing.claim(
        actor(),
        first.ticket.id,
        'KITCHEN',
        device(),
      );
      expect(cashier.claimed && kitchen.claimed).toBe(true);
      expect(cashier.dispatch).toMatchObject({
        ticketId: null,
        orderId: first.order.id,
        documentType: 'ORDER_RECEIPT',
      });
      if (!('payload' in cashier)) throw new Error('Missing cashier payload');
      const paper = Buffer.from(cashier.payload.base64, 'base64').toString(
        'latin1',
      );
      expect(paper).toContain('2x Servico manual desta rodada');
      expect(paper).toContain('Caixa');
      expect(paper).not.toContain('Produto de teste');
      expect(paper).not.toContain('Historico antigo');
      expect(paper).not.toContain('999');
      expect(
        (await orders.findAutoPrintReceiptPage(actor(), since, request)).map(
          (row) => row.orderId,
        ),
      ).not.toContain(first.order.id);
    },
  );

  ti(
    'service-only orders each have their own cashier dispatch and do not depend on a production ticket',
    async () => {
      const serviceProduct = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Servico avulso',
          priceCents: 500,
          type: 'SERVICE',
        },
      });
      const ids: string[] = [];
      for (let round = 0; round < 2; round++) {
        const order = await prisma.order.create({
          data: {
            tenantId,
            branchId,
            createdBy: 'print-actor',
            status: 'DELIVERED',
            sentAt: new Date(),
            code: `#S-${round}`,
          },
        });
        await prisma.orderItem.create({
          data: {
            tenantId,
            branchId,
            orderId: order.id,
            productId: serviceProduct.id,
            quantity: round + 1,
            unitPriceCents: 500,
            status: 'DELIVERED',
            sentAt: new Date(),
          },
        });
        const receipt = await printing.claim(
          actor(),
          order.id,
          'ORDER',
          device(),
        );
        expect(receipt.claimed).toBe(true);
        expect(receipt.dispatch.referenceCode).toBe(`#S-${round}`);
        ids.push(receipt.dispatch.id);
        expect(
          await prisma.kitchenTicket.count({
            where: { tenantId, branchId, orderId: order.id },
          }),
        ).toBe(0);
      }
      expect(new Set(ids).size).toBe(2);
    },
  );

  ti(
    'a stale human review cannot confirm a newer reprint attempt',
    async () => {
      const { ticket } = await createTicket();
      const claim = await printing.claim(
        actor(),
        ticket.id,
        'KITCHEN',
        device(),
      );
      if (!('claimToken' in claim)) throw new Error('Missing grant');
      await printing.result(actor(), ticket.id, 'KITCHEN', {
        deviceId: device().deviceId,
        claimToken: claim.claimToken,
        outcome: 'UNCERTAIN',
      });
      await printing.reprint(actor(), ticket.id, 'KITCHEN', {
        ...device(),
        requestId: randomUUID(),
        expectedAttempt: 1,
        acknowledgeDuplicateRisk: true,
        reason: 'Impressora conferida',
      });
      await expect(
        printing.confirm(actor(), ticket.id, 'KITCHEN', {
          expectedAttempt: 1,
          paperConfirmed: true,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        (await printing.pending(actor(), ['document.print_kitchen'])).items,
      ).toContainEqual(
        expect.objectContaining({
          ticketId: ticket.id,
          attempt: 2,
          state: 'RESERVED',
        }),
      );
    },
  );

  ti(
    'a replacement computer recovers the first computer backlog without replaying history before branch activation',
    async () => {
      const firstActivation = await printing.activate(actor(), [
        'document.print_kitchen',
      ]);
      const old = await createTicket();
      const oldAt = new Date(
        Date.parse(firstActivation.watchingSince) - 86_400_000,
      );
      await prisma.kitchenTicket.update({
        where: { id: old.ticket.id, tenantId, branchId },
        data: { createdAt: oldAt },
      });
      await prisma.order.update({
        where: { id: old.order.id, tenantId, branchId },
        data: { createdAt: oldAt, sentAt: oldAt },
      });
      const pending = await createTicket();
      const computerBSince = new Date();
      const secondActivation = await printing.activate(actor(), [
        'document.print_kitchen',
      ]);
      expect(secondActivation).toEqual(firstActivation);
      const request = new OpaqueCursorCodec({
        getOrThrow: () => 'printing-integration-cursor-secret-32-bytes',
      } as never).prepare(
        { limit: 100 },
        {
          tenantId,
          branchId,
          resource: 'replacement-print-integration',
          filters: { since: computerBSince.toISOString() },
        },
        new Date(),
      );
      const candidates = await orders.findAutoPrintCandidatePage(
        actor(),
        computerBSince,
        request,
        true,
      );
      expect(candidates.map((row) => row.ticketId)).toContain(
        pending.ticket.id,
      );
      expect(candidates.map((row) => row.ticketId)).not.toContain(
        old.ticket.id,
      );
      expect(
        await prisma.auditLog.count({
          where: { tenantId, branchId, action: 'document.central.activated' },
        }),
      ).toBe(1);
    },
  );
  ti(
    'balcao, retirada e entrega: a comanda le os valores da conta no Postgres e a do bar aponta a da cozinha',
    async () => {
      for (const kind of [
        { origin: OrderOrigin.PUBLIC_LINK, channel: OrderChannel.TAKEAWAY },
        { origin: OrderOrigin.INTERNAL, channel: OrderChannel.DELIVERY },
        { origin: OrderOrigin.INTERNAL, channel: OrderChannel.COUNTER },
      ]) {
        const { ticket, order, item } = await createTicket('KITCHEN');
        await prisma.order.update({
          where: { id: order.id },
          data: {
            origin: kind.origin,
            channel: kind.channel,
            subtotalCents: 1000,
            totalCents: 1500,
          },
        });
        const bill = await prisma.bill.create({
          data: {
            tenantId,
            branchId,
            orderId: order.id,
            channel: kind.channel,
            status: 'PAYMENT_REQUESTED',
            subtotalCents: 1500,
            totalCents: 1500,
            paidCents: 500,
          },
        });
        await prisma.billItem.createMany({
          data: [
            {
              tenantId,
              branchId,
              billId: bill.id,
              orderItemId: item.id,
              nameSnapshot: 'Item',
              quantity: 1,
              unitPriceCents: 1000,
              totalCents: 1000,
            },
            {
              tenantId,
              branchId,
              billId: bill.id,
              nameSnapshot: 'Taxa de entrega',
              quantity: 1,
              unitPriceCents: 500,
              totalCents: 500,
            },
          ],
        });
        await prisma.externalPaymentRecord.create({
          data: {
            tenantId,
            branchId,
            billId: bill.id,
            method: 'PIX_EXTERNAL',
            amountCents: 500,
            tenderedCents: 500,
            createdBy: 'print-actor',
          },
        });
        const bar = await createTicket('BAR', order.id);

        const kitchen = await documents.ticket(actor(), ticket.id, 'KITCHEN');
        expect(kitchen.data.items[0].totalCents).toBe(1000);
        expect(kitchen.data.charge).toMatchObject({
          kind: 'FULL',
          subtotalCents: 1000,
          extras: [{ label: 'Taxa de entrega', cents: 500 }],
          totalCents: 1500,
          paidCents: 500,
          dueCents: 1000,
          status: 'TO_CHARGE',
          paidMethods: ['PIX_EXTERNAL'],
        });
        const barDoc = await documents.ticket(actor(), bar.ticket.id, 'BAR');
        expect(barDoc.data.charge).toEqual({
          kind: 'ELSEWHERE',
          ticketCode: `K-${ticket.id.slice(0, 6).toUpperCase()}`,
        });
        // Pagamento e RESTRICT na conta: sem isto a limpeza da suite falha.
        await prisma.externalPaymentRecord.deleteMany({
          where: { tenantId, branchId, billId: bill.id },
        });
      }
    },
  );
});
