/*
 * "sinapseDispatch" part of the en-US catalogue: the "Dispatch this run"
 * panel of the Sinapse card (Entregas V3 8.7). Same keys as pt-BR; loaded
 * with the panel chunk only, on tap.
 */
const enUSSinapseDispatch = {
  delivery: {
    sinapseDispatch: {
      title: "Dispatch this run with {{courier}}",
      doneTitle: "Run dispatched with {{courier}}",
      stop: "{{index}}. {{code}} · {{customer}}",
      stopFallback: "order outside the snapshot",
      load: "{{load}} of {{limit}} items (approx.) · {{stops}} of {{maxStops}} stops",
      note: "All or nothing: if anything changed since the suggestion, no stop leaves and the suggestion is recomputed.",
      fund: "Change float (optional)",
      fundPlaceholder: "R$ 0.00",
      fundInvalid: "Type an amount in reais, like 50 or 50.00.",
      cancel: "Not now",
      confirm: "Dispatch",
      sending: "Dispatching…",
      retry: "Try again",
      close: "Close",
      refresh: "See the new suggestion",
      done: "It left in the approved order. Each leg says where its route came from.",
      error: "Could not dispatch right now. Nothing left; try again.",
      refusedTitle: "Nothing was dispatched:",
      leg: {
        street: "street route",
        straight: "straight line (estimate)",
      },
      conflict: {
        STOP_TAKEN: "{{code}} is no longer free for this run",
        STOP_VERSION_CHANGED: "{{code}} changed after the suggestion",
        STOP_CANCELLED: "{{code}} was cancelled",
        ORDER_NOT_READY: "{{code}} is not ready to leave yet",
        SCHEDULED_NOT_DUE: "{{code}} is scheduled and cannot leave yet",
        PARTNER_LOGISTICS: "{{code}} is delivered by the partner",
        PARTNER_DRIVER_LIVE: "{{code}} already has a partner driver",
        CAPACITY: "load above the limit: {{load}} of {{limit}} items (approx.)",
        MAX_STOPS: "too many stops: {{stops}} of {{maxStops}}",
        COURIER_NOT_PRESENT: "the courier is not back from the previous run",
        COURIER_INACTIVE: "the courier is inactive or off duty",
        COMPOSITION_CHANGED_one:
          "the courier got another assigned stop: {{codes}}",
        COMPOSITION_CHANGED_other:
          "the courier got other assigned stops: {{codes}}",
        OTHER: "something in this run changed since the suggestion",
      },
      refusal: {
        SINAPSE_PLAN_EXPIRED: "The plan expired before the tap.",
        SINAPSE_MODE_NOT_ASSIST: "Sinapse left assisted mode at this branch.",
        SINAPSE_PLAN_MISMATCH: "The suggestion changed before the tap.",
        SINAPSE_NOT_APPLICABLE: "This suggestion is not a ready departure.",
        SINAPSE_ALREADY_APPLIED: "This suggestion already became a run.",
        SINAPSE_DECISION_NOT_SHOWN:
          "This suggestion was not shown in assisted mode.",
      },
    },
  },
};

export default enUSSinapseDispatch;
