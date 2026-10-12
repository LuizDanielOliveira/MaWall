import type { ChartData } from './chart-read-model';
import {
  buildChatCharts,
  CHAT_CHART_MAX_POINTS,
  parseStoredCharts,
  type StoredChart,
} from './chat-charts';

const monthly: ChartData = {
  ref: 'chart:faturamento:mes:2026-06-01:2026-10-11',
  titulo: 'Faturamento por mês',
  unidade: 'currency_minor',
  moeda: 'BRL',
  serie: [
    { rotulo: 'jun/26', valor: 0 },
    { rotulo: 'jul/26', valor: 0 },
    { rotulo: 'ago/26', valor: 9_800_000 },
    { rotulo: 'set/26', valor: 0 },
    { rotulo: 'out/26', valor: 482_350 },
  ],
  observacao: 'outubro ainda em andamento',
  periodo: { de: '2026-06-01', ate: '2026-10-11' },
  resumo: { total: 10_282_350 },
};

const byChannel: ChartData = {
  ref: 'chart:contas:canal:2026-09-12:2026-10-11',
  titulo: 'Contas fechadas por canal',
  unidade: 'count',
  serie: [
    { rotulo: 'Salão', valor: 20 },
    { rotulo: 'Delivery', valor: 15 },
  ],
  periodo: { de: '2026-09-12', ate: '2026-10-11' },
  resumo: { total: 35 },
};

const stored = new Map<string, StoredChart>([
  [monthly.ref, { data: monthly, grouping: 'mes' }],
  [byChannel.ref, { data: byChannel, grouping: 'canal' }],
]);

describe('graficos da resposta da Sinapse', () => {
  it('monta o grafico do dado guardado, no contrato da tela', () => {
    const [chart] = buildChatCharts(
      [{ ref: monthly.ref, kind: null, title: null }],
      stored,
    );
    expect(chart).toEqual({
      id: expect.any(String) as unknown,
      kind: 'line',
      title: 'Faturamento por mês',
      unit: 'currency_minor',
      currency: 'BRL',
      points: [
        { label: 'jun/26', value: 0 },
        { label: 'jul/26', value: 0 },
        { label: 'ago/26', value: 9_800_000 },
        { label: 'set/26', value: 0 },
        { label: 'out/26', value: 482_350 },
      ],
      ref: monthly.ref,
      note: 'outubro ainda em andamento',
      period: { from: '2026-06-01', to: '2026-10-11' },
    });
  });

  it('ref que nao veio de get_chart_data desta pergunta cai', () => {
    expect(
      buildChatCharts(
        [
          {
            ref: 'chart:faturamento:mes:2020-01-01:2026-10-11',
            kind: 'bar',
            title: null,
          },
          {
            ref: 'finance:branch-1:2026-10-11:2026-10-11',
            kind: 'line',
            title: null,
          },
        ],
        stored,
      ),
    ).toEqual([]);
  });

  it('categoria vira barra; o tipo pedido pelo modelo vale; no maximo 2 e sem repetir', () => {
    const charts = buildChatCharts(
      [
        { ref: byChannel.ref, kind: null, title: null },
        { ref: byChannel.ref, kind: 'line', title: null },
        { ref: monthly.ref, kind: 'bar', title: null },
        { ref: monthly.ref, kind: 'line', title: null },
      ],
      stored,
    );
    expect(charts.map((chart) => [chart.ref, chart.kind])).toEqual([
      [byChannel.ref, 'bar'],
      [monthly.ref, 'bar'],
    ]);
    expect(new Set(charts.map((chart) => chart.id)).size).toBe(2);
  });

  it('titulo do modelo so vale sem numero e sem ref', () => {
    const title = (requested: string) =>
      buildChatCharts(
        [{ ref: monthly.ref, kind: null, title: requested }],
        stored,
      )[0].title;
    expect(title('Seu faturamento desde o começo')).toBe(
      'Seu faturamento desde o começo',
    );
    // Numero no titulo seria fato sem lastro: fica o titulo do dado.
    expect(title('Faturamento subiu 300%')).toBe('Faturamento por mês');
    expect(title('Faturamento (finance:branch-1)')).toBe('Faturamento por mês');
  });

  it('serie longa mostra os pontos mais recentes e diz quantos ficaram de fora', () => {
    const daily: ChartData = {
      ...monthly,
      ref: 'chart:faturamento:dia:2025-10-11:2026-10-11',
      serie: Array.from({ length: 366 }, (_, index) => ({
        rotulo: `d${index}`,
        valor: index,
      })),
      observacao: undefined,
    };
    const [chart] = buildChatCharts(
      [{ ref: daily.ref, kind: null, title: null }],
      new Map([[daily.ref, { data: daily, grouping: 'dia' }]]),
    );
    expect(chart.points).toHaveLength(CHAT_CHART_MAX_POINTS);
    expect(chart.points.at(-1)).toEqual({ label: 'd365', value: 365 });
    expect(chart.note).toBe('mostrando os últimos 60 de 366 pontos');
  });

  it('historico: le o que foi gravado e descarta o que nao tem a forma', () => {
    const [chart] = buildChatCharts(
      [{ ref: monthly.ref, kind: null, title: null }],
      stored,
    );
    expect(parseStoredCharts([chart, { id: 'x', kind: 'pie' }, null])).toEqual([
      chart,
    ]);
    expect(parseStoredCharts(undefined)).toEqual([]);
  });
});
