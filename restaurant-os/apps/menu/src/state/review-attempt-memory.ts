import type { ReviewAttempt } from './review-draft';

/** Tab memory only. A remount must not replace an uncertain review intent. */
const attempts = new Map<string, ReviewAttempt>();
const scope = (slug: string, trackingToken: string) => `${slug}\u0000${trackingToken}`;
export function pendingReviewAttempt(slug: string, token: string): ReviewAttempt | null { return attempts.get(scope(slug, token)) ?? null; }
export function rememberReviewAttempt(slug: string, token: string, attempt: ReviewAttempt): void { attempts.set(scope(slug, token), attempt); }
export function completeReviewAttempt(slug: string, token: string): void { attempts.delete(scope(slug, token)); }
