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
      policies: {
        title: "Arrival quality",
        intro:
          "The minutes-after-ready limit and incompatible loads come from the list below. They are store rules: Sinapse does not measure the food.",
        qualityLimitPolicy: "When a stop would pass the limit",
        loadCompatibilityPolicy: "When two stops have incompatible loads",
        WARN: "only warn in the suggestion (the plan does not change)",
        ENFORCE: "leave the stop out of the plan",
        SEPARATE: "split them into different runs",
      },
      outcomes: {
        title: "Results",
        intro:
          "What Sinapse predicted against what happened on the street: readiness, departure, arrival and whether the suggestion was followed.",
        show: "See the results",
        loadError: "Could not open the results. Try again.",
      },
      router: {
        title: "Router",
        intro:
          "With the router on, Sinapse uses the outbound and return time of each leg (one-way streets count), measured with the car profile; for motorcycles it is an estimate. Each lookup spends elements of the daily budget; without a budget nothing is called.",
        provider: "Travel-time matrix",
        providers: {
          OFF: "straight-line estimate (no cost)",
          MAPBOX: "Mapbox router (car profile, billed per element)",
        },
        budget: "Daily budget (elements)",
        budgetRequired: "Turning the router on needs a budget above zero.",
        budgetRange: "Use a whole number from 0 to 100000.",
        usage: "Used today: {{used}} of {{budget}} elements.",
        status: {
          unknown: "No router information on this server.",
          disabledBranch: "Off for this branch: the matrix is estimated.",
          disabledEnv:
            "The server does not allow the router yet (per-minute ceiling zero): the matrix is estimated.",
          disabledToken:
            "The server has no router credential: the matrix is estimated.",
          OK: "On: travel times come from the router.",
          PARTIAL: "On: fetching travel times; the matrix is estimated for now.",
          UNAVAILABLE: "Router down: the matrix is estimated.",
          QUOTA_EXHAUSTED:
            "Daily budget used up: the matrix is estimated until the quota reopens.",
          CIRCUIT_OPEN:
            "Router paused after failures: the matrix is estimated for now.",
        },
      },
      quality: {
        title: "Packaging and rules",
        intro:
          "A rule applies to a category or a product; the product rule wins over the category one. The effective limit is the smaller of the rule's and the packaging's.",
        loading: "Reading the quality rules…",
        loadFailed: "Could not read the quality rules.",
        packagingTitle: "Packaging",
        packagingEmpty: "No packaging yet.",
        rulesTitle: "Rules by category or product",
        rulesEmpty:
          "No rules: the arrival risk stays \"no data\" for every stop.",
        name: "Name",
        limit: "Limit (min after ready)",
        limitNone: "no limit",
        limitValue: "{{value}} min",
        tags: "Load tags",
        tagsHelp: "comma separated, e.g. hot, fried",
        incompatibleTags: "Does not travel with",
        active: "Active",
        inactive: "inactive",
        target: "Target",
        targetType: {
          CATEGORY: "Category",
          PRODUCT: "Product",
        },
        targetPick: "Pick the target",
        targetMissing: "target removed (rule ignored)",
        targetsTruncated:
          "The target list was cut at 2000 items; use the menu search to find the id.",
        packaging: "Packaging",
        packagingNone: "none",
        edit: "Edit",
        cancel: "Cancel",
        save: "Save",
        saving: "Saving…",
        saved: "Saved.",
        newPackaging: "New packaging",
        newRule: "New rule",
        create: "Create",
        stale:
          "Someone else changed this entry while you were editing. The list was reloaded.",
        saveFailed: "Could not save.",
        problems: {
          name: "Name from 1 to 60 characters.",
          limit: "Limit from 1 to 240 minutes, or empty for no limit.",
          tags: "Tags with letters, digits and _, up to 8.",
          incompatibleTags: "Tags with letters, digits and _, up to 8.",
          conflict: "A packaging is not incompatible with its own tag.",
          target: "Pick the category or product.",
          empty: "The rule needs a limit, a packaging or a tag.",
        },
        errors: {
          SINAPSE_PACKAGING_NAME_TAKEN: "A packaging with this name exists.",
          SINAPSE_QUALITY_RULE_EXISTS:
            "A rule for this target already exists. Edit it instead.",
          SINAPSE_QUALITY_TARGET_NOT_FOUND:
            "The target no longer exists in this branch.",
          SINAPSE_PACKAGING_INACTIVE:
            "This packaging is inactive. Reactivate it first.",
          SINAPSE_PACKAGING_NOT_FOUND: "Packaging not found in this branch.",
        },
      },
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
