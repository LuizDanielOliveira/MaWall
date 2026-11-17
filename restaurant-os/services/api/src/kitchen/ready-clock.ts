/**
 * O RELOGIO DO PRONTO (pronto pelo tempo, 15/11/2026).
 *
 * Funcoes PURAS: nada de Prisma, nada de relogio da maquina. Quem chama passa o
 * instante (`startedAt`, `now`) e os numeros da filial; a resposta depende so
 * da entrada. Por isso a mesma tabela de casos
 * (`test/fixtures/ready-clock-cases.json`) prova o servidor e o painel.
 *
 * A TRAVA QUE NAO SE NEGOCIA: o relogio NUNCA grava pronto. Ele so diz quando
 * a comanda "deve estar pronta" e qual e o prazo da loja; o pronto continua
 * sendo um toque de pessoa (`kitchen/kitchen.service.ts`).
 *
 * Os dois numeros sao CONGELADOS na comanda quando ela nasce
 * (`KitchenTicket.readyDueAt` e `readyDeadlineAt`): trocar a faixa no meio do
 * turno muda so as comandas novas.
 */

export const READY_AUTHORITIES = ['KITCHEN_SCREEN', 'TIME_CONFIRM'] as const;
/** Quem diz que ficou pronto: a tela da cozinha (padrao) ou o toque no tempo. */
export type ReadyAuthority = (typeof READY_AUTHORITIES)[number];

export const READY_OVERDUE_ALERTS = [
  'AT_DEADLINE',
  'AFTER_5',
  'AFTER_10',
  'OFF',
] as const;
/** Quando avisar o gerente na Central se ninguem confirmar o pronto. */
export type ReadyOverdueAlert = (typeof READY_OVERDUE_ALERTS)[number];

export const READY_HOWS = ['KITCHEN', 'TIME_CONFIRMED', 'EARLY'] as const;
/** Como o pronto foi dado; vai para `KitchenTicket.readyHow`. */
export type ReadyHow = (typeof READY_HOWS)[number];

/** O +5 min: quanto o "deve estar pronto" anda a cada toque. */
export const SNOOZE_MINUTES = 5;
/** Janela do desfazer do +5 no servidor (a tela mostra o botao por menos). */
export const SNOOZE_UNDO_WINDOW_MS = 15_000;

/** Os numeros que o relogio le da filial, ja com nomes curtos. */
export type ReadyClockConfig = {
  /** Tempo de preparo minimo da loja (`publicStorePrepMinutesMin`). */
  prepMin: number;
  /** Tempo de preparo maximo da loja (`publicStorePrepMinutesMax`). */
  prepMax: number;
  /** "Pedido atrasado apos" (`lateOrderThresholdMinutes`). */
  lateAfter: number;
  /** Folga da rua no agendado de entrega (`publicDeliveryExtraMinutes`). */
  deliveryExtra: number;
  /** "Balcao tambem" (`readyClockCounter`). */
  counterOnClock: boolean;
  authority: ReadyAuthority;
  overdueAlert: ReadyOverdueAlert;
};

/**
 * OS PADROES, IGUAIS AOS `@default` DO SCHEMA (`BranchSettings`). Filial sem
 * linha de configuracao le estes numeros SEM gravar nada. O
 * `ready-clock.spec.ts` le o `schema.prisma` como texto e compara as duas
 * fontes: mudar um lado sem o outro reprova.
 */
export const READY_CLOCK_DEFAULTS: Readonly<ReadyClockConfig> = Object.freeze({
  prepMin: 20,
  prepMax: 40,
  lateAfter: 20,
  deliveryExtra: 15,
  counterOnClock: false,
  authority: 'KITCHEN_SCREEN',
  overdueAlert: 'AT_DEADLINE',
});

const MINUTE_MS = 60_000;
/** Agendado com menos que isto de folga ate a hora marcada ja "deve estar pronto". */
const SCHEDULE_SLACK_MS = 60_000;
const MINUTES_FLOOR = 1;
const MINUTES_CEILING = 240;

export function isReadyAuthority(value: unknown): value is ReadyAuthority {
  return (READY_AUTHORITIES as readonly unknown[]).includes(value);
}

export function isReadyOverdueAlert(
  value: unknown,
): value is ReadyOverdueAlert {
  return (READY_OVERDUE_ALERTS as readonly unknown[]).includes(value);
}

export function isReadyHow(value: unknown): value is ReadyHow {
  return (READY_HOWS as readonly unknown[]).includes(value);
}

/**
 * Minutos depois do prazo em que o aviso nasce na Central; `null` = nao avisar.
 */
export function overdueOffsetMinutes(alert: ReadyOverdueAlert): number | null {
  switch (alert) {
    case 'AT_DEADLINE':
      return 0;
    case 'AFTER_5':
      return 5;
    case 'AFTER_10':
      return 10;
    case 'OFF':
      return null;
  }
}

/**
 * A faixa de preparo como o relogio a usa: inteiros de 1 a 240, e o maximo
 * nunca abaixo do minimo. Ausente ou invalido cai no padrao da loja (20 a 40).
 */
export function normalizeReadyBand(band: {
  min?: number | null;
  max?: number | null;
}): { min: number; max: number } {
  const min = clampMinutes(band.min, READY_CLOCK_DEFAULTS.prepMin);
  const max = Math.max(
    min,
    clampMinutes(band.max, READY_CLOCK_DEFAULTS.prepMax),
  );
  return { min, max };
}

/** A linha de `BranchSettings` (ou parte dela) que o relogio le. */
export type ReadyClockSettingsRow = {
  publicStorePrepMinutesMin?: number | null;
  publicStorePrepMinutesMax?: number | null;
  lateOrderThresholdMinutes?: number | null;
  publicDeliveryExtraMinutes?: number | null;
  readyClockCounter?: boolean | null;
  readyAuthority?: string | null;
  readyOverdueAlert?: string | null;
};

/**
 * A configuracao do relogio a partir da linha da filial. Sem linha (filial que
 * nunca abriu Configuracoes), os padroes do schema, sem gravar nada.
 */
export function readyClockConfigOf(
  row: ReadyClockSettingsRow | null | undefined,
): ReadyClockConfig {
  const band = normalizeReadyBand({
    min: row?.publicStorePrepMinutesMin,
    max: row?.publicStorePrepMinutesMax,
  });
  const counter = row?.readyClockCounter;
  const authority = row?.readyAuthority;
  const overdueAlert = row?.readyOverdueAlert;
  return {
    prepMin: band.min,
    prepMax: band.max,
    lateAfter: clampMinutes(
      row?.lateOrderThresholdMinutes,
      READY_CLOCK_DEFAULTS.lateAfter,
    ),
    deliveryExtra: nonNegativeMinutes(
      row?.publicDeliveryExtraMinutes,
      READY_CLOCK_DEFAULTS.deliveryExtra,
    ),
    counterOnClock:
      typeof counter === 'boolean'
        ? counter
        : READY_CLOCK_DEFAULTS.counterOnClock,
    authority: isReadyAuthority(authority)
      ? authority
      : READY_CLOCK_DEFAULTS.authority,
    overdueAlert: isReadyOverdueAlert(overdueAlert)
      ? overdueAlert
      : READY_CLOCK_DEFAULTS.overdueAlert,
  };
}

export type ReadyClockPlanInput = {
  /** `Order.channel`: DINE_IN, COUNTER, TAKEAWAY ou DELIVERY. */
  channel: string | null | undefined;
  tableSessionId: string | null | undefined;
  /** `KitchenStation.type` da comanda; so BAR muda a conta. */
  stationType: string | null | undefined;
  /** Entrada na cozinha: o instante em que a comanda nasce. */
  startedAt: Date;
  /** Tempo de preparo minimo e maximo da loja. */
  band: { min?: number | null; max?: number | null };
  /** "Balcao tambem". */
  counterOnClock: boolean;
  /** `Product.preparationTimeMinutes` dos itens desta comanda do bar. */
  barItemPrepMinutes: ReadonlyArray<number | null | undefined>;
  /** "Pedido atrasado apos": o bar sem tempo de produto usa este numero. */
  barFallbackMinutes: number | null | undefined;
  /** Hora em que a comida precisa estar pronta, no agendado. */
  scheduledDeadlineAt?: Date | null;
};

export type ReadyClockPlan = { readyDueAt: Date; readyDeadlineAt: Date };

/**
 * O relogio de uma comanda que nasce agora. `null` = fora do relogio.
 *
 * Regras, nesta ordem:
 *  1. mesa (`tableSessionId`) ou DINE_IN: fora;
 *  2. balcao sem "Balcao tambem": fora;
 *  3. a faixa e normalizada (`normalizeReadyBand`);
 *  4. BAR: o maior tempo de produto > 0 (senao "Pedido atrasado apos"), e o
 *     "deve estar pronta" e o prazo sao o mesmo instante. As outras pracas
 *     (GRILL, DESSERT, SUSHI, COFFEE, OTHER) contam como cozinha, como no KDS;
 *  5. cozinha: "deve estar pronta" = entrada + minimo; prazo = entrada + maximo;
 *  6. agendado: com folga (hora marcada mais de 60 s depois da entrada), o
 *     prazo e a hora marcada e o "deve estar pronta" nunca passa dele; sem
 *     folga, ja "deve estar pronta" na entrada e o prazo e entrada + (maximo -
 *     minimo), pelo menos 1 min.
 */
export function planReadyClock(
  input: ReadyClockPlanInput,
): ReadyClockPlan | null {
  if (input.tableSessionId != null || input.channel === 'DINE_IN') return null;
  if (input.channel === 'COUNTER' && !input.counterOnClock) return null;

  const band = normalizeReadyBand(input.band);
  const start = input.startedAt.getTime();
  let due: number;
  let deadline: number;
  if (input.stationType === 'BAR') {
    const minutes = barMinutesOf(
      input.barItemPrepMinutes,
      input.barFallbackMinutes,
    );
    due = start + minutes * MINUTE_MS;
    deadline = due;
  } else {
    due = start + band.min * MINUTE_MS;
    deadline = start + band.max * MINUTE_MS;
  }

  const scheduled = input.scheduledDeadlineAt?.getTime();
  if (scheduled !== undefined && Number.isFinite(scheduled)) {
    if (scheduled > start + SCHEDULE_SLACK_MS) {
      deadline = scheduled;
      due = Math.min(due, deadline);
    } else {
      due = start;
      deadline = start + Math.max(1, band.max - band.min) * MINUTE_MS;
    }
  }

  return { readyDueAt: new Date(due), readyDeadlineAt: new Date(deadline) };
}

/**
 * Como o pronto confirmado na Tela de Tudo entra no historico. No instante do
 * "deve estar pronta" (a fronteira) ja conta como no tempo. Comanda sem relogio
 * nao tem "no tempo" a afirmar e conta como antes do tempo (o confirmar recusa
 * esse caso antes de gravar).
 */
export function readyHowAt(
  ticket: { readyDueAt: Date | null },
  now: Date,
): 'TIME_CONFIRMED' | 'EARLY' {
  if (!ticket.readyDueAt) return 'EARLY';
  return ticket.readyDueAt.getTime() <= now.getTime()
    ? 'TIME_CONFIRMED'
    : 'EARLY';
}

/** O relogio gravado numa comanda. */
export type TicketClock = {
  readyDueAt: Date | null;
  readyDeadlineAt: Date | null;
};

/** Uma comanda viva (OPEN ou IN_PREPARATION) com a praca dela. */
export type LiveTicketClock = TicketClock & {
  stationType: string | null | undefined;
};

export type GoverningClock = { dueAt: Date; deadlineAt: Date };

/**
 * QUEM GOVERNA O PEDIDO: a comanda viva que vence por ultimo. A cozinha
 * governa; o bar so governa quando nao ha cozinha viva. `null` quando nao ha
 * comanda viva, ou quando alguma viva esta fora do relogio (o pedido inteiro
 * fica fora: uma comanda sem prazo nao pode ser confirmada pelo tempo).
 */
export function governingClock(
  live: ReadonlyArray<LiveTicketClock>,
): GoverningClock | null {
  if (live.length === 0) return null;
  if (live.some((ticket) => !hasClock(ticket))) return null;
  const kitchen = live.filter((ticket) => ticket.stationType !== 'BAR');
  const governing = kitchen.length > 0 ? kitchen : live;
  const latest = latestOf(governing);
  return { dueAt: latest.readyDueAt, deadlineAt: latest.readyDeadlineAt };
}

/**
 * O relogio da comanda de SUBSTITUICAO (alteracao do pedido). Ela herda o
 * relogio das comandas vivas que seguravam os itens mantidos, para o pedido
 * nao "ganhar tempo" so porque um item saiu:
 *  - sem anterior viva (as substituidas ja estavam prontas): o plano novo, que
 *    pode ser `null`;
 *  - alguma anterior fora do relogio: fora;
 *  - senao, o maior das anteriores e, com item novo, o maior com o plano novo.
 */
export function inheritClock(
  prevLive: ReadonlyArray<TicketClock>,
  added: ReadyClockPlan | null,
): ReadyClockPlan | null {
  if (prevLive.length === 0) return added;
  if (prevLive.some((ticket) => !hasClock(ticket))) return null;
  const latest = latestOf(added ? [...prevLive, added] : prevLive);
  return {
    readyDueAt: latest.readyDueAt,
    readyDeadlineAt: latest.readyDeadlineAt,
  };
}

function hasClock(ticket: TicketClock): boolean {
  return ticket.readyDueAt !== null && ticket.readyDeadlineAt !== null;
}

/** O maior "deve estar pronta" e o maior prazo, cada um por si. */
function latestOf(tickets: ReadonlyArray<TicketClock>): ReadyClockPlan {
  let due = Number.NEGATIVE_INFINITY;
  let deadline = Number.NEGATIVE_INFINITY;
  for (const ticket of tickets) {
    due = Math.max(due, ticket.readyDueAt?.getTime() ?? due);
    deadline = Math.max(
      deadline,
      ticket.readyDeadlineAt?.getTime() ?? deadline,
    );
  }
  return { readyDueAt: new Date(due), readyDeadlineAt: new Date(deadline) };
}

function barMinutesOf(
  items: ReadonlyArray<number | null | undefined>,
  fallback: number | null | undefined,
): number {
  let longest = 0;
  for (const minutes of items) {
    if (typeof minutes === 'number' && Number.isFinite(minutes)) {
      longest = Math.max(longest, minutes);
    }
  }
  return clampMinutes(
    longest > 0 ? longest : fallback,
    READY_CLOCK_DEFAULTS.lateAfter,
  );
}

/** Inteiro de 1 a 240; ausente ou invalido vira o padrao. */
function clampMinutes(value: number | null | undefined, fallback: number) {
  const minutes =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.round(value)
      : fallback;
  return Math.min(MINUTES_CEILING, Math.max(MINUTES_FLOOR, minutes));
}

/** Inteiro de 0 a 240 (a folga da rua pode ser zero). */
function nonNegativeMinutes(
  value: number | null | undefined,
  fallback: number,
) {
  const minutes =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.round(value)
      : fallback;
  return Math.min(MINUTES_CEILING, Math.max(0, minutes));
}
