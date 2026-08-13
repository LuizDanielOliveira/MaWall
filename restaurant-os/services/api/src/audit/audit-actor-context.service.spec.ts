import { AuditActorContextService } from './audit-actor-context.service';
import { AuditLogService } from './audit.service';

describe('AuditActorContextService', () => {
  function setup() {
    const create = jest
      .fn<Promise<{ id: string }>, [{ data: Record<string, unknown> }]>()
      .mockResolvedValue({ id: 'audit-1' });
    const prisma = {
      auditLog: {
        create,
      },
    };
    const context = new AuditActorContextService();
    const service = new AuditLogService(prisma as never, context);
    return { context, prisma, service };
  }

  it('preserves actor and subject on every AuditLogService write in support', async () => {
    const { context, prisma, service } = setup();

    await context.open(async () => {
      context.bindSupportSession({
        sessionId: 'support-session-1',
        actorUserId: 'support-actor',
        subjectUserId: 'customer-subject',
      });
      await service.create({
        tenantId: 'tenant-1',
        userId: 'customer-subject',
        action: 'resource.read',
        entity: 'Resource',
        metadata: { source: 'controller' },
      });
    });

    expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.auditLog.create.mock.calls[0]?.[0].data).toMatchObject({
      userId: 'support-actor',
      metadata: {
        source: 'controller',
        supportSessionId: 'support-session-1',
        actorUserId: 'support-actor',
        subjectUserId: 'customer-subject',
      },
    });
  });

  it('does not rewrite ordinary session audits', async () => {
    const { context, prisma, service } = setup();

    await context.open(() =>
      service.create({
        tenantId: 'tenant-1',
        userId: 'direct-user',
        action: 'resource.read',
        entity: 'Resource',
        metadata: { source: 'controller' },
      }),
    );

    expect(prisma.auditLog.create.mock.calls[0]?.[0].data).toMatchObject({
      userId: 'direct-user',
      metadata: { source: 'controller' },
    });
  });

  it('accepts a deterministic journal id for cross-replica stop idempotency', async () => {
    const { prisma, service } = setup();

    await service.create({
      id: '11111111-1111-4111-8111-111111111111',
      tenantId: 'tenant-1',
      userId: 'support-actor',
      action: 'platform.support_session_stopped',
      entity: 'SupportSession',
    });

    expect(prisma.auditLog.create.mock.calls[0]?.[0].data).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
    });
  });
});
