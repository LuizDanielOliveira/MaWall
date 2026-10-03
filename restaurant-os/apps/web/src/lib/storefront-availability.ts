import type { StorefrontOpeningHours } from "./api";

/*
 * ABERTA OU FECHADA, COM O MESMO CALCULO DA LOJA PUBLICA.
 *
 * Quem decide se a loja publica esta aberta e o modulo puro do servidor
 * (`services/api/src/public-store/branch-opening-hours.ts`, `decideStoreOpen`):
 * a loja (`apps/menu`) nao calcula nada, ela pergunta ao `GET /status` e pinta a
 * resposta. A aba Loja publica precisa dizer a mesma coisa ao dono ("Aberta ate
 * 23:00", "Fechada, abre amanha as 11:00", "Pausada ate 20:12") sem uma ida a
 * rede por segundo — entao este arquivo e uma COPIA do modulo do servidor, e a
 * copia e vigiada: `storefront-availability-parity.test.mjs` carrega os DOIS
 * modulos e compara a decisao em milhares de instantes (meia-noite, domingo,
 * feriado, pausa, fuso com horario de verao). Se alguem mudar a regra de um
 * lado so, o teste reprova antes do dono ler uma frase que a loja contradiz.
 *
 * O que NAO vem do servidor e mora so aqui: o turno do caixa. O painel nao sabe
 * se ha caixa aberto, entao a filial sem horario cadastrado vira o estado
 * proprio `cashier` ("abre e fecha com o caixa") em vez de um aberto/fechado
 * inventado.
 */

export type StoreClosedReason =
  | "CLOSED_BY_SCHEDULE"
  | "CLOSED_BY_PAUSE"
  | "NO_SHIFT";

export type StoreOpenState = {
  open: boolean;
  reason: StoreClosedReason | null;
  nextOpenAt: Date | null;
};

export type OpeningWindow = {
  weekday: number;
  opensAt: string;
  closesAt: string;
};

export type OpeningException = {
  date: string;
  closed: boolean;
  opensAt: string | null;
  closesAt: string | null;
};

export type StoreOpenInput = {
  now: Date;
  timezone: string;
  windows: readonly OpeningWindow[];
  exceptions: readonly OpeningException[];
  pausedUntil: Date | null;
  hasOpenShift: boolean;
};

/** Oito dias, e nao sete: a filial que abre um dia so da semana (ver servidor). */
const LOOKAHEAD_DAYS = 8;

type LocalParts = { year: number; month: number; day: number; minutes: number };
type Faixa = { startMs: number; endMs: number };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone,
    // `hourCycle` explicito: com `hour12: false` algumas versoes do ICU
    // devolvem "24" na meia-noite e o dia inteiro sai errado na virada.
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  formatters.set(timeZone, created);
  return created;
}

function partsIn(timeZone: string, ms: number): LocalParts {
  const parts = formatterFor(timeZone).formatToParts(new Date(ms));
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    minutes: pick("hour") * 60 + pick("minute"),
  };
}

function offsetAt(timeZone: string, ms: number): number {
  const local = partsIn(timeZone, ms);
  const asUtc =
    Date.UTC(local.year, local.month - 1, local.day) + local.minutes * 60_000;
  return asUtc - ms;
}

/** Duas passadas por causa do horario de verao — a mesma conta do servidor. */
function instantOf(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hhmm: string,
): number {
  const wall = Date.UTC(year, month - 1, day) + minutesOf(hhmm) * 60_000;
  const first = offsetAt(timeZone, wall);
  const candidate = wall - first;
  const second = offsetAt(timeZone, candidate);
  return second === first ? candidate : wall - second;
}

function minutesOf(hhmm: string): number {
  const [hour, minute] = hhmm.split(":");
  return Number(hour) * 60 + Number(minute);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** "AAAA-MM-DD" da data local da filial — a chave das excecoes. */
export function localDateKey(date: Date, timeZone: string): string {
  const local = partsIn(timeZone, date.getTime());
  return `${local.year}-${pad(local.month)}-${pad(local.day)}`;
}

function windowsOfDay(
  input: StoreOpenInput,
  key: string,
  weekday: number,
): Array<{ opensAt: string; closesAt: string }> {
  const exception = input.exceptions.find((entry) => entry.date === key);
  if (exception) {
    if (exception.closed || !exception.opensAt || !exception.closesAt)
      return [];
    return [{ opensAt: exception.opensAt, closesAt: exception.closesAt }];
  }
  return input.windows
    .filter((window) => window.weekday === weekday)
    .map((window) => ({ opensAt: window.opensAt, closesAt: window.closesAt }));
}

function faixasAoRedor(input: StoreOpenInput, anchorMs: number): Faixa[] {
  const timeZone = input.timezone;
  const base = partsIn(timeZone, anchorMs);
  const faixas: Faixa[] = [];
  for (let offset = -1; offset <= LOOKAHEAD_DAYS; offset += 1) {
    const cursor = new Date(
      Date.UTC(base.year, base.month - 1, base.day + offset),
    );
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth() + 1;
    const day = cursor.getUTCDate();
    const key = `${year}-${pad(month)}-${pad(day)}`;
    for (const window of windowsOfDay(input, key, cursor.getUTCDay())) {
      const startMs = instantOf(timeZone, year, month, day, window.opensAt);
      const sameDayEnd = instantOf(timeZone, year, month, day, window.closesAt);
      const endMs =
        sameDayEnd > startMs
          ? sameDayEnd
          : instantOf(timeZone, year, month, day + 1, window.closesAt);
      faixas.push({ startMs, endMs });
    }
  }
  return faixas.sort((a, b) => a.startMs - b.startMs);
}

function primeiroAbertoDesde(faixas: Faixa[], fromMs: number): Date | null {
  for (const faixa of faixas) {
    if (faixa.endMs <= fromMs) continue;
    return new Date(Math.max(faixa.startMs, fromMs));
  }
  return null;
}

/** A MESMA decisao de `decideStoreOpen` do servidor, linha a linha. */
export function decideStoreOpen(input: StoreOpenInput): StoreOpenState {
  const nowMs = input.now.getTime();
  const pausedUntilMs = input.pausedUntil ? input.pausedUntil.getTime() : 0;
  const paused = pausedUntilMs > nowMs;

  if (input.windows.length === 0) {
    if (paused) {
      return {
        open: false,
        reason: "CLOSED_BY_PAUSE",
        nextOpenAt: new Date(pausedUntilMs),
      };
    }
    return input.hasOpenShift
      ? { open: true, reason: null, nextOpenAt: null }
      : { open: false, reason: "NO_SHIFT", nextOpenAt: null };
  }

  const faixas = faixasAoRedor(input, nowMs);
  const dentroDaFaixa = faixas.some(
    (faixa) => faixa.startMs <= nowMs && nowMs < faixa.endMs,
  );
  if (!dentroDaFaixa) {
    return {
      open: false,
      reason: "CLOSED_BY_SCHEDULE",
      nextOpenAt: primeiroAbertoDesde(faixas, Math.max(nowMs, pausedUntilMs)),
    };
  }
  if (paused) {
    return {
      open: false,
      reason: "CLOSED_BY_PAUSE",
      nextOpenAt: primeiroAbertoDesde(faixas, pausedUntilMs),
    };
  }
  return { open: true, reason: null, nextOpenAt: null };
}

/**
 * Ate quando a loja continua aberta a partir de agora.
 *
 * "Aberta ate 23:00" precisa do FIM da faixa em curso, e duas faixas que se
 * encostam ("11:00-15:00" e "15:00-23:00") sao, para o cliente, uma loja que
 * fica aberta ate as 23:00 — por isso o laco emenda as faixas encostadas.
 * `null` quando a loja nao esta dentro de faixa nenhuma.
 */
export function openUntil(input: StoreOpenInput): Date | null {
  if (input.windows.length === 0) return null;
  const nowMs = input.now.getTime();
  const faixas = faixasAoRedor(input, nowMs);
  let end = -1;
  for (const faixa of faixas) {
    if (faixa.startMs <= nowMs && nowMs < faixa.endMs)
      end = Math.max(end, faixa.endMs);
  }
  if (end < 0) return null;
  let grew = true;
  while (grew) {
    grew = false;
    for (const faixa of faixas) {
      if (faixa.startMs <= end && faixa.endMs > end) {
        end = faixa.endMs;
        grew = true;
      }
    }
  }
  return new Date(end);
}

/**
 * O ESTADO QUE O PAINEL MOSTRA (S2 do desenho).
 *
 * - `open`: dentro de uma faixa, sem pausa — `until` e o fechamento.
 * - `closed`: fora das faixas — `nextOpenAt` quando ha proxima abertura.
 * - `paused`: dentro da agenda, mas pausada — `until` e o fim da pausa.
 * - `cashier`: filial sem horario cadastrado — abre e fecha com o caixa,
 *   e o painel nao sabe se o caixa esta aberto.
 */
export type AdminOpenState =
  | { kind: "open"; until: Date | null }
  | { kind: "closed"; nextOpenAt: Date | null }
  | { kind: "paused"; until: Date; nextOpenAt: Date | null }
  | { kind: "cashier" };

export function inputFromHours(
  hours: StorefrontOpeningHours,
  now: Date,
): StoreOpenInput {
  return {
    now,
    timezone: hours.timezone,
    windows: hours.windows,
    exceptions: hours.exceptions.map((exception) => ({
      date: exception.date.slice(0, 10),
      closed: exception.closed,
      opensAt: exception.opensAt,
      closesAt: exception.closesAt,
    })),
    pausedUntil: hours.pause ? new Date(hours.pause.until) : null,
    hasOpenShift: false,
  };
}

export function adminOpenState(
  hours: StorefrontOpeningHours,
  now: Date,
): AdminOpenState {
  const input = inputFromHours(hours, now);
  const state = decideStoreOpen(input);
  if (state.reason === "CLOSED_BY_PAUSE") {
    return {
      kind: "paused",
      until: input.pausedUntil ?? now,
      nextOpenAt: state.nextOpenAt,
    };
  }
  if (input.windows.length === 0) return { kind: "cashier" };
  if (state.open) return { kind: "open", until: openUntil(input) };
  return { kind: "closed", nextOpenAt: state.nextOpenAt };
}

/** "HH:MM" no relogio de parede da filial. */
export function wallClock(date: Date, timeZone: string): string {
  const local = partsIn(timeZone, date.getTime());
  return `${pad(Math.floor(local.minutes / 60))}:${pad(local.minutes % 60)}`;
}

/**
 * O dia da semana (0 = domingo) no calendario da FILIAL. A previa escreve o
 * nome como a loja ("sexta", sem "-feira": `closedOpens` em
 * apps/menu/src/strings.ts), pelo dicionario — nada de `Intl` com idioma
 * fixo no painel (contrato de regionalizacao).
 */
export function storefrontWeekdayIndex(date: Date, timeZone: string): number {
  const local = partsIn(timeZone, date.getTime());
  return new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
}

/**
 * Hoje, amanha ou outro dia — contado no calendario da FILIAL, nao no do
 * aparelho de quem abre o painel.
 */
export function relativeDay(
  target: Date,
  now: Date,
  timeZone: string,
): "today" | "tomorrow" | "later" {
  const today = localDateKey(now, timeZone);
  const day = localDateKey(target, timeZone);
  if (day === today) return "today";
  const base = partsIn(timeZone, now.getTime());
  const tomorrow = new Date(Date.UTC(base.year, base.month - 1, base.day + 1));
  const tomorrowKey = `${tomorrow.getUTCFullYear()}-${pad(tomorrow.getUTCMonth() + 1)}-${pad(tomorrow.getUTCDate())}`;
  return day === tomorrowKey ? "tomorrow" : "later";
}
