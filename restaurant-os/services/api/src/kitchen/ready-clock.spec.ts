import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  governingClock,
  inheritClock,
  isReadyAuthority,
  isReadyHow,
  isReadyOverdueAlert,
  normalizeReadyBand,
  overdueOffsetMinutes,
  planReadyClock,
  READY_AUTHORITIES,
  READY_CLOCK_DEFAULTS,
  READY_HOWS,
  READY_OVERDUE_ALERTS,
  readyClockConfigOf,
  readyHowAt,
  SNOOZE_MINUTES,
  SNOOZE_UNDO_WINDOW_MS,
  type ReadyClockPlan,
  type ReadyClockPlanInput,
} from './ready-clock';

/**
 * O RELOGIO DO PRONTO, CASO A CASO (pronto pelo tempo, 15/11/2026).
 *
 * As afirmacoes escritas a mao abaixo e a tabela compartilhada
 * (`test/fixtures/ready-clock-cases.json`, que o painel tambem le no T33) sao
 * as duas metades: a mao prova a regra pelo nome; a tabela prova que servidor
 * e painel respondem igual.
 */

const START = new Date('2026-11-15T22:00:00.000Z');
const at = (iso: string) => new Date(iso);
const minutesAfterStart = (minutes: number) =>
  new Date(START.getTime() + minutes * 60_000);

function input(
  overrides: Partial<ReadyClockPlanInput> = {},
): ReadyClockPlanInput {
  return {
    channel: 'DELIVERY',
    tableSessionId: null,
    stationType: 'KITCHEN',
    startedAt: START,
    band: { min: 40, max: 60 },
    counterOnClock: false,
    barItemPrepMinutes: [],
    barFallbackMinutes: 20,
    scheduledDeadlineAt: null,
    ...overrides,
  };
}

function iso(plan: ReadyClockPlan | null) {
  return plan
    ? {
        readyDueAt: plan.readyDueAt.toISOString(),
        readyDeadlineAt: plan.readyDeadlineAt.toISOString(),
      }
    : null;
}

describe('relogio do pronto: nascimento da comanda', () => {
  it('mesa por sessao e DINE_IN ficam fora', () => {
    expect(planReadyClock(input({ tableSessionId: 'sessao-1' }))).toBeNull();
    expect(
      planReadyClock(input({ channel: 'DINE_IN', counterOnClock: true })),
    ).toBeNull();
    expect(
      planReadyClock(
        input({ channel: 'TAKEAWAY', tableSessionId: 'sessao-2' }),
      ),
    ).toBeNull();
  });

  it('balcao fica fora com a chave desligada e entra na faixa com ela ligada', () => {
    expect(planReadyClock(input({ channel: 'COUNTER' }))).toBeNull();
    expect(
      iso(planReadyClock(input({ channel: 'COUNTER', counterOnClock: true }))),
    ).toEqual({
      readyDueAt: minutesAfterStart(40).toISOString(),
      readyDeadlineAt: minutesAfterStart(60).toISOString(),
    });
  });

  it.each(['TAKEAWAY', 'DELIVERY'])(
    '%s entra na faixa: deve estar pronta no minimo, prazo no maximo',
    (channel) => {
      expect(iso(planReadyClock(input({ channel })))).toEqual({
        readyDueAt: minutesAfterStart(40).toISOString(),
        readyDeadlineAt: minutesAfterStart(60).toISOString(),
      });
    },
  );

  it('o bar usa o maior tempo de produto, e o prazo e o mesmo instante', () => {
    expect(
      iso(
        planReadyClock(
          input({ stationType: 'BAR', barItemPrepMinutes: [5, 12, null, 0] }),
        ),
      ),
    ).toEqual({
      readyDueAt: minutesAfterStart(12).toISOString(),
      readyDeadlineAt: minutesAfterStart(12).toISOString(),
    });
  });

  it('o bar sem tempo de produto usa o pedido atrasado apos', () => {
    expect(
      iso(
        planReadyClock(
          input({
            stationType: 'BAR',
            barItemPrepMinutes: [0, null],
            barFallbackMinutes: 25,
          }),
        ),
      ),
    ).toEqual({
      readyDueAt: minutesAfterStart(25).toISOString(),
      readyDeadlineAt: minutesAfterStart(25).toISOString(),
    });
  });

  it('as outras pracas contam como cozinha', () => {
    for (const stationType of [
      'GRILL',
      'DESSERT',
      'SUSHI',
      'COFFEE',
      'OTHER',
    ]) {
      expect(
        iso(planReadyClock(input({ stationType, barItemPrepMinutes: [3] }))),
      ).toEqual({
        readyDueAt: minutesAfterStart(40).toISOString(),
        readyDeadlineAt: minutesAfterStart(60).toISOString(),
      });
    }
  });

  it('minimo maior que o maximo e normalizado; faixa ausente usa 20-40', () => {
    expect(normalizeReadyBand({ min: 50, max: 30 })).toEqual({
      min: 50,
      max: 50,
    });
    expect(normalizeReadyBand({ min: null, max: undefined })).toEqual({
      min: 20,
      max: 40,
    });
    expect(normalizeReadyBand({ min: 0, max: 999 })).toEqual({
      min: 1,
      max: 240,
    });
    expect(iso(planReadyClock(input({ band: { min: 50, max: 30 } })))).toEqual({
      readyDueAt: minutesAfterStart(50).toISOString(),
      readyDeadlineAt: minutesAfterStart(50).toISOString(),
    });
  });

  it('agendado com folga: prazo na hora marcada, deve estar pronta nunca depois dele', () => {
    expect(
      iso(
        planReadyClock(
          input({ scheduledDeadlineAt: at('2026-11-15T23:30:00.000Z') }),
        ),
      ),
    ).toEqual({
      readyDueAt: minutesAfterStart(40).toISOString(),
      readyDeadlineAt: '2026-11-15T23:30:00.000Z',
    });
    expect(
      iso(
        planReadyClock(
          input({ scheduledDeadlineAt: at('2026-11-15T22:20:00.000Z') }),
        ),
      ),
    ).toEqual({
      readyDueAt: '2026-11-15T22:20:00.000Z',
      readyDeadlineAt: '2026-11-15T22:20:00.000Z',
    });
  });

  it('agendado sem folga: ja deve estar pronta na entrada, com maximo - minimo de prazo', () => {
    for (const scheduled of [
      '2026-11-15T22:00:30.000Z',
      '2026-11-15T22:01:00.000Z',
      '2026-11-15T21:30:00.000Z',
    ]) {
      expect(
        iso(planReadyClock(input({ scheduledDeadlineAt: at(scheduled) }))),
      ).toEqual({
        readyDueAt: START.toISOString(),
        readyDeadlineAt: minutesAfterStart(20).toISOString(),
      });
    }
    expect(
      iso(
        planReadyClock(
          input({
            band: { min: 40, max: 40 },
            scheduledDeadlineAt: START,
          }),
        ),
      ),
    ).toEqual({
      readyDueAt: START.toISOString(),
      readyDeadlineAt: minutesAfterStart(1).toISOString(),
    });
  });
});

describe('relogio do pronto: quem governa o pedido', () => {
  const kitchen = (due: number, deadline: number) => ({
    stationType: 'KITCHEN',
    readyDueAt: minutesAfterStart(due),
    readyDeadlineAt: minutesAfterStart(deadline),
  });
  const bar = (minutes: number) => ({
    stationType: 'BAR',
    readyDueAt: minutesAfterStart(minutes),
    readyDeadlineAt: minutesAfterStart(minutes),
  });

  it('sem comanda viva nao ha relogio', () => {
    expect(governingClock([])).toBeNull();
  });

  it('o bar sozinho governa', () => {
    expect(governingClock([bar(12)])).toEqual({
      dueAt: minutesAfterStart(12),
      deadlineAt: minutesAfterStart(12),
    });
  });

  it('com cozinha viva o bar nao governa, mesmo vencendo depois', () => {
    expect(governingClock([kitchen(40, 60), bar(70)])).toEqual({
      dueAt: minutesAfterStart(40),
      deadlineAt: minutesAfterStart(60),
    });
  });

  it('a comanda que vence por ultimo segura o pedido', () => {
    expect(governingClock([kitchen(40, 60), kitchen(65, 85)])).toEqual({
      dueAt: minutesAfterStart(65),
      deadlineAt: minutesAfterStart(85),
    });
  });

  it('uma viva sem relogio tira o pedido do relogio', () => {
    expect(
      governingClock([
        kitchen(40, 60),
        { stationType: 'BAR', readyDueAt: null, readyDeadlineAt: null },
      ]),
    ).toBeNull();
  });
});

describe('relogio do pronto: como o pronto entra no historico', () => {
  const due = minutesAfterStart(40);

  it('na fronteira ja conta como no tempo', () => {
    expect(readyHowAt({ readyDueAt: due }, due)).toBe('TIME_CONFIRMED');
    expect(readyHowAt({ readyDueAt: due }, new Date(due.getTime() - 1))).toBe(
      'EARLY',
    );
    expect(readyHowAt({ readyDueAt: due }, minutesAfterStart(65))).toBe(
      'TIME_CONFIRMED',
    );
  });

  it('comanda sem relogio conta como antes do tempo', () => {
    expect(readyHowAt({ readyDueAt: null }, minutesAfterStart(65))).toBe(
      'EARLY',
    );
  });
});

describe('relogio do pronto: comanda de substituicao herda', () => {
  const prev = {
    readyDueAt: minutesAfterStart(40),
    readyDeadlineAt: minutesAfterStart(60),
  };
  const added = {
    readyDueAt: minutesAfterStart(65),
    readyDeadlineAt: minutesAfterStart(85),
  };

  it('sem anterior viva vale o plano novo, que pode ser nulo', () => {
    expect(inheritClock([], added)).toEqual(added);
    expect(inheritClock([], null)).toBeNull();
  });

  it('anterior viva fora do relogio tira a nova do relogio', () => {
    expect(
      inheritClock([{ readyDueAt: null, readyDeadlineAt: null }], added),
    ).toBeNull();
  });

  it('so remocao herda; com item novo, o maior dos dois', () => {
    expect(inheritClock([prev], null)).toEqual(prev);
    expect(inheritClock([prev], added)).toEqual(added);
    expect(
      inheritClock([prev], {
        readyDueAt: minutesAfterStart(30),
        readyDeadlineAt: minutesAfterStart(50),
      }),
    ).toEqual(prev);
  });
});

describe('relogio do pronto: vocabulario e padroes', () => {
  it('o vocabulario fechado e o mesmo das CHECKs da migracao', () => {
    expect([...READY_AUTHORITIES]).toEqual(['KITCHEN_SCREEN', 'TIME_CONFIRM']);
    expect([...READY_OVERDUE_ALERTS]).toEqual([
      'AT_DEADLINE',
      'AFTER_5',
      'AFTER_10',
      'OFF',
    ]);
    expect([...READY_HOWS]).toEqual(['KITCHEN', 'TIME_CONFIRMED', 'EARLY']);
    for (const migration of [
      '20261115120000_pronto_pelo_tempo_filial',
      '20261115120100_pronto_pelo_tempo_comanda',
    ]) {
      const sql = readFileSync(
        resolve(
          __dirname,
          '../../prisma/migrations',
          migration,
          'migration.sql',
        ),
        'utf8',
      );
      const vocabulary = migration.endsWith('_filial')
        ? [...READY_AUTHORITIES, ...READY_OVERDUE_ALERTS]
        : [...READY_HOWS];
      for (const word of vocabulary) {
        expect(sql).toContain(`'${word}'`);
      }
    }
    expect(isReadyAuthority('AUTO')).toBe(false);
    expect(isReadyOverdueAlert('AFTER_15')).toBe(false);
    expect(isReadyHow('AUTO')).toBe(false);
  });

  it('o aviso nasce no prazo, 5 ou 10 min depois, ou nunca', () => {
    expect(READY_OVERDUE_ALERTS.map(overdueOffsetMinutes)).toEqual([
      0,
      5,
      10,
      null,
    ]);
  });

  it('o +5 e o desfazer tem os numeros do contrato', () => {
    expect(SNOOZE_MINUTES).toBe(5);
    expect(SNOOZE_UNDO_WINDOW_MS).toBe(15_000);
  });

  it('READY_CLOCK_DEFAULTS e igual aos @default do schema', () => {
    const schema = readFileSync(
      resolve(__dirname, '../../prisma/schema.prisma'),
      'utf8',
    );
    const start = schema.indexOf('\nmodel BranchSettings {');
    expect(start).toBeGreaterThan(-1);
    const block = schema.slice(start, schema.indexOf('\n}', start));
    const defaultOf = (column: string) => {
      const match = new RegExp(
        `^\\s+${column}\\s+\\w+\\s+@default\\(([^)]*)\\)`,
        'm',
      ).exec(block);
      if (!match) throw new Error(`@default ausente: ${column}`);
      return match[1].replace(/^"|"$/g, '');
    };
    expect({
      prepMin: Number(defaultOf('publicStorePrepMinutesMin')),
      prepMax: Number(defaultOf('publicStorePrepMinutesMax')),
      lateAfter: Number(defaultOf('lateOrderThresholdMinutes')),
      deliveryExtra: Number(defaultOf('publicDeliveryExtraMinutes')),
      counterOnClock: defaultOf('readyClockCounter') === 'true',
      authority: defaultOf('readyAuthority'),
      overdueAlert: defaultOf('readyOverdueAlert'),
    }).toEqual({ ...READY_CLOCK_DEFAULTS });
  });

  it('filial sem linha le os padroes; linha com valor fora do vocabulario tambem', () => {
    expect(readyClockConfigOf(null)).toEqual({ ...READY_CLOCK_DEFAULTS });
    expect(
      readyClockConfigOf({
        publicStorePrepMinutesMin: 40,
        publicStorePrepMinutesMax: 60,
        lateOrderThresholdMinutes: 30,
        publicDeliveryExtraMinutes: 0,
        readyClockCounter: true,
        readyAuthority: 'TIME_CONFIRM',
        readyOverdueAlert: 'AFTER_10',
      }),
    ).toEqual({
      prepMin: 40,
      prepMax: 60,
      lateAfter: 30,
      deliveryExtra: 0,
      counterOnClock: true,
      authority: 'TIME_CONFIRM',
      overdueAlert: 'AFTER_10',
    });
    expect(
      readyClockConfigOf({ readyAuthority: 'X', readyOverdueAlert: 'X' }),
    ).toMatchObject({
      authority: 'KITCHEN_SCREEN',
      overdueAlert: 'AT_DEADLINE',
    });
  });
});

/*
 * A TABELA COMPARTILHADA. Cada caso roda aqui e no T33 do painel; um caso que
 * so passa de um lado e uma divergencia de regra entre servidor e tela.
 */
type IsoPlan = { readyDueAt: string; readyDeadlineAt: string } | null;
type IsoClock = { readyDueAt: string | null; readyDeadlineAt: string | null };
type Fixture = {
  version: number;
  plan: Array<{
    name: string;
    input: Omit<ReadyClockPlanInput, 'startedAt' | 'scheduledDeadlineAt'> & {
      startedAt: string;
      scheduledDeadlineAt: string | null;
    };
    expected: IsoPlan;
  }>;
  governing: Array<{
    name: string;
    live: Array<IsoClock & { stationType: string }>;
    expected: { dueAt: string; deadlineAt: string } | null;
  }>;
  readyHow: Array<{
    name: string;
    readyDueAt: string | null;
    now: string;
    expected: string;
  }>;
  inherit: Array<{
    name: string;
    prevLive: IsoClock[];
    added: IsoPlan;
    expected: IsoPlan;
  }>;
};

const FIXTURE = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../test/fixtures/ready-clock-cases.json'),
    'utf8',
  ),
) as Fixture;

const dateOrNull = (value: string | null) => (value ? new Date(value) : null);
const clockOf = (clock: IsoClock) => ({
  readyDueAt: dateOrNull(clock.readyDueAt),
  readyDeadlineAt: dateOrNull(clock.readyDeadlineAt),
});

describe('relogio do pronto: a tabela compartilhada com o painel', () => {
  it('a tabela tem casos em cada secao', () => {
    expect(FIXTURE.version).toBe(1);
    expect(FIXTURE.plan.length).toBeGreaterThanOrEqual(15);
    expect(FIXTURE.governing.length).toBeGreaterThanOrEqual(6);
    expect(FIXTURE.readyHow.length).toBeGreaterThanOrEqual(3);
    expect(FIXTURE.inherit.length).toBeGreaterThanOrEqual(5);
  });

  it.each(FIXTURE.plan.map((row) => [row.name, row] as const))(
    'nascimento: %s',
    (name, row) => {
      const plan = planReadyClock({
        ...row.input,
        startedAt: new Date(row.input.startedAt),
        scheduledDeadlineAt: dateOrNull(row.input.scheduledDeadlineAt),
      });
      expect({ name, plan: iso(plan) }).toEqual({ name, plan: row.expected });
    },
  );

  it.each(FIXTURE.governing.map((row) => [row.name, row] as const))(
    'quem governa: %s',
    (name, row) => {
      const clock = governingClock(
        row.live.map((ticket) => ({
          stationType: ticket.stationType,
          ...clockOf(ticket),
        })),
      );
      expect({
        name,
        clock: clock
          ? {
              dueAt: clock.dueAt.toISOString(),
              deadlineAt: clock.deadlineAt.toISOString(),
            }
          : null,
      }).toEqual({ name, clock: row.expected });
    },
  );

  it.each(FIXTURE.readyHow.map((row) => [row.name, row] as const))(
    'como entra no historico: %s',
    (name, row) => {
      expect({
        name,
        how: readyHowAt(
          { readyDueAt: dateOrNull(row.readyDueAt) },
          new Date(row.now),
        ),
      }).toEqual({ name, how: row.expected });
    },
  );

  it.each(FIXTURE.inherit.map((row) => [row.name, row] as const))(
    'heranca: %s',
    (name, row) => {
      const added = row.added
        ? {
            readyDueAt: new Date(row.added.readyDueAt),
            readyDeadlineAt: new Date(row.added.readyDeadlineAt),
          }
        : null;
      expect({
        name,
        clock: iso(inheritClock(row.prevLive.map(clockOf), added)),
      }).toEqual({ name, clock: row.expected });
    },
  );
});
