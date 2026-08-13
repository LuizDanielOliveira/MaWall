import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { DatabaseModule } from '../database/database.module';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { ForensicsService } from './forensics.service';

/**
 * Prova a correção de completude: order.item.ready NÃO tem tableSessionId no
 * payload, mas COM correlationId=sessionId a forense o captura e calcula o
 * atraso de preparo. Antes (busca por payload.tableSessionId) ele era perdido.
 */
describe('ForensicsService (correlationId completude)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: ForensicsService;

  const tenantId = 'es-fx-tenant';
  const sessionId = `es-fx-session-${randomUUID()}`;
  const orderId = `es-fx-order-${randomUUID()}`;
  const itemId = randomUUID();
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
        DatabaseModule,
      ],
      providers: [ForensicsService],
    })
      .overrideProvider(TenantContextService)
      .useValue(fixture.tenantContext)
      .compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(ForensicsService);

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Forensics test tenant',
        slug: tenantId,
      },
    });

    await tenantFixture.runInTenant(async () => {
      const t0 = Date.now() - 3_600_000;
      const at = (m: number) => new Date(t0 + m * 60000);
      const ev = (
        version: number,
        aggregateType: string,
        aggregateId: string,
        eventType: string,
        payload: Prisma.InputJsonValue,
        offset: number,
      ) =>
        prisma.eventStoreEntry.create({
          data: {
            tenantId,
            branchId: null,
            aggregateType,
            aggregateId,
            aggregateVersion: version,
            eventType,
            payload,
            occurredAt: at(offset),
            correlationId: sessionId, // a história inteira
          },
        });

      await ev(
        1,
        'TableSession',
        sessionId,
        'table_session.opened',
        { tableSessionId: sessionId, tableId: 't' },
        0,
      );
      await ev(
        1,
        'Order',
        orderId,
        'order.sent',
        {
          orderId,
          tableSessionId: sessionId,
          billId: 'b',
          items: [
            { orderItemId: itemId, status: 'IN_PREPARATION', prepMinutes: 10 },
          ],
        },
        2,
      );
      // SEM tableSessionId no payload — só alcançável por correlationId.
      await ev(
        2,
        'Order',
        orderId,
        'order.item.ready',
        { orderId, orderItemIds: [itemId], status: 'READY' },
        40,
      );
      await ev(
        2,
        'TableSession',
        sessionId,
        'table_session.closed',
        { tableSessionId: sessionId },
        55,
      );
    });
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.eventStoreEntry.deleteMany({
        where: { correlationId: sessionId },
      });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await moduleRef.close();
  });

  ti(
    'captura order.item.ready via correlationId e atribui o atraso',
    async () => {
      const f = await service.explainSession(
        tenantId,
        null as never,
        sessionId,
      );
      expect(f.durationMinutes).toBe(55);
      const prep = f.findings.find((x) => x.kind === 'item_prep_late');
      // preparo 38min (2→40) vs alvo 10 → overshoot 28
      expect(prep).toBeDefined();
      expect(prep?.minutes).toBe(28);
    },
  );

  ti('timeline bruta devolve a história ordenada por occurredAt', async () => {
    const tl = await service.timeline(tenantId, null as never, sessionId);
    expect(tl.map((e) => e.eventType)).toEqual([
      'table_session.opened',
      'order.sent',
      'order.item.ready',
      'table_session.closed',
    ]);
  });
});
