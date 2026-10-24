import { NotFoundException } from '@nestjs/common';
import { BackgroundJobsAdminController } from './background-jobs-admin.controller';

describe('BackgroundJobsAdminController HTTP preview availability', () => {
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    'does not advertise an HTTP command from internal flags %s/%s',
    async (discardEnabled, redriveEnabled) => {
      const servicePreview = Object.freeze({
        deadLetterJobId: 'envelope-1',
        groupKey: 'group-1',
        scopeRevision: 'revision-1',
        confirmation: 'CONFIRM DISCARD',
        redriveConfirmation: 'CONFIRM REDRIVE',
        discardEnabled,
        redriveEnabled,
        envelopes: [{ id: 'envelope-1', schemaVersion: 2 }],
        groupVerdict: {
          classification: 'REPLAY_SAFE',
          recommendedAction: 'redrive',
        },
      });
      const backgroundJobs = {
        previewDeadLetterResolution: jest
          .fn()
          .mockResolvedValue(servicePreview),
      };
      const controller = new BackgroundJobsAdminController(
        backgroundJobs as never,
      );

      const result = await controller.preview('envelope-1');

      expect(backgroundJobs.previewDeadLetterResolution).toHaveBeenCalledWith(
        'envelope-1',
      );
      expect(result).toEqual({
        ...servicePreview,
        discardEnabled: false,
        redriveEnabled: false,
        commandAvailability: {
          discard: {
            available: false,
            code: 'TRANSACTIONAL_ADMIN_CONTRACT_PENDING',
          },
          redrive: {
            available: false,
            code: 'TRANSACTIONAL_ADMIN_CONTRACT_PENDING',
          },
        },
      });
      expect(servicePreview.discardEnabled).toBe(discardEnabled);
      expect(servicePreview.redriveEnabled).toBe(redriveEnabled);
    },
  );

  it('preserves a refused preview instead of advertising an empty actionable group', async () => {
    const refusal = new NotFoundException('Envelope unavailable');
    const controller = new BackgroundJobsAdminController({
      previewDeadLetterResolution: jest.fn().mockRejectedValue(refusal),
    } as never);

    await expect(controller.preview('missing')).rejects.toBe(refusal);
  });
});
