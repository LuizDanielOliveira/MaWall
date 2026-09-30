export const REVIEW_TAGS = ['SABOR', 'TEMPERATURA', 'EMBALAGEM', 'RAPIDEZ', 'PORCAO', 'DEMOROU', 'FRIO', 'FALTOU_ITEM'] as const;
export type ReviewTag = typeof REVIEW_TAGS[number];
export type ReviewDraft = Readonly<{ rating: number; tags: readonly ReviewTag[]; comment: string }>;
export type ReviewBody = Readonly<{ rating: number; tags: readonly ReviewTag[]; comment: string }>;
export type ReviewAttempt = Readonly<{ key: string; body: ReviewBody }>;
export type ReviewReceipt = { rating: number; tags: ReviewTag[]; thanksPoints: number };
export const emptyReviewDraft: ReviewDraft = { rating: 0, tags: [], comment: '' };
const positive: readonly ReviewTag[] = ['SABOR', 'TEMPERATURA', 'EMBALAGEM', 'RAPIDEZ', 'PORCAO'];
const negative: readonly ReviewTag[] = ['DEMOROU', 'FRIO', 'FALTOU_ITEM', 'SABOR', 'EMBALAGEM'];
export function reviewTagsFor(rating: number): readonly ReviewTag[] { return rating >= 4 ? positive : negative; }
export function rateDraft(draft: ReviewDraft, rating: number): ReviewDraft {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return draft;
  return { ...draft, rating, tags: (draft.rating >= 4) !== (rating >= 4) ? [] : draft.tags };
}
export function toggleReviewTag(draft: ReviewDraft, tag: ReviewTag): ReviewDraft {
  if (!draft.rating || !reviewTagsFor(draft.rating).includes(tag)) return draft;
  return { ...draft, tags: draft.tags.includes(tag) ? draft.tags.filter((current) => current !== tag) : [...draft.tags, tag] };
}
/** Snapshot one intent. All uncertain retries reuse this exact key and body. */
export function beginReviewAttempt(draft: ReviewDraft, key: string): ReviewAttempt | null {
  if (!Number.isInteger(draft.rating) || draft.rating < 1 || draft.rating > 5 || !key.trim() || draft.comment.length > 280) return null;
  const tags = [...new Set(draft.tags.filter((tag) => reviewTagsFor(draft.rating).includes(tag)))].sort();
  const body = Object.freeze({ rating: draft.rating, tags: Object.freeze(tags), comment: draft.comment.trim() });
  return Object.freeze({ key, body });
}
export function parseReviewReceipt(value: unknown): ReviewReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('reviewReceipt:object');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'rating,tags,thanksPoints') throw new Error('reviewReceipt:keys');
  if (!Number.isInteger(record.rating) || Number(record.rating) < 1 || Number(record.rating) > 5) throw new Error('reviewReceipt:rating');
  if (!Array.isArray(record.tags) || record.tags.length > REVIEW_TAGS.length || record.tags.some((tag) => !REVIEW_TAGS.includes(tag))) throw new Error('reviewReceipt:tags');
  if (!Number.isSafeInteger(record.thanksPoints) || Number(record.thanksPoints) < 0) throw new Error('reviewReceipt:thanksPoints');
  return { rating: Number(record.rating), tags: [...record.tags] as ReviewTag[], thanksPoints: Number(record.thanksPoints) };
}
