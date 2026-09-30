import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOOT_CLOCK_KEY,
  BOOT_CLOCK_MAX_AGE_MS,
  bootOpenedAt,
  type BootClockStore,
} from './boot-clock.ts';

/**
 * O que estes testes protegem (S-10): o relogio que alimenta `elapsedMs`
 * atravessa o F5 — um "Pedir de novo" a partir de um boot frio nao pode chegar
 * ao envio com menos de tres segundos so porque a pagina recarregou. E a
 * postura defensiva de sempre: carimbo ilegivel, futuro ou velho recomeça, e
 * armazenamento bloqueado devolve o comportamento antigo sem levantar.
 */

function fakeStore(seed?: string): BootClockStore & { dump: () => string | null } {
  let value = seed ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
    dump: () => value,
  };
}

const blockedStore: BootClockStore = {
  getItem: () => {
    throw new DOMException('SecurityError');
  },
  setItem: () => {
    throw new DOMException('QuotaExceededError');
  },
};

const EPOCH = 1_770_000_000_000;

test('primeira abertura: carimba o relogio de parede e conta a partir de agora', () => {
  const store = fakeStore();
  const openedAt = bootOpenedAt(store, EPOCH, 250);
  assert.equal(openedAt, 250);
  assert.equal(store.dump(), String(EPOCH));
});

test('depois do F5 o relogio continua de onde estava: a idade atravessa o recarregamento', () => {
  const store = fakeStore();
  bootOpenedAt(store, EPOCH, 250);

  // Oito segundos depois a pagina recarrega; o performance.now() novo e 40 ms.
  const openedAt = bootOpenedAt(store, EPOCH + 8_000, 40);
  assert.equal(openedAt, 40 - 8_000);
  // O envio (bloco congelado) faz `performance.now() - openedAt`: quando o
  // performance.now() da pagina nova marca 1,5 s, passaram 8 s + (1,5 s - os
  // 40 ms que ja tinham passado no boot) = 9,46 s desde a abertura — acima
  // da isca de 3 s.
  assert.equal(1_500 - openedAt, 9_460);
  // O carimbo nao muda: e a MESMA abertura.
  assert.equal(store.dump(), String(EPOCH));
});

test('pedir de novo em menos de tres segundos a partir de um boot frio nao zera o relogio', () => {
  // O cenario do defeito: a loja foi aberta ha um minuto, a pessoa clica em
  // "Pedir de novo" no historico, a pagina recarrega e o envio sai 1,2 s
  // depois. Sem este modulo o elapsedMs seria 1.200 e o servidor engoliria o
  // pedido em silencio.
  const store = fakeStore(String(EPOCH));
  const openedAt = bootOpenedAt(store, EPOCH + 60_000, 0);
  const elapsedMs = Math.max(0, Math.round(1_200 - openedAt));
  assert.ok(elapsedMs >= 3_000, `elapsedMs ${elapsedMs} ainda cai na isca`);
});

test('carimbo ilegivel, no futuro ou velho demais recomeça agora — e regrava', () => {
  for (const lixo of ['ontem', '', 'NaN', 'Infinity', '{}']) {
    const store = fakeStore(lixo);
    assert.equal(bootOpenedAt(store, EPOCH, 100), 100, `nao pode quebrar com ${JSON.stringify(lixo)}`);
    assert.equal(store.dump(), String(EPOCH));
  }
  // Relogio de parede que andou para tras: a idade seria negativa.
  const futuro = fakeStore(String(EPOCH + 5_000));
  assert.equal(bootOpenedAt(futuro, EPOCH, 100), 100);
  assert.equal(futuro.dump(), String(EPOCH));
  // Aba restaurada dias depois: nao e a mesma visita.
  const velho = fakeStore(String(EPOCH - BOOT_CLOCK_MAX_AGE_MS - 1));
  assert.equal(bootOpenedAt(velho, EPOCH, 100), 100);
  assert.equal(velho.dump(), String(EPOCH));
  // No limite exato ainda vale.
  const noLimite = fakeStore(String(EPOCH - BOOT_CLOCK_MAX_AGE_MS));
  assert.equal(bootOpenedAt(noLimite, EPOCH, 100), 100 - BOOT_CLOCK_MAX_AGE_MS);
});

test('armazenamento bloqueado ou ausente devolve o comportamento antigo sem levantar', () => {
  assert.equal(bootOpenedAt(blockedStore, EPOCH, 77), 77);
  assert.equal(bootOpenedAt(null, EPOCH, 77), 77);
});

test('a chave e a documentada, para quem for depurar a aba', () => {
  assert.equal(BOOT_CLOCK_KEY, 'shop:opened-at:v1');
});
