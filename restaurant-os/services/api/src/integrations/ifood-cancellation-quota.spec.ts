import {
  cancellationCodeOf,
  cancellationQuotaFor,
  IFOOD_CANCELLATION_QUOTA,
  summarizeCancellationQuota,
  type CancellationAttempt,
} from './ifood-cancellation-quota';

/**
 * A COTA DE 5 CANCELAMENTOS POR CODIGO A CADA 12 H.
 *
 * O sistema nao contava nem avisava: a loja batia o teto com o mesmo codigo
 * numa noite ruim, a sexta tentativa era IGNORADA pelo iFood, o cancelamento
 * local acontecia do mesmo jeito e o pedido seguia vivo no parceiro com o
 * cliente esperando. Este nucleo e a contagem; a guarda e o alerta vivem em
 * quem tem efeito colateral.
 */
describe('cota de cancelamentos do iFood', () => {
  const T0 = Date.parse('2026-09-03T20:00:00.000Z');
  const horasAtras = (h: number, code: string): CancellationAttempt => ({
    code,
    atMs: T0 - h * 60 * 60 * 1_000,
  });

  it('o teto e 5 por codigo em 12 h, com aviso na quarta', () => {
    expect(IFOOD_CANCELLATION_QUOTA).toMatchObject({
      maxPerCode: 5,
      windowMs: 12 * 60 * 60 * 1_000,
      warnAt: 4,
    });
  });

  it('conta so o MESMO codigo: outro codigo tem cota propria', () => {
    const attempts = [
      horasAtras(1, '501'),
      horasAtras(2, '501'),
      horasAtras(3, '502'),
    ];
    expect(cancellationQuotaFor(attempts, '501', T0)).toMatchObject({
      used: 2,
      remaining: 3,
      exhausted: false,
      warning: false,
    });
    expect(cancellationQuotaFor(attempts, '502', T0)).toMatchObject({
      used: 1,
      remaining: 4,
    });
    // Codigo nunca usado nasce com a cota inteira.
    expect(cancellationQuotaFor(attempts, '999', T0)).toMatchObject({
      used: 0,
      remaining: 5,
      resetsAtMs: null,
    });
  });

  it('tentativa fora da janela de 12 h nao conta e a cota volta a subir', () => {
    const attempts = [
      horasAtras(13, '501'),
      horasAtras(12.5, '501'),
      horasAtras(11, '501'),
    ];
    const quota = cancellationQuotaFor(attempts, '501', T0);
    expect(quota.used).toBe(1);
    // A janela DESLIZA: a cota sobe quando a tentativa mais antiga que ainda
    // conta completa 12 h, nao a meia-noite.
    expect(quota.resetsAtMs).toBe(
      T0 - 11 * 60 * 60 * 1_000 + 12 * 60 * 60 * 1_000,
    );
  });

  it('a quarta tentativa e AVISO e a quinta esgota — a sexta o iFood ignora', () => {
    const tres = [1, 2, 3].map((h) => horasAtras(h, '501'));
    expect(cancellationQuotaFor(tres, '501', T0)).toMatchObject({
      used: 3,
      warning: false,
      exhausted: false,
    });
    const quatro = [...tres, horasAtras(4, '501')];
    expect(cancellationQuotaFor(quatro, '501', T0)).toMatchObject({
      used: 4,
      remaining: 1,
      warning: true,
      exhausted: false,
    });
    const cinco = [...quatro, horasAtras(5, '501')];
    expect(cancellationQuotaFor(cinco, '501', T0)).toMatchObject({
      used: 5,
      remaining: 0,
      // Esgotado NAO e "aviso": o cartao muda de cara quando vira bloqueio.
      warning: false,
      exhausted: true,
    });
    const seis = [...cinco, horasAtras(6, '501')];
    expect(cancellationQuotaFor(seis, '501', T0)).toMatchObject({
      used: 6,
      remaining: 0,
      exhausted: true,
    });
  });

  it('o resumo traz o mais gasto primeiro e ignora codigo sem tentativa', () => {
    const attempts = [
      horasAtras(1, '502'),
      horasAtras(2, '501'),
      horasAtras(3, '501'),
      horasAtras(20, '503'),
      { code: null, atMs: T0 - 1_000 },
    ];
    expect(summarizeCancellationQuota(attempts, T0)).toEqual([
      expect.objectContaining({ code: '501', used: 2 }),
      expect.objectContaining({ code: '502', used: 1 }),
    ]);
  });

  it('o codigo sai do payload do comando; payload sem codigo nao gasta cota', () => {
    expect(cancellationCodeOf({ code: ' 501 ', description: 'x' })).toBe('501');
    // `{reason}` e o payload do canal SEM suporte ao comando: nada foi pedido
    // ao parceiro, entao nao ha cota a debitar.
    expect(cancellationCodeOf({ reason: 'faltou insumo' })).toBeNull();
    expect(cancellationCodeOf(null)).toBeNull();
    expect(cancellationCodeOf([{ code: '501' }])).toBeNull();
    expect(cancellationCodeOf({ code: '  ' })).toBeNull();
  });
});
