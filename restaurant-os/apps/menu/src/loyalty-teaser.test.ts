import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOYALTY_TEASER, loyaltyTeaserPresentation, readableAccentText } from './loyalty-teaser.ts';

test('old payloads retain the default Club presentation without inventing balances', () => {
  for (const input of [undefined, null, [], 'invalid']) assert.deepEqual(loyaltyTeaserPresentation(input), DEFAULT_LOYALTY_TEASER);
  assert.equal('points' in loyaltyTeaserPresentation({ points: 500 }), false);
});
test('per-branch presentation preserves opt-out, navigation and supplied content', () => {
  const custom = { ...DEFAULT_LOYALTY_TEASER, enabled: false, title: 'Clube do peixe', description: null,
    destination: 'COUPONS', showPoints: false, imageUrl: 'https://media.example.test/banner.webp' };
  assert.deepEqual(loyaltyTeaserPresentation(custom), custom);
});
test('malformed cached values cannot inject CSS, credentials, scripts or external actions', () => {
  const input = { backgroundFrom: 'red;background:url(https://evil.test)', textColor: '#fff',
    imageUrl: 'javascript:alert(1)', destination: 'https://evil.test', title: 'x'.repeat(49),
    showRate: 'false', buttonLabel: '' };
  assert.deepEqual(loyaltyTeaserPresentation(input), DEFAULT_LOYALTY_TEASER);
  const credentialed = new URL('https://media.test/art');
  credentialed.username = 'fixture-user';
  credentialed.password = 'fixture-password';
  assert.equal(loyaltyTeaserPresentation({ imageUrl: credentialed.href }).imageUrl, null);
});
test('button text remains readable for both very light and very dark accents', () => {
  assert.equal(readableAccentText('#F8CD81'), '#000000');
  assert.equal(readableAccentText('#FFFFFF'), '#000000');
  assert.equal(readableAccentText('#767676'), '#000000');
  assert.equal(readableAccentText('#000000'), '#FFFFFF');
  assert.equal(readableAccentText('#102A22'), '#FFFFFF');
});
