import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { prefersReducedMotion, scrollBehaviorFor } from './motion.ts';

test('movimento reduzido troca scroll suave por imediato', () => {
  assert.equal(scrollBehaviorFor(true), 'auto');
  assert.equal(scrollBehaviorFor(false), 'smooth');
});

test('consulta a media query autoritativa no momento da acao', () => {
  const queries: string[] = [];
  const fake = {
    matchMedia(query: string) {
      queries.push(query);
      return { matches: true } as MediaQueryList;
    },
  };
  assert.equal(prefersReducedMotion(fake), true);
  assert.deepEqual(queries, ['(prefers-reduced-motion: reduce)']);
  assert.equal(prefersReducedMotion(null), false);
});
