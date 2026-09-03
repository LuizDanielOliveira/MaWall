import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import {
  createTrailingDebounce,
  SEARCH_DEBOUNCE_MS,
} from './search-debounce.ts';

/**
 * O que estes testes protegem: uma rajada de teclas vira UMA filtragem.
 *
 * Achado (PERF-008): `onChange={setTerm}` rodava `normalize('NFD')` sobre o
 * cardapio inteiro e re-renderizava a lista a cada tecla. O campo continua
 * respondendo na hora (e controlado pelo valor imediato); so o filtro espera a
 * digitacao assentar.
 */

test('a folga da busca e de 150 ms — curta o bastante para nao parecer travada', () => {
  assert.equal(SEARCH_DEBOUNCE_MS, 150);
});

test('so o ULTIMO valor da rajada chega, e so depois da folga', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const seen: string[] = [];
    const debounce = createTrailingDebounce<string>(
      (value) => seen.push(value),
      150,
    );
    debounce.push('p');
    debounce.push('pi');
    debounce.push('piz');
    mock.timers.tick(149);
    assert.deepEqual(seen, [], 'nada antes da folga');
    mock.timers.tick(1);
    assert.deepEqual(seen, ['piz']);
    // Uma tecla nova depois de assentar reinicia a contagem.
    debounce.push('pizz');
    mock.timers.tick(150);
    assert.deepEqual(seen, ['piz', 'pizz']);
  } finally {
    mock.timers.reset();
  }
});

test('cancel() descarta o pendente — a tela desmontou, nada mais chega', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const seen: string[] = [];
    const debounce = createTrailingDebounce<string>(
      (value) => seen.push(value),
      150,
    );
    debounce.push('a');
    debounce.cancel();
    mock.timers.tick(500);
    assert.deepEqual(seen, []);
  } finally {
    mock.timers.reset();
  }
});

test('limpar a busca chega na hora, sem esperar a folga', () => {
  // Quem apaga tudo quer o cardapio inteiro de volta JA — esperar 150 ms
  // depois de esvaziar o campo pareceria o filtro preso.
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const seen: string[] = [];
    const debounce = createTrailingDebounce<string>(
      (value) => seen.push(value),
      150,
      { immediate: (value) => value === '' },
    );
    debounce.push('pi');
    debounce.push('');
    assert.deepEqual(seen, ['']);
    mock.timers.tick(150);
    assert.deepEqual(seen, [''], 'o "pi" pendente foi descartado pelo vazio');
  } finally {
    mock.timers.reset();
  }
});
