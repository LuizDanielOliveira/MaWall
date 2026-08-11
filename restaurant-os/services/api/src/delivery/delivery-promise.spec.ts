import { computeDeliveryPromise } from './delivery-promise';

/**
 * A PROMESSA E UMA CONTA, ENTAO ELA E TESTADA COMO CONTA — em tabela, sem Nest,
 * sem banco e sem relogio. O que este spec protege nao e a aritmetica (que e
 * trivial): e o INSTANTE-BASE parametrizado e o caso "sem rota medida", que sao
 * as duas decisoes que, se caissem, obrigariam a reescrever a frente inteira.
 */

const BASE = new Date('2026-08-11T18:00:00.000Z');

describe('a promessa congelada', () => {
  it('soma preparo, rota e folga a partir do instante-base', () => {
    const promise = computeDeliveryPromise({
      baseInstant: BASE,
      prepMinutesMax: 40,
      routeEtaMinutes: 12,
      zoneSlackMinutes: 5,
    });

    expect(promise.totalMinutes).toBe(57);
    expect(promise.promisedAt.toISOString()).toBe(BASE.toISOString());
    expect(promise.promisedDeadlineAt.toISOString()).toBe(
      '2026-08-11T18:57:00.000Z',
    );
    expect(promise.basis).toBe('PREP_AND_ROUTE');
    expect(promise.terms).toEqual({
      prepMinutes: 40,
      routeMinutes: 12,
      zoneSlackMinutes: 5,
    });
  });

  it('a folga zero e um termo declarado, nao um termo ausente', () => {
    const semFolga = computeDeliveryPromise({
      baseInstant: BASE,
      prepMinutesMax: 30,
      routeEtaMinutes: 10,
    });

    expect(semFolga.terms.zoneSlackMinutes).toBe(0);
    expect(semFolga.totalMinutes).toBe(40);
  });

  /*
   * O CASO DA FILIAL SEM COORDENADA. Nao ha de onde medir rota, e a promessa
   * PRECISA continuar existindo — prazo nenhum e pior que prazo curto. O que
   * nao pode e sair disfarcada de medicao: `PREP_ONLY` e o que permite a tela
   * dizer "estimado pelo preparo" em vez de afirmar um numero que ninguem
   * mediu.
   */
  it('sem rota medida promete so o preparo, e marca', () => {
    const promise = computeDeliveryPromise({
      baseInstant: BASE,
      prepMinutesMax: 40,
      routeEtaMinutes: null,
    });

    expect(promise.basis).toBe('PREP_ONLY');
    expect(promise.terms.routeMinutes).toBe(0);
    expect(promise.promisedDeadlineAt.toISOString()).toBe(
      '2026-08-11T18:40:00.000Z',
    );
  });

  /*
   * ESTE E O TESTE QUE IMPEDE D2 (pedido agendado) DE REABRIR A FRENTE. Se a
   * formula fosse amarrada a `now`, um pedido para amanha as 20h nasceria com
   * prazo para daqui a 40 minutos — e a Central cobraria a cozinha por um
   * atraso de 20 horas que nao existe.
   */
  it('o agendado conta a partir da janela, e nao do envio', () => {
    const janela = new Date('2026-08-12T23:00:00.000Z');

    const promise = computeDeliveryPromise({
      baseInstant: janela,
      prepMinutesMax: 40,
      routeEtaMinutes: 15,
    });

    expect(promise.promisedAt.toISOString()).toBe(janela.toISOString());
    expect(promise.promisedDeadlineAt.toISOString()).toBe(
      '2026-08-12T23:55:00.000Z',
    );
  });

  it('arredonda uma vez so, no fim', () => {
    // Tres termos que arredondariam para baixo isoladamente: somados antes,
    // o prazo e 1 minuto maior — e 1 minuto decide "pontual" ou "atrasado".
    const promise = computeDeliveryPromise({
      baseInstant: BASE,
      prepMinutesMax: 40.4,
      routeEtaMinutes: 12.4,
      zoneSlackMinutes: 5.4,
    });

    expect(promise.totalMinutes).toBe(57);
  });

  it.each([
    ['preparo negativo', { prepMinutesMax: -1, routeEtaMinutes: 10 }],
    [
      'preparo nao numerico',
      { prepMinutesMax: Number.NaN, routeEtaMinutes: 5 },
    ],
    ['rota absurda', { prepMinutesMax: 30, routeEtaMinutes: 60 * 24 * 30 }],
  ])('recusa termo invalido: %s', (_caso, termos) => {
    expect(() =>
      computeDeliveryPromise({ baseInstant: BASE, ...termos }),
    ).toThrow(RangeError);
  });

  it('recusa instante-base invalido em vez de gravar Invalid Date', () => {
    expect(() =>
      computeDeliveryPromise({
        baseInstant: new Date('nao e data'),
        prepMinutesMax: 30,
        routeEtaMinutes: null,
      }),
    ).toThrow(RangeError);
  });
});
