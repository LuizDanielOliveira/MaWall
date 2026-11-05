/**
 * HORARIO DE FUNCIONAMENTO — o modulo PURO que decide aberto ou fechado.
 *
 * O QUE ISTO SUBSTITUI. Ate aqui "aberto" era literalmente
 * `Shift.count({status:'OPEN'}) > 0`, e o comentario do proprio codigo admitia
 * o motivo: "nao existe modelo de horario de funcionamento no schema". As duas
 * consequencias eram diarias e opostas — esqueceu de abrir o turno e o link
 * recusa todo mundo com a loja cheia; esqueceu de fechar e o link aceita pedido
 * as tres da manha, com a comida caindo numa cozinha vazia.
 *
 * POR QUE PURO E COM RELOGIO INJETADO. Uma regra de horario que so pode ser
 * exercitada com banco e com o relogio do processo nao tem como ser provada na
 * virada da meia-noite, no domingo, no feriado nem no horario de verao — e sao
 * exatamente esses os casos em que ela erra. Aqui o `now` entra por parametro e
 * o teste anda no tempo sem tocar em nada.
 *
 * O FUSO E O DA FILIAL, NUNCA O DO SERVIDOR. O restaurante le a hora do relogio
 * da parede dele. Um servidor em UTC decidindo "18:00" fecharia uma loja
 * brasileira as 15h. Toda conversao deste arquivo passa por
 * `Branch.timezone`.
 *
 * A EXCECAO VENCE O DIA INTEIRO. Feriado nao e "uma faixa a menos": e o dia
 * todo. Se a excecao pudesse conviver com as faixas semanais, uma segunda-feira
 * com tres faixas e um feriado marcado ficaria aberta em duas delas — a forma
 * errada de dizer feriado, e a que ninguem descobre ate a comida chegar.
 */

/**
 * As tres razoes, e so elas.
 *
 * Enum fechado de proposito (regra de porta, §3 do plano): o motivo viaja para
 * uma tela anonima, e devolver texto livre do banco ali transformaria um campo
 * de configuracao em canal de conteudo para a internet inteira. O texto que o
 * cliente le e derivado do enum por `storeClosedMessage`, no servidor.
 */
export type StoreClosedReason =
  'CLOSED_BY_SCHEDULE' | 'CLOSED_BY_PAUSE' | 'NO_SHIFT';

export type StoreOpenState = {
  open: boolean;
  /** `null` quando aberto. Nunca texto livre. */
  reason: StoreClosedReason | null;
  /**
   * Quando a loja volta a receber pedido. `null` quando aberta agora, e tambem
   * quando nao ha como saber (filial sem horario cadastrado: nenhum algoritmo
   * adivinha quando um humano vai abrir o caixa).
   */
  nextOpenAt: Date | null;
};

/** Uma faixa semanal. `weekday` 0 = domingo, igual a `Date.getDay()`. */
export type OpeningWindow = {
  weekday: number;
  /** "HH:MM" no fuso da filial. */
  opensAt: string;
  closesAt: string;
};

export type OpeningException = {
  /** "AAAA-MM-DD" no fuso da filial. */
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
  /** `BranchSettings.publicStorePausedUntil` — pausa manual que expira sozinha. */
  pausedUntil: Date | null;
  /** Marca desligada que so segue no ar para quem acompanha um pedido. */
  brandClosed?: boolean;
  /** Turno do PDV aberto. Ver `decideStoreOpen` para o papel que ele ainda tem. */
  hasOpenShift: boolean;
};

/**
 * Oito dias de horizonte, e nao sete.
 *
 * Sete cobre a semana; o oitavo existe para a filial que abre um unico dia da
 * semana. Com sete dias exatos, consultar no proprio dia de abertura logo
 * depois de fechar cairia na borda e devolveria "nao ha proxima abertura" — a
 * loja pareceria fechada para sempre.
 */
const LOOKAHEAD_DAYS = 8;

// Sem "-feira" (R4): a frase de loja fechada tem de caber em duas linhas a
// 360 px, e a home ja escreve o dia assim ("abre sexta às 18:00").
const WEEKDAY_NAMES = [
  'domingo',
  'segunda',
  'terça',
  'quarta',
  'quinta',
  'sexta',
  'sábado',
];

type LocalParts = { year: number; month: number; day: number; minutes: number };

type Faixa = { startMs: number; endMs: number };

/**
 * Formatadores sao caros de construir e este caminho roda em rota publica com
 * teto de 120/min por IP. O mapa e limitado pelo numero de fusos distintos das
 * filiais, nao por entrada de visitante.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat('en-US', {
    timeZone,
    // `hourCycle` explicito: com `hour12: false` sozinho, algumas versoes de
    // ICU devolvem "24" para a meia-noite e o calculo de minutos erraria por
    // um dia inteiro exatamente na virada.
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  formatters.set(timeZone, created);
  return created;
}

function partsIn(timeZone: string, ms: number): LocalParts {
  const parts = formatterFor(timeZone).formatToParts(new Date(ms));
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    minutes: pick('hour') * 60 + pick('minute'),
  };
}

/** Quanto o fuso da filial estava adiantado em relacao a UTC naquele instante. */
function offsetAt(timeZone: string, ms: number): number {
  const local = partsIn(timeZone, ms);
  const asUtc =
    Date.UTC(local.year, local.month - 1, local.day) + local.minutes * 60_000;
  return asUtc - ms;
}

/**
 * O instante UTC de um relogio de parede da filial.
 *
 * DUAS PASSADAS por causa do horario de verao: a primeira estimativa usa o
 * deslocamento do instante errado (o mesmo numero lido como se fosse UTC), e na
 * virada do horario de verao esse deslocamento muda. A segunda passada corrige.
 * Sem ela, uma loja erraria a abertura em uma hora dois dias por ano — e o erro
 * seria descoberto pelo cliente que nao consegue pedir.
 */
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
  const [hour, minute] = hhmm.split(':');
  return Number(hour) * 60 + Number(minute);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** "AAAA-MM-DD" da data local — a chave com que a excecao e procurada. */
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
    // A excecao vence o dia INTEIRO — ver o cabecalho. Aberta sem janela nao
    // decide nada e o banco ja recusa (`BranchOpeningException_open_needs_window`);
    // tratar como fechada aqui e defesa em profundidade para linha antiga.
    if (exception.closed || !exception.opensAt || !exception.closesAt)
      return [];
    return [{ opensAt: exception.opensAt, closesAt: exception.closesAt }];
  }
  return input.windows
    .filter((window) => window.weekday === weekday)
    .map((window) => ({ opensAt: window.opensAt, closesAt: window.closesAt }));
}

/**
 * As faixas viram instantes reais, de ontem ate o horizonte.
 *
 * ONTEM ENTRA NA CONTA (o `-1`), e essa e a linha que faz a meia-noite
 * funcionar: uma faixa "18:00 as 02:00" de sabado ainda esta ABERTA a 01:00 de
 * domingo. Sem o dia anterior, todo bar fecharia sozinho a meia-noite — e a
 * consulta feita a 01:00 diria que o proximo horario e no sabado seguinte.
 *
 * A DATA AVANCA POR CALENDARIO (`Date.UTC` com `day + i`), nao somando 24h em
 * milissegundos: no dia da virada do horario de verao o dia tem 23 ou 25 horas,
 * e somar 86.400.000 pularia ou repetiria uma data.
 */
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
      // Fecha ANTES de abrir significa que a faixa atravessa a meia-noite
      // ("18:00 as 02:00"). Fecha no mesmo minuto em que abre ("00:00 as
      // 00:00") significa o dia inteiro — a unica leitura util de uma faixa de
      // duracao zero.
      const endMs =
        sameDayEnd > startMs
          ? sameDayEnd
          : instantOf(timeZone, year, month, day + 1, window.closesAt);
      faixas.push({ startMs, endMs });
    }
  }

  return faixas.sort((a, b) => a.startMs - b.startMs);
}

/**
 * O primeiro instante, a partir de `fromMs`, em que a agenda esta aberta.
 *
 * Devolve o PROPRIO `fromMs` quando ele ja cai dentro de uma faixa — e por isso
 * que a pausa manual funciona sem caso especial: "volto a receber quando a
 * pausa acabar, desde que a agenda concorde".
 */
function primeiroAbertoDesde(faixas: Faixa[], fromMs: number): Date | null {
  for (const faixa of faixas) {
    if (faixa.endMs <= fromMs) continue;
    return new Date(Math.max(faixa.startMs, fromMs));
  }
  return null;
}

/**
 * Aberto ou fechado, com o motivo e a proxima abertura.
 *
 * A ORDEM DAS DECISOES E A REGRA. Agenda primeiro: uma loja fora do horario
 * esta fechada, e dizer "pausada" ali mandaria o cliente esperar quarenta
 * minutos por uma loja que so abre amanha. A pausa vem depois, e so aparece
 * quando a agenda concordaria em receber.
 *
 * FILIAL SEM FAIXA CADASTRADA MANTEM O COMPORTAMENTO DE HOJE — turno aberto e
 * a definicao de aberto, com motivo `NO_SHIFT`. As duas alternativas eram
 * piores e nenhuma delas e reversivel do lado de fora: tratar "sem cadastro"
 * como sempre aberta ligaria pedido as tres da manha em toda loja que ainda nao
 * configurou nada, e tratar como sempre fechada derrubaria em silencio todo
 * link ja publicado no instante do deploy.
 *
 * O TURNO DEIXA DE SER A DEFINICAO DE ABERTO para quem cadastrou horario, e
 * continua sendo condicao para ACEITAR (ver `PublicOrderInboxService`): receber
 * a intencao do cliente nao materializa nada — quem materializa e o operador, e
 * ai sim precisa haver caixa aberto. Foi isso que desacoplou o "esqueci de
 * abrir o turno" do "a loja esta fechada".
 *
 * EXCECAO SEM FAIXA SEMANAL NAO CONFIGURA HORARIO. Uma filial que marcou um
 * feriado e nunca cadastrou a semana continua no modo antigo: excecao e desvio
 * de uma agenda, e uma agenda que nao existe nao tem desvio. Sem esta regra,
 * marcar um unico feriado fecharia a loja para sempre nos outros 364 dias.
 */
export function decideStoreOpen(input: StoreOpenInput): StoreOpenState {
  // Sem volta para prometer: quem religa a marca e o dono.
  if (input.brandClosed) {
    return { open: false, reason: 'CLOSED_BY_PAUSE', nextOpenAt: null };
  }
  const nowMs = input.now.getTime();
  const pausedUntilMs = input.pausedUntil ? input.pausedUntil.getTime() : 0;
  const paused = pausedUntilMs > nowMs;

  if (input.windows.length === 0) {
    if (paused) {
      return {
        open: false,
        reason: 'CLOSED_BY_PAUSE',
        nextOpenAt: new Date(pausedUntilMs),
      };
    }
    return input.hasOpenShift
      ? { open: true, reason: null, nextOpenAt: null }
      : { open: false, reason: 'NO_SHIFT', nextOpenAt: null };
  }

  const faixas = faixasAoRedor(input, nowMs);
  const dentroDaFaixa = faixas.some(
    (faixa) => faixa.startMs <= nowMs && nowMs < faixa.endMs,
  );

  if (!dentroDaFaixa) {
    return {
      open: false,
      reason: 'CLOSED_BY_SCHEDULE',
      // A pausa empurra a proxima abertura mesmo com a loja ja fechada: pausar
      // ate depois da abertura de amanha e uma decisao legitima ("vamos ficar
      // sem gas ate a tarde").
      nextOpenAt: primeiroAbertoDesde(faixas, Math.max(nowMs, pausedUntilMs)),
    };
  }

  if (paused) {
    return {
      open: false,
      reason: 'CLOSED_BY_PAUSE',
      nextOpenAt: primeiroAbertoDesde(faixas, pausedUntilMs),
    };
  }

  return { open: true, reason: null, nextOpenAt: null };
}

/**
 * Limite de frescor de uma decisao publica. Quando a loja esta aberta por uma
 * faixa, a resposta nunca continua autorizando submit depois do fechamento,
 * mesmo que o TTL normal ainda nao tenha acabado.
 */
export function storeStatusStaleAfter(
  input: StoreOpenInput,
  state: StoreOpenState,
  freshnessMs: number,
): Date {
  const cap = input.now.getTime() + freshnessMs;
  if (!state.open || input.windows.length === 0) return new Date(cap);
  const nowMs = input.now.getTime();
  const activeEnd = faixasAoRedor(input, nowMs)
    .filter((faixa) => faixa.startMs <= nowMs && nowMs < faixa.endMs)
    .reduce((earliest, faixa) => Math.min(earliest, faixa.endMs), cap);
  return new Date(Math.min(cap, activeEnd));
}

/**
 * A agenda aceitaria um pedido PARA aquele instante?
 *
 * Serve ao pedido agendado (D2), que precisa perguntar sobre o FUTURO e nao
 * sobre agora. Nao olha pausa nem turno de proposito: pausa e uma condicao de
 * agora ("estamos lotados"), e recusar um agendamento para sabado por causa de
 * uma pausa de quarenta minutos hoje seria perder a venda pelo motivo errado.
 *
 * Filial sem faixa cadastrada devolve `true`: nao ha agenda contra a qual
 * validar, e inventar uma recusa aqui bloquearia o agendamento em toda loja que
 * ainda nao configurou horario.
 */
export function scheduleAcceptsAt(
  input: StoreOpenInput,
  instant: Date,
): boolean {
  if (input.windows.length === 0) return true;
  const instantMs = instant.getTime();
  return faixasAoRedor(input, instantMs).some(
    (faixa) => faixa.startMs <= instantMs && instantMs < faixa.endMs,
  );
}

/**
 * A frase que o cliente le — a MESMA na tela e no 409 do envio.
 *
 * Uma funcao, dois chamadores: `GET /status` pinta a tela com ela e
 * `POST /orders` recusa com ela. Duas frases para a mesma condicao produzem o
 * pior desfecho possivel do ponto de vista de quem esta com o celular na mao —
 * a tela diz "abrimos as 18h" e o botao responde outra coisa.
 *
 * O TEXTO DA PAUSA ESCRITO PELO GERENTE (`publicStorePauseReason`) NAO ENTRA
 * AQUI. Ele e util e fica visivel para quem administra a filial; mandar texto
 * livre do banco para uma rota anonima transformaria um campo de configuracao
 * em publicacao aberta, e a projecao desta rota e fechada por contrato.
 *
 * CURTA, NAS PALAVRAS DA HOME (onda R4, 03/10/2026). A loja mostra esta frase
 * como TITULO e emenda a dica "Nada foi enviado. Volte no proximo horario." na
 * mesma linha; "A loja esta fechada no momento. Voltamos a receber hoje as
 * 18:00." mais a dica davam tres linhas a 360 px (regra do dono: no maximo
 * duas). Agora: "Fechado: abre hoje as 18:00." / "Pausado ate hoje as 19:10."
 * / "Loja fechada agora." — o mesmo vocabulario do aviso da home
 * ("Fechado · abre …", "Pedidos pausados agora", "Loja fechada agora"), para o
 * cliente nao ler duas frases diferentes sobre a mesma porta fechada.
 */
export function storeClosedMessage(
  state: StoreOpenState,
  timeZone: string,
  now: Date = new Date(),
): string {
  if (state.open) return '';

  const quando = state.nextOpenAt
    ? quandoReabre(state.nextOpenAt, timeZone, now)
    : null;

  if (state.reason === 'CLOSED_BY_PAUSE') {
    // "Pausado", masculino como "Fechado": "Pedidos pausados ate amanha as
    // 19:10." mais a dica passava de duas linhas a 360 px.
    return quando ? `Pausado até ${quando}.` : 'Pedidos pausados agora.';
  }
  if (state.reason === 'CLOSED_BY_SCHEDULE' && quando) {
    return `Fechado: abre ${quando}.`;
  }
  /*
   * NO_SHIFT (e agenda sem proxima abertura): a filial sem horario cadastrado
   * nao tem volta para prometer, e a frase termina no fato. Acentuada: ela nao
   * e comentario de codigo, e TITULO na tela do cliente
   * (`storeClosed(storeClosedMessage(...))` em public-order.service.ts, lido
   * pelo storefront via `serverTitle`).
   */
  return 'Loja fechada agora.';
}

function quandoReabre(nextOpenAt: Date, timeZone: string, now: Date): string {
  const zone = timeZone;
  const alvo = partsIn(zone, nextOpenAt.getTime());
  const hora = `${pad(Math.floor(alvo.minutes / 60))}:${pad(alvo.minutes % 60)}`;

  const hoje = localDateKey(now, zone);
  const dia = localDateKey(nextOpenAt, zone);
  if (dia === hoje) return `hoje às ${hora}`;

  const hojeParts = partsIn(zone, now.getTime());
  const amanha = new Date(
    Date.UTC(hojeParts.year, hojeParts.month - 1, hojeParts.day + 1),
  );
  const amanhaKey = `${amanha.getUTCFullYear()}-${pad(amanha.getUTCMonth() + 1)}-${pad(amanha.getUTCDate())}`;
  if (dia === amanhaKey) return `amanhã às ${hora}`;

  const weekday = new Date(
    Date.UTC(alvo.year, alvo.month - 1, alvo.day),
  ).getUTCDay();
  return `${WEEKDAY_NAMES[weekday]} às ${hora}`;
}
