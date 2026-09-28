/*
 * Parte "sinapse" do catalogo en-US: o texto do cartao "A Sinapse sugere" da
 * doca (Entregas V3 8.2). Ver o cabecalho de `pt-BR.sinapse.ts`.
 */
const enUSSinapse = {
  delivery: {
    sinapse: {
      aria: "Sinapse departure suggestion",
      eyebrow: "Sinapse suggests",
      departNow_one: "Leave now with {{courier}} · {{count}} order",
      departNow_other: "Leave now with {{courier}} · {{count}} orders",
      departAt_one: "Leave at {{time}} with {{courier}} · {{count}} order",
      departAt_other: "Leave at {{time}} with {{courier}} · {{count}} orders",
      departWhenReady_one:
        "Leave with {{courier}} once ready · {{count}} order",
      departWhenReady_other:
        "Leave with {{courier}} once ready · {{count}} orders",
      noCourier: "No courier available",
      courierFallback: "courier",
      stopFallback: "order outside the snapshot",
      customerFallback: "customer not given",
      waitingTitle: "waiting for:",
      waitingItem: "{{code}} · ready ~{{time}}",
      waitingItemNoTime: "{{code}} · no readiness forecast",
      waitingItemExpired: "{{code}} · forecast overdue, still being prepared",
      capacityLine:
        "{{load}} of {{limit}} items (approx.) · {{stops}} of {{maxStops}} stops",
      matrix: {
        provider: "matrix: routing provider",
        estimate: "matrix: estimated",
        mixed: "matrix: mixed",
      },
      withoutReadyAt_one: "{{count}} stop without readiness",
      withoutReadyAt_other: "{{count}} stops without readiness",
      withoutPromise_one: "{{count}} stop without a promise",
      withoutPromise_other: "{{count}} stops without a promise",
      missingArcs_one: "{{count}} leg without a measure",
      missingArcs_other: "{{count}} legs without a measure",
      noPlanData: "no plan from the server",
      planStatus: {
        FEASIBLE: "feasible plan",
        PARTIAL: "partial plan",
        INFEASIBLE: "infeasible plan",
      },
      missing: "No data: {{list}}",
      viewPlan: "View plan",
      planStop: "{{index}}. {{code}} · {{customer}}",
      planArrive: "arrival ~{{time}}",
      planArriveUnknown: "arrival not forecast",
      planLate: "expected delay {{minutes}} min",
      planLateUnknown: "delay not forecast",
      planOnTime: "no expected delay",
      // 8.5: the level is arrival RISK, not forecast confidence.
      quality: {
        low: "low",
        attention: "attention",
        high: "high",
        unknown: "no data",
      },
      qualityLabel: "arrival risk: {{quality}}",
      qualityLimit:
        "store limit: {{limit}} min after ready · would arrive ~{{minutes}} min after",
      qualityLimitNoTime:
        "store limit: {{limit}} min after ready · arrival not forecast",
      dispatchRun: "Dispatch this run",
      viewInQueue: "See in the queue",
      dispatchLoadError: "Could not open the confirmation. Try again.",
      notNow: "Not now",
      reasonTitle: "Why not now?",
      reason: {
        KITCHEN_LATE: "kitchen running late",
        COURIER_BUSY: "courier busy",
        CUSTOMER_TIME: "customer asked for a time",
        OTHER: "other",
      },
      closeReasons: "Close without a reason",
      expired: "plan expired, refreshing",
      loadError: "Could not load the departure suggestion.",
      retry: "try again",
      actionError: "Could not record the decision.",
      // R2-B6: reasons as codes, translated here; times in the branch time
      // zone, ids replaced by the order code and the courier name.
      reasonCode: {
        WAIT_READY: "waiting for {{code}} (ready ~{{time}})",
        WAIT_COURIER: "{{courier}} free at {{time}}",
        COURIER_RETURN_OVERDUE:
          "{{courier}} was due back at {{time}}, still out",
        COURIER_AVAILABILITY_UNKNOWN: "{{courier}} has no time to be free",
        READY_UNKNOWN: "{{code}} has no readiness forecast",
        ARC_ESTIMATED_one: "{{count}} leg estimated",
        ARC_ESTIMATED_other: "{{count}} legs estimated",
        ARC_MISSING:
          "no travel time {{from}} → {{code}}: times from there on are not estimates",
        store: "store",
        PREFIX_LOCKED_one: "{{count}} completed stop kept",
        PREFIX_LOCKED_other: "{{count}} completed stops kept",
        TIME_BUDGET: "calculation stopped at the time limit",
        NO_COURIER: "no courier available",
        DEPART_NOW_one: "{{count}} order ready and {{courier}} at the store",
        DEPART_NOW_other: "{{count}} orders ready and {{courier}} at the store",
        STOP_UNPLACED: {
          CAPACITY: "{{code}} left out: over the load",
          MAX_STOPS: "{{code}} left out: stop limit per run",
          CAPACITY_ITEMS:
            "{{code}} left out: {{units}} items (approx.), and the largest courier carries {{limit}}",
          MAX_STOPS_LIMIT:
            "{{code}} left out: no run has more than {{maxStops}} stops",
          NOT_READY: "{{code}} left out: not ready in time",
          MISSING_ARC: "{{code}} left out: no travel time",
          QUALITY_LIMIT: "{{code}} left out: would arrive past the store limit",
          QUALITY_LIMIT_MINUTES:
            "{{code}} left out: would arrive past the store limit ({{limitMinutes}} min after ready)",
          LOAD_INCOMPATIBLE:
            "{{code}} left out: load incompatible with another stop of the run",
        },
        QUALITY_LIMIT_WARN:
          "{{code}} would arrive ~{{minutes}} min after ready; the store set up to {{limitMinutes}} min",
        LOAD_INCOMPATIBLE_WARN:
          "{{code}} and {{other}} in the same run: incompatible load ({{tags}})",
        QUEUE_OUTSIDE_RUN: "{{courier}} has {{code}} assigned outside this run",
      },
      matrixProfile: "car profile; for motorcycles it is an estimate",
      matrixPending: "router fetching travel times",
      missingMatrix: {
        unavailable: "router down: straight-line estimated times",
        quota_exhausted: "router quota used up: straight-line estimated times",
        circuit_open:
          "router paused after failures: straight-line estimated times",
      },
      missingQualityTarget:
        "quality rule whose category or product was removed (ignored)",
      missingStops: {
        truncated_one: "{{count}} stop over the calculation cap",
        truncated_other: "{{count}} stops over the calculation cap",
        scheduled_one: "{{count}} scheduled before prep",
        scheduled_other: "{{count}} scheduled before prep",
        partnerLogistics_one: "{{count}} with the partner's courier",
        partnerLogistics_other: "{{count}} with the partner's courier",
      },
    },
  },
} as const;

export default enUSSinapse;
export type EnUSSinapseResource = typeof enUSSinapse;
