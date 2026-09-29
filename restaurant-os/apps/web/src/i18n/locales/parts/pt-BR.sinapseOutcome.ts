/*
 * Parte "sinapseOutcome" do catalogo pt-BR: a secao Resultados do painel
 * "Sinapse Chegada" (Entregas V3 8.8). So `SinapseOutcomeSection` (e a parte
 * pura dela) le estes ramos, e a secao chega por `import()` no toque em "Ver
 * os resultados", junto com esta parte.
 *
 * Nenhuma frase afirma economia nem causa: sao erros de previsao, a faixa
 * contada como "N de M" e o que foi seguido. A entrega vale pela hora do
 * relato na porta; a baixa sem relato e dita como hora desconhecida.
 */
const ptBRSinapseOutcome = {
  settings: {
    sinapseOutcome: {
      window: "Período",
      windows: {
        "1": "Último dia",
        "7": "Últimos 7 dias",
        "30": "Últimos 30 dias",
      },
      loading: "Lendo os resultados…",
      loadFailed: "Não foi possível ler os resultados.",
      retry: "Tentar de novo",
      empty: "Nenhuma sugestão avaliada neste período.",
      decisions_one:
        "{{count}} sugestão avaliada ({{final}} fechada, {{open}} em aberto)",
      decisions_other:
        "{{count}} sugestões avaliadas ({{final}} fechadas, {{open}} em aberto)",
      followedTitle: "O que foi feito com a sugestão",
      followed: {
        APPLIED: "Aplicada pelo botão",
        MANUAL_SAME: "Despachada à mão, igual à sugestão",
        MANUAL_DIFFERENT: "Despachada à mão, diferente",
        NOT_DISPATCHED: "Nada saiu",
        UNKNOWN: "Saída sem registro de corrida",
      },
      errorsTitle: "Erro da previsão (mediana · p90)",
      errorsNote:
        "Positivo é atraso: aconteceu depois do previsto. Cada linha conta só os casos com as duas horas.",
      ready: "Prontidão — {{basis}}",
      basis: {
        observed: "pronto já registrado",
        forecast: "previsão",
        unknown: "sem hora",
      },
      arrive: "Chegada — matriz {{source}}",
      sources: {
        provider: "do roteirizador",
        estimate: "estimada",
        mixed: "mista",
        unknown: "sem registro",
      },
      depart: "Saída da loja",
      band: "{{p50}} min · {{p90}} min ({{n}} casos)",
      noSample: "sem caso com as duas horas",
      p80Title: "Faixa alta da previsão de preparo (P80)",
      p80: "{{covered}} de {{total}} ficaram prontos dentro da faixa",
      p80None: "sem previsão com faixa e pronto registrado no período",
      stopsTitle: "Paradas",
      stops: {
        total: "Paradas sugeridas: {{count}}",
        delivered: "Com a hora relatada na porta: {{count}}",
        unknown: "Entregues sem hora da porta (baixa sem relato): {{count}}",
        cancelled: "Canceladas: {{count}}",
        notDispatched: "Não saíram: {{count}}",
      },
      truncated:
        "O período tem mais sugestões do que o resumo lê; as mais recentes entraram.",
      disclaimer:
        "Isto compara previsão e fato. Não mede economia nem diz o que causou o quê.",
    },
  },
} as const;

export default ptBRSinapseOutcome;
export type PtBRSinapseOutcomeResource = typeof ptBRSinapseOutcome;
