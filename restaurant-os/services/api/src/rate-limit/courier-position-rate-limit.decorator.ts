import { SetMetadata } from '@nestjs/common';

export const COURIER_POSITION_RATE_LIMIT_KEY = 'courier-position-rate-limit';
export const COURIER_POSITION_RATE_LIMIT_WINDOW_MS = 60_000;
/** A bounded NAT lookup budget, not an unlimited allowance for shared IPs. */
export const COURIER_POSITION_IP_LOOKUP_LIMIT = 600;

/** Only the position endpoint may split a public quota by a validated link. */
export const CourierPositionRateLimit = () =>
  SetMetadata(COURIER_POSITION_RATE_LIMIT_KEY, true);
