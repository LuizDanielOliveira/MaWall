import assert from 'node:assert/strict';
import test from 'node:test';
import { changeSuggestions } from './change-suggestions.ts';

test('valores rapidos do troco: notas acima do total, dentro do teto, no maximo tres', () => {
  // R$ 47,00 com teto de R$ 100: 50, 60 (degrau de 20) e 100.
  assert.deepEqual(changeSuggestions(4_700, 10_000), [5_000, 6_000, 10_000]);
  // Total redondo nao sugere ele mesmo (troco zero e "Nao preciso").
  assert.deepEqual(changeSuggestions(5_000, 10_000), [6_000, 10_000]);
  // O teto corta: R$ 47 com teto de R$ 5 so aceita R$ 50.
  assert.deepEqual(changeSuggestions(4_700, 500), [5_000]);
  // Sem troco na loja, nenhuma sugestao.
  assert.deepEqual(changeSuggestions(4_700, 0), []);
  assert.deepEqual(changeSuggestions(0, 10_000), []);
});
