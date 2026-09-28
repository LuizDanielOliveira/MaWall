/*
 * Parte "sinapseConfig" do catalogo en-US: o painel "Sinapse Chegada" das
 * Configuracoes (Entregas V3 8.3). Ver o cabecalho de `pt-BR.sinapseConfig.ts`.
 */
const enUSSinapseConfig = {
  settings: {
    sinapseArrival: {
      title: "Sinapse Arrival",
      intro:
        "Sinapse works out when each run should leave and with whom. It never dispatches on its own: in assisted mode it suggests in the Routes center and the operator decides.",
      loading: "Reading the Sinapse settings…",
      loadFailed: "Could not read the Sinapse settings.",
      retry: "Try again",
      modeTitle: "Mode",
      branchMode: "Mode for this branch",
      modes: {
        OFF: "Off",
        OBSERVE: "Observe",
        ASSIST: "Assist",
      },
      modeHelp: {
        OFF: "calculates and records nothing",
        OBSERVE: "calculates and records, without showing a suggestion",
        ASSIST:
          "shows the departure suggestion in the Routes center and the hint in the kitchen",
      },
      effective: {
        assist:
          "Now: assisting. The departure suggestion shows in the Routes center.",
        envOff:
          "Now: turned off by the server. Nothing is calculated for this branch.",
        envObserve:
          "Now: observing. The server limits Sinapse to observing; the suggestion does not show.",
        tenant:
          "Now: observing. The company has not enabled departure suggestions yet (Settings › Users › Account features).",
        branchOff: "Now: turned off for this branch.",
        branchObserve: "Now: observing. This branch asked to observe only.",
      },
      layers: {
        env: "Server: {{mode}}",
        tenantOn: "Company: suggestions enabled",
        tenantOff: "Company: suggestions not enabled",
        branch: "Branch: {{mode}}",
      },
      ceiling: {
        env: "The server does not allow assisting now.",
        tenant: "The company has to enable departure suggestions first.",
      },
      reason: "Why change the mode?",
      reasonRequired: "Write the reason (at least 3 letters).",
      rulesTitle: "Waiting rules",
      rulesIntro:
        "These numbers go into the plan calculation. The default shows next to each one.",
      rules: {
        waitAtStoreForReadyMaxSec: "Longest wait at the store for an order",
        serviceSec: "Time stopped at the customer's address",
        pickupSlackSec: "Slack for the kitchen before departure",
        stationParallelism: "Tickets at the same time per station",
        prepFallbackMinutes: "Preparation with no rule or history, per item",
        estimateSpeedKmh: "Straight-line estimate speed",
        defaultCapacityUnits: "Default load per run",
        defaultMaxStops: "Default stops per run",
        returnToStore: "Count the courier's return to the store",
      },
      units: {
        min: "minutes",
        count: "tickets",
        kmh: "km/h (before the detour factor)",
        items: "items (approx.)",
        stops: "stops",
      },
      default: "default {{value}}",
      range: "Use a value between {{min}} and {{max}}.",
      save: "Save",
      saving: "Saving…",
      saved: "Settings saved.",
      nothingToSave: "Nothing changed.",
      stale:
        "Someone else saved the settings while you were editing. The values were reloaded.",
      aboveCeiling:
        "This mode is above what the server or the company allow now.",
      saveFailed: "Could not save the settings.",
      sourceDefault: "This branch uses the default values.",
      sourceBranch: "Branch settings, revision {{revision}}.",
      capacity: {
        title: "Capacity per courier",
        unit: "Load is counted in items (approx.): the sum of the order item quantities, not the volume or weight of the bag.",
        defaults:
          "Default for this branch: {{units}} items (approx.) and {{stops}} stops per run. Couriers without their own number inherit the default.",
        readOnly:
          "Only people who manage couriers can change each one's capacity.",
        loadFailed: "Could not read the couriers.",
        empty: "No active couriers in this branch.",
        courier: "Courier",
        vehicle: "Vehicle",
        items: "Items (approx.)",
        stops: "Stops",
        actions: "Save",
        itemsOf: "Items (approx.) for {{name}}",
        stopsOf: "Stops for {{name}}",
        inherit: "inherits ({{value}})",
        save: "Save",
        saved: "Saved.",
        saveFailed: "Could not save.",
        range:
          "Items from 1 to 50 and stops from 1 to 10; empty inherits the default.",
      },
    },
  },
} as const;

export default enUSSinapseConfig;
export type EnUSSinapseConfigResource = typeof enUSSinapseConfig;
