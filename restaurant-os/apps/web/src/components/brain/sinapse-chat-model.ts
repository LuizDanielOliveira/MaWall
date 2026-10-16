import type {
  ChatClaim,
  ChatClarification,
  ChatProgressStep,
  ChatSource,
  ChatStreamClaim,
} from "../../lib/api";

/*
 * A CONVERSA DA SINAPSE, SEM REACT.
 *
 * Tudo aqui e funcao pura sobre o que o servidor devolve: o rotulo de cada
 * passo real, a numeracao das fontes, os blocos da resposta com as citacoes
 * e os numeros que tem fonte. A tela so desenha; o que pode mentir (qual
 * numero tem fonte, qual fonte e da internet) se decide aqui e se testa.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

/** Ferramenta do servidor -> o que a pessoa le no passo. */
const TOOL_STEP_KEYS: Readonly<Record<string, string>> = {
  get_current_situation: "brain.sinapse.step.situation",
  get_forecast: "brain.sinapse.step.forecast",
  get_operating_profile: "brain.sinapse.step.profile",
  get_ai_performance: "brain.sinapse.step.performance",
  get_pending_actions: "brain.sinapse.step.pending",
  get_reviewed_help: "brain.sinapse.step.help",
  get_menu: "brain.sinapse.step.menu",
  get_sales: "brain.sinapse.step.sales",
  get_inventory: "brain.sinapse.step.inventory",
  get_learned_patterns: "brain.sinapse.step.patterns",
  get_ai_impact: "brain.sinapse.step.impact",
  get_what_works: "brain.sinapse.step.whatWorks",
  get_delivery_ops: "brain.sinapse.step.delivery",
  get_finance: "brain.sinapse.step.finance",
  get_movement: "brain.sinapse.step.movement",
  get_system_guide: "brain.sinapse.step.guide",
  get_account: "brain.sinapse.step.account",
  search_web: "brain.sinapse.step.web",
  web_fetch: "brain.chat.stream.readingWeb",
  calculate: "brain.chat.stream.calculating",
  request_clarification: "brain.chat.clarify.kicker",
  propose_memory: "brain.chat.memory.proposal",
  get_attachment: "brain.chat.stream.readingAttachment",
  get_settings: "brain.sinapse.step.settings",
  get_reservations: "brain.sinapse.step.reservations",
  get_chart_data: "brain.sinapse.step.chart",
  plan_dish: "brain.sinapse.step.planDish",
  prepare_create_dish: "brain.sinapse.step.prepareDish",
  prepare_update_dish: "brain.sinapse.step.prepareDishChange",
  prepare_settings_change: "brain.sinapse.step.prepareSettings",
};

export function stepLabelKey(
  step: Pick<ChatProgressStep, "key" | "tool">,
  deepThinking = false,
): string {
  if (step.key === "think") {
    return deepThinking
      ? "brain.sinapse.step.thinkDeep"
      : "brain.sinapse.step.think";
  }
  // Rodada seguinte ("think:2", "think:3"): cruza o que as ferramentas
  // trouxeram e pode pedir mais.
  if (step.key.startsWith("think:")) return "brain.sinapse.step.thinkMore";
  if (step.key === "write") return "brain.sinapse.step.write";
  // A ALI conferiu a propria resposta e esta corrigindo o que nao tinha fonte.
  if (step.key === "review") return "brain.sinapse.step.review";
  return (step.tool && TOOL_STEP_KEYS[step.tool]) || "brain.sinapse.step.tool";
}

export function isWebStep(step: Pick<ChatProgressStep, "tool">): boolean {
  return step.tool === "search_web" || step.tool === "web_fetch";
}

/** A Sinapse esta pesquisando na web agora? O orbe ganha o azul. */
export function searchingWeb(steps: readonly ChatProgressStep[]): boolean {
  return steps.some((step) => isWebStep(step) && step.state === "running");
}

/**
 * Junta o andamento novo ao que a tela ja mostrava.
 *
 * A consulta pode chegar fora de ordem (uma resposta lenta depois de uma
 * rapida) ou vazia (a linha da pergunta ainda nao existe). Passo conhecido
 * nunca some e nunca volta de "feito" para "rodando".
 */
export function mergeSteps(
  current: readonly ChatProgressStep[],
  incoming: readonly ChatProgressStep[],
): ChatProgressStep[] {
  const byKey = new Map(current.map((step) => [step.key, step]));
  for (const step of incoming) {
    const known = byKey.get(step.key);
    if (known && known.state !== "running" && step.state === "running") {
      continue;
    }
    byKey.set(step.key, known ? { ...known, ...step } : step);
  }
  return [...byKey.values()];
}

/** Quando a resposta chega, o que ainda girava terminou junto com ela. */
export function settleSteps(
  steps: readonly ChatProgressStep[],
): ChatProgressStep[] {
  return steps.map((step) =>
    step.state === "running" ? { ...step, state: "done" } : step,
  );
}

export type SourceKind = "web" | "table" | "data" | "memory" | "calc" | "doc";

export function sourceKind(ref: string): SourceKind {
  if (ref.startsWith("web:")) return "web";
  if (ref.startsWith("table:")) return "table";
  if (ref.startsWith("memory:")) return "memory";
  if (ref.startsWith("calc:")) return "calc";
  if (ref.startsWith("doc:")) return "doc";
  return "data";
}

/** O link so sai se for http(s): fonte da web nunca vira `javascript:`. */
export function safeSourceUrl(source: ChatSource): string | null {
  if (sourceKind(source.ref) !== "web" || !source.url) return null;
  try {
    const url = new URL(source.url);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** Numeracao das fontes: a ordem da lista de fontes, de 1 em diante. */
export function citationIndex(
  sources: readonly ChatSource[],
): Map<string, number> {
  return new Map(sources.map((source, index) => [source.ref, index + 1]));
}

export type AnswerBlock = {
  kind: "fact" | "suggestion" | "uncertainty" | "text";
  text: string;
  /** Numeros das fontes que sustentam o bloco (ordem crescente). */
  citations: number[];
  /** Numeros exibidos que tem fonte: so estes ganham o selo. */
  highlights: string[];
};

/** Prefixos que o servidor escreve na resposta (pt-BR, ver chat-claims). */
// O "a" com til vem por codigo: a catraca de i18n conta acento literal, e a
// frase e do servidor, nao texto de tela.
const SUGGESTION_PREFIX = `Sugest${String.fromCharCode(0xe3)}o: `;
const UNCERTAINTY_PREFIX = "Incerteza: ";

/**
 * Marca de fonte escrita no proprio texto ("... prazo [1].") sai do texto: a
 * tela mostrava o "[1]" cru ao lado do selo numerado de verdade. A marca NAO
 * vira citacao: o numero que o modelo escreveu nao e garantidamente a mesma
 * numeracao da lista de fontes, e citacao vem so da claim validada. Link de
 * markdown (`[1](...)`) fica como esta.
 */
const INLINE_CITATION = /\s*\[\d{1,2}\](?!\()/g;

function withoutInlineCitations(text: string): string {
  return text.replace(INLINE_CITATION, "").trim();
}

function answerParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n[\t ]*\n(?:[\t ]*\n)*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * A resposta da Sinapse e uma afirmacao por paragrafo, na ordem das claims
 * validadas (o servidor monta assim). Cada paragrafo reencontra a sua claim
 * pelo texto e herda as fontes e os numeros dela. Paragrafo sem claim
 * (resposta deterministica, aviso de incerteza) nao ganha citacao: citar sem
 * claim seria inventar de onde veio.
 */
export function answerBlocks(
  answer: string,
  claims: readonly ChatClaim[],
  sources: readonly ChatSource[],
): AnswerBlock[] {
  const index = citationIndex(sources);
  const pending = [...claims];
  const paragraphs = answerParagraphs(answer);
  const blocks: AnswerBlock[] = [];
  for (let position = 0; position < paragraphs.length; position += 1) {
    let block = paragraphs[position];
    // A validated claim may contain a heading, paragraphs and a list. Keep
    // those together so its evidence does not disappear after a blank line.
    const claimWithParagraphs = pending.find((claim) => {
      const said = withoutInlineCitations(
        answerParagraphs(claim.text).join("\n\n"),
      );
      const count = answerParagraphs(claim.text).length;
      if (count < 2) return false;
      const candidate = paragraphs
        .slice(position, position + count)
        .join("\n\n");
      const raw = candidate.startsWith(SUGGESTION_PREFIX)
        ? candidate.slice(SUGGESTION_PREFIX.length)
        : candidate;
      return withoutInlineCitations(raw).startsWith(said);
    });
    if (claimWithParagraphs) {
      const count = answerParagraphs(claimWithParagraphs.text).length;
      block = paragraphs.slice(position, position + count).join("\n\n");
      position += count - 1;
    }
    if (block.startsWith(UNCERTAINTY_PREFIX)) {
      blocks.push({
        kind: "uncertainty",
        text: withoutInlineCitations(block.slice(UNCERTAINTY_PREFIX.length)),
        citations: [],
        highlights: [],
      });
      continue;
    }
    const suggestion = block.startsWith(SUGGESTION_PREFIX);
    const raw = suggestion ? block.slice(SUGGESTION_PREFIX.length) : block;
    // A claim e reencontrada pelo texto, com ou sem as marcas (o servidor
    // monta a resposta com o texto dela); a tela recebe o texto sem marcas.
    const text = withoutInlineCitations(raw);
    const at = pending.findIndex((claim) => {
      const said = answerParagraphs(claim.text).join("\n\n");
      const bare = withoutInlineCitations(said);
      return (
        (said.length > 0 && raw.startsWith(said)) ||
        (bare.length > 0 && text.startsWith(bare))
      );
    });
    if (at < 0) {
      blocks.push({
        kind: suggestion ? "suggestion" : "text",
        text,
        citations: [],
        highlights: [],
      });
      continue;
    }
    const [claim] = pending.splice(at, 1);
    const citations = [
      ...new Set(
        claim.refs
          .map((ref) => index.get(ref))
          .filter((value): value is number => typeof value === "number"),
      ),
    ].sort((a, b) => a - b);
    const highlights = [
      ...new Set(
        claim.figures
          .map((figure) => figure.display.trim())
          .filter((display) => display.length > 0 && text.includes(display)),
      ),
    ];
    blocks.push({
      kind: suggestion ? "suggestion" : "fact",
      text,
      citations,
      highlights,
    });
  }
  return blocks;
}

/** Quebra o texto nos numeros com fonte, do mais longo para o mais curto. */
export function splitHighlights(
  text: string,
  highlights: readonly string[],
): Array<{ text: string; highlight: boolean }> {
  const tokens = [...new Set(highlights)]
    .filter((token) => token.length > 0)
    .sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return [{ text, highlight: false }];
  const pattern = new RegExp(
    `(${tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
  );
  return text
    .split(pattern)
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, highlight: tokens.includes(part) }));
}

/** Primeiro nome, para a saudacao. Nome vazio ou so espaco: sem nome. */
export function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0] ?? "";
  return first.length > 0 ? first : null;
}

export type DayPart = "morning" | "afternoon" | "evening";

/** Hora na filial (nao no navegador): quem viaja nao recebe bom dia a noite. */
export function dayPart(now: Date, timeZone: string): DayPart {
  let hour = now.getHours();
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone,
    }).format(now);
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isFinite(parsed)) hour = parsed;
  } catch {
    // Fuso desconhecido: fica a hora do aparelho.
  }
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "evening";
}

/** O titulo da conversa e a primeira pergunta, curta. */
export function conversationTitle(
  firstQuestion: string | null | undefined,
  max = 60,
): string | null {
  const text = firstQuestion?.replace(/\s+/g, " ").trim() ?? "";
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export type ConversationGroup<T> = {
  key: string;
  label: string;
  items: T[];
};

/**
 * O HISTORICO EM DIAS: "Hoje", "Ontem" e depois uma data por dia, do mais
 * recente para o mais antigo, filtrado pela busca (titulo ou previa, sem
 * diferenciar acento nem maiuscula). O dia vem de fora (`dayKey`), no fuso da
 * filial, para a meia-noite ser a do restaurante e nao a do aparelho.
 */
export function groupConversations<
  T extends { title: string; preview?: string | null; updatedAt: string },
>(
  items: readonly T[],
  options: {
    query: string;
    dayKey: (iso: string) => string;
    dayLabel: (iso: string) => string;
    today: string;
    yesterday: string;
    todayLabel: string;
    yesterdayLabel: string;
  },
): ConversationGroup<T>[] {
  const needle = foldText(options.query.trim());
  const when = (item: T) => Date.parse(item.updatedAt) || 0;
  const sorted = [...items].sort((a, b) => when(b) - when(a));
  const groups: ConversationGroup<T>[] = [];
  const byKey = new Map<string, ConversationGroup<T>>();
  for (const item of sorted) {
    if (
      needle &&
      !foldText(`${item.title} ${item.preview ?? ""}`).includes(needle)
    ) {
      continue;
    }
    const key = options.dayKey(item.updatedAt);
    let group = byKey.get(key);
    if (!group) {
      const label =
        key === options.today
          ? options.todayLabel
          : key === options.yesterday
            ? options.yesterdayLabel
            : options.dayLabel(item.updatedAt);
      group = { key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Uses validated claims only; final and live answers share citation numbering. */
export function streamedClaimText(claims: readonly ChatStreamClaim[]): string {
  return claims
    .map(
      (claim) =>
        `${claim.kind === "suggestion" ? SUGGESTION_PREFIX : ""}${claim.text}`,
    )
    .join("\n\n");
}

export function blocksFromStreamedClaims(
  claims: readonly ChatStreamClaim[],
  sources: readonly ChatSource[],
): AnswerBlock[] {
  return answerBlocks(streamedClaimText(claims), claims, sources);
}

export function clarificationAnswer(
  card: ChatClarification,
  values: Record<string, string>,
): string {
  const rows = card.fields.flatMap((field) => {
    const value = values[field.id]?.trim();
    if (!value) return [];
    const label =
      field.options?.find((option) => option.value === value)?.label ?? value;
    return [`${field.label}: ${label}${field.unit ? ` ${field.unit}` : ""}`];
  });
  return [card.context ?? card.title, ...rows].join("\n");
}
