import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogFooterInFlow } from './catalog-footer.ts';

test('rendered large-text catalog footer returns to document flow', () => {
  assert.equal(catalogFooterInFlow(129.89, 844), false);
  assert.equal(catalogFooterInFlow(414.8, 844), true);
  assert.equal(catalogFooterInFlow(570.8, 844), true);
  assert.equal(catalogFooterInFlow(120, 250), true);
  assert.equal(catalogFooterInFlow(337.6, 844), false);
  assert.equal(catalogFooterInFlow(0, 844), false);
  assert.equal(catalogFooterInFlow(Number.NaN, 844), false);
});
