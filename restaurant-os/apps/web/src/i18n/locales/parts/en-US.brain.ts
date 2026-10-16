import type { BrainResource } from "./pt-BR.brain";

/** English (US) — mesma arvore de chaves de pt-BR.brain. */
const enUSBrain: BrainResource = {
  brain: {
    handoff: {
      title: "Shift handoff", subtitle: "Pending work and notes for the next operator",
      boundary: "Receiving this summary records acknowledgement. It does not close a bill, charge, delivery, production task or alert. Consult the source before taking action.",
      retention: "Internal notes: up to 6, with 500 characters each. Avoid personal data and secrets. Retained for 30 days.",
      permission: "The current access could not confirm this reading. Pending work is unknown, not zero.",
      offline: "Offline. The reading below may be old. Reconnect and refresh before recording, receiving or opening an action.",
      unavailable: "The reading or record could not be confirmed. Check again; a missing response does not mean the operation failed.",
      unknown: "Pending work is unknown. This source was not confirmed.", limited: "Partial reading: pending work exceeds the query limit. Open the source for the full queue.",
      refresh: "Check pending work", newReceipt: "Prepare a new handoff", loading: "Checking the operation…",
      basis: "Read at {{at}}, fresh until {{until}}.", version: "Reading version", stale: "The reading is old or incomplete. Refresh before recording or receiving.",
      changed: "The queue or access changed. Prepare a new handoff using a current reading; this receipt remains a record.",
      destinationDenied: "Your current access does not allow this source.",
      status: { pending: "Awaiting receipt", received: "Receipt acknowledged", expired: "Receipt deadline ended" },
      author: "Recorded by operator {{who}} at {{at}}.", receiver: "Received by operator {{who}} at {{at}}.",
      receiptExpiry: "Latest receipt deadline: {{at}}; a fresh reading is still required. Retained until {{retention}}.",
      domains: { money: "Money", delivery: "Delivery", production: "Production" },
      roles: { cashier: "Cashier", dispatcher: "Dispatcher" },
      responsible: { role: "Responsible role: {{who}}", station: "Responsible station: {{who}}", user: "Responsible operator: {{who}}", courier: "Responsible courier: {{who}}" },
      source: "Reference", openSource: "Refresh and open source", consultedSources: "Sources consulted", emptyAtReading: "No pending work in this confirmed reading.",
      notes: "Notes selected for the handoff", noNotes: "No notes were included.", noteHint: "Choose what to pass on. Notes are operator declarations and do not replace source state.",
      noteNumber: "Note {{count}}", include: "Include in this handoff", domain: "Area", sourceOptional: "Link to pending work (optional)", noSource: "General area note", noteText: "Note (up to 500 characters)", remove: "Remove note", addNote: "Add note", save: "Record handoff", receive: "Acknowledge receipt of summary",
      history: "Recent handoffs for this branch", noHistory: "No recent handoffs were found in this query.",
    },
    dishComparison: {
      basis: "Same snapshot at {{at}}. Selection available until {{until}}.",
      partial: "The contribution shown subtracts ingredient costs from the price only. It is not net profit: taxes, fees, labor and other costs may be excluded.",
      price: "Price", cost: "Ingredient cost", contribution: "Contribution after ingredients", cmv: "Food cost", portions: "Recipe portions", unknown: "Not provided", missing: "Missing data", sources: "Sources for this option",
      prepare: "Prepare this option", preparing: "Recalculating draft…", prepared: "Draft prepared",
      next: "The recalculated draft is below. Review its recipe and confirm separately to create the dish.",
      expired: "This comparison has expired. Request a new comparison before choosing.",
      changed: "The snapshot or your access changed. Request a new comparison before choosing.",
      offline: "Offline. Reconnect before preparing the draft.",
      permission: "Your access allows viewing this comparison but not preparing a dish with its ingredient recipe.",
      failed: "Could not confirm preparation. Try again; the same attempt will be resumed.",
      invalidResponse: "Preparation did not return a valid draft. Check this conversation's drafts before requesting another comparison.",
    },
    memoryValidity: {
      declared: "A declared note to guide the conversation; it does not replace current operational data.",
      duration: "Review this note in", days: "{{count}} days", until: "Review by {{date}}",
      status: { active: "Active as a declared reference", expired: "Expired — delete and recreate if still valid", source_changed: "Source changed — review before recreating", source_missing: "Source unavailable — excluded from AI context", source_revoked: "Source access revoked — excluded from AI context", unknown: "Validity not provided by the server" },
    },
    feedback: {
      title: "What could improve?",
      privacy: "Optional. Do not include personal data or secrets. Your reason helps review the response; it does not start automatic training.",
      reason: "Reason", optional: "Choose a reason (optional)",
      note: "Comment (optional)", count: "{{count}} of {{max}} characters",
      skip: "Continue without details", save: "Save details", saved: "Details saved",
      reasons: { INCORRECT: "Incorrect information", INCOMPLETE: "Missing information", IRRELEVANT: "Did not answer the question", SLOW: "Slow response", UNCLEAR: "Hard to understand", OTHER: "Other reason" },
    },
    voice: {
      title: "Dictate a question", close: "Close dictation", unsupported: "Dictation is unavailable in this browser. You can type your question as usual.",
      notice: "Your browser may send audio to its recognition service. This panel does not store audio. Review the transcript before using the draft; nothing is sent to the conversation automatically.",
      consent: "I understand and want to enable the microphone for this dictation.",
      start: "Start speaking", stop: "Stop and review", cancel: "Discard dictation", insert: "Use in draft",
      transcript: "Transcript to review", hint: "Speak one sentence at a time. Check names, amounts and quantities before sending.",
      idle: "Microphone off.", starting: "Waiting for the microphone…", listening: "Listening. Use Stop and review when finished.", stopping: "Finishing the transcript…", ready: "Microphone off. Review the text.",
      permission: "The microphone or recognition was blocked. Check your browser permission or type your question.",
      noSpeech: "Speech could not be recognized. Try again or type your question.",
      unavailable: "Recognition is unavailable. Try again or type your question.",
      timeout: "Dictation did not finish in time. Capture was interrupted; try a shorter sentence or type.",
      cancelled: "Dictation discarded. Your conversation draft was preserved.",
    },
    attachments: {
      extracted: "Document extraction",
      close: "Close attachment",
      loadError: "The extraction could not be opened.",
      loading: "Opening attachment…",
      verify: "Values were read automatically; check against the original document.",
      unreadable: "This attachment could not be read.",
      description: "Item",
      quantity: "Quantity",
      unitPrice: "Unit price",
      total: "Total",
      page: "Page",

      add: "Attach photo or PDF",
      label: "Question attachments",
      preview: "Attachment {{count}} preview",
      item: "Attachment {{count}}",
      remove: "Remove attachment {{count}}",
      processing: "Preparing image…",
      tooMany: "Send up to 3 attachments per question.",
      invalidType: "Use JPEG, PNG, WebP or PDF.",
      tooLarge:
        "Each file must be between 1 byte and 10 MB. PDFs may contain up to 30 pages.",
      invalidImage: "This image could not be prepared. Try another one.",
      notice:
        "Files are sent to Anthropic for reading. Avoid unnecessary personal data. We keep only the redacted extraction; check the extracted values.",
    },
    common: {
      openTableInSalon: "Open this table in the floor view",
    },
    agents: {
      tagline: "the intelligence running through the system",
      act: {
        observes: "observes",
        contextualizes: "contextualizes",
        anticipates: "anticipates",
        proposes: "proposes",
        questions: "questions",
        protects: "protects",
        decides: "decides",
      },
      state: {
        alert: "acting",
        working: "active",
        idle: "standing by",
      },
    },
    center: {
      enteringBrain: "Entering the universe…",
      autopilotError: "Could not change the autopilot.",
      applyError: "Could not apply — the floor changed.",
    },
    data: {
      agoTime: "{{time}} ago",
      ordersSubLabel: "{{sent}} sent, {{preparing}} in prep",
      noActiveOrders: "no active orders",
      awaitingPickup: "awaiting pickup",
      noneReadyNow: "none ready right now",
    },
    dashboard: {
      risk: {
        normal: "Normal",
        attention: "Attention",
        overload: "Overload",
        critical: "Critical",
      },
      learningKind: {
        load: "Operational load",
        deadlineBreach: "Missed deadlines",
        ranking: "Prep queue",
        table: "Floor tables",
        salon: "Floor (patterns/forecast)",
        other: "Other",
      },
      creditKind: {
        table: "Tables",
        stock: "Inventory",
        menu: "Menu",
        forecast: "Forecast",
        pattern: "Floor pattern",
        load: "Load",
        deadline: "Deadlines",
        rank: "Prep queue",
        salon: "Floor",
        customer: "Customers",
      },
      creditBucket: {
        morning: "morning",
        lunch: "lunch",
        afternoon: "afternoon",
        dinner: "dinner",
        night: "night",
      },
      daypart: {
        morning: "Morning",
        lunch: "Lunch",
        afternoon: "Afternoon",
        dinner: "Dinner",
        night: "Night",
      },
      autonomyStep: {
        observe: "Observes",
        suggest: "Suggests",
        assist: "1 click",
        confirm: "Confirms",
        auto: "On its own",
      },
      toolbar: {
        branchFallback: "Branch",
        council: "Council",
        menu: "Menu",
        stock: "Inventory",
        daily: "Daily recap",
        benchmark: "Benchmark",
        memory: "Memory",
        memoryRecalls: " · recalling",
        metacognition: "Self-awareness",
        discoveries: "Discoveries",
        initiative: "Initiative",
        askBrain: "Ask the brain",
        enterBrain: "Enter the Brain",
      },
      header: {
        kicker: "{{name}} · OPERATIONAL AI",
        subtitle:
          "The living intelligence of Restaurant OS — ten agents reading the operation in real time, traceable to the truth of the floor.",
        state: "Status",
        pulseUnit: "events / 10min",
        acceptance: "AI acceptance",
        resolvedReal: "resolved in the real world",
      },
      impact: {
        title: "{{name}}'s impact · last {{days}} days",
        subtitle:
          "Value that materialized in the real world (not an activity estimate).",
        timeProtected: "operational time protected",
        turnProtected: "table turnover protected",
        realized: "{{resolved}}/{{observed}} materialized",
        footBase:
          "Basis: observed outcome of the recommendations + the house's real average ticket",
        footTail:
          "Revenue = 25% of the ticket per freed table turn (conservative).",
      },
      llmBanner: {
        title: "{{name}} in local mode.",
        before: "Without the AI provider key (",
        after:
          "), the AI answers by rules — without full reasoning. Set the key in your deploy (Railway) to turn on real intelligence.",
      },
      vitals: {
        title: "Vital signs",
        live: "live · floor events",
        polling: "refreshing on an interval",
        kitchenLoad: "Kitchen load",
        activeDishes_one: "{{count}} active dish",
        activeDishes_other: "{{count}} active dishes",
        occupancy: "Floor occupancy",
        seats: "{{guests}} of {{total}} seats",
        paymentQueue: "Payment queue",
        paymentTables_one: "{{count}} table",
        paymentTables_other: "{{count}} tables",
        orderPace: "Order pace",
        lastHour: "last hour",
      },
      labor: {
        title: "Suggested staffing",
        now: "now: {{tables}} tables · {{waiters}} floor + {{kitchen}} kitchen",
        tables_one: "{{count}} table",
        tables_other: "{{count}} tables",
        staff: "{{waiters}} floor + {{kitchen}} kitchen",
        reinforce_one: "reinforce +{{count}}",
        reinforce_other: "reinforce +{{count}}",
        peak: "Window peak: {{waiters}} on the floor and {{kitchen}} in the kitchen at +{{min}}min.",
        empty:
          "No occupancy forecast yet — staffing shows up along with the house pattern.",
      },
      forecast: {
        title: "Floor forecast",
        fills: "fills up in ~{{min}}min",
        noPressure: "no crunch expected",
        collecting: "collecting patterns…",
        atMin: "+{{min}}min",
        free_one: "{{count}} free",
        free_other: "{{count}} free",
        reservations_one: "{{count}} reservation",
        reservations_other: "{{count}} reservations",
        foot: "Learned profile + confirmed reservations + current turnover · confidence {{pct}}% ({{active}} active now)",
        accuracy_one: "Measured aim: off by ±{{count}} table on average",
        accuracy_other: "Measured aim: off by ±{{count}} tables on average",
        accuracyDirection: " · gets the direction right {{pct}}%",
        accuracySamples: "({{count}} forecasts measured)",
        empty:
          "The forecast is born from the house's history — the pattern monitor is still collecting.",
      },
      learning: {
        title: "Learning memory",
        records: "{{value}} records",
        decisions: "decisions logged",
        verdicts: "human verdicts",
        outcomePrefix: "Real outcome:",
        outcomeSuffix: "of table recommendations resolved",
        outcomeIn: "in ~{{min}}min",
        outcomeObserved_one: "({{count}} observed · no human click)",
        outcomeObserved_other: "({{count}} observed · no human click)",
        houseNormal: "The house normal",
        houseSample: "({{sessions}} sessions · {{days}}d)",
        stay: "Stay",
        cleaning: "Cleaning",
        paymentWait: "Payment wait",
        prepBar: "Bar prep",
        prepKitchen: "Kitchen prep",
        ticketPrefix: "Ticket",
        kindRate_one: "{{pct}}% · {{count}} verdict",
        kindRate_other: "{{pct}}% · {{count}} verdicts",
        empty:
          'The AI has not received enough verdicts in this window yet — every "Resolve" or "Ignore" becomes memory and recalibrates the next briefings.',
        adjustments: "Adjustments applied in the last briefing:",
      },
      credit: {
        title: "What works, by context",
        note: "· measured credit (feedback + outcome)",
        rate: "{{pct}}% · {{successes}}✓/{{failures}}✗",
      },
      observed: {
        title: "Observed association",
        note: "· accepted vs. not accepted; does not prove causality",
        empty:
          'The AI already measures the outcome, but there are not enough accepts/rejections yet to compare the groups. Every "Apply" or piece of feedback sharpens the reading, which is still subject to selection bias and other confounders.',
      },
      autonomy: {
        title: "Autonomy ladder",
        note: "· the AI earns (and loses) the right to act on merit",
        rungAria: "Rung {{level}}",
        merit: "merit {{pct}}%",
        readyMore: " — ready for more, unlock it in autopilot",
        recentMoves: "Recent moves:",
      },
      assistant: {
        title: "Assistant",
        subtitle: "analyzing in real time",
        sourceLlm: "MODEL",
        sourceRules: "RULES",
      },
      actions: {
        label: "Ready actions · 1 click · audited",
        apply: "Apply",
        dismissTitle: "Dismiss (the AI learns)",
      },
      autopilot: {
        title: "Autopilot",
        killSwitch: "emergency stop engaged",
        hint: "The AI acts on its own only where you allow it — and each type unlocks after you apply it by hand a few times.",
        unlockedAuto: "Unlocked · {{count}} auto-applications",
        unlockedManual: "Unlocked · {{count}} manual applications",
        locked: "Locked: {{done}}/{{min}} manual applications",
      },
      recos: {
        label: "Prioritized recommendations",
        immediate: "Immediate action",
        feedbackDone: "Feedback recorded — the AI learned from you",
        resolve: "Resolve",
        ignore: "Ignore",
        emptyTitle: "Operation under control",
        emptyRefused: "The AI declined to make claims: not enough evidence.",
        emptyOk: "Nothing critical right now.",
        refused_one:
          "{{count}} claim refused by the guard — evidence missing or nonexistent.",
        refused_other:
          "{{count}} claims refused by the guard — evidence missing or nonexistent.",
      },
      council: {
        modalTitle: "{{name}} Council",
        deliberating: "Deliberating…",
        deliberateAgain: "Deliberate again",
        conclusion: "Council conclusion",
      },
      modals: {
        menuTitle: "Menu engineering",
        menuSubtitle: "Margin × popularity — real sales data",
        stockTitle: "Demand & inventory",
        stockSubtitle: "Stockout risk from the consumption curve — real data",
        benchmarkTitle: "Network benchmark",
        benchmarkSubtitle: "{{count}} branches in the group",
        memoryTitle: "Episodic memory",
        memorySubtitle:
          "The cases {{name}} lived through — and what it recalls right now",
        metacognitionTitle: "What the AI knows (and doesn't)",
        metacognitionSubtitle: "{{name}}'s honest self-assessment",
        discoveriesTitle: "What the AI discovered",
        discoveriesSubtitle: "Observational patterns detected in the history",
        initiativeTitle: "{{name}}'s initiative",
        initiativeSubtitle:
          "When the AI reaches out to you — and how you control it",
      },
    },
    chat: {
      historyIntro:
        "Pick up an idea, a decision or a draft right where you left off.",
      clarify: {
        tooLong:
          "Your answers contain {{count}} characters. Shorten them to {{limit}} before continuing.",
        kicker: "Let's prepare it together",
        description:
          "Choose and fill in the missing details in one place. I will handle the next step.",
        progress: "{{completed}} of {{total}} ready",
        optional: "optional",
        other: "Another answer",
        otherHint: "Tell me in your own words",
        otherPlaceholder: "Write your answer…",
        required: "Choose an option or write an answer.",
        invalidNumber:
          "Enter a valid number. You can use a comma for decimals.",
        note: "Your choices prepare the next step. Changes still require your confirmation.",
        submit: "Continue with these answers",
        sent: "Answers sent. ALI is preparing the next step.",
        sentShort: "Sent",
      },
      stream: {
        speaking: "Building the answer",
        readingWeb: "Reading the page",
        calculating: "Checking the calculations",
        readingAttachment: "Reading the attachment",
      },
      sourceKind: {
        memory: "Memory",
        calc: "Calculation",
        doc: "Attachment",
      },
      memory: {
        menu: "Conversation options",
        title: "ALI memory",
        conversation: "What ALI remembers from this conversation",
        proposal: "Remember this?",
        saveNote:
          "This is used in future conversations only after you save it.",
        permission: "People who manage settings can save and delete memories.",
        saved: "Saved",
        save: "Save memory",
        error: "Could not load or change memory. Please try again.",
        description:
          "Preferences, rules and goals you chose to keep for future conversations.",
        summaryDescription:
          "A summary of the conversation context. Current figures are still checked against restaurant data.",
        empty: "No saved memories yet. Ask ALI to remember a preference.",
        noSummary:
          "This conversation still fits in the full history. ALI uses the original messages without needing a summary.",
        deleteConfirm: "Delete this memory?",
        delete: "Delete",
        cancel: "Cancel",
        deleteNote: "Delete memory: {{text}}",
        kind: {
          META: "Goal",
          REGRA: "Rule",
          PREFERENCIA: "Preference",
          FATO: "Fact",
        },
        scope: {
          BRANCH: "This branch",
          TENANT: "All branches",
        },
        summary: {
          decisoes: "Decisions",
          metas: "Goals",
          perguntasAbertas: "Open questions",
          preferencias: "Preferences",
          numerosCitados: "Mentioned figures",
        },
      },
      toolAgent: {
        sentinela: "Sentinel",
        oraculo: "Oracle",
        cronista: "Chronicler",
        auditor: "Auditor",
        estrategista: "Strategist",
      },
      suggestions: {
        overallToday: "How is my restaurant doing today?",
        moneyWeek:
          "How much did I make in the last 7 days, compared with the week before?",
        busiestTimes: "What are my strongest days and hours?",
        dayClose: "How is today likely to close?",
        menuProfit: "What should I change on the menu to earn more?",
        howCloseCash: "How do I close the cash register?",
      },
      action: {
        confirm: "Confirm",
        confirming: "Confirming…",
        cancel: "Cancel",
        hint: "Nothing changes until you confirm.",
        open: "Open",
        confirmError: "I couldn't confirm the action.",
        cancelError: "I couldn't cancel the action.",
        status: {
          PROPOSED: "Waiting for your confirmation",
          EXECUTING: "Confirming",
          EXECUTED: "Done",
          CANCELLED: "Cancelled",
          FAILED: "Not completed",
          EXPIRED: "Expired — ask again",
          PREVIEW: "Preview",
        },
      },
      preview: {
        note: "Preview: nothing was created. You add the dish in the Menu with these details.",
        open: "Open the Menu",
      },
      answerError: "I couldn't answer right now.",
      interrupted: "Response stopped.",
      historyLoadError: "The conversation could not be loaded. Try again.",
      copyError: "Copy failed. Select the response text to copy it manually.",
      feedbackError: "Your feedback could not be saved. Try again.",
      backToPanel: "Panel",
      title: "Ask {{name}}",
      subtitle: "grounded in the floor's living truth · read-only",
      newChatTitle: "Start a new conversation",
      newChat: "New",
      historyTitle: "See previous conversations",
      history: "History",
      agentsTitle: "The agents backing every answer",
      emptyTitle: "{{name}} knows the entire operation.",
      emptyBody:
        "Ask about the floor, the forecast, the house pattern, or what to do right now. Six agents read the living truth and every answer cites the evidence behind it.",
      consulted: "consulted",
      thinking: "{{name}} is thinking…",
      liveThinking: "ALI is consulting the authorized sources.",
      liveReady: "ALI's response is available.",
      sourceLlm: "Language model · over real evidence",
      sourceDeterministic: "Deterministic mode",
      copyResponse: "Copy response",
      copied: "Copied",
      copy: "Copy",
      feedbackUsefulAria: "Useful response",
      useful: "Useful",
      feedbackNotUsefulAria: "Not useful response",
      notUseful: "Not useful",
      retry: "Try again",
      questionLabel: "Question for {{name}}",
      stopAria: "Stop response",
      sendAria: "Send question",
      placeholder: "Ask {{name}}…",
      historyAria: "Conversation history",
      previousChats: "Previous conversations",
      close: "Close",
      historyEmpty:
        "No conversations yet. Ask a question and it will show up here.",
      sharedSuffix: " · shared",
      localModeSuffix: " · local mode",
      todayAt: "today {{time}}",
      historySearch: "Search conversations",
      historyNoMatch: "No conversation matches “{{query}}”.",
      historyToday: "Today",
      historyYesterday: "Yesterday",
      historyOpenNow: "Open now",
      historyShared: "Shared",
      historyCount_one: "{{count}} conversation",
      historyCount_other: "{{count}} conversations",
    },
    /*
     * THE NEW SINAPSE (11/10/2026): home, live steps, sources, action card
     * and the switch to Shift command.
     */
    sinapse: {
      view: {
        aria: "Choose between ALI and the shift",
        sinapse: "ALI",
        turno: "Shift",
      },
      greeting: {
        morning: "Good morning",
        afternoon: "Good afternoon",
        evening: "Good evening",
      },
      homeQuestion: {
        prep: "What are we getting ready for today?",
        live: "What are we solving in today's shift?",
        close: "How are we closing the day?",
      },
      pulse: {
        reading: "Reading the restaurant…",
        unavailable: "No reading from the restaurant right now",
        revenue: "this shift",
        salon: "Floor",
        kitchen: "Kitchen",
        waiting_one: "{{count}} decision waiting for you",
        waiting_other: "{{count}} decisions waiting for you",
      },
      nudgesAria: "Suggestions to start",
      askKicker: "Ask",
      nudgeQuestion: "{{headline}}. What do you suggest?",
      trust:
        "Reads the whole restaurant and the web, shows where every number came from, and only changes something when you confirm.",
      trustNoWeb:
        "Reads the whole restaurant, shows where every number came from, and only changes something when you confirm.",
      placeholderHome: "Ask {{name}} anything…",
      placeholder: "Reply or ask something else…",
      hintLead: "Ask ALI to",
      hint: {
        compare: "compare this week's revenue with last week",
        profit: "show the most profitable dishes",
        web: "look up the wholesale price of shiitake",
        howTo: "explain how to close the register",
      },
      toggle: {
        web: "Search the web",
        webHint: "ALI searches the internet and links each source page.",
        deep: "Think deeper",
        deepHint: "More reasoning time for the hard question.",
      },
      status: {
        thinking: "is thinking…",
        thinkingDeep: "is thinking deeper…",
      },
      step: {
        think: "Understanding the request",
        thinkDeep: "Thinking it through",
        thinkMore: "Connecting what I found",
        review: "Double-checking the answer",
        write: "Writing the answer",
        tool: "Checking the data",
        situation: "Looking at the floor right now",
        forecast: "Reading the forecast",
        profile: "Comparing with your usual",
        performance: "Checking ALI's track record",
        pending: "Checking what is pending",
        help: "Checking the reviewed help",
        menu: "Checking the menu",
        sales: "Adding up sales",
        inventory: "Looking in inventory",
        patterns: "Recalling your patterns",
        impact: "Measuring what already worked",
        whatWorks: "Seeing what works here",
        delivery: "Looking at delivery",
        finance: "Opening finance",
        movement: "Reading the movement",
        guide: "Checking the system guide",
        account: "Reading your account",
        web: "Searching the web",
        settings: "Checking the settings",
        reservations: "Checking the reservations",
        chart: "Building the chart",
        planDish: "Drafting the dish preview",
        prepareDish: "Putting the dish together",
        prepareDishChange: "Preparing the dish change",
        prepareSettings: "Preparing the change",
      },
      stepState: {
        running: "in progress",
        done: "done",
        failed: "not completed",
      },
      stepsAria: "What ALI is doing",
      showDetails: "View details",
      hideDetails: "Hide details",
      thought_one: "thought for {{seconds}} s · {{count}} step",
      thought_other: "thought for {{seconds}} s · {{count}} steps",
      thoughtSteps_one: "{{count}} step",
      thoughtSteps_other: "{{count}} steps",
      webSourcesMeta_one: "{{count}} web source",
      webSourcesMeta_other: "{{count}} web sources",
      suggestion: "Suggestion",
      chart: {
        peak: "Peak: {{label}} · {{value}}",
        when: "Period",
        value: "Value",
        showData: "View values and source",
        hideData: "Hide values and source",
        period: "Queried period: {{from}} to {{to}}",
        source: "Reference for queried data: {{reference}}",
      },
      places: {
        title: "Places on the map",
        count_one: "{{count}} place found in the search",
        count_other: "{{count}} places found in the search",
        listAria: "Places in this answer",
        mapTitle: "Map of {{name}}",
        showOnMap: "Show {{name}} on the map",
        openMaps: "Open in Google Maps",
        source: "Source: {{site}}",
        profile: "Profile {{handle}}",
      },
      uncertainty: "Uncertainty",
      sourceN: "source {{n}}",
      sourcesAria: "Sources for this answer",
      sourcesCount_one: "{{count}} source consulted",
      sourcesCount_other: "{{count}} sources consulted",
      continue: "Keep going",
      continueAria: "Questions to keep going",
      action: {
        eyebrow: "Prepared action",
        pill: {
          waiting: "Waiting for you",
          running: "Running",
          done: "Done",
        },
        confirmCreate: "Confirm and create",
        adjust: "Adjust",
        adjustDraft: "Before I confirm, change: ",
        saving: "Saving",
        allOrNothing: "all or nothing",
        doneTitle: "Done.",
        price: "Price",
        cmv: "Food cost",
        cmvBand: {
          low: "below the usual range (25% to 35%)",
          common: "within the usual range (25% to 35%)",
          high: "above the usual range (25% to 35%)",
        },
        costMargin: "Cost {{cost}} · margin {{margin}}",
        portions_zero: "Current stock doesn't cover a single portion yet.",
        portions_one: "Current stock covers {{count}} portion.",
        portions_other: "Current stock covers {{count}} portions.",
        to: "to",
      },
    },
    benchmark: {
      empty:
        "There isn't enough operational profile across the branches yet — the network shows up here as soon as each branch builds history (the pattern monitor is collecting).",
      networkAvg: "Network average ({{withData}} of {{branches}} branches)",
      stayMin: "Stay {{min}}min",
      ticketValue: "Ticket {{value}}",
      acceptanceValue: "Acceptance {{pct}}",
      columns: {
        branch: "Branch",
        turnover: "Turnover",
        stay: "Stay",
        ticket: "Ticket",
        aiAcceptance: "AI acceptance",
        resolved: "Resolved",
      },
      rankOrdinal: "#{{rank}}",
    },
    daily: {
      writtenByAi: "Written by ALI",
      autoSummary: "Automatic recap",
      revenue: "Revenue",
      bills_one: "{{count}} bill",
      bills_other: "{{count}} bills",
      avgTicket: "ticket {{value}}",
      vsNormal: "{{pct}}% vs normal",
      turnover: "Turnover",
      tablesGuests: "tables · {{guests}} guests",
      avgStay: "{{min}}min average",
      kitchen: "Kitchen",
      items: "items",
      avgPrep: "prep {{min}}min",
      aiDecisions: "AI decisions",
      verdicts_one: "{{count}} verdict",
      verdicts_other: "{{count}} verdicts",
      acceptance: "{{pct}} acceptance",
      resolvedReal: "Resolved in the real world",
      noHumanClick: "no human click",
      aiCost: "AI cost for the day",
      calls_one: "{{count}} call",
      calls_other: "{{count}} calls",
      cacheRate: "{{pct}} from cache",
    },
    discoveries: {
      outcome: {
        ticket: "average ticket",
        stay: "stay time",
        occupancy: "occupancy",
      },
      recurring: "recurring",
      justDetected: "just detected",
      samples_one: "{{count}} sample",
      samples_other: "{{count}} samples",
      seenSince: "reviewed {{count}}× · since {{date}}",
      signalStrength: "signal strength {{score}}/100",
      emptyTitle: "ALI is still sleeping on the data",
      emptyBody:
        "As the history grows, it detects observational patterns and highlights the ones that reappear in new consolidations.",
      headCount: "{{total}} pattern(s) observed · {{recurring}} recurring",
      headBody:
        "ALI reviews the history and finds recurring associations. They inform suggestions, but are not treated as proof of cause.",
      foot: "Observational patterns derived from the operating profile — they may reflect confounders and disappear when the signal stops reappearing.",
    },
    initiative: {
      category: {
        surge: "About to fill up",
        memory: "Went wrong before",
        drift: "Off pattern",
        risk: "Overload right now",
      },
      calledYou: "ALI called you {{count}}×",
      onNothingUrgent: "Proactivity on — nothing urgent right now",
      off: "Proactivity off",
      explainer:
        "The AI only interrupts when it's worth it: a full-house forecast, a similar bad case from the past, off-pattern traffic, or overload. Always traceable.",
      noActiveNudges: "No active alerts. ALI is watching quietly.",
      doNotDisturb: "Do not disturb",
      nightQuiet: "Night quiet hours (12am–6am)",
      onlyCallIf: "Only call me if it's",
      priority: {
        relevant: "Relevant (40)",
        important: "Important (55)",
        urgent: "Urgent (70)",
        criticalOnly: "Critical only (85)",
      },
      maxPerHour: "At most per hour",
      categoriesLabel: "Categories that may call me",
      foot: "ALI learns from dismissals: if you dismiss the same category several times in a row, it lowers the threshold on its own.",
    },
    memory: {
      daypart: {
        lunch: "lunch",
        afternoon: "afternoon",
        dinner: "dinner",
        late: "late night",
      },
      weekday: {
        sun: "Sun",
        mon: "Mon",
        tue: "Tue",
        wed: "Wed",
        thu: "Thu",
        fri: "Fri",
        sat: "Sat",
      },
      resolvedIn: "resolved in {{min}}min",
      resolved: "resolved",
      didNotWork: "didn't work out",
      recalling: "ALI is recalling",
      emptyRecall:
        "Nothing like right now in memory — the current situation is new to ALI.",
      timelineHead: "Timeline · {{count}} episode(s) lived",
      recalledTimes: "recalled {{count}}×",
      emptyTimeline:
        "Episodic memory is just getting started — ALI stores every notable situation (a full house, a delay, an action that worked) to recall later.",
    },
    menu: {
      quadrant: {
        starLabel: "Stars",
        starHint: "sells a lot · high margin — protect",
        puzzleLabel: "Puzzles",
        puzzleHint: "high margin · sells little — promote",
        plowhorseLabel: "Plowhorses",
        plowhorseHint: "sells a lot · low margin — adjust price/cost",
        dogLabel: "Dogs",
        dogHint: "sells little · low margin — rethink",
      },
      soldSuffix: "sold",
      marginSuffix: "margin",
      noCost: "no cost",
      activeDishes: "active dishes",
      salesWindow: "sales · {{days}}d",
      withCost: "with cost (classified)",
      missingCost_one:
        "{{count}} dish without a registered cost — add the cost so it enters the matrix.",
      missingCost_other:
        "{{count}} dishes without a registered cost — add the cost so they enter the matrix.",
      moreDishes: "+{{count}} dishes",
      emptyQuadrant: "No dishes here.",
      footBefore: "Margin cutoff: average contribution of",
      footAfter:
        'per dish · popularity above {{pct}}% of sales counts as "high".',
    },
    metacognition: {
      trust: {
        trusted: "I trust it",
        tentative: "calibrating",
        blind: "don't trust it yet",
      },
      measuredConfidence: "measured confidence",
      wantsToLearn: "What ALI still wants to learn",
    },
    stock: {
      daysOfStock: "~{{days}} day(s) of stock",
      belowMinimum: "below minimum ({{current}}/{{minimum}} {{unit}})",
      rupture: "stockout",
      watch: "watch",
      ingredients: "ingredients",
      inRupture: "stocked out",
      onWatch: "on watch",
      summaryNote:
        "Consumption estimated from sales × recipes · {{days}}d window · target {{target}}d of coverage",
      noRecipes:
        "No ingredients with a registered recipe — add recipes (product → ingredients) so the AI can predict stockouts.",
      healthy:
        "Inventory healthy — no ingredient at stockout risk at the current pace.",
    },
  },
  brainImmersive: {
    regions: {
      salao: "Dining room",
      cozinha: "Kitchen",
      bar: "Bar",
      caixa: "Cashier",
      estoque: "Inventory",
      reservas: "Reservations",
      previsao: "Forecast",
      cardapio: "Menu",
    },
    hub: {
      order: "Order #{{id}}",
      register: "Register",
      reservation: "Reservation",
      occupied: "occupied",
      calling: "calling",
      bill: "bill",
      readyToServe: "ready to serve",
      preparing: "in preparation",
      orderSent: "order sent",
      received: "received",
      ready: "ready",
      partiallyReady: "partially ready",
      queued: "in queue",
      preparingFor: "in preparation · {{minutes}}min",
      awaitingFor: "waiting · {{minutes}}min",
      outOfStock: "out of stock",
      lowStock: "low · {{stock}}",
      seats_one: "{{count}} seat",
      seats_other: "{{count}} seats",
      windowOccupancy: "{{active}}/{{total}} tables",
      freeTables_one: "{{count}} free",
      freeTables_other: "{{count}} free",
      fillsIn: "Fills up in ~{{minutes}}min",
      tablesFreeBefore_one: "{{count}} table frees up before",
      tablesFreeBefore_other: "{{count}} tables free up before",
      confidencePct: "{{pct}}% confidence",
      marginPct: "{{pct}}% margin",
      rupture: "stockout · ~{{days}}d",
      belowMinimum: "below minimum",
      watch: "watch",
    },
    menuClass: {
      star: "star",
      plowhorse: "plowhorse",
      puzzle: "puzzle",
      dog: "dog",
      unknown: "no cost data",
    },
    creditKind: {
      table: "Tables",
      stock: "Inventory",
      menu: "Menu",
      forecast: "Forecast",
      pattern: "Dining room",
      load: "Load",
      deadline: "Deadlines",
      rank: "Queue",
      salon: "Dining room",
      customer: "Customers",
    },
    creditBucket: {
      manha: "morning",
      almoco: "lunch",
      tarde: "afternoon",
      jantar: "dinner",
      noite: "night",
    },
    orbs: {
      tables: "Tables",
      orders: "Orders",
      kitchen: "Kitchen",
      payment: "Pay",
      revenue: "Revenue",
      oneClickActions: "1-click actions",
      freeIn60: "Free +60min",
      aiDecisionsToday: "AI decisions today",
      dishesToReview: "Dishes to review",
      memory: "Memory",
    },
    thoughts: {
      actionReady: "Action ready (1 click): {{title}} — {{description}}",
      forecastFill_one:
        "Forecast: the dining room fills up in ~{{minutes}}min — {{count}} table should free up before.",
      forecastFill_other:
        "Forecast: the dining room fills up in ~{{minutes}}min — {{count}} tables should free up before.",
      occupancy:
        "Dining room at {{pct}}% occupancy — {{guests}} guests in the house right now.",
      noTables: "No open tables at the moment — operation at rest.",
      production: "Production: {{preparing}}, {{ready}}.",
      productionPreparing_one: "{{count}} item in preparation",
      productionPreparing_other: "{{count}} items in preparation",
      productionReady_one: "{{count}} ready for delivery",
      productionReady_other: "{{count}} ready for delivery",
      idleProduction: "Kitchen and bar have no queue right now.",
      stockRisk_one:
        "Inventory: {{count}} ingredient at stockout risk based on the consumption curve.",
      stockRisk_other:
        "Inventory: {{count}} ingredients at stockout risk based on the consumption curve.",
      menuSummary:
        "Menu: {{stars}}, {{plowhorses}}, {{dogs}} — margin × popularity.",
      menuStars_one: "{{count}} star",
      menuStars_other: "{{count}} stars",
      menuPlowhorses_one: "{{count}} plowhorse",
      menuPlowhorses_other: "{{count}} plowhorses",
      menuDogs_one: "{{count}} dog",
      menuDogs_other: "{{count}} dogs",
      dailySummary: "Daily summary — {{narrative}}",
      recall:
        "Memory: this recalls {{date}} ({{similarity}}% similar) — {{note}}.",
      selfAssessment: "Self-assessment: {{headline}}",
      sleepDiscovery: 'Discovered during "sleep": {{statement}}',
      initiative: "Initiative — ALI is calling: {{title}}. {{message}}",
    },
    memoryLabel: {
      title: "LIVING MEMORY",
      acceptance: "{{pct}}% acceptance",
      summary:
        "{{records}} records ({{decisions}} decisions · {{feedbacks}} verdicts)",
      resolvedReal: "{{pct}}% resolved in the real world · no human click",
      resolvedRealWithTime:
        "{{pct}}% resolved in the real world in ~{{minutes}}min · no human click",
      stayPattern: "house baseline: median stay of {{minutes}}min",
    },
    header: {
      title: "ALI · Organism",
      subtitle: "inside the system · the blood flowing",
      exit: "Back to dashboard",
    },
    console: {
      title: "ALI · live reasoning",
      tag: "10 agents · real time",
      flowAria: "Auditable intelligence flow",
      inputLabel: "Input",
      inputDetail: "real events",
      decisionLabel: "Decision",
      decisionDetail: "AI + rules",
      outputLabel: "Output",
      outputDetail: "audited action",
    },
    hint: {
      drag: "drag to orbit",
      scroll: "scroll to dive in · tap an island to focus",
    },
    intel: {
      aria: "ALI intelligence",
      title: "Living intelligence",
      impactWindow: "Impact · {{days}}d",
      impactSub: "{{time}} protected · {{rate}}% realized",
      whatWorks: "What works",
      autonomy: "Earned autonomy",
      routes: "Routes & Deliveries",
      enRoute: "en route",
      pendingDeliveries: "pending",
      routedKm: "km routed",
      confidence: "confidence",
      discoveries: "discoveries",
      initiatives: "initiatives",
      fillsIn: "fills up in",
    },
  },

  /* ======================================================================
   * SHIFT COMMAND (2026-08-16)
   *
   * Sibling namespace of `brain` in the SAME lazy file, because it is the
   * same screen behind the same boundary.
   *
   * The writing rule differs from the old panel. It used to speak to whoever
   * built the system ("Inferred", "Source: operational event bus", "Not
   * provided by the contract"). It now speaks to whoever is running a full
   * dining room: whole sentences, and no term that requires knowing the
   * architecture to understand.
   * ====================================================================== */
  shift: {
    /* The screen's name lives in `nav.ai.label`: two places become two names. */
    branchFallback: "Current location",
    openedAt: "opened at {{time}}",

    phase: {
      prep: "Prep",
      live: "Live service",
      close: "Closing",
    },

    freshness: {
      none: "No reading",
      now: "Updated just now",
      ago: "Updated {{ago}}",
    },

    ago: {
      minutes_one: "{{count}} minute ago",
      minutes_other: "{{count}} minutes ago",
      hours_one: "{{count}} hour ago",
      hours_other: "{{count}} hours ago",
      days_one: "{{count}} day ago",
      days_other: "{{count}} days ago",
    },

    menu: {
      label: "Panels",
      aria: "More shift panels",
      summary: "Shift summary",
      outlook: "Next few hours",
      learnings: "Learnings and playbooks",
      autonomy: "What ALI may do",
      audit: "History and audit",
      menuEngineering: "Menu engineering",
      benchmark: "Compare locations",
      diagnostics: "AI diagnostics",
    },

    ask: {
      label: "Ask ALI",
      placeholder: "Ask anything about the shift…",
      open: "Ask ALI",
      send: "Ask",
      preparing: "Getting the conversation ready…",
      prep1: "What still needs prepping?",
      prep2: "Is anything at risk of running out today?",
      prep3: "Is the staffing right?",
      live1: "Where is the biggest bottleneck?",
      live2: "Is any table at risk?",
      live3: "Is it worth pausing delivery?",
      close1: "What was out of the ordinary today?",
      close2: "Which decisions worked?",
      close3: "Put together the summary for the owner.",
    },

    state: {
      controlled: "Under control",
      attention: "Needs attention",
      critical: "Critical",
      unknown: "Data is stale",
      limited: "ALI in limited mode",
      unreadable: "No reading",
      reading: "Reading the restaurant",
      closed: "Shift closed",
      controlledSentence:
        "Business is running as expected. Nothing is waiting on your decision right now.",
      quietSentence:
        "The shift is open and still quiet. ALI starts comparing signals as soon as the first orders come in.",
      attentionSentence_one:
        "The operation is holding, with {{count}} item waiting on your decision.",
      attentionSentence_other:
        "The operation is holding, with {{count}} items waiting on your decision.",
      criticalSentence_one:
        "{{count}} situation needs a decision now. The rest of the operation is still being watched.",
      criticalSentence_other:
        "{{count}} situations need a decision now. The rest of the operation is still being watched.",
      staleSentence:
        "The last full reading was {{ago}}. Automatic recommendations are paused until syncing resumes.",
      limitedSentence:
        "Basic monitoring keeps working. Questions, advanced forecasts and new recommendations are paused for now.",
      closedSentence:
        "No shift is open. ALI is watching the system, but has no service to compare against.",
      prepSentence:
        "Before opening. ALI is checking stock, reservations and staffing for the coming shift.",
      readingSentence:
        "ALI is still reading the dining room, kitchen and till. The shift status appears as soon as the first reading completes.",
      unreachableSentence:
        "The restaurant could not be read right now. No number on this screen is a measurement until the reading is back — check the dining room and kitchen directly.",
      offlineSentence:
        "This device is offline. The reading resumes on its own once the network is back.",
      forbiddenSentence:
        "This account is not allowed to read the dining room or the kitchen, so the shift status cannot be stated.",
      openSummary: "See shift summary",
      openShift: "Open shift",
    },

    outlook: {
      title: "Next 90 minutes",
      open: "Open the full forecast",
      openShort: "See forecast",
      calm: "No occupancy pressure expected over the next hour and a half.",
      pressure:
        "Moderate peak expected in {{minutes}} minutes, still within capacity.",
      overCapacity:
        "Demand should reach the dining room's capacity in {{minutes}} minutes.",
      staffing:
        "At the peak (in {{minutes}} min) the plan suggests {{waiters}} on the floor and {{kitchen}} in the kitchen.",
      basis:
        "Based on {{sessions}} services from this location's last {{days}} days.",
      noBasis: "This location's historical profile is still being built.",
      empty:
        "There isn't enough history yet to forecast the next few hours for this location.",
      emptyTitle: "Forecast not available yet",
      emptyBody:
        "ALI does not estimate occupancy without enough history from this location.",
      tableCaption: "Expected demand by window",
      now: "now",
      capacityLine_one: "capacity · {{count}} table",
      capacityLine_other: "capacity · {{count}} tables",
      when: "In",
      demand: "Tables expected",
      capacity: "Capacity",
      free: "Free",
      departures: "Departures",
    },

    live: {
      title: "Live service",
      needsAction: "needs action",
    },

    domain: {
      unconfirmed: "Reading unconfirmed",
      noReading: "—",
      noData: "No reading available",
      minutes: "{{minutes}} min",
      genericBody:
        "The numbers above come from the live reading. To act on them, use that area's own screen.",
      salon: {
        label: "Dining room",
        detail: "{{guests}} people across {{seats}} seats",
        asUsual: "Average in observed shift hours",
        vsUsual_one:
          "{{delta}} table more than average in observed shift hours",
        vsUsual_other:
          "{{delta}} tables more than average in observed shift hours",
        belowUsual_one:
          "{{delta}} table fewer than average in observed shift hours",
        belowUsual_other:
          "{{delta}} tables fewer than average in observed shift hours",
      },
      kitchen: {
        label: "Kitchen and bar",
        detail_one:
          "In prep now · {{withTarget}} targeted, {{withoutTarget}} untargeted",
        detail_other:
          "In prep now · {{withTarget}} targeted, {{withoutTarget}} untargeted",
        idle: "Nothing on the pass",
        above: "{{delta}} min above target across {{count}} targeted tickets",
        within: "Mean within target · {{count}} targeted tickets",
        queue: "In the queue",
        making: "Being made",
        ready: "Ready",
        none: "Nothing here right now.",
      },
      orders: {
        active: "Active, including ready",
        label: "Orders",
        rate: "{{count}} in the last hour",
      },
      delivery: {
        label: "Delivery",
        detail_one: "{{count}} delivered today",
        detail_other: "{{count}} delivered today",
        late_one: "{{count}} delivery running late",
        late_other: "{{count}} deliveries running late",
        lateBody_one:
          "{{count}} delivery is past its deadline. The Routes & Deliveries panel shows where it is.",
        lateBody_other:
          "{{count}} deliveries are past their deadline. The Routes & Deliveries panel shows where each one is.",
        okBody: "No delivery is past its deadline right now.",
      },
      stock: {
        label: "Stock",
        detail: "of {{total}} tracked items",
        rupture: "{{count}} could run out today",
      },
      team: {
        basis:
          "Forecast {{at}} · 1 per {{waiters}}/{{kitchen}} tables · attendance unmeasured",
        label: "Suggested staff",
        detail: "Estimated: {{waiters}} floor, {{kitchen}} kitchen",
        peak: "The peak in {{minutes}} min calls for {{waiters}} on the floor",
        enough: "Estimated peak requirement",
        salon: "Floor",
        kitchen: "Kitchen",
      },
      cash: {
        label: "Register",
        detail_one: "{{count}} table waiting to pay",
        detail_other: "{{count}} tables waiting to pay",
        vsAverage: "{{delta}}% against the shift average",
      },
    },

    priority: {
      title: "Priority now",
      why: "How we got here",
      whyShort: "Why?",
      count_one: "{{count}} decision",
      count_other: "{{count}} decisions",
      blocked: "No permission",
      notNow: "Not now",
      openTable: "Open the table",
      clear: "Nothing waiting on you right now",
      clearBody:
        "ALI keeps watching the dining room, kitchen and register, and only interrupts when there is a verifiable reason.",
      criticalBriefing: "ALI found something that needs you to read it",
    },

    queue: {
      title: "Decision queue",
      empty:
        "No other decisions in the queue. Everything that needed a person has already come through.",
    },

    bucket: {
      now: "Important now",
      soon: "Next 30 minutes",
      watch: "Just keep an eye on",
    },

    results: {
      title: "Recent outcomes",
      empty:
        "No action has been applied in this period yet. When one is, its outcome shows up here.",
      genericAction: "Action recorded",
      resolved: "Approved by {{actor}} · things settled in {{minutes}} min.",
      pending: "Approved by {{actor}} · ALI is still watching the outcome.",
      openImpact: "See the measured impact",
    },

    /*
     * THE BUTTON LABEL DESCRIBES THE ACTION. "Accept recommendation" never
     * said what would change, where, for how long, or whether it could be
     * undone.
     */
    /*
     * "shift.action.*" MOVED TO THE CORE catalogue ("locales/en-US.ts").
     *
     * Each action label is used on TWO routes — shift command and the floor
     * map action card — and this part only travels with the AI route. Left
     * here, the floor rendered the raw key. Vocabulary shared across routes
     * belongs in the core; the rest of "shift" stays behind the lazy boundary.
     */

    /*
     * CONSEQUENCE: read from the server-side executor, not imagined. Each
     * sentence matches what `action.service.ts` actually does.
     */
    consequence: {
      requestBill:
        "The bill moves to awaiting payment and the floor is notified. Nothing is charged now — payment is still entered by a person at the register.",
      markClean:
        "The table becomes available for new guests. No bill is closed by this, and the status can be changed again on the floor map.",
      prioritize:
        "The order moves up the kitchen queue. No other order is cancelled and the order can be changed again.",
      pauseItem:
        "The item stops accepting new orders, delivery included. Orders already in progress are untouched and you can re-enable it at any time.",
      purchaseDraft:
        "Creates a purchase draft for review. Nothing is bought and no supplier is contacted.",
      briefing:
        "Records your answer so ALI can learn. Nothing in the operation changes.",
      nudge:
        "Nothing changes: this item is here for you to look at and decide outside ALI.",
      generic: "ALI applies the action and records who approved it.",
    },

    confirm: {
      cancel: "Not now",
      reversible: "You can undo this afterwards.",
      irreversible: "This is not undone with one click.",
      unknownRevert: "ALI cannot say whether this action can be undone.",
    },

    confidence: {
      high: "High confidence",
      medium: "Medium confidence",
      low: "Low confidence",
      unknown: "Confidence not calculated",
      fromLadder:
        "Current autonomy for this action: {{level}}. ALI learned that from the approval history.",
      noLadder:
        "There isn't enough history for this action yet to calibrate confidence.",
      briefing:
        "From the shift reading; ALI does not calculate confidence for free text.",
      nudge:
        "A deterministic rule of this location, with no confidence estimate.",
    },

    /*
     * IMPACT only states what was OBSERVED. `notMeasured` exists so the screen
     * never promises "prevents 3 to 5 delays" when nobody measured that.
     */
    impact: {
      measuredMoney:
        "Over the last {{resolved}} times of this kind, things settled in {{minutes}} min on average, with {{money}} recovered.",
      measuredTime:
        "Over the last {{resolved}} times of this kind, things settled in {{minutes}} min on average.",
      resolutionRate:
        "{{resolved}} of {{observed}} situations of this kind settled after the action.",
      notMeasured:
        "The effect of this kind of action has not been measured here yet. ALI will record what happens this time.",
      briefing:
        "This is a reading, not an automatic action: nothing changes in the system until you decide what to do.",
      nudge:
        "A notice from this location's alert policy. ALI proposes no automatic execution here.",
    },

    evidence: {
      kitchenOverdue: "Orders past their time",
      openTables: "Open tables",
      occupancy: "Dining room occupancy",
      reference: "Reference",
    },

    window: { until: "Valid until {{time}}" },
    blocked: {
      permission:
        "Your role cannot run this action. Ask someone who has permission.",
    },

    /* The agents move down into the explanation: they justify, not decorate. */
    trail: {
      whatHappens: "What happens if you approve",
      dataUsed: "Data used",
      empty:
        "This item came from a fixed rule of this location, with no reasoning chain to show.",
      caveat:
        "ALI shows evidence, rule and context — not the model's raw internal reasoning.",
      observed:
        "ALI read {{tables}} open tables and {{orders}} active orders in this reading.",
      predicted:
        "The forecast points to occupancy pressure in {{minutes}} minutes.",
      validatedAllowed:
        "The action is within this location's rules and your permission level.",
      validatedBlocked:
        "The action is within this location's rules, but your role cannot run it.",
      briefingObserved:
        "Shift reading with {{count}} pieces of evidence gathered.",
      briefingValidation: "No automatic action was cleared for this reading.",
      role: {
        observation: "Observation",
        prediction: "Forecast",
        recommendation: "Recommendation",
        validation: "Validation",
      },
      agent: {
        sentinela: "Sentinel",
        oraculo: "Oracle",
        estrategista: "Strategist",
        zelador: "Warden",
      },
    },

    autonomy: {
      subtitle:
        "Four levels per area, with each one's rule and what is holding it back.",
      scaleAria: "Autonomy scale",
      running: "Automation active",
      runningBody:
        "Areas marked “Execute” run on their own within the rules. You can stop everything at once.",
      stopped: "Automation paused",
      stoppedBody:
        "Nothing has run on its own since {{time}}. ALI keeps watching and recommending.",
      stop: "Pause all automation",
      resume: "Resume automation",
      inFlight: "{{count}} action running right now.",
      readOnly:
        "You can see these rules, but only a location administrator can change them.",
      ceiling: {
        off: "The AI is switched off in this environment by release decision: nothing here acts, even with the switch on. It is not a permission you are missing.",
        shadow:
          "The AI is in shadow mode in this environment: it watches and records, but neither acts nor recommends. These switches only take effect once the mode is raised.",
        readOnly:
          "The AI is in read-only mode in this environment: it watches and recommends, but no action runs on its own, even with the switch on. It is the release ceiling, not one of your permissions.",
      },
      toggleLabel: "Let it run on its own",
      heldBySwitch:
        "This action already has the history to run on its own, but the switch is off — it will keep waiting for approval.",
      needsHistory:
        "Needs {{missing}} more manual approval before it can run on its own ({{done}} of {{needed}} so far).",
      noReason: "Not enough history to explain this level yet.",
      emptyAreas:
        "No area has autonomy configured at this location. Everything depends on a person.",
      interrupt: "When ALI may interrupt you",
      history: "Recent autonomy changes",
      transition: "{{label}}: {{from}} → {{to}}",
      whoChanged: "See who changed it, in history and audit",
      level: {
        observe: "Observe",
        suggest: "Recommend",
        prepare: "Prepare",
        execute: "Execute within the rules",
      },
      meaning: {
        observe: "ALI only watches and records. It suggests nothing here.",
        suggest:
          "ALI tells you when it sees something, but leaves nothing ready to apply.",
        prepare:
          "ALI assembles the action, shows what will change and waits for your approval.",
        execute:
          "Reversible, already-authorised actions run on their own. Everything is recorded and can be undone.",
      },
    },

    learn: {
      subtitle:
        "What ALI has observed at this location, and on what basis.",
      patterns: "What repeats at this location",
      basis:
        "Based on {{sample}} similar occasions · seen {{seen}} times between {{first}} and {{last}}.",
      recurring: "Recurring pattern",
      detected: "Seen once",
      noPatterns:
        "There aren't enough shifts yet for ALI to claim anything repeats here.",
      caveat:
        "These are observed patterns, not proven causes. Two things happening together does not mean one caused the other.",
      works: "What usually works",
      kind: "Kind of suggestion",
      context: "Context",
      rate: "Worked out",
      sample: "Sample",
      association:
        "When “{{kind}}” was accepted in {{bucket}}, things settled {{uplift}} points more often than when it wasn't ({{sample}} cases).",
      feedback: "What your answers have already changed",
      feedbackBasis:
        "{{feedbacks}} answers from you over {{days}} days, across {{decisions}} decisions.",
      noAdjust:
        "No adjustment yet: ALI needs more answers from you before it changes what it suggests.",
      impact: "Measured impact",
      impactBasis:
        "Over {{days}} days, {{resolved}} of {{observed}} tracked situations settled after an action.",
      minutesSaved: "minutes saved",
      moneyRecovered: "of risk recovered",
    },

    /* The raw provider error lives here, away from whoever is running service. */
    diag: {
      subtitle:
        "Technical state, cost and calibration. None of this interrupts whoever is running service.",
      engine: "Language engine",
      engineOk: "Connected and responding.",
      engineDown:
        "Unavailable. Recommendations are coming from the deterministic rules.",
      configured: "Key configured",
      reasonCode: "Reason code",
      since: "In this state since",
      lastRead: "Last reading of the operation",
      realtime: "Real time",
      socketOn: "connected by event",
      socketOff: "no socket, refreshing on a timer",
      yes: "yes",
      no: "no",
      unknown: "not reported",
      cost: "AI cost",
      costNote: "For {{date}}.",
      costDay: "spent on the day",
      calls: "calls to the provider",
      cache: "cache hit rate",
      trust: "Where ALI is right and where it is blind",
      noSample: "no sample",
      gaps: "What it cannot see",
    },

    audit: {
      subtitle: "The full trail, in the order it happened.",
      signals: "Signals watched",
      timeline: "What happened",
      by: "by {{actor}}",
      empty: "No episode recorded in this period.",
      council: "ALI deliberation",
      councilEmpty: "No deliberation recorded yet.",
      councilLoading: "Deliberating…",
      deliberate: "Deliberate again",
    },

    summary: {
      refresh: "Refresh summary",
      refreshing: "Refreshing…",
      loading: "Putting the shift summary together…",
      empty: "There is no summary for this period yet.",
    },

    drawer: { close: "Close panel" },
  },
};

export default enUSBrain;
