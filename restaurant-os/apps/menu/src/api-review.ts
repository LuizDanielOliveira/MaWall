import { PUBLIC_READ, publicRequest } from './api.ts';
import { parseReviewReceipt, type ReviewAttempt, type ReviewReceipt } from './state/review-draft.ts';

const reviewSchema = { id: 'publicOrder.reviewReceipt', parse: parseReviewReceipt };
export type ReviewEligibility = { canReview: boolean; review: { rating: number } | null };
export function parseReviewEligibility(value: unknown): ReviewEligibility {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('reviewEligibility:object');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 2 || typeof row.canReview !== 'boolean' || !('review' in row)) throw new Error('reviewEligibility:keys');
  if (row.review !== null) {
    if (typeof row.review !== 'object' || Array.isArray(row.review)) throw new Error('reviewEligibility:review');
    const review = row.review as Record<string, unknown>;
    if (Object.keys(review).length !== 1 || typeof review.rating !== 'number' || !Number.isInteger(review.rating) || review.rating < 1 || review.rating > 5 || row.canReview) throw new Error('reviewEligibility:rating');
  }
  return row as ReviewEligibility;
}
const eligibilitySchema = { id: 'publicOrder.reviewEligibility', parse: parseReviewEligibility };
export const reviewApi = {
  receivedEligibility(slug: string, token: string, signal?: AbortSignal): Promise<ReviewEligibility> {
    return publicRequest(`/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}/review`, undefined,
      { ...PUBLIC_READ, signal, schema: eligibilitySchema });
  },
  submit(slug: string, token: string, attempt: ReviewAttempt, signal?: AbortSignal): Promise<ReviewReceipt> {
    return publicRequest(`/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}/review`, {
      method: 'POST', headers: { 'Idempotency-Key': attempt.key }, body: JSON.stringify(attempt.body),
    }, { retry: false, signal, schema: reviewSchema });
  },
  /** Explicit recovery read, only from the terminal review screen; no polling. */
  async received(slug: string, token: string, signal?: AbortSignal): Promise<ReviewReceipt | null> {
    const eligibility = await reviewApi.receivedEligibility(slug, token, signal);
    return eligibility.review ? { rating: eligibility.review.rating, tags: [], thanksPoints: 0 } : null;
  },
};
