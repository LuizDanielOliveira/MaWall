import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReviewEligibility, reviewApi } from '../api-review.ts';

test('eligibility admits only the server boolean and the narrow existing receipt', () => {
  assert.deepEqual(parseReviewEligibility({ canReview: true, review: null }), { canReview: true, review: null });
  assert.deepEqual(parseReviewEligibility({ canReview: false, review: { rating: 4 } }), { canReview: false, review: { rating: 4 } });
  for (const value of [null, [], {}, { canReview: 'true', review: null }, { canReview: false, review: null, comment: 'private' }, { canReview: true, review: { rating: 4 } }, { canReview: false, review: { rating: 6 } }, { canReview: false, review: { rating: 4, thanksPoints: 20 } }]) assert.throws(() => parseReviewEligibility(value));
});

test('received recovery uses the explicit read route, no command, account bearer or invented bonus', async () => {
  const previous = globalThis.fetch;
  const requests: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url, init = {}) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify({ canReview: false, review: { rating: 5 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const controller = new AbortController();
    assert.deepEqual(await reviewApi.received('branch-slug', 'opaque-token', controller.signal), { rating: 5, tags: [], thanksPoints: 0 });
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /\/s\/branch-slug\/t\/opaque-token\/review$/);
    assert.equal(requests[0].init.method ?? 'GET', 'GET');
    assert.equal(new Headers(requests[0].init.headers).get('Authorization'), null);
    assert.equal(new Headers(requests[0].init.headers).get('Idempotency-Key'), null);
    assert.equal(requests[0].init.body, undefined);
    assert.equal(requests[0].init.credentials, 'omit');
  } finally { globalThis.fetch = previous; }
});
