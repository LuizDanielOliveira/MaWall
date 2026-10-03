import {
  decideStoreOpen,
  localDateKey,
  scheduleAcceptsAt,
  storeClosedMessage,
  storeStatusStaleAfter,
  type StoreOpenInput,
} from './branch-opening-hours';

/**
 * C1 — O HORARIO DE FUNCIONAMENTO DEIXA DE SER O TURNO DO PDV.
 *
 * O que existia antes desta frente: `open` era literalmente
 * `Shift.count({status:'OPEN'}) > 0` (`public-order.service.ts:793-802`), com o
 * comentario admitindo "nao existe modelo de horario de funcionamento no
 * schema". Duas falhas diarias e opostas saiam dali — esqueceu de abrir o turno
 * e o link recusa todo mundo com a loja cheia; esqueceu de fechar e aceita
 * pedido as tres da manha.
 *
 * Estes testes existem porque os casos em que uma regra de horario erra sao
 * justamente os que nao se consegue exercitar com o relogio do processo: a
 * virada da meia-noite, o domingo (dia 0, o unico que o operador `%7` costuma
 * perder), o feriado e o fuso da filial diferente do fuso do servidor. Com o
 * relogio injetado, cada um deles e uma linha.
 */
describe('horario de funcionamento (modulo puro)', () => {
  const SP = 'America/Sao_Paulo';

  function input(overrides: Partial<StoreOpenInput> = {}): StoreOpenInput {
    return {
      now: new Date('2026-08-10T21:30:00.000Z'),
      timezone: SP,
      windows: [{ weekday: 1, opensAt: '18:00', closesAt: '23:00' }],
      exceptions: [],
      pausedUntil: null,
      hasOpenShift: true,
      ...overrides,
    };
  }

  it('2026-08-10 e uma segunda-feira e 2026-08-09 e um domingo', () => {
    // Ancora dos outros casos. Se esta afirmacao cair, os testes abaixo passam
    // a medir outro dia da semana sem ninguem perceber.
    expect(new Date('2026-08-10T12:00:00.000Z').getUTCDay()).toBe(1);
    expect(new Date('2026-08-09T12:00:00.000Z').getUTCDay()).toBe(0);
  });

  it('dentro da faixa: aberto, sem motivo e sem proxima abertura', () => {
    // 21:30 UTC = 18:30 em Sao Paulo, dentro de 18:00-23:00 da segunda.
    expect(decideStoreOpen(input())).toEqual({
      open: true,
      reason: null,
      nextOpenAt: null,
    });
  });

  describe('janela de frescor do status publico', () => {
    it('open nunca permanece autorizativo depois do fechamento da faixa', () => {
      const nearClose = input({
        // Segunda 22:59:50 em Sao Paulo; a faixa termina em dez segundos.
        now: new Date('2026-08-11T01:59:50.000Z'),
      });
      const state = decideStoreOpen(nearClose);

      expect(state.open).toBe(true);
      expect(
        storeStatusStaleAfter(nearClose, state, 25_000).toISOString(),
      ).toBe('2026-08-11T02:00:00.000Z');
    });

    it('fora da faixa usa TTL curto ancorado no relogio do servidor', () => {
      const closed = input({ now: new Date('2026-08-10T14:00:00.000Z') });
      const state = decideStoreOpen(closed);

      expect(storeStatusStaleAfter(closed, state, 25_000).toISOString()).toBe(
        '2026-08-10T14:00:25.000Z',
      );
    });
  });

  it('fora da faixa: fechado pela agenda, com a proxima abertura no fuso da filial', () => {
    // 14:00 UTC = 11:00 em Sao Paulo, antes das 18:00.
    const state = decideStoreOpen(
      input({ now: new Date('2026-08-10T14:00:00.000Z') }),
    );

    expect(state.open).toBe(false);
    expect(state.reason).toBe('CLOSED_BY_SCHEDULE');
    // 18:00 em Sao Paulo = 21:00 UTC do MESMO dia.
    expect(state.nextOpenAt?.toISOString()).toBe('2026-08-10T21:00:00.000Z');
  });

  it('o turno aberto NAO abre a loja fora do horario cadastrado', () => {
    // Esta e a metade "esqueceu de fechar" do defeito: com a regra antiga, o
    // turno aberto as tres da manha valia como loja aberta.
    const state = decideStoreOpen(
      input({ now: new Date('2026-08-11T06:00:00.000Z'), hasOpenShift: true }),
    );

    expect(state).toMatchObject({ open: false, reason: 'CLOSED_BY_SCHEDULE' });
  });

  it('o turno fechado NAO fecha a loja dentro do horario cadastrado', () => {
    // A outra metade: a loja cheia recusando todo mundo porque ninguem abriu o
    // caixa. Receber a intencao nao materializa nada — quem materializa e o
    // aceite do operador, e e la que o turno continua sendo exigido.
    const state = decideStoreOpen(input({ hasOpenShift: false }));

    expect(state).toMatchObject({ open: true, reason: null });
  });

  describe('a virada da meia-noite', () => {
    const bar: StoreOpenInput['windows'] = [
      { weekday: 1, opensAt: '18:00', closesAt: '02:00' },
    ];

    it('faixa que atravessa a meia-noite continua aberta na madrugada seguinte', () => {
      // 04:00 UTC de terca = 01:00 de terca em Sao Paulo, ainda dentro da faixa
      // que ABRIU na segunda. Sem olhar o dia anterior, todo bar fecharia
      // sozinho a meia-noite.
      const state = decideStoreOpen(
        input({ windows: bar, now: new Date('2026-08-11T04:00:00.000Z') }),
      );

      expect(state).toMatchObject({ open: true, reason: null });
    });

    it('fecha no minuto seguinte ao fim da faixa da madrugada', () => {
      // 05:00 UTC de terca = 02:00 em Sao Paulo: o fim da faixa e exclusivo.
      const state = decideStoreOpen(
        input({ windows: bar, now: new Date('2026-08-11T05:00:00.000Z') }),
      );

      expect(state).toMatchObject({
        open: false,
        reason: 'CLOSED_BY_SCHEDULE',
      });
      // A proxima segunda, e nao "hoje as 18h": a faixa e de segunda-feira.
      expect(state.nextOpenAt?.toISOString()).toBe('2026-08-17T21:00:00.000Z');
    });
  });

  describe('domingo e o dia 0', () => {
    const domingo: StoreOpenInput['windows'] = [
      { weekday: 0, opensAt: '11:00', closesAt: '15:00' },
    ];

    it('a faixa de domingo vale no domingo', () => {
      // 2026-08-09 e domingo; 15:00 UTC = 12:00 em Sao Paulo.
      const state = decideStoreOpen(
        input({ windows: domingo, now: new Date('2026-08-09T15:00:00.000Z') }),
      );

      expect(state).toMatchObject({ open: true, reason: null });
    });

    it('a faixa de domingo nao vale na segunda', () => {
      const state = decideStoreOpen(
        input({ windows: domingo, now: new Date('2026-08-10T15:00:00.000Z') }),
      );

      expect(state).toMatchObject({
        open: false,
        reason: 'CLOSED_BY_SCHEDULE',
      });
      // Volta so no domingo seguinte, 11:00 em Sao Paulo = 14:00 UTC.
      expect(state.nextOpenAt?.toISOString()).toBe('2026-08-16T14:00:00.000Z');
    });
  });

  describe('excecao por data', () => {
    it('feriado fecha o dia INTEIRO, mesmo com faixa semanal cadastrada', () => {
      const state = decideStoreOpen(
        input({
          exceptions: [
            { date: '2026-08-10', closed: true, opensAt: null, closesAt: null },
          ],
        }),
      );

      expect(state).toMatchObject({
        open: false,
        reason: 'CLOSED_BY_SCHEDULE',
      });
      // Pula para a segunda seguinte: a filial so abre as segundas.
      expect(state.nextOpenAt?.toISOString()).toBe('2026-08-17T21:00:00.000Z');
    });

    it('excecao aberta SUBSTITUI a faixa do dia, nao soma a ela', () => {
      const abreSoNoAlmoco = input({
        now: new Date('2026-08-10T21:30:00.000Z'),
        exceptions: [
          {
            date: '2026-08-10',
            closed: false,
            opensAt: '11:00',
            closesAt: '15:00',
          },
        ],
      });

      // 18:30 local cai na faixa semanal e FORA da excecao. Se a excecao
      // somasse em vez de substituir, a loja ficaria aberta e o dia especial
      // nao teria significado nenhum.
      expect(decideStoreOpen(abreSoNoAlmoco)).toMatchObject({
        open: false,
        reason: 'CLOSED_BY_SCHEDULE',
      });
      expect(
        decideStoreOpen({
          ...abreSoNoAlmoco,
          now: new Date('2026-08-10T15:00:00.000Z'),
        }),
      ).toMatchObject({ open: true });
    });

    it('excecao aberta sem janela e tratada como fechada', () => {
      // O banco ja recusa (`BranchOpeningException_open_needs_window`); isto
      // cobre linha antiga e qualquer caminho que escape do DTO.
      const state = decideStoreOpen(
        input({
          exceptions: [
            {
              date: '2026-08-10',
              closed: false,
              opensAt: null,
              closesAt: null,
            },
          ],
        }),
      );

      expect(state).toMatchObject({
        open: false,
        reason: 'CLOSED_BY_SCHEDULE',
      });
    });
  });

  describe('pausa manual', () => {
    it('pausa dentro do horario fecha por PAUSA e volta quando ela vence', () => {
      const state = decideStoreOpen(
        input({ pausedUntil: new Date('2026-08-10T22:10:00.000Z') }),
      );

      expect(state.open).toBe(false);
      expect(state.reason).toBe('CLOSED_BY_PAUSE');
      // A pausa cai dentro da faixa: a loja volta no minuto em que ela acaba.
      expect(state.nextOpenAt?.toISOString()).toBe('2026-08-10T22:10:00.000Z');
    });

    it('pausa que ultrapassa o fechamento empurra para a proxima abertura', () => {
      const state = decideStoreOpen(
        input({ pausedUntil: new Date('2026-08-11T10:00:00.000Z') }),
      );

      expect(state.reason).toBe('CLOSED_BY_PAUSE');
      expect(state.nextOpenAt?.toISOString()).toBe('2026-08-17T21:00:00.000Z');
    });

    it('fora do horario o motivo e a AGENDA, e nao a pausa', () => {
      // Dizer "pausada" para quem chega as 11h mandaria o cliente esperar
      // quarenta minutos por uma loja que so abre as 18h.
      const state = decideStoreOpen(
        input({
          now: new Date('2026-08-10T14:00:00.000Z'),
          pausedUntil: new Date('2026-08-10T14:40:00.000Z'),
        }),
      );

      expect(state.reason).toBe('CLOSED_BY_SCHEDULE');
      expect(state.nextOpenAt?.toISOString()).toBe('2026-08-10T21:00:00.000Z');
    });

    it('pausa vencida nao fecha nada', () => {
      const state = decideStoreOpen(
        input({ pausedUntil: new Date('2026-08-10T21:29:59.000Z') }),
      );

      expect(state).toMatchObject({ open: true, reason: null });
    });
  });

  describe('filial sem horario cadastrado mantem o comportamento antigo', () => {
    it('turno aberto = loja aberta', () => {
      expect(
        decideStoreOpen(input({ windows: [], hasOpenShift: true })),
      ).toMatchObject({ open: true, reason: null });
    });

    it('turno fechado = NO_SHIFT, sem prever quando volta', () => {
      const state = decideStoreOpen(
        input({ windows: [], hasOpenShift: false }),
      );

      expect(state).toEqual({
        open: false,
        reason: 'NO_SHIFT',
        // Nenhum algoritmo adivinha quando um humano vai abrir o caixa.
        nextOpenAt: null,
      });
    });

    it('excecao sozinha NAO configura horario', () => {
      // Marcar um unico feriado nao pode transformar a filial em "fechada nos
      // outros 364 dias": excecao e desvio de uma agenda que ainda nao existe.
      const state = decideStoreOpen(
        input({
          windows: [],
          hasOpenShift: true,
          exceptions: [
            { date: '2026-08-10', closed: true, opensAt: null, closesAt: null },
          ],
        }),
      );

      expect(state).toMatchObject({ open: true });
    });
  });

  describe('o fuso e o da FILIAL, nunca o do servidor', () => {
    const janela: StoreOpenInput['windows'] = [
      { weekday: 1, opensAt: '09:00', closesAt: '17:00' },
    ];

    it('o mesmo instante e dia util numa filial e madrugada na outra', () => {
      const agora = new Date('2026-08-10T13:00:00.000Z');

      // 10:00 em Sao Paulo — dentro de 09:00-17:00.
      expect(
        decideStoreOpen(input({ windows: janela, now: agora })),
      ).toMatchObject({ open: true });

      // 01:00 em Los Angeles, no MESMO instante — fechada.
      expect(
        decideStoreOpen(
          input({
            windows: janela,
            now: agora,
            timezone: 'America/Los_Angeles',
          }),
        ),
      ).toMatchObject({ open: false, reason: 'CLOSED_BY_SCHEDULE' });
    });

    it('fuso invalido falha fechado em vez de assumir outra filial', () => {
      expect(() =>
        decideStoreOpen(input({ timezone: 'Marte/Olympus' })),
      ).toThrow(RangeError);
    });

    it('localDateKey usa o dia da filial', () => {
      // 02:00 UTC de terca ainda e segunda-feira em Sao Paulo.
      expect(localDateKey(new Date('2026-08-11T02:00:00.000Z'), SP)).toBe(
        '2026-08-10',
      );
    });
  });

  describe('a frase e uma so, e sai do enum', () => {
    it('a agenda fechada diz quando volta, no fuso da filial', () => {
      const now = new Date('2026-08-10T14:00:00.000Z');
      const state = decideStoreOpen(input({ now }));

      expect(storeClosedMessage(state, SP, now)).toBe(
        'Fechado: abre hoje às 18:00.',
      );
    });

    it('amanha e nomeado, e o dia distante vira dia da semana', () => {
      const now = new Date('2026-08-11T05:00:00.000Z');
      const state = decideStoreOpen(
        input({
          now,
          windows: [{ weekday: 2, opensAt: '18:00', closesAt: '23:00' }],
        }),
      );

      // 2026-08-11 e terca: as 02:00 locais a loja ainda abre HOJE as 18:00.
      expect(storeClosedMessage(state, SP, now)).toContain('hoje às 18:00');

      const domingo = decideStoreOpen(
        input({
          now,
          windows: [{ weekday: 0, opensAt: '11:00', closesAt: '15:00' }],
        }),
      );
      expect(storeClosedMessage(domingo, SP, now)).toContain(
        'domingo às 11:00',
      );

      // O dia distante sai sem "-feira" (R4): a frase e TITULO de recusa na
      // loja, emendado com a dica, e tem de caber em duas linhas a 360 px.
      const sexta = decideStoreOpen(
        input({
          now,
          windows: [{ weekday: 5, opensAt: '18:00', closesAt: '23:00' }],
        }),
      );
      expect(storeClosedMessage(sexta, SP, now)).toBe(
        'Fechado: abre sexta às 18:00.',
      );
    });

    it('toda forma cabe no titulo da recusa: no maximo 40 caracteres (R4)', () => {
      const now = new Date('2026-08-11T05:00:00.000Z');
      const formas = [
        ...[0, 1, 2, 3, 4, 5, 6].map((weekday) =>
          storeClosedMessage(
            decideStoreOpen(
              input({
                now,
                windows: [{ weekday, opensAt: '18:00', closesAt: '23:00' }],
              }),
            ),
            SP,
            now,
          ),
        ),
        storeClosedMessage(
          decideStoreOpen(input({ windows: [], hasOpenShift: false })),
          SP,
        ),
        storeClosedMessage(
          decideStoreOpen(
            input({
              now,
              pausedUntil: new Date('2026-08-12T22:10:00.000Z'),
            }),
          ),
          SP,
          now,
        ),
      ];
      for (const frase of formas) {
        expect(frase.length).toBeLessThanOrEqual(40);
        expect(frase).not.toMatch(/-feira|Voltamos a receber/);
        expect(frase).toMatch(/\.$/);
      }
    });

    it('a filial sem horario diz o mesmo, sem prometer volta', () => {
      // Sem horario cadastrado nao ha proxima abertura para anunciar: a frase
      // termina no ponto. Acentuada como toda frase de tela — ela chega ao
      // cliente como TITULO da recusa, nao como comentario de codigo.
      const state = decideStoreOpen(
        input({ windows: [], hasOpenShift: false }),
      );

      expect(storeClosedMessage(state, SP)).toBe('Loja fechada agora.');
    });

    it('a pausa nao vaza o texto que o gerente escreveu', () => {
      const now = new Date('2026-08-10T21:30:00.000Z');
      const state = decideStoreOpen(
        input({ now, pausedUntil: new Date('2026-08-10T22:10:00.000Z') }),
      );

      const frase = storeClosedMessage(state, SP, now);
      expect(frase).toBe('Pausado até hoje às 19:10.');
    });
  });

  describe('agendamento pergunta sobre o FUTURO', () => {
    it('aceita instante dentro de uma faixa futura', () => {
      expect(
        scheduleAcceptsAt(
          input({ now: new Date('2026-08-10T14:00:00.000Z') }),
          new Date('2026-08-10T22:00:00.000Z'),
        ),
      ).toBe(true);
    });

    it('recusa instante fora de qualquer faixa', () => {
      expect(
        scheduleAcceptsAt(
          input({ now: new Date('2026-08-10T14:00:00.000Z') }),
          new Date('2026-08-11T06:00:00.000Z'),
        ),
      ).toBe(false);
    });

    it('ignora a pausa de agora: ela nao e motivo para recusar sabado', () => {
      expect(
        scheduleAcceptsAt(
          input({ pausedUntil: new Date('2026-08-10T23:00:00.000Z') }),
          new Date('2026-08-17T22:00:00.000Z'),
        ),
      ).toBe(true);
    });

    it('filial sem horario cadastrado aceita qualquer instante', () => {
      expect(
        scheduleAcceptsAt(
          input({ windows: [] }),
          new Date('2026-08-11T06:00:00.000Z'),
        ),
      ).toBe(true);
    });
  });
});
