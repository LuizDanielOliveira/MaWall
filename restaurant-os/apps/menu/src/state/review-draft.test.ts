import assert from 'node:assert/strict';
import test from 'node:test';
import { beginReviewAttempt, emptyReviewDraft, parseReviewReceipt, rateDraft, reviewTagsFor, toggleReviewTag } from './review-draft.ts';
import { completeReviewAttempt, pendingReviewAttempt, rememberReviewAttempt } from './review-attempt-memory.ts';

test('rating starts empty and crosses the positive/negative boundary by clearing tags', () => {
  assert.equal(emptyReviewDraft.rating, 0);
  const positive = toggleReviewTag(rateDraft(emptyReviewDraft, 5), 'SABOR');
  assert.deepEqual(rateDraft(positive, 4).tags, ['SABOR']);
  assert.deepEqual(rateDraft(positive, 3).tags, []);
  assert.deepEqual(rateDraft(toggleReviewTag(rateDraft(emptyReviewDraft, 2), 'FRIO'), 5).tags, []);
});
test('only tags offered for this rating can be selected', () => {
  const negative = rateDraft(emptyReviewDraft, 2);
  assert.equal(toggleReviewTag(negative, 'RAPIDEZ'), negative);
  assert.deepEqual(reviewTagsFor(5), ['SABOR', 'TEMPERATURA', 'EMBALAGEM', 'RAPIDEZ', 'PORCAO']);
  assert.deepEqual(toggleReviewTag(toggleReviewTag(negative, 'FRIO'), 'FRIO').tags, []);
});
test('invalid draft cannot create a command', () => {
  assert.equal(beginReviewAttempt(emptyReviewDraft, 'uuid'), null);
  assert.equal(beginReviewAttempt({ rating: 6, tags: [], comment: '' }, 'uuid'), null);
  assert.equal(beginReviewAttempt({ rating: 5, tags: [], comment: 'x'.repeat(281) }, 'uuid'), null);
  assert.equal(beginReviewAttempt({ rating: 5, tags: [], comment: '' }, ''), null);
});
test('uncertain retry body is a frozen snapshot, independent of later draft edits', () => {
  const draft = { rating: 5, tags: ['SABOR', 'RAPIDEZ'] as const, comment: '  Bom!  ' };
  const attempt = beginReviewAttempt(draft, 'same-uuid')!;
  assert.deepEqual(attempt.body, { rating: 5, tags: ['RAPIDEZ', 'SABOR'], comment: 'Bom!' });
  assert.equal(Object.isFrozen(attempt), true); assert.equal(Object.isFrozen(attempt.body), true); assert.equal(Object.isFrozen(attempt.body.tags), true);
  draft.comment = 'Edited after timeout'; assert.equal(attempt.body.comment, 'Bom!');
});
test('a remount recovers the same intent only for the same store and tracking token', () => {
  const attempt = beginReviewAttempt({ rating: 4, tags: [], comment: '' }, 'same-uuid')!;
  rememberReviewAttempt('shop-one', 'tracking-one', attempt);
  assert.equal(pendingReviewAttempt('shop-one', 'tracking-one'), attempt);
  assert.equal(pendingReviewAttempt('shop-two', 'tracking-one'), null);
  assert.equal(pendingReviewAttempt('shop-one', 'tracking-two'), null);
  completeReviewAttempt('shop-one', 'tracking-one'); assert.equal(pendingReviewAttempt('shop-one', 'tracking-one'), null);
});
test('receipt parser accepts actual server shape and rejects fabricated awards/PII', () => {
  assert.deepEqual(parseReviewReceipt({ rating: 4, tags: ['SABOR'], thanksPoints: 0 }), { rating: 4, tags: ['SABOR'], thanksPoints: 0 });
  for (const bad of [null, { rating: 0, tags: [], thanksPoints: 20 }, { rating: 4, tags: ['FREE_TEXT'], thanksPoints: 0 }, { rating: 4, tags: [], thanksPoints: -1 }, { rating: 4, tags: [], thanksPoints: 0.5 }, { rating: 4, tags: [], thanksPoints: 0, phone: 'private' }]) assert.throws(() => parseReviewReceipt(bad));
});
