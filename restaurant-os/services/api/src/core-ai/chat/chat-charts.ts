import { randomUUID } from 'node:crypto';
import { redactAiText } from '../common/ai-privacy';
import type { ChartData, ChartGrouping, ChartUnit } from './chart-read-model';

/**
 * O GRAFICO QUE A TELA DESENHA, MONTADO PELO SERVIDOR.
 *
 * O modelo so escolhe QUAL serie mostrar (a ref de um `get_chart_data` desta
 * pergunta), o tipo e, se quiser, um titulo sem numeros. Os pontos saem do
 * dado da ferramenta, nunca do texto do modelo: ref desconhecida cai, e nao ha
 * como o modelo mudar um valor.
 *
 * Contrato com a tela (resposta e historico): campo opcional `charts`.
 */
export type ChatChart = Readonly<{
  id: string;
  kind: 'bar' | 'line';
  title: string;
  unit: ChartUnit;
  currency?: string | null;
  points: ReadonlyArray<Readonly<{ label: string; value: number }>>;
  ref: string;
  note?: string | null;
  period?: Readonly<{ from: string; to: string }> | null;
}>;

/** O que o modelo pede na resposta estruturada (ver `chat-claims.ts`). */
export type ChatChartRequest = Readonly<{
  ref: string;
  kind: 'bar' | 'line' | null;
  title: string | null;
}>;

/** O dado de um `get_chart_data` desta pergunta, guardado pela ref. */
export type StoredChart = Readonly<{
  data: ChartData;
  grouping: ChartGrouping;
}>;

export const CHAT_CHART_LIMIT = 2;
export const CHAT_CHART_MAX_POINTS = 60;
const TITLE_CHARS = 80;

const TIME_GROUPINGS: ReadonlySet<ChartGrouping> = new Set([
  'mes',
  'semana',
  'dia',
  'hora',
]);

/** Tempo vira linha; comparacao entre categorias vira barra. */
export function defaultChartKind(grouping: ChartGrouping): 'bar' | 'line' {
  return TIME_GROUPINGS.has(grouping) ? 'line' : 'bar';
}

export function buildChatCharts(
  requests: readonly ChatChartRequest[],
  stored: ReadonlyMap<string, StoredChart>,
): ChatChart[] {
  const charts: ChatChart[] = [];
  const seen = new Set<string>();
  for (const request of requests) {
    if (charts.length >= CHAT_CHART_LIMIT) break;
    const chart = stored.get(request.ref);
    if (!chart || seen.has(request.ref)) continue;
    seen.add(request.ref);
    const { data } = chart;
    const all = data.serie.map((point) => ({
      label: point.rotulo,
      value: point.valor,
    }));
    // Serie longa demais para a conversa: os pontos mais recentes, e a nota
    // diz quantos ficaram de fora.
    const points =
      all.length > CHAT_CHART_MAX_POINTS
        ? all.slice(-CHAT_CHART_MAX_POINTS)
        : all;
    const notes = [
      ...(data.observacao ? [data.observacao] : []),
      ...(all.length > points.length
        ? [`mostrando os últimos ${points.length} de ${all.length} pontos`]
        : []),
    ];
    charts.push({
      id: randomUUID(),
      kind: request.kind ?? defaultChartKind(chart.grouping),
      title: chartTitle(request.title, data.titulo),
      unit: data.unidade,
      currency: data.moeda ?? null,
      points,
      ref: data.ref,
      note: notes.length > 0 ? notes.join('; ') : null,
      period: { from: data.periodo.de, to: data.periodo.ate },
    });
  }
  return charts;
}

/**
 * O titulo do modelo vale so se for texto curto SEM numero (numero no titulo
 * seria um fato sem lastro) e sem ref; senao fica o titulo do dado.
 */
function chartTitle(requested: string | null, fallback: string): string {
  const title = requested?.replace(/\s+/g, ' ').trim() ?? '';
  if (
    !title ||
    title.length > TITLE_CHARS ||
    /\d/.test(title) ||
    /\b[a-z-]+:[A-Za-z0-9]/.test(title)
  ) {
    return fallback;
  }
  return redactAiText(title);
}

/** Leitura defensiva do que foi gravado na mensagem (historico). */
export function parseStoredCharts(value: unknown): ChatChart[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isChatChart).slice(0, CHAT_CHART_LIMIT);
}

function isChatChart(value: unknown): value is ChatChart {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const chart = value as Record<string, unknown>;
  return (
    typeof chart.id === 'string' &&
    (chart.kind === 'bar' || chart.kind === 'line') &&
    typeof chart.title === 'string' &&
    (chart.unit === 'currency_minor' ||
      chart.unit === 'count' ||
      chart.unit === 'percent') &&
    typeof chart.ref === 'string' &&
    Array.isArray(chart.points) &&
    chart.points.length <= CHAT_CHART_MAX_POINTS &&
    chart.points.every(
      (point) =>
        Boolean(point) &&
        typeof point === 'object' &&
        typeof (point as Record<string, unknown>).label === 'string' &&
        typeof (point as Record<string, unknown>).value === 'number' &&
        Number.isFinite((point as Record<string, unknown>).value),
    )
  );
}
