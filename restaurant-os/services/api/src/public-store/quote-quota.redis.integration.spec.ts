import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { RedisQuoteQuotaStore } from '../common/quota-window.store';

/**
 * O TETO ATRAVESSA INSTANCIAS — provado contra um Redis de verdade.
 *
 * Os testes de `quote-quota.spec.ts` usam a contagem em memoria e provam a
 * POLITICA. Eles nao conseguem provar a unica coisa que importa em producao:
 * que duas instancias da API (a Railway roda mais de uma) compartilham o mesmo
 * orcamento, e que a decisao "cabe mais uma?" e atomica quando duas delas
 * perguntam ao mesmo tempo.
 *
 * Se o script Lua fosse trocado por um `get` seguido de um `incr` no cliente,
 * a rajada abaixo passaria do teto — e nenhum teste em memoria notaria, porque
 * em UM processo o intervalo entre ler e escrever nem existe.
 */
describe('quota de cotacao com Redis real', () => {
  const redisUrl = process.env.REDIS_URL ?? '';
  const key = `restaurant-os:quote-quota:proof:${randomUUID()}`;
  let inspector: Redis;
  const stores: RedisQuoteQuotaStore[] = [];

  function instancia() {
    const store = new RedisQuoteQuotaStore(redisUrl);
    stores.push(store);
    return store;
  }

  beforeAll(() => {
    if (!redisUrl) {
      throw new Error(
        'REDIS_URL e obrigatorio para esta suite. Rode por `pnpm --filter api test:quote-quota:redis` com TEST_REDIS_URL apontando para o Redis local ou o do CI.',
      );
    }
    inspector = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  });

  afterAll(async () => {
    await Promise.all(stores.map((store) => store.close()));
    await inspector.del(key);
    await inspector.quit();
  });

  it('duas instancias dividem o MESMO orcamento e a borda nao vaza', async () => {
    const limite = 20;
    const a = instancia();
    const b = instancia();

    // AQUECIMENTO em chave descartavel: a rajada abaixo mede AGREGACAO entre
    // instancias, nao corrida de conexao. Sem isto, o teste tambem media o
    // handshake — e foi assim que ele denunciou, no CI, um defeito REAL do
    // store (partida fria vazava o teto porque cada chamada concorrente pulava
    // a espera da conexao). O defeito foi corrigido em `connected()`; o
    // aquecimento fica para que uma futura falha aqui signifique UMA coisa so.
    const aquecimento = `${key}:warmup`;
    await Promise.all([
      a.reserve(aquecimento, 1, 1_000),
      b.reserve(aquecimento, 1, 1_000),
    ]);
    await inspector.del(aquecimento);

    // 60 tentativas simultaneas, alternando entre as duas instancias, contra um
    // teto de 20. Sem atomicidade do lado do Redis, a leitura de dezenas de
    // requisicoes concorrentes veria o mesmo valor e passariam todas.
    const resultados = await Promise.all(
      Array.from({ length: 60 }, (_unused, index) =>
        (index % 2 === 0 ? a : b).reserve(key, limite, 60_000),
      ),
    );

    const aceitas = resultados.filter((result) => result.allowed);
    expect(aceitas).toHaveLength(limite);
    expect(resultados.every((result) => !result.degraded)).toBe(true);

    // A contagem no Redis e exatamente o numero de aceitas: recusa nao
    // incrementa, senao um robo insistindo manteria a janela cheia para sempre.
    expect(Number(await inspector.get(key))).toBe(limite);

    // A janela existe de verdade: sem TTL a chave ficaria cheia para sempre e a
    // loja nunca voltaria a cotar.
    const ttl = await inspector.pttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);

    // E a leitura de painel enxerga o mesmo numero das duas pontas.
    expect((await b.peek(key)).used).toBe(limite);
  });

  it('reserva de N (os elementos da matriz da Sinapse, 8.6): inteira ou nada, somada no mesmo contador', async () => {
    const chave = `${key}:elementos`;
    const a = instancia();
    const b = instancia();
    await expect(a.reserve(chave, 20, 60_000, 9)).resolves.toMatchObject({
      allowed: true,
      used: 9,
    });
    // 9 + 12 > 20: recusada inteira, nada somado.
    await expect(b.reserve(chave, 20, 60_000, 12)).resolves.toMatchObject({
      allowed: false,
      used: 9,
    });
    await expect(b.reserve(chave, 20, 60_000, 11)).resolves.toMatchObject({
      allowed: true,
      used: 20,
    });
    expect(Number(await inspector.get(chave))).toBe(20);
    expect(await inspector.pttl(chave)).toBeGreaterThan(0);
    // Maior que o teto numa janela vazia: recusada, sem criar a chave.
    const vazia = `${key}:grande`;
    await expect(a.reserve(vazia, 8, 60_000, 9)).resolves.toMatchObject({
      allowed: false,
      used: 0,
    });
    expect(await inspector.exists(vazia)).toBe(0);
    await inspector.del(chave);
  });

  it('cai para memoria local, e ADMITE, quando o Redis nao responde', async () => {
    // Porta fechada de proposito: e o cenario de Redis reiniciando. A loja nao
    // pode parar de vender por causa disso, mas o teto passa a valer por
    // instancia — e a metrica precisa dizer isso ao dono.
    const cego = new RedisQuoteQuotaStore('redis://127.0.0.1:6390');
    try {
      const reserva = await cego.reserve(`${key}:cego`, 1, 60_000);
      expect(reserva.allowed).toBe(true);
      expect(reserva.degraded).toBe(true);

      const segunda = await cego.reserve(`${key}:cego`, 1, 60_000);
      expect(segunda.allowed).toBe(false);
      expect(segunda.degraded).toBe(true);
    } finally {
      await cego.close();
    }
  });
});
