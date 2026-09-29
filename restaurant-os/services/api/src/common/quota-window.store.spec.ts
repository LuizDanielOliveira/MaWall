import { MemoryQuoteQuotaStore } from './quota-window.store';

/**
 * O CONTADOR EM MEMORIA COM `amount` (Entregas V3 8.6): a Sinapse reserva
 * elementos da matriz de uma vez. Inteira ou nada; com 1, a cotacao de
 * sempre.
 */
describe('MemoryQuoteQuotaStore — reserva de N', () => {
  it('soma N quando cabe e recusa inteira quando nao cabe, sem somar', async () => {
    const store = new MemoryQuoteQuotaStore();
    await expect(store.reserve('k', 20, 60_000, 9)).resolves.toMatchObject({
      allowed: true,
      used: 9,
    });
    await expect(store.reserve('k', 20, 60_000, 12)).resolves.toMatchObject({
      allowed: false,
      used: 9,
    });
    await expect(store.reserve('k', 20, 60_000, 11)).resolves.toMatchObject({
      allowed: true,
      used: 20,
    });
    await expect(store.peek('k')).resolves.toMatchObject({ used: 20 });
  });

  it('maior que o teto numa janela vazia: recusada, e a janela nao abre', async () => {
    const store = new MemoryQuoteQuotaStore();
    await expect(store.reserve('k', 8, 60_000, 9)).resolves.toMatchObject({
      allowed: false,
      used: 0,
      resetInMs: 60_000,
    });
    await expect(store.peek('k')).resolves.toMatchObject({ used: 0 });
  });

  it('sem `amount` e 1: a cotacao continua igual', async () => {
    const store = new MemoryQuoteQuotaStore();
    for (let i = 1; i <= 3; i++) {
      await expect(store.reserve('q', 3, 60_000)).resolves.toMatchObject({
        allowed: true,
        used: i,
      });
    }
    await expect(store.reserve('q', 3, 60_000)).resolves.toMatchObject({
      allowed: false,
      used: 3,
    });
  });
});
