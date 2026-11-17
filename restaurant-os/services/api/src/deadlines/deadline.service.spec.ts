import { AlertSeverity, DeadlineStatus } from '@prisma/client';
import {
  BackgroundJobLeaseLostError,
  type BackgroundJobLeaseExecutionContext,
} from '../background-jobs/background-job-lease.service';
import {
  DEADLINE_BREACH_ALERT_TYPE,
  DeadlineService,
} from './deadline.service';

describe('DeadlineService.scanBreaches', () => {
  const now = new Date('2026-06-29T20:00:00.000Z');

  function build(deadline: Record<string, unknown> | null) {
    const operationalDeadline = {
      findMany: jest.fn().mockResolvedValue(deadline ? [deadline] : []),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const prisma = {
      operationalDeadline,
      $transaction: jest.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback({ operationalDeadline }),
      ),
    };
    const domainEvents = {
      appendWithin: jest.fn().mockResolvedValue(undefined),
    };
    const alerts = {
      createOrUpdate: jest.fn().mockResolvedValue({
        id: 'alert-1',
        severity: AlertSeverity.WARNING,
        type: DEADLINE_BREACH_ALERT_TYPE,
      }),
      publishUpsert: jest.fn(),
      resolveByReference: jest.fn(),
    };
    const service = new DeadlineService(
      prisma as never,
      domainEvents as never,
      alerts as never,
    );
    return { service, prisma, domainEvents, alerts };
  }

  const overdueDeadline = {
    id: 'dl-1',
    tenantId: 't1',
    branchId: 'b1',
    streamType: 'OrderItem',
    streamId: 'item-1',
    eventType: 'order.item.ready',
    expectedAt: new Date('2026-06-29T19:50:00.000Z'),
    severity: 'MEDIUM',
    status: DeadlineStatus.PENDING,
    metadata: { orderId: 'ord-1' },
  };

  it('marca BREACHED, emite deadline.breached e levanta alerta operacional', async () => {
    const { service, prisma, domainEvents, alerts } = build(overdueDeadline);

    const result = await service.scanBreaches(now);

    expect(result).toEqual({ scanned: 1, breached: 1 });
    expect(prisma.operationalDeadline.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: DeadlineStatus.BREACHED,
        }) as unknown,
      }),
    );
    expect(domainEvents.appendWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: 'deadline.breached',
        aggregateType: 'Deadline',
      }),
    );
    expect(alerts.createOrUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        type: DEADLINE_BREACH_ALERT_TYPE,
        severity: AlertSeverity.WARNING,
        entity: 'OrderItem',
        entityId: 'item-1',
        metadata: expect.objectContaining({ orderId: 'ord-1' }) as unknown,
      }),
      expect.anything(),
      false,
    );
    expect(alerts.publishUpsert).toHaveBeenCalledTimes(1);
  });

  // Pronto pelo tempo (15/11/2026): o prazo do item de comanda com relogio e
  // o prazo da loja, e quem avisa a Central e o vigia do pronto
  // (`ORDER_READY_OVERDUE`, um aviso por pedido). Aqui o prazo vira BREACHED
  // e o evento fica no historico, mas nenhum `DEADLINE_BREACHED` nasce.
  it('prazo do relogio (metadata.readyClock) vira BREACHED e emite o evento sem criar alerta', async () => {
    const { service, prisma, domainEvents, alerts } = build({
      ...overdueDeadline,
      metadata: { orderId: 'ord-1', prepMinutes: 60, readyClock: true },
    });

    const result = await service.scanBreaches(now);

    expect(result).toEqual({ scanned: 1, breached: 1 });
    expect(prisma.operationalDeadline.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: DeadlineStatus.BREACHED,
        }) as unknown,
      }),
    );
    expect(domainEvents.appendWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: 'deadline.breached' }),
    );
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
    expect(alerts.publishUpsert).not.toHaveBeenCalled();
  });

  it('readyClock diferente de true (legado ou lixo) segue levantando o alerta', async () => {
    for (const metadata of [
      { orderId: 'ord-1' },
      { orderId: 'ord-1', readyClock: 'true' },
      { orderId: 'ord-1', readyClock: false },
      null,
    ]) {
      const { service, alerts } = build({ ...overdueDeadline, metadata });
      await service.scanBreaches(now);
      expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    }
  });

  it('não levanta alerta quando o prazo não tem filial (branchId null)', async () => {
    const { service, alerts } = build({ ...overdueDeadline, branchId: null });
    await service.scanBreaches(now);
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });

  it('não faz nada quando não há prazos vencidos', async () => {
    const { service, domainEvents, alerts } = build(null);
    const result = await service.scanBreaches(now);
    expect(result).toEqual({ scanned: 0, breached: 0 });
    expect(domainEvents.appendWithin).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });

  it('faz rollback do estado quando a gravacao do evento falha', async () => {
    const { service, prisma, domainEvents, alerts } = build(overdueDeadline);
    domainEvents.appendWithin.mockRejectedValueOnce(new Error('event failed'));

    await expect(service.scanBreaches(now)).rejects.toThrow('event failed');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });

  it('mantem deadline, evento e alerta na mesma fronteira transacional', async () => {
    const { service, alerts } = build(overdueDeadline);
    alerts.createOrUpdate.mockRejectedValueOnce(new Error('alert failed'));

    await expect(service.scanBreaches(now)).rejects.toThrow('alert failed');

    expect(alerts.publishUpsert).not.toHaveBeenCalled();
  });

  it('nao grava efeito quando o fence transacional perdeu ownership', async () => {
    const { service, prisma, domainEvents, alerts } = build(overdueDeadline);
    const controller = new AbortController();
    const assertOwnedWithin = jest
      .fn()
      .mockRejectedValue(new BackgroundJobLeaseLostError());
    const execution: BackgroundJobLeaseExecutionContext = {
      leaseName: 'deadline.scan',
      fence: 8n,
      signal: controller.signal,
      assertOwnedWithin,
    };

    await expect(
      service.scanBreaches(now, 200, execution),
    ).rejects.toBeInstanceOf(BackgroundJobLeaseLostError);
    expect(assertOwnedWithin).toHaveBeenCalledTimes(1);
    expect(prisma.operationalDeadline.updateMany).not.toHaveBeenCalled();
    expect(domainEvents.appendWithin).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
    expect(alerts.publishUpsert).not.toHaveBeenCalled();
  });
});
