import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_FAILURE_MODE_KEY = 'rate-limit.failure-mode';
export type RateLimitFailureMode = 'closed' | 'degraded';

export const RateLimitFailClosed = () =>
  SetMetadata(
    RATE_LIMIT_FAILURE_MODE_KEY,
    'closed' satisfies RateLimitFailureMode,
  );

export const RateLimitAllowDegraded = () =>
  SetMetadata(
    RATE_LIMIT_FAILURE_MODE_KEY,
    'degraded' satisfies RateLimitFailureMode,
  );
