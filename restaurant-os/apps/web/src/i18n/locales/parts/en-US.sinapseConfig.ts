/*
 * Parte "sinapseConfig" do catalogo en-US: o painel "Sinapse Chegada" das
 * Configuracoes (Entregas V3 8.3). Ver o cabecalho de `pt-BR.sinapseConfig.ts`.
 */
const enUSSinapseConfig = {
  settings: {
    sinapseArrival: {
      workspace: {
        navigation: "What would you like to adjust in ALI?",
        effective: "in effect now",
        humanDecision: "Your team decides and dispatches every trip",
        layersTitle: "What defines the mode in effect",
        environment: "Server",
        account: "Company",
        branch: "Saved branch",
        assistAllowed: "Suggestions allowed",
        observeOnly: "Suggestions not allowed",
        limiting: "Limits now",
        requested: "Branch choice:",
        draft: "Draft",
        unsaved: "General settings have unsaved changes",
        savedState: "No general changes pending",
        discard: "Discard general changes",
        inheritedValue: "Branch default: {{value}} · leave empty to inherit",
        vehicles: {
          BIKE: "Bicycle",
          BICYCLE: "Bicycle",
          MOTORCYCLE: "Motorcycle",
          MOTO: "Motorcycle",
          CAR: "Car",
          WALK: "On foot",
          OTHER: "Other",
        },
        example: "Example",
        draftExample: "Example · draft",
        journeyTitle: "How the parameters enter a trip",
        preparation: "1. Preparation",
        pickup: "2. Pickup",
        stop: "3. Stop",
        return: "4. Return",
        fallback: "per item without history",
        pickupMargin: "margin after preparation",
        eachStop: "service per destination",
        included: "Included",
        excluded: "Not counted",
        availability: "for the next trip",
        exampleHint:
          "Illustrative sequence using the parameters below. This is neither a delivery nor an arrival prediction; preparation, waiting and travel depend on your operation.",
        qualitySave:
          "Policies are saved with the button above. Packaging and rules below have their own save buttons.",
        tasks: {
          mode: "ALI mode",
          timing: "Timing and capacity",
          router: "Routing",
          quality: "Quality",
          couriers: "Couriers",
          outcomes: "Results",
        },
        taskHints: {
          mode: "Choose how ALI participates. Your choice takes effect after saving, within the server and company limits.",
          timing:
            "Adjust your kitchen routine and trip limits. The example follows your changes before you save.",
          router:
            "Choose how to estimate routes and check actual service availability. The daily limit controls queries to the provider.",
          quality:
            "Choose how to respond to quality limits, then associate packaging and rules with your menu.",
          couriers:
            "Customize only couriers who need different limits. Empty fields inherit saved branch values; each row is saved separately.",
          outcomes:
            "Compare predictions with delivery records. Open results when you want to review them; this area does not change configuration.",
        },
      },
      ui: {
        eyebrow: "Delivery planning",
        current: "Running now",
        availability: "Why is this mode available?",
        configuration: "Mode and rules for this branch",
        readOnly:
          "You can review these settings. Saving requires permission to manage delivery configuration.",
        modeIntro:
          "Choose whether ALI stays off, observes silently or shows suggestions. Your team still dispatches trips.",
        reasonHint:
          "Record a reason for anyone reviewing the change later. At least 3 characters.",
        timingTitle: "Kitchen and pickup waiting",
        timingIntro:
          "Use times that reflect the store routine. They help estimate when an order can leave.",
        limitsTitle: "Trip time and capacity",
        limitsIntro:
          "Set service time at each stop and default limits. Individual couriers can have their own capacity below.",
        returnHint:
          "Includes the return journey when calculating availability for the next trip.",
        budgetHint:
          "Elements are origin-destination pairs queried, not currency or delivery counts. Mapbox needs a positive limit and may incur provider charges.",
        saveScope: "Save mode, timing, limits and routing",
        independentTitle: "Records and monitoring",
        independentHint:
          "Packaging and capacities are saved in their own forms. Results are read-only.",
      },
      fieldHints: {
        waitAtStoreForReadyMaxSec:
          "How long a courier may wait at the store for an order that is not ready yet.",
        pickupSlackSec:
          "Margin between estimated preparation and planned pickup.",
        stationParallelism:
          "How many tickets a station can prepare at the same time.",
        prepFallbackMinutes:
          "Time per item when no preparation rule or history is available.",
        serviceSec:
          "Time at the destination: park, hand over the order and finish the stop.",
        estimateSpeedKmh:
          "Base estimate without routing; the calculation also adjusts for road sinuosity.",
        defaultCapacityUnits:
          "Approximate sum of item quantities. Does not measure bag weight or volume.",
        defaultMaxStops: "Maximum destinations grouped into a default trip.",
      },
      help: {
        mode: {
          what: "Defines how ALI participates in planning.",
          where: "For this branch, in Routes Center and kitchen hints.",
          how: "Observe calculates without showing suggestions. Assist presents suggestions when the company and server allow it. Off stops calculation.",
          impact:
            "ALI never dispatches automatically. A mode change requires a reason; server limits still apply.",
        },
        timing: {
          what: "Adjusts readiness estimates and waiting before pickup.",
          where: "In the departure plan for this branch’s orders.",
          how: "Enter maximum waiting, pickup margin, parallel tickets and fallback preparation based on the actual operation.",
          impact:
            "Higher times can delay departures; lower times can suggest pickup before preparation. These are forecast parameters, not a time guarantee.",
        },
        limits: {
          what: "Defines service time and default trip size.",
          where: "In grouping suggestions and courier availability.",
          how: "Load counts items, stops count destinations. Speed is used for estimates. Include return if availability must account for the trip back.",
          impact:
            "A courier’s own capacity overrides the default. Changes affect future plans, never dispatch trips or change pay.",
        },
        policies: {
          what: "Chooses how to handle a stop beyond the store’s time limit or incompatible loads.",
          where: "In trip suggestions, using the packaging and rules below.",
          how: "Warn only keeps the plan. Remove stop excludes it; separate loads uses different trips.",
          impact:
            "These rules can reduce grouping. The alert uses time and store rules; the team must check the food's condition.",
        },
        router: {
          what: "Replaces estimated distance with Mapbox road travel times.",
          where: "On outbound and return legs of this branch’s suggestions.",
          how: "Choose Mapbox and set a daily element limit. The server must also enable the service.",
          impact:
            "Queries may incur charges and use a car profile; motorcycle times remain estimates. Without quota or during failures, ALI falls back to estimates.",
        },
        quality: {
          what: "Registers time limits after readiness and load compatibility.",
          where: "When assessing stops in a trip.",
          how: "Create packaging and link a rule to a category or product. Product rules override category rules; the smaller rule or packaging time limit applies.",
          impact:
            "Each record has its own Save. The policies above decide whether ALI warns, removes a stop or separates loads; this is not a food-safety guarantee.",
        },
        capacity: {
          what: "Sets an individual capacity when it differs from the branch default.",
          where: "In trips suggested for that courier.",
          how: "Enter approximate items and stops. Leave blank to inherit defaults, then save the row. Vehicle is information only.",
          impact:
            "Requires permission to manage couriers. Does not change vehicle or pay; lower limits can reduce grouping.",
        },
        outcomes: {
          what: "Compares predicted times with recorded operational events.",
          where: "In aggregate analysis of this branch’s deliveries.",
          how: "Open results and choose an available period. Review data volume, readiness, departure and arrival before adjusting times.",
          impact:
            "This read-only report does not prove savings or causality. Sparse or incomplete records limit the comparison.",
        },
      },
      title: "ALI Arrival",
      intro:
        "ALI works out when each run should leave and with whom. It never dispatches on its own: in assisted mode it suggests in the Routes center and the operator decides.",
      loading: "Reading the ALI settings…",
      loadFailed: "Could not read the ALI settings.",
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
          "Now: observing. The server limits ALI to observing; the suggestion does not show.",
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
          "The minutes-after-ready limit and incompatible loads come from the list below. They are store rules: ALI does not measure the food.",
        qualityLimitPolicy: "When a stop would pass the limit",
        loadCompatibilityPolicy: "When two stops have incompatible loads",
        WARN: "only warn in the suggestion (the plan does not change)",
        ENFORCE: "leave the stop out of the plan",
        SEPARATE: "split them into different runs",
      },
      outcomes: {
        title: "Results",
        intro:
          "What ALI predicted against what happened on the street: readiness, departure, arrival and whether the suggestion was followed.",
        show: "See the results",
        loadError: "Could not open the results. Try again.",
      },
      router: {
        title: "Router",
        intro:
          "With the router on, ALI uses the outbound and return time of each leg (one-way streets count), measured with the car profile; for motorcycles it is an estimate. Each lookup spends elements of the daily budget; without a budget nothing is called.",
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
          PARTIAL:
            "On: fetching travel times; the matrix is estimated for now.",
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
          'No rules: the arrival risk stays "no data" for every stop.',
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
