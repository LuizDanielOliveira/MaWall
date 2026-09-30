import type { JourneyStep } from '../public-order-tracking';

/** Shared read/submit admission; the existing window includes its last instant. */
export function reviewAdmission(input: {
  step: JourneyStep;
  deliveredAt: Date | null | undefined;
  orderUpdatedAt: Date | null | undefined;
  ticketUpdatedAt: Date;
  windowDays: number | null | undefined;
  now: Date;
}): 'not-terminal' | 'window-closed' | null {
  if (input.step !== 'ENTREGUE') return 'not-terminal';
  const concludedAt =
    input.deliveredAt ?? input.orderUpdatedAt ?? input.ticketUpdatedAt;
  const days = input.windowDays ?? 7;
  return input.now.getTime() > concludedAt.getTime() + days * 86_400_000
    ? 'window-closed'
    : null;
}
