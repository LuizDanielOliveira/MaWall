import { BackgroundJobsController } from './background-jobs.controller';

describe('BackgroundJobsController', () => {
  it.each([
    {
      mode: 'queue',
      ready: true,
      reason: 'queue-configured',
      expectedStatus: 200,
    },
    {
      mode: 'queue',
      ready: false,
      reason: 'queue-configured',
      expectedStatus: 503,
    },
    {
      mode: 'inline',
      ready: true,
      reason: 'development-fallback',
      expectedStatus: 200,
    },
    {
      mode: 'off',
      ready: false,
      reason: 'disabled',
      expectedStatus: 200,
    },
    {
      mode: 'off',
      ready: false,
      reason: 'production-missing-redis',
      expectedStatus: 503,
    },
    {
      mode: 'off',
      ready: false,
      reason: 'production-inline-blocked',
      expectedStatus: 503,
    },
  ] as const)(
    'responde $expectedStatus para mode=$mode reason=$reason ready=$ready',
    ({ mode, ready, reason, expectedStatus }) => {
      const status = { mode, ready, reason };
      const backgroundJobs = { status: jest.fn(() => status) };
      const response = {
        status: jest.fn(),
        setHeader: jest.fn(),
      };
      const controller = new BackgroundJobsController(backgroundJobs as never);

      expect(controller.status(response as never)).toBe(status);
      expect(response.status).toHaveBeenCalledWith(expectedStatus);
      expect(response.setHeader).toHaveBeenCalledWith(
        'cache-control',
        'no-store',
      );
    },
  );
});
