import { Logger } from '@nestjs/common';
import { CourierJourneyService } from './courier-journey.service';
import { CourierLinkService } from './courier-link.service';
import {
  COURIER_POSITION_FRESH_MS,
  positionIsFresh,
  usableCourierPositionSample,
} from './courier-run';

const NOW = new Date('2026-10-23T12:00:00.000Z');
const RUN = {
  linkId: 'link',
  tenantId: 'tenant',
  branchId: 'branch',
  courierId: 'courier',
};
const fix = (ageMs = 0) => ({
  lat: -23.55,
  lng: -46.62,
  accuracyMeters: 10,
  recordedAt: new Date(NOW.getTime() - ageMs).toISOString(),
});

describe('a amostra que pode mover o pino ao vivo', () => {
  it('preserva o instante observado e aceita o cliente legado sem metadados', () => {
    expect(usableCourierPositionSample(fix(45_000), NOW)?.at).toEqual(
      new Date(NOW.getTime() - 45_000),
    );
    expect(
      usableCourierPositionSample({ lat: -23.55, lng: -46.62 }, NOW)?.at,
    ).toEqual(NOW);
    expect(usableCourierPositionSample(fix(-15_000), NOW)?.at).toEqual(NOW);
  });

  it.each([
    { recordedAt: new Date(NOW.getTime() - 60_001).toISOString() },
    { recordedAt: new Date(NOW.getTime() + 15_001).toISOString() },
    { recordedAt: 'invalido' },
    { recordedAt: null },
    { accuracyMeters: 101 },
    { accuracyMeters: 0 },
    { accuracyMeters: null },
    { accuracyMeters: Number.NaN },
    { lat: 0, lng: 0 },
  ])('recusa amostra inutilizável: %j', (override) => {
    expect(
      usableCourierPositionSample({ ...fix(), ...override }, NOW),
    ).toBeNull();
  });

  it('a validade termina a partir da captura, e nunca aceita carimbo futuro como ao vivo', () => {
    const at = usableCourierPositionSample(fix(60_000), NOW)!.at;
    expect(
      positionIsFresh(at, new Date(at.getTime() + COURIER_POSITION_FRESH_MS)),
    ).toBe(true);
    expect(
      positionIsFresh(
        at,
        new Date(at.getTime() + COURIER_POSITION_FRESH_MS + 1),
      ),
    ).toBe(false);
    expect(positionIsFresh(new Date(NOW.getTime() + 1), NOW)).toBe(false);
  });
});

describe('persistência e aviso da posição', () => {
  afterEach(() => jest.restoreAllMocks());

  function harness() {
    const token = {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue({ id: RUN.linkId }),
    };
    const realtime = { emitToBranch: jest.fn() };
    const record = jest
      .spyOn(CourierJourneyService.prototype, 'record')
      .mockResolvedValue();
    const service = new CourierLinkService(
      { courierRunToken: token } as never,
      {} as never,
      {} as never,
      realtime as never,
      {} as never,
    );
    return { token, realtime, record, service };
  }

  it('persiste por CAS escopado antes do evento, usando a captura em vez da chegada', async () => {
    const h = harness();
    await expect(
      h.service.reportPosition(RUN, fix(30_000), NOW),
    ).resolves.toEqual({ ok: true, serverNow: NOW.toISOString() });
    const at = new Date(NOW.getTime() - 30_000);
    expect(h.token.updateMany).toHaveBeenCalledWith({
      where: {
        id: RUN.linkId,
        tenantId: RUN.tenantId,
        branchId: RUN.branchId,
        courierId: RUN.courierId,
        revokedAt: null,
        expiresAt: { gt: NOW },
        courier: { isActive: true },
        OR: [{ lastPositionAt: null }, { lastPositionAt: { lt: at } }],
      },
      data: {
        lastLatitude: -23.55,
        lastLongitude: -46.62,
        lastPositionAt: at,
        lastSeenAt: NOW,
      },
    });
    expect(h.realtime.emitToBranch).toHaveBeenCalledWith(
      RUN.tenantId,
      RUN.branchId,
      'courier.position',
      {
        courierId: RUN.courierId,
        lat: -23.55,
        lng: -46.62,
        at: at.toISOString(),
      },
    );
    expect(h.token.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      h.realtime.emitToBranch.mock.invocationCallOrder[0],
    );
    expect(h.realtime.emitToBranch.mock.invocationCallOrder[0]).toBeLessThan(
      h.record.mock.invocationCallOrder[0],
    );
  });

  it('uma amostra rejeitada não toca banco, histórico nem evento', async () => {
    const h = harness();
    await expect(
      h.service.reportPosition(RUN, fix(60_001), NOW),
    ).rejects.toMatchObject({
      response: { code: 'COURIER_POSITION_UNUSABLE' },
    });
    expect(h.token.updateMany).not.toHaveBeenCalled();
    expect(h.record).not.toHaveBeenCalled();
    expect(h.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('o CAS perdido confirma link ainda vivo e não anuncia posição repetida ou anterior', async () => {
    const h = harness();
    h.token.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      h.service.reportPosition(RUN, fix(), NOW),
    ).resolves.toMatchObject({ ok: true, accepted: false });
    expect(h.token.findFirst).toHaveBeenCalledWith({
      where: {
        id: RUN.linkId,
        tenantId: RUN.tenantId,
        branchId: RUN.branchId,
        courierId: RUN.courierId,
        revokedAt: null,
        expiresAt: { gt: NOW },
        courier: { isActive: true },
      },
      select: { id: true },
    });
    expect(h.realtime.emitToBranch).not.toHaveBeenCalled();
    expect(h.record).not.toHaveBeenCalled();
  });

  it('revogação, expiração ou courier desativado entre guard e escrita continuam recusados', async () => {
    const h = harness();
    h.token.updateMany.mockResolvedValue({ count: 0 });
    h.token.findFirst.mockResolvedValue(null);
    await expect(
      h.service.reportPosition(RUN, fix(), NOW),
    ).rejects.toMatchObject({ status: 404 });
    expect(h.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('histórico opcional com falha não suprime o GPS nem vaza dados no aviso', async () => {
    const h = harness();
    h.record.mockRejectedValue(new Error('secret-token longitude=-46.62'));
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await expect(
      h.service.reportPosition(RUN, fix(), NOW),
    ).resolves.toMatchObject({ ok: true });
    expect(h.realtime.emitToBranch).toHaveBeenCalledTimes(1);
    const warning = String(warn.mock.calls[0][0]);
    expect(JSON.parse(warning)).toMatchObject({
      event: 'courier_position_trace_failed',
      errorType: 'Error',
    });
    expect(warning).toMatch(/"errorFingerprint":"[0-9a-f]{64}"/);
    expect(warning).not.toMatch(/secret-token|-46\.62/);
  });
});
