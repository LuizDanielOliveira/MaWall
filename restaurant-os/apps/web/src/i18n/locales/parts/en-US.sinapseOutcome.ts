/*
 * Parte "sinapseOutcome" do catalogo en-US: a secao Resultados do painel
 * "Sinapse Chegada" (Entregas V3 8.8). Ver o cabecalho de
 * `pt-BR.sinapseOutcome.ts`.
 */
const enUSSinapseOutcome = {
  settings: {
    sinapseOutcome: {
      window: "Period",
      windows: {
        "1": "Last day",
        "7": "Last 7 days",
        "30": "Last 30 days",
      },
      loading: "Reading the results…",
      loadFailed: "Could not read the results.",
      retry: "Try again",
      empty: "No suggestion evaluated in this period.",
      decisions_one:
        "{{count}} suggestion evaluated ({{final}} closed, {{open}} open)",
      decisions_other:
        "{{count}} suggestions evaluated ({{final}} closed, {{open}} open)",
      followedTitle: "What was done with the suggestion",
      followed: {
        APPLIED: "Applied with the button",
        MANUAL_SAME: "Dispatched by hand, same as suggested",
        MANUAL_DIFFERENT: "Dispatched by hand, differently",
        NOT_DISPATCHED: "Nothing left",
        UNKNOWN: "Left without a run record",
      },
      errorsTitle: "Prediction error (median · p90)",
      errorsNote:
        "Positive means late: it happened after the prediction. Each line counts only cases with both times.",
      ready: "Readiness — {{basis}}",
      basis: {
        observed: "already recorded as ready",
        forecast: "forecast",
        unknown: "no time",
      },
      arrive: "Arrival — {{source}} matrix",
      sources: {
        provider: "router",
        estimate: "estimated",
        mixed: "mixed",
        unknown: "unrecorded",
      },
      depart: "Leaving the store",
      band: "{{p50}} min · {{p90}} min ({{n}} cases)",
      noSample: "no case with both times",
      p80Title: "High band of the prep forecast (P80)",
      p80: "{{covered}} of {{total}} were ready within the band",
      p80None:
        "no forecast with a band and a recorded ready time in the period",
      stopsTitle: "Stops",
      stops: {
        total: "Suggested stops: {{count}}",
        delivered: "With the time reported at the door: {{count}}",
        unknown:
          "Delivered without a door time (settled without a report): {{count}}",
        cancelled: "Cancelled: {{count}}",
        notDispatched: "Did not leave: {{count}}",
      },
      truncated:
        "The period has more suggestions than the summary reads; the most recent ones are in.",
      disclaimer:
        "This compares prediction and fact. It does not measure savings or say what caused what.",
    },
  },
} as const;

export default enUSSinapseOutcome;
export type EnUSSinapseOutcomeResource = typeof enUSSinapseOutcome;
