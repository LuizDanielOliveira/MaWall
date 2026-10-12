/* -------------------------------------------------------------------------- */
/* COMANDO DO TURNO — camada de derivacao.                                     */
/*                                                                            */
/* A tela antiga mostrava a IA funcionando: agentes, investigacoes, inferencias,*/
/* eventos processados, custo por chamada. Esta camada existe para mostrar o   */
/* RESTAURANTE funcionando. Ela recebe os mesmos dados reais de sempre e       */
/* responde as cinco perguntas de quem opera:                                  */
/*                                                                            */
/*   1. Esta tudo bem?            -> ShiftStatus                               */
/*   2. O que precisa de atencao? -> Priority[]                                */
/*   3. O que a Sinapse propoe?   -> Priority.proposal / actionLabel           */
/*   4. Por que?                  -> Priority.evidence / Priority.trail        */
/*   5. O que acontece se eu      -> Priority.consequence / reversibility      */
/*      aprovar?                                                              */
/*                                                                            */
/* REGRA DE HONESTIDADE (a mesma do resto do sistema): nada aqui inventa       */
/* numero. Quando a base para uma comparacao nao existe, o campo vem nulo e a  */
/* tela diz que nao sabe — nunca preenche com um palpite plausivel. Zero e     */
/* "sem dado" sao coisas diferentes e continuam diferentes ate a renderizacao. */
/* -------------------------------------------------------------------------- */

import type {
  AiActionKey,
  AiLaborPlan,
  AiRecommendationAction,
  AssistantBriefing,
  AssistantResolution,
  AutonomyLadder,
  AutonomyLevel,
  BrainOccupancyForecast,
  BrainOperatingProfile,
  BrainState,
  DeliveryOverview,
  EconomicsImpact,
  Episode,
  InitiativeState,
  StockForecast,
} from "../../lib/api";
import type { BrainDashboardData } from "./brain-dashboard-data";
import { readable, type Source, type ShiftReadability } from "./brain-sources";

/**
 * A mesma assinatura de traducao dos outros helpers desta pasta (`agents.ts`).
 *
 * So a forma de UM argumento (mais interpolacao) existe aqui: o texto de tela
 * mora no catalogo, nunca no codigo. Escrever `t("chave", "texto de reserva")`
 * criaria uma segunda versao da frase, em portugues, dentro de um arquivo que
 * nao e traduzido — e a catraca de i18n (`check-i18n-adoption.mjs`) reprova
 * exatamente por isso.
 */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

/* ------------------------------- vocabulario ------------------------------ */

/** Fase do turno: a tela prioriza coisas diferentes em cada uma. */
export type ShiftPhase = "prep" | "live" | "close";

/**
 * Estado do turno. `unknown` e `limited` NAO sao variacoes de "atencao": um diz
 * que falta dado para julgar, o outro diz que a inteligencia esta reduzida mas
 * a operacao segue. Confundir os tres foi o que fez a tela antiga transformar
 * "provedor sem credito" num alerta operacional gigante.
 */
export type ShiftHealth =
  "controlled" | "attention" | "critical" | "unknown" | "limited";

export type DomainState = "ok" | "watch" | "bad" | "nodata";
export type Trend = "up" | "down" | "flat" | null;
export type ConfidenceLevel = "high" | "medium" | "low" | "unknown";
export type Reversibility = "reversible" | "irreversible" | "unknown";
export type QueueBucket = "now" | "soon" | "watch";

export type LiveDomainId =
  "salon" | "kitchen" | "orders" | "delivery" | "stock" | "team" | "cash";

export type LiveDomain = {
  id: LiveDomainId;
  label: string;
  /** Numero grande, ja formatado ("72%", "14 min", "R$ 180,00"). */
  value: string;
  /** Uma linha de contexto: do que aquele numero e feito. */
  detail: string;
  /** Comparacao com o normal. Nulo quando nao existe base historica real. */
  comparison: string | null;
  trend: Trend;
  /**
   * O que a comparacao SIGNIFICA nesta area.
   *
   * A direcao sozinha nao diz se e boa: subir e otimo no caixa e pessimo no
   * tempo da cozinha. Ate 16/08/2026 a tela pintava toda subida de amarelo de
   * alerta, entao "+526% em relacao a media dos turnos" — um faturamento bom —
   * aparecia com a mesma cor de um problema.
   */
  comparisonTone: "good" | "warn" | "neutral";
  /**
   * Ha numero para mostrar? Quando nao ha, `value` e um travessao — e um
   * travessao em corpo 28 negrito le como defeito de renderizacao, nao como
   * ausencia de leitura. A tela o pinta discreto em vez de gritar um traco.
   */
  hasValue: boolean;
  state: DomainState;
  needsAction: boolean;
  /**
   * O salao em miniatura: quantas mesas em cada estado. So o salao tem, e so
   * quando a leitura de mesas existe — sem ela, nada de casas apagadas fingindo
   * um salao vazio.
   */
  floor?: {
    occupied: number;
    service: number;
    payment: number;
    dirty: number;
    free: number;
  } | null;
};

export type EvidenceLine = { label: string; value: string };

/**
 * Impacto. `measured: false` nao e um detalhe de implementacao — e o que
 * impede a tela de dizer "evita 3 a 5 atrasos" quando ninguem mediu isso.
 */
export type ImpactStatement = { text: string; measured: boolean };

/** Como a Sinapse chegou ali. Os agentes vivem AQUI, nao na hierarquia. */
export type TrailStep = {
  role: "observation" | "prediction" | "recommendation" | "validation";
  agent: string;
  text: string;
};

export type Priority = {
  id: string;
  /** Botao que descreve a acao concreta. Nunca "Aceitar recomendacao". */
  actionLabel: string;
  /** O problema, em linguagem de restaurante. */
  headline: string;
  /** Quando ("nos proximos 25 minutos"). Nulo = sem janela conhecida. */
  window: string | null;
  /** O que a Sinapse propoe fazer. */
  proposal: string;
  impact: ImpactStatement;
  confidence: ConfidenceLevel;
  confidenceNote: string;
  evidence: EvidenceLine[];
  /** Frase de confirmacao: o que exatamente muda se a pessoa aprovar. */
  consequence: string;
  reversibility: Reversibility;
  bucket: QueueBucket;
  tone: "critical" | "warning" | "neutral";
  kind: "action" | "briefing" | "nudge";
  allowed: boolean;
  blockedReason: string | null;
  expiresAt: string | null;
  actionId?: string;
  tableId?: string;
  trail: TrailStep[];
};

export type ShiftStatus = {
  health: ShiftHealth;
  /** Uma palavra ("Atencao"). Nunca aparece sozinha: sempre com a frase. */
  label: string;
  /** A frase que explica o estado em linguagem de restaurante. */
  sentence: string;
  /** Quantas decisoes esperam uma pessoa agora. */
  waiting: number;
};

export type OutlookPoint = {
  atMin: number;
  /** Mesas esperadas ativas na janela. */
  demand: number;
  /** Capacidade instalada (mesas totais). */
  capacity: number;
  occupancyPct: number;
  expectedFree: number;
  departures: number;
};

export type Outlook = {
  points: OutlookPoint[];
  /**
   * Mesas ativas AGORA, lidas junto com a previsao (`activeNow`). E o ponto
   * de partida do grafico: sem ele a curva comecava em +30 min, solta no ar.
   */
  nowDemand: number | null;
  /** Frase que interpreta o grafico — grafico sem leitura nao e informacao. */
  reading: string;
  peakAtMin: number | null;
  confidence: ConfidenceLevel;
  /** Equipe sugerida no pico, quando o plano existe. */
  staffing: { waiters: number; kitchen: number; atMin: number } | null;
};

export type RecentResult = {
  id: string;
  title: string;
  detail: string;
  at: string;
  outcome: "good" | "neutral" | "pending";
};

/* --------------------------- catalogo das acoes --------------------------- */

/**
 * O que cada acao FAZ de verdade, lido do executor no servidor
 * (`core-ai/actions/action.service.ts`). Isto nao e texto de marketing: e a
 * unica forma de o botao prometer exatamente o que o backend cumpre.
 */
const ACTION_CATALOG: Record<
  AiActionKey,
  {
    permission: string;
    labelKey: string;
    consequenceKey: string;
    reversibility: Reversibility;
  }
> = {
  "table.request_bill": {
    permission: "bill.request_payment",
    labelKey: "shift.action.requestBill",
    consequenceKey: "shift.consequence.requestBill",
    reversibility: "irreversible",
  },
  "table.mark_clean": {
    permission: "table.manage",
    labelKey: "shift.action.markClean",
    consequenceKey: "shift.consequence.markClean",
    reversibility: "reversible",
  },
  "kitchen.prioritize_ticket": {
    permission: "kitchen.item.start",
    labelKey: "shift.action.prioritize",
    consequenceKey: "shift.consequence.prioritize",
    reversibility: "reversible",
  },
  "menu.pause_item": {
    permission: "product.manage",
    labelKey: "shift.action.pauseItem",
    consequenceKey: "shift.consequence.pauseItem",
    reversibility: "reversible",
  },
  "inventory.create_purchase_draft": {
    permission: "inventory.manage",
    labelKey: "shift.action.purchaseDraft",
    consequenceKey: "shift.consequence.purchaseDraft",
    reversibility: "reversible",
  },
};

/**
 * A permissao exigida por uma acao do catalogo fechado.
 *
 * Existe como funcao exportada porque este mapa estava DUPLICADO em dois
 * lugares alem daqui — `SalonView` mantinha a propria copia literal, e o painel
 * antigo mantinha outra. Tres copias do mesmo par acao→permissao e uma garantia
 * de divergencia silenciosa: mudar a permissao no servidor e corrigir so uma
 * das copias deixa o botao aparecer para quem nao pode executar, e a recusa so
 * chega depois do clique.
 */
export function actionPermission(actionKey: string): string {
  return ACTION_CATALOG[actionKey as AiActionKey]?.permission ?? "report.view";
}

/**
 * Chave do rotulo concreto da acao ("Levar a conta a mesa"), ou nula fora do
 * catalogo. Quem nao achar cai no proprio rotulo generico.
 */
export function actionLabelKey(actionKey: string): string | null {
  return ACTION_CATALOG[actionKey as AiActionKey]?.labelKey ?? null;
}

/* -------------------------------- utilidades ------------------------------ */

function round(value: number): number {
  return Math.round(value);
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((part / total) * 100));
}

/** Hora local da filial, usada so para decidir a fase do turno. */
function hourOf(now: Date, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
}

function weekdayOf(now: Date, timeZone: string): number {
  const key = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${key}T12:00:00Z`).getUTCDay();
}

/**
 * Confianca a partir de um numero 0..1. Faixas largas de proposito: "72%" e
 * precisao falsa para quem precisa decidir em dez segundos.
 */
export function confidenceFromScore(score?: number | null): ConfidenceLevel {
  if (score == null || !Number.isFinite(score)) return "unknown";
  if (score >= 0.7) return "high";
  if (score >= 0.4) return "medium";
  return "low";
}

export function confidenceLabel(t: Translator, level: ConfidenceLevel): string {
  switch (level) {
    case "high":
      return t("shift.confidence.high");
    case "medium":
      return t("shift.confidence.medium");
    case "low":
      return t("shift.confidence.low");
    default:
      return t("shift.confidence.unknown");
  }
}

/* ------------------------------ fase do turno ----------------------------- */

/**
 * A fase nao vem do relogio sozinho: um turno aberto as 15h ainda e operacao
 * ao vivo. O relogio so decide quando nao ha turno para consultar.
 */
export function shiftPhase(
  shiftState: BrainDashboardData["shiftState"],
  activeTables: number,
  now: Date,
  timeZone: string,
): ShiftPhase {
  if (shiftState === "open" && activeTables > 0) return "live";
  const hour = hourOf(now, timeZone);
  if (shiftState === "open") return hour >= 22 || hour < 5 ? "close" : "live";
  if (hour < 11) return "prep";
  if (hour >= 22 || hour < 5) return "close";
  return "prep";
}

/**
 * "ha 5 minutos", "ha 3 horas", "ha 89 dias". Uma leitura parada ha dias era
 * contada em minutos ("ha 128679 minutos"): um numero que ninguem le.
 */
export function agoPhrase(t: Translator, minutes: number): string {
  if (minutes < 60) return t("shift.ago.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("shift.ago.hours", { count: hours });
  return t("shift.ago.days", { count: Math.floor(hours / 24) });
}

export function shiftPhaseLabel(t: Translator, phase: ShiftPhase): string {
  switch (phase) {
    case "prep":
      return t("shift.phase.prep");
    case "close":
      return t("shift.phase.close");
    default:
      return t("shift.phase.live");
  }
}

/* ------------------------------ estado do turno --------------------------- */

export function buildShiftStatus(input: {
  t: Translator;
  data: BrainDashboardData;
  brain: BrainState | null;
  /**
   * O que as CONSULTAS dizem sobre a leitura — derivado de `isError`,
   * `isPending`, `isPaused` das fontes obrigatorias (brain-sources.ts), nunca
   * do conteudo de uma resposta.
   */
  readability: ShiftReadability;
  /**
   * Como o briefing foi produzido, segundo o campo TIPADO `source` da API —
   * so quando a consulta do briefing esta legivel. `deterministic` significa
   * que o provedor de linguagem nao participou: a inteligencia esta reduzida
   * mesmo com todas as consultas respondendo.
   */
  providerMode: "llm" | "deterministic" | null;
  priorities: Priority[];
  phase: ShiftPhase;
  staleReadingMin: number | null;
}): ShiftStatus {
  const { t, data, brain, readability, providerMode, priorities, phase } =
    input;
  const waiting = priorities.filter((item) => item.kind !== "nudge").length;
  const critical = priorities.filter((item) => item.tone === "critical").length;

  /*
   * A LEITURA VEM ANTES DO JULGAMENTO.
   *
   * Ate 02/09/2026 `degraded` era derivado do campo `source` do briefing e de
   * um regex sobre o texto de interface do Zelador ("modo local"). Com a API
   * fora do ar nao ha briefing nem agente, as duas condicoes viram falso, e a
   * tela dizia "Sob controle · turno ainda sem movimento" sobre zero mesas,
   * zero pedidos e zero pratos — um zero que ninguem mediu.
   *
   * Agora quem decide e o estado das consultas. Sem leitura nao ha veredito:
   * a tela diz que nao sabe, e diz POR QUE (nao leu ainda, nao conseguiu ler,
   * esta sem rede, nao tem permissao). Cada frase e operacional; o motivo
   * tecnico continua na gaveta de Diagnostico.
   */
  if (readability.verdict === "forbidden") {
    return {
      health: "unknown",
      label: t("shift.state.unreadable"),
      sentence: t("shift.state.forbiddenSentence"),
      waiting,
    };
  }
  if (readability.verdict === "unreachable") {
    return {
      health: "unknown",
      label: t("shift.state.unreadable"),
      sentence: t("shift.state.unreachableSentence"),
      waiting,
    };
  }
  if (readability.verdict === "offline") {
    return {
      health: "unknown",
      label: t("shift.state.unreadable"),
      sentence: t("shift.state.offlineSentence"),
      waiting,
    };
  }
  if (readability.verdict === "loading") {
    return {
      health: "unknown",
      label: t("shift.state.reading"),
      sentence: t("shift.state.readingSentence"),
      waiting,
    };
  }

  // Dados atrasados vencem todo o resto: um painel calmo alimentado por uma
  // leitura de 7 minutos atras e pior do que um painel que admite nao saber.
  if (input.staleReadingMin != null && input.staleReadingMin >= 5) {
    return {
      health: "unknown",
      label: t("shift.state.unknown"),
      sentence: t("shift.state.staleSentence", {
        ago: agoPhrase(t, input.staleReadingMin),
      }),
      waiting,
    };
  }

  if (data.shiftState === "closed") {
    return {
      health: "unknown",
      label: t("shift.state.closed"),
      sentence: t("shift.state.closedSentence"),
      waiting,
    };
  }

  if (critical > 0 || brain?.riskLevel === "OVERLOAD") {
    return {
      health: "critical",
      label: t("shift.state.critical"),
      sentence: t("shift.state.criticalSentence", {
        count: critical,
      }),
      waiting,
    };
  }

  if (waiting > 0 || brain?.riskLevel === "CRITICAL") {
    return {
      health: "attention",
      label: t("shift.state.attention"),
      sentence: t("shift.state.attentionSentence", {
        count: waiting,
      }),
      waiting,
    };
  }

  /*
   * MODO LIMITADO: A FRASE E OPERACIONAL, O MOTIVO TECNICO FICA NO DIAGNOSTICO.
   *
   * Ate 16/08/2026 esta linha preferia `degradedReason`, que e o texto do
   * SERVIDOR — e o texto do servidor cita nomes de variavel de ambiente
   * ("AI_PROVIDER", "OPENAI_API_KEY") e conta do provedor. Quem esta com o
   * salao cheio nao conserta nenhuma das duas coisas, e ler aquilo no lugar
   * mais nobre da tela era exatamente o defeito que o redesenho existia para
   * remover — so que reintroduzido pela porta dos dados.
   *
   * A operacao recebe o que importa para ela: o que parou e o que continua
   * funcionando. O motivo vindo do servidor, o codigo e o link de conserto
   * continuam inteiros na gaveta de Diagnostico da IA, para quem administra.
   *
   * Duas portas levam aqui, as duas tipadas: uma consulta de inteligencia
   * (briefing, recomendacoes, agentes, previsao) fora do ar, ou o briefing
   * declarando `source: "deterministic"` — o provedor de linguagem nao
   * participou. Nenhum texto de interface e lido para decidir isto.
   */
  if (readability.verdict === "limited" || providerMode === "deterministic") {
    return {
      health: "limited",
      label: t("shift.state.limited"),
      sentence: t("shift.state.limitedSentence"),
      waiting,
    };
  }

  if (phase === "prep") {
    return {
      health: "controlled",
      label: t("shift.state.controlled"),
      sentence: t("shift.state.prepSentence"),
      waiting,
    };
  }

  /*
   * TURNO ABERTO E AINDA PARADO.
   *
   * "Movimento dentro do esperado" e uma AVALIACAO, e avaliar um movimento que
   * ainda nao comecou soa como elogio automatico — o mesmo vicio dos seis
   * cartoes marcando zero que a tela anterior mostrava as 17h55. Zero mesas as
   * 18h05 nao e "sem dado" (a leitura existe e e confiavel), mas tambem nao e
   * um turno indo bem: e um turno que ainda nao comecou, e dizer isso e mais
   * util do que qualquer das duas frases anteriores.
   */
  if (
    data.metrics.mesasAbertas === 0 &&
    data.metrics.pedidosAtivos === 0 &&
    data.kitchenLoad.activeCount === 0
  ) {
    return {
      health: "controlled",
      label: t("shift.state.controlled"),
      sentence: t("shift.state.quietSentence"),
      waiting,
    };
  }

  return {
    health: "controlled",
    label: t("shift.state.controlled"),
    sentence: t("shift.state.controlledSentence"),
    waiting,
  };
}

/* ------------------------------ operacao ao vivo -------------------------- */

/**
 * O BAR COMPLETA A LEITURA DA COZINHA; NAO A CONDICIONA.
 *
 * A carga de producao soma tickets de cozinha e de bar, e desde 05/09/2026
 * (#206) o tile so mede quando as duas fontes foram lidas — "0 no bar" com o
 * bar CAIDO seria zero inventado. So que o bar e fonte contextual
 * (`shiftReadability`, em brain-sources.ts): sem permissao (`forbidden`), sem
 * sessao (`off`) ou sem o servico (`unavailable`) a leitura segue parcial e
 * honesta — e o que o veredito do turno ja afirma. Exigir `readable` aqui
 * apagava o tile inteiro ("—") para todo usuario sem `bar.queue.view`, com a
 * cozinha lida e certa. Erro, pausa e carregamento continuam sem leitura.
 */
function contextualRead(source: Pick<Source<unknown>, "state">): boolean {
  return (
    readable(source) ||
    source.state === "forbidden" ||
    source.state === "off" ||
    source.state === "unavailable"
  );
}

/**
 * Os dominios que importam para quem opera — salao, cozinha, pedidos, delivery,
 * estoque, equipe e caixa. Onde a tela antiga mostrava "Sentinela · analisando".
 *
 * Um dominio sem permissao ou sem dado NAO vira zero: ele sai da lista ou entra
 * como `nodata`, porque "0 entregas" e "voce nao ve entregas" sao respostas
 * diferentes para a mesma pessoa.
 */
export function buildLiveDomains(input: {
  t: Translator;
  data: BrainDashboardData;
  profile: BrainOperatingProfile | null;
  delivery: DeliveryOverview | null;
  canSeeDelivery: boolean;
  stock: StockForecast | null;
  labor: AiLaborPlan | null;
  stockSource: Source<StockForecast | null>;
  profileSource: Source<BrainOperatingProfile | null>;
  laborSource: Source<AiLaborPlan | null>;
  deliverySource: Source<DeliveryOverview>;
  timeZone: string;
  formatClock: (value: string) => string;
  formatMoney: (cents: number) => string;
  now?: Date;
}): LiveDomain[] {
  const {
    t,
    data,
    profile,
    delivery,
    canSeeDelivery,
    stock,
    labor,
    formatMoney,
  } = input;
  const now = input.now ?? new Date();
  const domains: LiveDomain[] = [];

  /*
   * ZERO SO E MEDICAO QUANDO A FONTE FOI LIDA.
   *
   * Ate 02/09/2026 a faixa AO VIVO mostrava "0% · 0 pessoas em 0 lugares" e
   * "0 pedidos" com a API fora do ar: `tables ?? []` virava salao vazio. Salao,
   * pedidos e caixa vem da mesma consulta de mesas; a cozinha vem dos tickets.
   * Sem leitura (`ready`/`stale`), o tile diz que nao leu — nunca um zero.
   */
  const salonRead = readable(data.sources.tables);
  const kitchenRead =
    readable(data.sources.kitchen) && contextualRead(data.sources.bar);
  const orderRead = readable(data.sources.orders);
  const cashRead = salonRead && data.metrics.paymentAmountsKnown;
  const stockRead = input.stockSource.state === "ready";
  const laborAge = labor
    ? (now.getTime() - Date.parse(labor.basedOnForecastAt)) / 60_000
    : Infinity;
  // Mesma regua da previsao sobre a qual o plano foi calculado: 10 min de
  // validade mais a folga da reconsulta (ver FORECAST_REFRESH_GRACE_MIN).
  const laborRead =
    input.laborSource.state === "ready" &&
    laborAge >= 0 &&
    laborAge <= FORECAST_VALIDITY_MIN + FORECAST_REFRESH_GRACE_MIN;

  /* --- salao --- */
  const occupancy = data.vitals.ocupacaoSalaoPct;
  const hourKey = `${weekdayOf(now, input.timeZone)}|${hourOf(now, input.timeZone)}`;
  const curve =
    input.profileSource.state === "ready" &&
    profile?.version === 2 &&
    profile.timeZone === input.timeZone
      ? (profile.occupancyCurve?.[hourKey] ?? null)
      : null;
  const expectedActive = curve && curve.sample >= 3 ? curve.avgActive : null;
  const activeTables = data.metrics.mesasAbertas;
  /*
   * A DIFERENCA E ARREDONDADA ANTES DE VIRAR FRASE.
   *
   * A media historica e fracionaria (5,4 mesas) e a leitura de agora e inteira.
   * Comparar os dois crus e arredondar depois produzia "0 mesas a menos que o
   * normal": uma frase que AFIRMA diferenca e mostra zero. Arredondando antes,
   * a faixa de meia mesa cai corretamente em "no ritmo normal" — que e o que a
   * pessoa veria olhando o salao.
   */
  const salonDelta =
    !salonRead || expectedActive == null
      ? null
      : round(activeTables - expectedActive);
  domains.push({
    id: "salon",
    label: t("shift.domain.salon.label"),
    value: salonRead ? `${occupancy}%` : t("shift.domain.noReading"),
    detail: salonRead
      ? t("shift.domain.salon.detail", {
          guests: data.vitals.guests,
          seats: data.vitals.totalSeats,
        })
      : t("shift.domain.noData"),
    comparison:
      salonDelta == null
        ? null
        : salonDelta === 0
          ? t("shift.domain.salon.asUsual")
          : salonDelta > 0
            ? t("shift.domain.salon.vsUsual", {
                count: salonDelta,
                delta: salonDelta,
              })
            : t("shift.domain.salon.belowUsual", {
                count: Math.abs(salonDelta),
                delta: Math.abs(salonDelta),
              }),
    trend: salonDelta == null ? null : salonDelta > 0 ? "up" : "flat",
    comparisonTone: "neutral",
    hasValue: salonRead,
    state: !salonRead ? "nodata" : occupancy >= 90 ? "watch" : "ok",
    needsAction: false,
    floor: salonRead ? (data.floor ?? null) : null,
  });

  /* --- cozinha --- */
  const {
    avgPrepMin,
    matchedAvgPrepMin,
    targetMin,
    overdueCount,
    activeCount,
    withTargetCount,
    withoutTargetCount,
  } = data.kitchenLoad;
  const prepDelta =
    matchedAvgPrepMin == null || targetMin == null
      ? null
      : round(matchedAvgPrepMin - targetMin);
  const kitchenState: DomainState =
    activeCount === 0
      ? "ok"
      : overdueCount > 2
        ? "bad"
        : overdueCount > 0
          ? "watch"
          : withoutTargetCount > 0 ? "nodata" : "ok";
  domains.push({
    id: "kitchen",
    label: t("shift.domain.kitchen.label"),
    value:
      !kitchenRead || avgPrepMin == null
        ? t("shift.domain.noReading")
        : t("shift.domain.minutes", {
            minutes: avgPrepMin,
          }),
    detail: !kitchenRead
      ? t("shift.domain.noData")
      : activeCount === 0
        ? t("shift.domain.kitchen.idle")
        : t("shift.domain.kitchen.detail", {
            count: activeCount,
            withTarget: withTargetCount,
            withoutTarget: withoutTargetCount,
          }),
    comparison:
      !kitchenRead || prepDelta == null
        ? null
        : prepDelta > 0
          ? t("shift.domain.kitchen.above", {
              delta: prepDelta,
              count: withTargetCount,
            })
          : t("shift.domain.kitchen.within", { count: withTargetCount }),
    trend:
      !kitchenRead || prepDelta == null ? null : prepDelta > 0 ? "up" : "flat",
    comparisonTone:
      !kitchenRead || prepDelta == null
        ? "neutral"
        : prepDelta > 0
          ? "warn"
          : "neutral",
    hasValue: kitchenRead && avgPrepMin != null,
    state: !kitchenRead ? "nodata" : kitchenState,
    needsAction: kitchenRead && overdueCount > 0,
  });

  /* --- pedidos --- */
  domains.push({
    id: "orders",
    label: t("shift.domain.orders.label"),
    value: orderRead
      ? String(data.metrics.pedidosAtivos)
      : t("shift.domain.noReading"),
    detail: orderRead ? data.metrics.pedidosSubLabel : t("shift.domain.noData"),
    comparison: orderRead
      ? t("shift.domain.orders.rate", {
          count: data.vitals.ritmoPedidos,
        })
      : null,
    trend: null,
    comparisonTone: "neutral",
    hasValue: orderRead,
    state: orderRead ? "ok" : "nodata",
    needsAction: false,
  });

  /* --- delivery --- */
  if (canSeeDelivery) {
    const stats =
      input.deliverySource.state === "ready" ? (delivery?.stats ?? null) : null;
    const late = delivery?.intel?.late?.length ?? 0;
    const inFlight = stats
      ? stats.pending + stats.assigned + stats.dispatched
      : 0;
    domains.push({
      id: "delivery",
      label: t("shift.domain.delivery.label"),
      value: stats ? String(inFlight) : t("shift.domain.noReading"),
      // `count` escolhe o plural: "1 entregue hoje", "4 entregues hoje".
      detail: stats
        ? t("shift.domain.delivery.detail", {
            count: stats.deliveredToday,
          })
        : t("shift.domain.noData"),
      comparison:
        late > 0
          ? t("shift.domain.delivery.late", {
              count: late,
            })
          : null,
      trend: null,
      comparisonTone: late > 0 ? "warn" : "neutral",
      hasValue: Boolean(stats),
      state: !stats ? "nodata" : late > 0 ? "bad" : "ok",
      needsAction: late > 0,
    });
  }

  /* --- estoque --- */
  if (stock) {
    const confirmed = stockRead && stock != null;
    domains.push({
      id: "stock",
      label: t("shift.domain.stock.label"),
      value: confirmed ? String(stock.atRisk) : t("shift.domain.noReading"),
      detail: confirmed
        ? t("shift.domain.stock.detail", { total: stock.ingredientsSampled })
        : t("shift.domain.unconfirmed"),
      comparison:
        confirmed && stock.ruptureDays > 0
          ? t("shift.domain.stock.rupture", { count: stock.ruptureDays })
          : null,
      trend: null,
      comparisonTone: confirmed && stock.ruptureDays > 0 ? "warn" : "neutral",
      hasValue: confirmed,
      state: !confirmed
        ? "nodata"
        : stock.ruptureDays > 0
          ? "bad"
          : stock.atRisk > 0
            ? "watch"
            : "ok",
      needsAction: confirmed && stock.ruptureDays > 0,
    });
  }

  /* The labor plan estimates demand; it contains no attendance observation. */
  if (labor) {
    const confirmed = laborRead && labor != null;
    domains.push({
      id: "team",
      label: t("shift.domain.team.label"),
      value: confirmed
        ? String(labor.now.waiters + labor.now.kitchen)
        : t("shift.domain.noReading"),
      detail: confirmed
        ? t("shift.domain.team.detail", {
            waiters: labor.now.waiters,
            kitchen: labor.now.kitchen,
          })
        : t("shift.domain.unconfirmed"),
      comparison: confirmed
        ? t("shift.domain.team.basis", {
            at: input.formatClock(labor.basedOnForecastAt),
            waiters: labor.ratios.tablesPerWaiter,
            kitchen: labor.ratios.tablesPerKitchen,
          })
        : null,
      trend: null,
      comparisonTone: "neutral",
      hasValue: confirmed,
      state: "nodata",
      needsAction: false,
    });
  }

  /* --- caixa --- */
  domains.push({
    id: "cash",
    label: t("shift.domain.cash.label"),
    value: cashRead
      ? formatMoney(data.metrics.aguardPgtoCents)
      : t("shift.domain.noReading"),
    detail: cashRead
      ? t("shift.domain.cash.detail", {
          count: data.metrics.aguardPgto,
        })
      : t("shift.domain.noData"),
    comparison: null,
    trend: null,
    comparisonTone: "neutral",
    hasValue: cashRead,
    state: cashRead ? "ok" : "nodata",
    needsAction: false,
  });

  return domains;
}

/* --------------------------- impacto medido de verdade -------------------- */

/**
 * O impacto so pode ser afirmado quando ele foi OBSERVADO. Buscamos o tipo da
 * acao na camada economica (o que se concretizou) e, na falta dela, na taxa de
 * resolucao. Sem nenhuma das duas, a frase diz que ainda nao houve medicao —
 * que e a verdade, e e melhor do que um intervalo inventado.
 */
function impactFor(
  t: Translator,
  kind: string,
  economics: EconomicsImpact | null,
  resolution: AssistantResolution | null,
  formatMoney: (cents: number) => string,
): ImpactStatement {
  const economic = economics?.byKind?.find(
    (row) => row.kind === kind || kind.startsWith(row.kind),
  );
  if (economic && economic.resolved > 0) {
    const minutes = round(economic.realizedMinutes / economic.resolved);
    if (economic.realizedCents > 0) {
      return {
        measured: true,
        text: t("shift.impact.measuredMoney", {
          resolved: economic.resolved,
          minutes,
          money: formatMoney(economic.realizedCents),
        }),
      };
    }
    return {
      measured: true,
      text: t("shift.impact.measuredTime", {
        resolved: economic.resolved,
        minutes,
      }),
    };
  }

  const observed = resolution?.byKind?.[kind];
  if (observed && observed.observed >= 3 && observed.rate != null) {
    return {
      measured: true,
      text: t("shift.impact.resolutionRate", {
        resolved: observed.resolved,
        observed: observed.observed,
      }),
    };
  }

  return {
    measured: false,
    text: t("shift.impact.notMeasured"),
  };
}

/* --------------------------- como chegou ate aqui ------------------------- */

/**
 * A trilha existe, mas ela desce um nivel: os agentes viram a EXPLICACAO da
 * recomendacao, nao uma faixa de mascotes no topo da tela.
 */
function buildTrail(input: {
  t: Translator;
  observation: string;
  prediction: string | null;
  recommendation: string;
  validation: string;
}): TrailStep[] {
  const { t } = input;
  const steps: TrailStep[] = [
    {
      role: "observation",
      agent: t("shift.trail.agent.sentinela"),
      text: input.observation,
    },
  ];
  if (input.prediction) {
    steps.push({
      role: "prediction",
      agent: t("shift.trail.agent.oraculo"),
      text: input.prediction,
    });
  }
  steps.push(
    {
      role: "recommendation",
      agent: t("shift.trail.agent.estrategista"),
      text: input.recommendation,
    },
    {
      role: "validation",
      agent: t("shift.trail.agent.zelador"),
      text: input.validation,
    },
  );
  return steps;
}

/* ------------------------------- prioridades ------------------------------ */

function autonomyFor(
  ladder: AutonomyLadder | null,
  actionKey: string,
): { level: AutonomyLevel; merit: number; label: string } | null {
  const rung = ladder?.rungs?.find((item) => item.actionKey === actionKey);
  if (!rung) return null;
  return { level: rung.level, merit: rung.merit, label: rung.levelLabel };
}

/**
 * A fila de decisoes. Ordenada por urgencia, depois por impacto medido, depois
 * por confianca — nunca pela ordem em que o servidor devolveu.
 */
export function buildPriorities(input: {
  t: Translator;
  actions: AiRecommendationAction[];
  briefing: AssistantBriefing | null;
  briefingAnswered: boolean;
  initiative: InitiativeState | null;
  data: BrainDashboardData;
  forecast: BrainOccupancyForecast | null;
  economics: EconomicsImpact | null;
  resolution: AssistantResolution | null;
  autonomy: AutonomyLadder | null;
  can: (permission: string) => boolean;
  formatMoney: (cents: number) => string;
  formatClock: (value: string) => string;
}): Priority[] {
  const {
    t,
    actions,
    briefing,
    briefingAnswered,
    initiative,
    data,
    forecast,
    economics,
    resolution,
    autonomy,
    can,
    formatMoney,
  } = input;

  const forecastAge = forecast
    ? (Date.now() - Date.parse(forecast.generatedAt)) / 60_000
    : Infinity;
  const futureFill =
    forecast?.fillsInMin != null &&
    forecast.freshness !== "stale" &&
    forecastAge >= 0 &&
    forecastAge <= 10 &&
    forecast.fillsInMin > forecastAge
      ? Math.ceil(forecast.fillsInMin - forecastAge)
      : null;

  const priorities: Priority[] = [];

  for (const action of actions) {
    const spec = ACTION_CATALOG[action.actionKey];
    const permission = spec?.permission ?? "report.view";
    const allowed = can(permission);
    const rung = autonomyFor(autonomy, action.actionKey);
    const impact = impactFor(
      t,
      action.actionKey,
      economics,
      resolution,
      formatMoney,
    );
    const expiresSoon =
      action.expiresAt != null &&
      new Date(action.expiresAt).getTime() - Date.now() < 20 * 60_000;

    const evidence: EvidenceLine[] = [];
    if (data.kitchenLoad.overdueCount > 0) {
      evidence.push({
        label: t("shift.evidence.kitchenOverdue"),
        value: String(data.kitchenLoad.overdueCount),
      });
    }
    if (data.metrics.mesasAbertas > 0) {
      evidence.push({
        label: t("shift.evidence.openTables"),
        value: String(data.metrics.mesasAbertas),
      });
    }
    if (data.vitals.ocupacaoSalaoPct > 0) {
      evidence.push({
        label: t("shift.evidence.occupancy"),
        value: `${data.vitals.ocupacaoSalaoPct}%`,
      });
    }

    priorities.push({
      id: `action:${action.id}`,
      actionLabel: spec ? t(spec.labelKey) : t("shift.action.generic"),
      headline: action.title,
      window: action.expiresAt
        ? t("shift.window.until", {
            time: input.formatClock(action.expiresAt),
          })
        : null,
      proposal: action.description,
      impact,
      confidence: rung
        ? confidenceFromScore(rung.merit)
        : confidenceFromScore(null),
      confidenceNote: rung
        ? t("shift.confidence.fromLadder", {
            level: rung.label,
          })
        : t("shift.confidence.noLadder"),
      evidence,
      consequence: spec
        ? t(spec.consequenceKey)
        : t("shift.consequence.generic"),
      reversibility: spec?.reversibility ?? "unknown",
      bucket: expiresSoon ? "now" : "soon",
      tone: expiresSoon ? "critical" : "warning",
      kind: "action",
      allowed,
      blockedReason: allowed ? null : t("shift.blocked.permission"),
      expiresAt: action.expiresAt,
      actionId: action.id,
      tableId: action.actionData.tableId,
      trail: buildTrail({
        t,
        observation: t("shift.trail.observed", {
          tables: data.metrics.mesasAbertas,
          orders: data.metrics.pedidosAtivos,
        }),
        prediction:
          futureFill != null
            ? t("shift.trail.predicted", {
                minutes: futureFill,
              })
            : null,
        recommendation: action.description,
        validation: allowed
          ? t("shift.trail.validatedAllowed")
          : t("shift.trail.validatedBlocked"),
      }),
    });
  }

  /* Recomendacao critica do briefing que ainda nao teve resposta humana. */
  const critical = (briefing?.recommendations ?? []).find(
    (item) => item.severity === "critical",
  );
  if (critical && !briefingAnswered) {
    priorities.push({
      id: `briefing:${briefing?.decisionId}`,
      actionLabel: t("shift.action.acknowledge"),
      headline: t("shift.priority.criticalBriefing"),
      window: null,
      proposal: critical.text,
      impact: {
        measured: false,
        text: t("shift.impact.briefing"),
      },
      confidence: confidenceFromScore(null),
      confidenceNote: t("shift.confidence.briefing"),
      evidence: critical.evidenceRefs.slice(0, 4).map((ref) => ({
        label: t("shift.evidence.reference"),
        value: ref,
      })),
      consequence: t("shift.consequence.briefing"),
      reversibility: "reversible",
      bucket: "now",
      tone: "critical",
      kind: "briefing",
      allowed: true,
      blockedReason: null,
      expiresAt: null,
      trail: buildTrail({
        t,
        observation: t("shift.trail.briefingObserved", {
          count: briefing?.evidenceCount ?? 0,
        }),
        prediction: null,
        recommendation: critical.text,
        validation: t("shift.trail.briefingValidation"),
      }),
    });
  }

  /* Nudges: informam, nao pedem execucao. Ficam sempre em "acompanhar". */
  for (const nudge of (initiative?.nudges ?? [])
    .filter((item) => item.severity !== "INFO")
    .slice(0, 3)) {
    priorities.push({
      id: `nudge:${nudge.id}`,
      actionLabel: t("shift.action.openContext"),
      headline: nudge.title,
      window: null,
      proposal: nudge.message,
      impact: {
        measured: false,
        text: t("shift.impact.nudge"),
      },
      confidence: confidenceFromScore(null),
      confidenceNote: t("shift.confidence.nudge"),
      evidence: nudge.refs.slice(0, 4).map((ref) => ({
        label: t("shift.evidence.reference"),
        value: ref,
      })),
      consequence: t("shift.consequence.nudge"),
      reversibility: "reversible",
      bucket: "watch",
      tone: nudge.severity === "CRITICAL" ? "critical" : "neutral",
      kind: "nudge",
      allowed: true,
      blockedReason: null,
      expiresAt: null,
      trail: [],
    });
  }

  const bucketWeight: Record<QueueBucket, number> = {
    now: 0,
    soon: 1,
    watch: 2,
  };
  const confidenceWeight: Record<ConfidenceLevel, number> = {
    high: 0,
    medium: 1,
    low: 2,
    unknown: 3,
  };
  return priorities.sort((a, b) => {
    if (bucketWeight[a.bucket] !== bucketWeight[b.bucket]) {
      return bucketWeight[a.bucket] - bucketWeight[b.bucket];
    }
    if (a.impact.measured !== b.impact.measured) {
      return a.impact.measured ? -1 : 1;
    }
    return confidenceWeight[a.confidence] - confidenceWeight[b.confidence];
  });
}

export function bucketLabel(t: Translator, bucket: QueueBucket): string {
  switch (bucket) {
    case "now":
      return t("shift.bucket.now");
    case "soon":
      return t("shift.bucket.soon");
    default:
      return t("shift.bucket.watch");
  }
}

/* -------------------------------- previsao -------------------------------- */

/** O servidor guarda a previsao por 10 min (`ForecastService.latest`). */
const FORECAST_VALIDITY_MIN = 10;
/**
 * FOLGA DA RECONSULTA. As telas reconsultam a previsao no vencimento que o
 * servidor declara (`validUntil`, ver lib/forecast-refresh.js), e a nova
 * leva um ou dois segundos para chegar. Sem folga, o painel apagava a
 * previsao e o tile "Equipe" exatamente nesse intervalo, a cada 10 minutos.
 * 45 s cobre a reconsulta e continua abaixo dos 11 min que as provas de
 * "leitura vencida" usam.
 */
const FORECAST_REFRESH_GRACE_MIN = 0.75;

function forecastExpiresAtMs(
  forecast: Pick<BrainOccupancyForecast, "generatedAt" | "validUntil">,
): number {
  const validUntil = forecast.validUntil
    ? Date.parse(forecast.validUntil)
    : Number.NaN;
  if (Number.isFinite(validUntil)) return validUntil;
  return Date.parse(forecast.generatedAt) + FORECAST_VALIDITY_MIN * 60_000;
}

export function buildOutlook(input: {
  t: Translator;
  forecast: BrainOccupancyForecast | null;
  labor: AiLaborPlan | null;
  now?: Date;
}): Outlook | null {
  const { t, forecast, labor } = input;
  if (!forecast || forecast.windows.length === 0) return null;

  const nowMs = (input.now ?? new Date()).getTime();
  const elapsed = (nowMs - Date.parse(forecast.generatedAt)) / 60_000;
  const expired =
    nowMs > forecastExpiresAtMs(forecast) + FORECAST_REFRESH_GRACE_MIN * 60_000;
  if (
    !Number.isFinite(elapsed) ||
    elapsed < 0 ||
    expired ||
    forecast.freshness === "stale"
  )
    return null;
  const capacity = forecast.totalTables;
  const points: OutlookPoint[] = forecast.windows
    .filter((window) => window.atMin > elapsed && window.atMin - elapsed <= 90)
    .map((window) => ({
      atMin: Math.ceil(window.atMin - elapsed),
      demand: window.expectedActive,
      capacity,
      occupancyPct: pct(window.expectedActive, capacity),
      expectedFree: window.expectedFree,
      departures: window.departures,
    }));
  if (points.length === 0) return null;

  const peak = points.reduce((best, point) =>
    point.demand > best.demand ? point : best,
  );
  const overCapacity = points.find((point) => point.occupancyPct >= 95);

  const reading = overCapacity
    ? t("shift.outlook.overCapacity", {
        minutes: overCapacity.atMin,
      })
    : forecast.fillsInMin != null &&
        forecast.fillsInMin > elapsed &&
        forecast.fillsInMin - elapsed <= 90
      ? t("shift.outlook.pressure", {
          minutes: Math.ceil(forecast.fillsInMin - elapsed),
        })
      : t("shift.outlook.calm");

  return {
    points,
    nowDemand: Number.isFinite(forecast.activeNow) ? forecast.activeNow : null,
    reading,
    peakAtMin: peak.atMin,
    confidence: confidenceFromScore(forecast.confidence),
    staffing:
      labor &&
      labor.basedOnForecastAt === forecast.generatedAt &&
      labor.peak.atMin > elapsed
        ? {
            waiters: labor.peak.waiters,
            kitchen: labor.peak.kitchen,
            atMin: Math.ceil(labor.peak.atMin - elapsed),
          }
        : null,
  };
}

/* ----------------------------- resultados recentes ------------------------ */

/**
 * Fechar o ciclo: mostrar que a acao aconteceu NAO basta, o que constroi
 * confianca e mostrar se ela funcionou.
 */
export function buildRecentResults(input: {
  t: Translator;
  episodes: readonly Episode[];
  limit?: number;
}): RecentResult[] {
  const { t, episodes } = input;
  return episodes
    .filter((episode) => episode.action != null)
    .slice(0, input.limit ?? 4)
    .map((episode) => ({
      id: episode.id,
      title: episode.action?.title ?? t("shift.results.genericAction"),
      detail: episode.outcome.resolved
        ? t("shift.results.resolved", {
            actor: episode.action?.by ?? "—",
            minutes: episode.outcome.minutesToResolve ?? "—",
          })
        : t("shift.results.pending", {
            actor: episode.action?.by ?? "—",
          }),
      at: episode.at,
      outcome: episode.outcome.resolved
        ? episode.outcome.verdict === "bad"
          ? "neutral"
          : "good"
        : "pending",
    }));
}

/* --------------------------- sugestoes da barra --------------------------- */

/** As sugestoes mudam com a fase do turno — perguntar "o que falta preparar?" */
/** as 21h e ruido. */
export function askSuggestions(t: Translator, phase: ShiftPhase): string[] {
  if (phase === "prep") {
    return [t("shift.ask.prep1"), t("shift.ask.prep2"), t("shift.ask.prep3")];
  }
  if (phase === "close") {
    return [
      t("shift.ask.close1"),
      t("shift.ask.close2"),
      t("shift.ask.close3"),
    ];
  }
  return [t("shift.ask.live1"), t("shift.ask.live2"), t("shift.ask.live3")];
}
