/*
 * Parte "delivery" do catalogo en-US.
 *
 * Vive fora do nucleo porque so aparece atras de uma unica fronteira lazy, a
 * Central de Rotas (`/app/delivery`): estes ramos so sao lidos pelos arquivos
 * de `components/delivery/` que aquela rota monta. Quem carrega a rota carrega
 * a parte junto (`withLocalePart("delivery")`), entao nenhum componente chega
 * a renderizar com chave crua.
 *
 * O NAMESPACE FICA DIVIDIDO. `delivery.address`, `delivery.location` e
 * `delivery.new` continuam no nucleo porque Configuracoes
 * (DeliveryLocationCard) e Pedidos (NewDeliveryModal, AddressPicker) os leem
 * fora desta fronteira; `delivery.status` e pequeno e generico. A fusao
 * deep do i18next junta as duas metades na mesma arvore.
 *
 * POR QUE SAIU DO NUCLEO em 27/09/2026. O nucleo e baixado por TODA rota do
 * painel, e Entregas V2 levou a ele centenas de chaves que so a Central le. O
 * gate de script por rota (teto de 400 KiB, que nao sobe) marcava settings
 * 399,32, delivery 398,54 e orders 375,51 KiB: a proxima chave de qualquer
 * tela reprovaria Configuracoes.
 */
const enUSDelivery = {
  delivery: {
    ifoodDriver: {
      kicker: "On Demand",
      rowCta: "iFood driver",
      closeAria: "Close the iFood driver panel",
      loading: "Reading the driver state…",
      loadError: "Could not read the driver state right now.",
      retry: "Try again",
      quoteIntro:
        "Check price and time before calling. The quote lasts a few minutes and nothing is requested until you confirm.",
      quoteCta: "Check price and time",
      quoting: "Checking…",
      quoteError: "Could not quote right now.",
      quoteAgain: "Quote again",
      quoteFee: "Delivery fee",
      quoteEta: "Estimated time",
      quoteValidFor: "Quote valid for {{seconds}} s.",
      quoteNoExpiry: "The partner did not report an expiry for this quote.",
      quoteExpired: "Quote expired. Quote again before confirming.",
      confirmCta: "Call an iFood driver",
      requesting: "Requesting…",
      requestError: "Could not request the driver.",
      requestQuoteMismatch:
        "The quote changed since it appeared on screen. Quote again before calling.",
      requestQuoteRequired: "Quote the iFood fee before calling the driver.",
      requestNoConnection:
        "The connection used for the quote is no longer active in this branch.",
      requestNotQuotable:
        "Only a pending or assigned delivery can take an iFood driver.",
      requestExternalDeliveryMissing:
        "This version of the integration does not register external orders on iFood, so a delivery created here cannot use On Demand yet.",
      requestRefused:
        "iFood refused the driver request. Nobody was dispatched — you can try again or use your own team.",
      requestUnconfirmed:
        "We could not confirm with iFood whether a driver was dispatched. There MAY be one on the way: wait for this panel to update before sending your own team.",
      requestAlreadyLive:
        "This delivery already has an iFood driver request in progress.",
      requestOwnCourier:
        "This delivery already has one of your own couriers. Remove the assignment before calling iFood.",
      unconfirmedTitle: "No confirmation from iFood",
      searchingTitle: "Looking for a driver",
      searchingBody:
        "iFood accepted the request and is looking for someone. That is not a driver yet — this panel updates itself when someone accepts.",
      assignedTitle: "Driver on the way",
      assignedBody: "An iFood driver took this delivery.",
      failedTitle: "No driver took it",
      failedNoReason: "iFood did not report a reason.",
      cancelledTitle: "Driver cancelled",
      cancelledBody:
        "The customer order stands; only the iFood driver was dismissed.",
      feeLabel: "Fee",
      feeUnknown: "Not reported",
      etaLabel: "Time",
      etaValue: "{{minutes}} min",
      etaUnknown: "Not reported",
      safeLabel: "Safe Delivery",
      safeUnknown: "No reading",
      trackingLabel: "Customer tracking link",
      trackingCopy: "Copy link",
      trackingCopied: "Copied",
      trackingHint: "Send this link to the customer to follow the delivery.",
      cancelCta: "Cancel the driver",
      cancelConfirmBody:
        "Cancelling dismisses only the iFood driver. The customer order stands and you can call again or use your own team.",
      cancelConfirmCta: "Yes, cancel the driver",
      cancelBack: "Back",
      cancelling: "Cancelling…",
      cancelError: "Could not cancel the driver.",
      registerAndConfirmCta: "Register on iFood and call a driver",
      registeredTitle: "Order registered on iFood",
      registeredBody:
        "The order already exists on iFood, but there is NO driver on this delivery. To try again, call the driver from here — registering it once more would turn the customer into two orders over there.",
      unconfirmedRegisterTitle: "Registration not confirmed by iFood",
      externalTitle: "Order on iFood",
      externalIntro:
        "This delivery was created here and does not exist on iFood yet. Calling a driver requires registering the order there, and iFood demands the address in separate fields.",
      externalReference: "Delivery address: {{address}}",
      externalNeedQuote:
        "Check price and time first: the quote is what opens the registration of this order.",
      externalBlocked:
        "Complete the order details above to unlock the driver request.",
      externalSave: "Save order details",
      externalSaving: "Saving…",
      externalSaveError: "Could not save the order details.",
      externalInvalid:
        "Some fields are not in a usable format and nothing was saved:",
      externalReady: "Goes to iFood as: {{address}} · {{phone}}",
      externalEdit: "Edit",
      errorReason: "iFood reason: {{reason}}",
      externalIncomplete:
        "Required delivery data is missing to register the order on iFood. Complete the fields marked above.",
      externalRefused:
        "iFood refused the order registration. No order was created there: fix the reported field and try again.",
      externalUnconfirmed:
        "We could not confirm whether the order was registered on iFood. One MAY exist there: check the iFood Portal before trying again, or the same customer becomes two orders.",
      externalAlreadyDone:
        "This order was already registered on iFood; the data sent does not change anymore.",
      field: {
        street: "Street",
        number: "Number",
        complement: "Complement",
        district: "District",
        city: "City",
        state: "State",
        postalCode: "Postal code",
        phone: "Customer phone",
      },
      gap: {
        CUSTOMER_NAME: "The delivery has no customer name.",
        PHONE: "Invalid customer phone: iFood requires area code and number.",
        STREET: "The street name is missing.",
        NUMBER: "The house number is missing (use S/N when there is none).",
        DISTRICT:
          "The district is missing. iFood requires it; without it the driver reaches the right street in the wrong district.",
        CITY: "The city is missing.",
        STATE: "The state code is missing — two letters.",
        POSTAL_CODE: "The postal code is missing — eight digits.",
        COORDINATES:
          "The delivery has no coordinates. Fix the address in Routes & Deliveries before calling iFood.",
        ITEMS: "The delivery has no items.",
        ITEM_PRICE:
          "The items of this delivery have no price. iFood charges the value of each item, and it only exists when the delivery is linked to an order.",
        MERCHANT_FEE:
          "This delivery has no delivery fee recorded. Set the store address and the delivery zones so the fee gets calculated.",
      },
      unavailable: {
        NO_COVERAGE: "Address outside the area iFood serves.",
        ORDER_STATUS_INVALID:
          "This order is not in a state that accepts an iFood driver right now.",
        ADAPTER_WITHOUT_SHIPPING:
          "This integration version does not speak On Demand with iFood.",
        CHANNEL_SHIPPING_PROVIDER_ERROR: "iFood could not quote right now.",
        QUOTE_MALFORMED: "iFood answered the quote in a shape we cannot read.",
        QUOTE_WITHOUT_ID:
          "iFood quoted without returning the quote id — without it the driver cannot be called.",
        IFOOD_SHIPPING_FORBIDDEN:
          "The On Demand module is not enabled for this Portal application.",
        IFOOD_QUOTE_INVALID:
          "The quote was requested without the iFood order id.",
        IFOOD_QUOTE_COORDINATES_INVALID:
          "This delivery has no valid coordinates. Fix the address before quoting.",
        IFOOD_QUOTE_FAILED: "iFood refused the quote for this delivery.",
        IFOOD_QUOTE_MALFORMED:
          "iFood answered the quote in a shape we cannot read.",
        IFOOD_QUOTE_WITHOUT_ID:
          "iFood quoted without returning the quote id — without it the driver cannot be called.",
        IFOOD_CREDENTIALS_DISABLED:
          "The iFood credentials are not configured on this connection.",
        IFOOD_AUTH_FAILED:
          "iFood did not authenticate this connection right now.",
        IFOOD_AUTH_INVALID: "iFood refused the credentials of this connection.",
        IFOOD_SECRET_INVALID: "The secret of this iFood connection is invalid.",
      },
      unavailableOther: "iFood did not quote this delivery: {{reason}}",
      pill: {
        QUOTED: "Quoted",
        REQUESTED: "Searching",
        ASSIGNED: "iFood driver",
        FAILED: "No driver",
        CANCELLED: "Cancelled",
      },
    },
    payment: {
      cash: "Cash",
      credit: "Credit",
      debit: "Debit",
      pix: "Pix",
      voucher: "Voucher",
      prepaid: "Prepaid",
    },
    map: {
      lightPinsList: "Stops outside the map focus",
      styleStreets: "Streets",
      styleNight: "Night",
      styleSatellite: "Satellite",
      styleLight: "Light",
      styleDark: "Dark",
      zoneTooltip: "Up to {{km}} km · {{fee}}",
      courierFallback: "Courier",
      tagDelivery: "delivery",
      tagReturn: "return",
      /*
       * The bike halted by the courier's own report, and why it halted.
       *
       * These three do not describe what the simulation guesses: they
       * describe the stamp the server wrote when the courier tapped his
       * link. That is why two of them end in "confirm" — the bike stopped
       * because he said he was done, and the operator is still the one who
       * closes it. Without them the badge would print the raw key.
       */
      tagArrived: "arrived",
      tagReportedDelivered: "delivered by courier",
      tagReportedReturn: "back · collect",
      vehicleEnRouteAria: "{{courier}}, on route to {{customer}}",
      vehicleReturningAria: "{{courier}}, returning to the restaurant",
      /*
       * The real position, when the server sends a fresh one. No arrow: a
       * position is a point, not a heading — and that courier's simulated
       * vehicle leaves the map while it holds.
       */
      tagLive: "live",
      courierLiveAria: "{{courier}}, live position",
      mapboxLoading: "Loading the map…",
      mapboxError:
        "The map could not be loaded. Check the configured public token.",
      kindAria: "Map type",
      accessError: "The map streets could not load. Check Mapbox access.",
      kind: {
        operational: "Operations",
        operationalTitle: "Full dispatch basemap",
        focus: "Focus",
        focusTitle: "Faded basemap — only the operation stands out",
        satellite: "Satellite",
        satelliteTitle: "Real imagery to check the rooftop and street access",
      },
    },
    routes: {
      dockTitle: "Deliveries",
      dockSubtitle: "From dispatch to arrival",
      sortLabel: "Sort",
      sortBackend: "Operation order",
      sortUrgencyOption: "Most urgent",
      mapOptions: "Map options",
      closeMapOptions: "Close map options",
      mapLayers: "Show on map",
      mapAppearance: "Appearance",
      mapPerspective: "Map perspective",
      mapPerspectiveFlat: "2D · Overview",
      mapPerspectiveTilted: "3D · Depth",
      mapPerspectiveHint:
        "Explore in 3D or return to the overview. The theme follows the system.",
      mapMotion: "Trip visualization",
      mapLegend: "Legend",
      mapRefresh: "Refresh deliveries",
      mapMotionHint:
        "Speed changes only the animation, not the real position or delivery deadline.",
      clearCourierFilter: "Clear courier filter",
      noOrigin:
        "This branch has no origin coordinates yet. Run the delivery seed.",
      mapLayersAria: "Map layers",
      toggleDeliveredTitle: "Show or hide completed deliveries",
      deliveredToggle: "Delivered",
      toggleZonesTitle: "Show or hide delivery zones",
      zonesToggle: "Zones",
      recenterTitle: "Reframe the operation",
      recenter: "Recenter",
      liveRoute: "live route",
      liveTraffic: "live traffic",
      etaEstimated: "estimated ETA",
      refresh: "Refresh",
      simulation: "Trip simulation",
      statPending: "pending",
      statDispatched: "on route",
      statDeliveredToday: "delivered today",
      /*
       * The label follows the number: this is `pendingValueCents`, which the
       * server sums over PENDING deliveries only — no courier yet. The
       * "pending" counter beside it counts PENDING + ASSIGNED (not yet out),
       * and the assigned one is NOT in this sum.
       */
      statOnTheWay: "awaiting assignment",
      intelTitle: "Sinapse recommends",
      lateEntry: "Delivery",
      lateOverdue: "is late by",
      latePrioritize: "— prioritize it.",
      batchTitle_one: "Group {{count}} delivery",
      batchTitle_other: "Group {{count}} deliveries",
      suggested: "Suggested: {{name}}",
      assignBatch: "Assign batch",
      couriersTitle: "Couriers",
      summary: "Summary",
      register: "Add courier",
      activeCount_one: "{{count}} active",
      activeCount_other: "{{count}} active",
      optimizeTitle: "Optimize this courier's route",
      optimize: "Optimize",
      /* The three work views (26/09/2026): Departures, On the road and
         Collect; Delivered is the day's history. Groupings over domain axes,
         never new states. */
      pendingSection: "Departures",
      emptyPending: "Queue clear — nothing waiting to leave",
      countersAria: "Day summary",
      dockAria: "Dispatch",
      dockExpand: "Open the queue",
      dockCollapse: "Collapse the queue",
      tabsAria: "Dock work views",
      tabDispatched: "On the road",
      tabCollect: "Collect",
      tabDelivered: "Delivered",
      couriersOnStreet_one: "{{count}} on the street",
      couriersOnStreet_other: "{{count}} on the street",
      couriersAvailable_one: "{{count}} available",
      couriersAvailable_other: "{{count}} available",
      courierFilterTitle: "Show only {{name}}'s deliveries",
      courierFilterOptimizeTitle:
        "Show only {{name}}'s deliveries and optimize the route",
      waitedFor_one: "{{count}} min ago",
      waitedFor_other: "{{count}} min ago",
      justNow: "just now",
      dispatchedAgo_one: "left {{count}} min ago",
      dispatchedAgo_other: "left {{count}} min ago",
      dispatchCta: "Left",
      emptyActive: "No run on the road right now.",
      emptyCollect: "No run to collect right now.",
      emptyDelivered: "No delivery completed today yet.",
      selectDeliveryAria: "Select delivery {{code}} for {{customer}}",
      /* The stop inside its run (26/09/2026): read by the active row since
         the previous increment and missing from both catalogs. */
      selectRunStopAria:
        "Select delivery {{code}} for {{customer}} — stop {{index}} of {{total}} of {{courier}}",
      runStepTitle: "Stop {{index}} of {{total}} on {{courier}}'s run",
      runStepAria: "stop {{index}} of {{total}}",
      runStepLeadAria: "stop {{index}} of {{total}} — the courier is here",
      courierPlaceholder: "Courier…",
      assign: "Assign",
      moreActions: "More actions",
      assignAria: "Pick a courier for delivery {{code}}",
      noCourier: "no courier",
      searchPlaceholder: "Search order, customer or neighborhood",
      searchAria: "Search deliveries",
      sortUrgency: "Most delayed",
      sortUrgencyTitle: "Sort by how far past the promise each delivery is",
      emptyFiltered:
        "No delivery matches this filter. Clear the search to see the whole queue.",
      groupAvailable: "Available",
      groupOnRoute: "Already on route",
      reassign: "Swap",
      reassignTitle: "Swap the courier on this delivery",
      reassignAria: "New courier for delivery {{code}}",
      reassignConfirm: "Confirm swap",
      reassignReason: "Reason for the swap",
      reassignReasonAria:
        "Reason for swapping the courier on delivery {{code}}",
      unassign: "Remove",
      unassignTitle: "Remove the courier and send it back to the pending queue",
      cancel: "Give up",
      cancelTitle:
        "Give up on this delivery — it leaves the queue and the reason is recorded",
      cancelReason: "Why is this delivery not going?",
      cancelReasonAria: "Reason for giving up on delivery {{code}}",
      cancelConfirm: "Give up on it",
      cancelBack: "Back",
      cancelError: "This delivery could not be cancelled.",
      /*
       * The door code seen from the dock (19/09/2026). The requirement is born
       * at dispatch, the customer reads the six digits on public tracking and
       * the courier types them into the Portal. NONE of these strings carries
       * the code itself — it is the secret the door proves.
       *
       * `codeWaiting` is what the badge says when the server sends NO reason:
       * the screen admits it does not know instead of guessing one of the two.
       */
      codeWaiting: "Waiting for the customer's code at the door",
      codeReasonHighValue: "Waiting for the code · high amount at the door",
      codeReasonUnknownValue: "Waiting for the code · amount unknown",
      codeAttempts_one: "{{count}} attempt left",
      codeAttempts_other: "{{count}} attempts left",
      /* It does NOT say "try again": that would be a lie, and the courier
         would keep trying on the pavement. The way out is the store. */
      codeLocked:
        "Attempts are gone: the courier cannot try again. Only the store can release this delivery.",
      codeWaive: "Release without code",
      codeWaiveTitle:
        "Go on without checking the door code — the reason is recorded with your name",
      codeWaiveReason: "Why does this delivery go on without the code?",
      codeWaiveReasonAria:
        "Reason for releasing delivery {{code}} without the door code",
      codeWaiveConfirm: "Release the delivery",
      codeWaiveError: "This delivery could not be released without the code.",
      /*
       * Last-resort copy: `operatorErrorMessage` prefers the server's code and
       * then its phrase, and only falls back here when neither is usable.
       */
      assignError: "Could not assign the courier.",
      reassignError: "Could not swap the courier.",
      unassignError: "Could not remove the courier.",
      dispatchError: "Could not dispatch the delivery.",
      returnError: "Could not confirm the return.",
      optimizeError: "Could not optimise the route.",
      reassignCancel: "Keep",
      focus: "Show on map",
      focusTitle: "Focus delivery {{code}} on the map and in the list",
      batchAllOk_one: "{{count}} delivery assigned.",
      batchAllOk_other: "{{count}} deliveries assigned.",
      batchPartial:
        "{{assigned}} of {{total}} assigned — {{failed}} failed: {{reasons}}",
      notice: "Notify customer",
      noticeTitle:
        "Opens WhatsApp on this device with the message ready. Nothing is sent on its own.",
      noticeHello: "Hi, {{name}}!",
      noticePreparing: "Your order {{code}} is being prepared.",
      noticeDispatched: "Your order {{code}} is out for delivery.",
      noticeEta_one: "It should arrive in about {{count}} minute.",
      noticeEta_other: "It should arrive in about {{count}} minutes.",
      mapDegraded: "Simplified map: the map service did not respond.",
      mapRetry: "Try full map",
      reachToggle: "Real reach",
      reachToggleTitle:
        "Area reachable in 10, 20 and 30 minutes driving the real streets, with traffic",
      reachLegend: "reach 10/20/30 min",
      reachLoading: "Calculating the real reach…",
      reachError: "Could not calculate the real reach right now.",
      reachUnavailable:
        "Real reach unavailable: the server has no routing key.",
      reachNoEngine: "Real reach only shows on the full map.",
      timerArrived: "arrived",
      timerEta_one: "in {{count}} min",
      timerEta_other: "in {{count}} min",
      /* A spent ETA is not an arrival: "arrived at destination" above comes
         from `arrivedAt`, the stamp the server writes (with lat/lng) when the
         courier taps "I'm here". With the promised time gone and no stamp,
         the timer can only say the expected time has passed. */
      timerEtaSpent: "past due",
      timerReturnSpent: "return past due",
      timerReturnEta_one: "back in {{count}}m",
      timerReturnEta_other: "back in {{count}}m",
      /* Measured from `placedAt` (server data); the simulated ETA clock never
         runs late, so this is the only honest wait a parked delivery has. */
      pendingFor_one: "pending for {{count}} min",
      pendingFor_other: "pending for {{count}} min",
      legendLongWait: "waiting too long",
      bandCountFiltered: "{{shown}} of {{total}}",
      statFilterTitle: "Filter the list by this state",
      chooseRoute: "Choose route",
      /* Per-stop settlement and return became exceptions (26/09/2026): the
         normal path collects the whole run in one click; these live in the
         inspector behind "More". */
      deliver: "Settle only this stop",
      confirmReturn: "Record this stop's return",
      /*
       * The courier's own report (18/09/2026). Every label below comes from a
       * server field: the courier says "delivered" and "back" through the
       * link, the operator still settles the money and still confirms the
       * return. "Arrived at the customer" is `arrivedAt`, the stamp behind the
       * courier's "I'm here" — it asks nothing of the operator, so it loses to
       * "says delivered" on the same card. "Late" exists only when the server
       * says so.
       */
      courierReportedDelivered: "Courier says delivered",
      courierReportedArrived:
        "Arrived at the customer {{time}} · courier's report",
      courierReportedReturn: "Courier says they are back",
      returnLate: "Return overdue",
      returningDue: "Estimated return {{time}}",
      bandReturnLate_one: "{{count}} overdue",
      bandReturnLate_other: "{{count}} overdue",
      courierLive: "live",
      courierLiveTitle: "{{name}} is sharing their position through the portal",
      /* The age switches unit past an hour: see the pt-BR note for the
         19/09 screenshot that read "387 min ago". */
      courierLastPosition_one: "last position {{count}} min ago",
      courierLastPosition_other: "last position {{count}} min ago",
      courierLastPositionHours_one: "last position {{count}} h ago",
      courierLastPositionHours_other: "last position {{count}} h ago",
      courierLastPositionDays_one: "last position {{count}} d ago",
      courierLastPositionDays_other: "last position {{count}} d ago",
      /* Map quality per device (26/09/2026): a local preference, not a
         business rule. */
      mapQuality: "Map performance",
      mapQualityAuto: "Automatic",
      mapQualityFull: "Full",
      mapQualityLite: "Lite",
      mapQualityHint:
        "Automatic lets the device decide; Lite trims effects to keep the map fluid.",
      mapQualityLiteActive: "Lite mode active on this device.",
    },
    /* Sinapse in the dock (26/09/2026): the departure suggestion computed on
       the server. Nothing here claims what the plan did not bring: the matrix
       source and what was missing are always shown; unknown quality reads
       "no data", never "ok"; "Prepare dispatch" does not dispatch. */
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
      quality: {
        low: "low",
        attention: "attention",
        high: "high",
        unknown: "no data",
      },
      qualityLabel: "forecast confidence: {{quality}}",
      prepare: "Prepare dispatch",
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
      alreadyAccepted:
        "These stops were already accepted in another suggestion",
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
          NOT_READY: "{{code}} left out: not ready in time",
          MISSING_ARC: "{{code}} left out: no travel time",
        },
      },
      missingStops: {
        truncated_one: "{{count}} stop over the calculation cap",
        truncated_other: "{{count}} stops over the calculation cap",
        scheduled_one: "{{count}} scheduled before prep",
        scheduled_other: "{{count}} scheduled before prep",
        partnerLogistics_one: "{{count}} with the partner's courier",
        partnerLogistics_other: "{{count}} with the partner's courier",
      },
    },
    /* The dock says what it knows, with the unit (26/09/2026): counters read
       the same projection as the list; loading, confirmed empty, stale data
       and server down are distinct states with their own phrases. */
    dock: {
      countDepartures_one: "{{count}} departure",
      countDepartures_other: "{{count}} departures",
      runsCount_one: "{{count}} run",
      runsCount_other: "{{count}} runs",
      stopsCount_one: "{{count}} stop",
      stopsCount_other: "{{count}} stops",
      countDelivered_one: "{{count}} delivered today",
      countDelivered_other: "{{count}} delivered today",
      loading: "Loading the operation",
      loadingHint: "Fetching the delivery snapshot…",
      loadError: "Could not load the operation.",
      retry: "Try again",
      staleSince: "Data from {{time}}",
      staleAge_one: "not updated for {{count}} min",
      staleAge_other: "not updated for {{count}} min",
      offline: "No realtime connection",
      reconnect: "Reconnect",
      refresh: "Refresh now",
      commandsBlocked:
        "Server unavailable: commands come back when the connection returns.",
      newEntries_one: "{{count}} new",
      newEntries_other: "{{count}} new",
      newEntriesAction: "Reorder",
      newEntriesTitle: "The order was kept while you work; tap to reorder.",
    },
    /* Why an order waits in the departures queue (27/09/2026, U04): kitchen
       and reservation, only from server facts. Never "ready" by absence,
       never courier presence. */
    queue: {
      kitchen: {
        ready: "Ready to go",
        readyAt: "Ready to go · ready at {{time}}",
        inKitchen: "In the kitchen",
      },
      scheduled: "Scheduled {{time}}",
    },
    /* The run card (26/09/2026): one courier, one departure, N stops, one
       return, one collection. Nothing here claims presence, money or a
       receipt the server did not record. */
    run: {
      /* Plural comes from the catalog (`count` = total stops), never a glued "s". */
      cardAria_one:
        "{{courier}}'s run · {{done}} of {{total}} stop · {{phase}}",
      cardAria_other:
        "{{courier}}'s run · {{done}} of {{total}} stops · {{phase}}",
      code: "Run {{code}}",
      legacyCode: "legacy",
      legacyTitle:
        "Run from before run records existed: no code and no server summary.",
      stopsProgress_one: "{{done}}/{{total}} stop",
      stopsProgress_other: "{{done}}/{{total}} stops",
      stopsProgressAria_one: "{{done}} of {{total}} stop completed",
      stopsProgressAria_other: "{{done}} of {{total}} stops completed",
      phase: {
        onRoute: "On the road",
        returning: "Returning",
        atStore: "At the store",
        pendingSettlement: "Settlement pending",
        closed: "Closed",
      },
      pendingSettlement: "Settlement pending · {{reason}}",
      pendingReason: {
        CASH_REGISTER_CLOSED: "cash register closed",
      },
      nextStop: "Next stop: {{code}} · {{customer}}",
      returnDue: "Estimated return {{time}}",
      returnReported: "Courier says they are back",
      allDelivered: "Every stop delivered by the courier",
      openInspector: "Run details",
      closeInspector: "Close details",
      inspectorAria: "Details of {{courier}}'s run",
      more: "More",
      summaryUnavailable:
        "Collection summary unavailable on this server version.",
      line: {
        aria_one: "Run path: store and {{count}} stop",
        aria_other: "Run path: store and {{count}} stops",
        store: "Store",
        stop: "Stop {{index}} of {{total}} · {{code}} · {{customer}}",
        stopDone: "delivered",
        stopLead: "next stop",
        stopNext: "upcoming",
        returnLeg: "back to the store",
      },
      facts: {
        items: "Items",
        noItems: "No items listed",
        payment: "Payment",
        paymentPending: "To collect on delivery",
        paymentPaidAtDoor: "Received at the door",
        paymentPrepaid: "Prepaid",
        declared: "Courier declared: {{method}}",
        declaredTendered:
          "Courier declared: {{method}} · customer handed {{amount}}",
        report: "Courier's report",
        code: "Door code",
        address: "Address",
        exceptions: "Exceptions for this stop",
      },
      receipt: {
        title: "Collection receipt",
        short: "Receipt {{code}}",
        collectedBy: "Received by {{name}}",
        collectedAt: "at {{time}}",
        loading: "Loading receipt…",
        error: "Could not load the receipt.",
        view: "View receipt",
        recentTitle: "Collected this session",
      },
    },
    /* Collect in one action (26/09/2026). The button states the commitment
       and the final amount; zero is "no cash"; an unknown method is a
       question, not a number. A difference records what came in — never
       adjusts revenue. A closed register is not an error. */
    collect: {
      cta: "Collect {{amount}}",
      ctaNoCash: "Collect · no cash",
      ctaResolve: "Resolve payment and collect",
      ctaBlocked: "Collect",
      ctaSettleNow: "Settle now",
      collecting: "Collecting…",
      confirming: "Confirming…",
      confirmingHint:
        "The reply did not arrive. Checking with the server before repeating.",
      confirmAgain: "Check again",
      expectedCash: "Expected cash",
      composition: "{{sales}} in sales + {{fund}} change fund",
      electronic: "Electronic",
      declaredTag: "declared by the courier",
      prepaid: "Prepaid",
      alreadySettled: "Already settled per stop",
      pendingTitle: "Pending",
      blocker: {
        STOP_PENDING: "{{code}} still on the road",
        CODE_PENDING: "{{code}} awaits the door code",
        ALREADY_COLLECTED: "Run already collected",
        PAYMENT_UNKNOWN: "{{code}} without payment method",
      },
      unknownTitle: "How did the customer pay at {{code}}? {{amount}} due",
      resolveHint:
        "Choose the method for each stop; the amount enters the summary before collecting.",
      methodCash: "Cash",
      methodCredit: "Credit",
      methodDebit: "Debit",
      methodPix: "Pix",
      methodVoucher: "Voucher",
      tendered: "Cash handed over by the customer",
      tenderedAria: "Cash handed over by the customer at stop {{code}}",
      differenceToggle: "Record a difference",
      differenceReceived: "Cash counted",
      differenceReason: "Reason for the difference",
      differenceReasonAria: "Reason for the collection difference",
      differenceHint:
        "Records what actually went into the drawer. Never adjusts revenue.",
      differenceCancel: "No difference",
      summaryChanged: "The summary changed: check the new amount.",
      versionConflict:
        "The run changed on another device: check the new amount.",
      stopsPending: "Still on the road: {{codes}}",
      paymentUnknown: "Payment method missing at: {{codes}}",
      alreadyCollected: "This run was already collected.",
      differenceUnresolved:
        "Record the counted amount and the reason before collecting.",
      error: "The run could not be collected.",
      done: "Run collected",
      doneToast: "{{courier}}'s run collected · receipt {{code}}",
      pendingSettlement: "Return recorded · settlement pending: {{reason}}",
      pendingReasonUnknown: "{{reason}}",
      apiUnavailable:
        "No connection to the server: collect when the connection returns.",
    },
    /*
     * The courier link portal (18/09/2026). Nothing is sent by the system: it
     * opens the operator's own WhatsApp with the message the server prepared.
     * The link is the courier's credential, so revoking asks first and "Copy
     * link" only exists after sending (the raw token only leaves there).
     */
    courierLink: {
      title: "Courier portal",
      send: "Send over WhatsApp",
      sendTitle:
        "Opens WhatsApp on this device with the portal link and the ready message. Nothing is sent on its own.",
      sending: "Creating the link…",
      sendAgain: "Send over WhatsApp again",
      dispatchedTo: "{{name}} left with this delivery.",
      noPhone: "No phone — register",
      noPhoneTitle:
        "{{name}} has no phone on file. Open the courier card to register it and send the link.",
      blocked: "The browser blocked the WhatsApp window.",
      openWhatsApp: "Open WhatsApp",
      issueError: "Could not create this courier's link.",
      active: "Link active until {{date}}",
      inactive: "No active link",
      lastSeen: "Last opened {{when}}",
      neverSeen: "Has not opened the portal yet",
      sentCount_one: "sent {{count}} time",
      sentCount_other: "sent {{count}} times",
      neverSent: "never sent",
      copy: "Copy link",
      copied: "Link copied.",
      copyError: "Could not copy. Send it over WhatsApp again.",
      revoke: "Revoke and create another",
      revokeAsk:
        "Revoking invalidates the link on {{name}}'s phone. They can only report again after receiving a new one.",
      revokeConfirm: "Revoke anyway",
      revokeCancel: "Keep the link",
      revoked: "Link revoked. Send a new one over WhatsApp.",
      revokeError: "Could not revoke the link.",
      statusLoading: "Reading the link state…",
      statusError: "Could not read the link state.",
    },
    planner: {
      aria: "Choose the delivery route",
      kicker: "Departure planning",
      deliveryFallback: "Delivery",
      customerFallback: "customer",
      closeAria: "Close routes",
      calculating: "Calculating streets, distance and traffic…",
      error: "Could not calculate routes right now.",
      optionsAria: "Available routes",
      congestionLow: "Light traffic",
      congestionModerate: "Moderate traffic",
      congestionHeavy: "Heavy traffic",
      congestionUnknown: "No traffic reading",
      eta: "Estimated arrival",
      distance: "Distance",
      liveTrafficNote: "ETA accounts for live traffic.",
      osrmNote: "Road route without live traffic.",
      fallbackNote: "Adjusted straight-line estimate; double-check the route.",
      cancel: "Cancel",
      dispatching: "Dispatching…",
      confirm: "Confirm departure on this route",
    },
    simulation: {
      badge: "Dry run",
      cta: "Simulate the route here",
      ctaAria: "Simulate the route from the store to the typed address",
      title: "From here to where?",
      closeAria: "Close the dry run",
      from: "From the store",
      to: "To",
      searching: "Looking for addresses in {{city}}…",
      chooseHint:
        "Pick the exact address — similar addresses charge different fees.",
      measuring: "Measuring the route along the streets…",
      measuredByStreet: "Measured along streets",
      measuredStraight: "Measured as the crow flies",
      notMeasured: "Not measured",
      eta: "Travel time",
      minutes: "{{count}} min",
      fee: "Customer fee",
      zone: "Band {{zone}} of {{total}}",
      zoneOut: "Beyond the last band",
      radius: "{{max}} km radius",
      courierPay: "The courier would get",
      courierPick: "Pick a courier to see the payout.",
      noEta:
        "No honest time to promise: the route was not measured along streets.",
      noTrace: "Without the street trace, the map shows only the destination.",
      noFee: "No measurement, no fee to quote.",
      error: "Could not run this route simulation right now.",
      again: "Try again",
      createsNothing:
        "This is only a dry run: nothing was created, nothing was charged, nobody was dispatched.",
    },
    settlement: {
      error: "The delivery could not be settled.",
      kicker: "Arrival confirmed · payment settlement",
      closeAria: "Close",
      /*
       * "To collect", not "total to settle": the old label carried the GROSS
       * order total, and that was the figure the courier was told to ask for
       * even when part of the bill had already been paid.
       */
      due: "To collect on delivery",
      alreadyPaid: "{{total}} bill · {{paid}} already paid",
      total: "Total to settle",
      includesFee: "Includes {{fee}} delivery fee",
      howPaid: "How did the customer pay?",
      methodCash: "Cash",
      methodPix: "Pix confirmed",
      methodCredit: "Credit on card machine",
      methodDebit: "Debit on card machine",
      methodVoucher: "Voucher",
      methodPrepaid: "Already paid",
      tendered: "Cash handed over by the customer",
      change: "Change",
      proofNote: "Receipt or note",
      proofPlaceholder: "E.g.: Pix verified, received by Maria, no issues",
      ruleTitle: "Sinapse will connect this settlement.",
      ruleText:
        "The payment goes into the open cash register, the order is closed and the courier starts the return trip. The final distance is only closed once they are back at the store.",
      cancel: "Cancel",
      settling: "Settling...",
      confirm: "Receive and settle order",
    },
    couriers: {
      pay: {
        legend: "How this courier is paid",
        model: "Payment model",
        models: {
          unset: "Not defined yet",
          fixed: "Fixed amount per delivery",
          perKm: "Per kilometre travelled",
          perZone: "Per distance band",
          percent: "Percentage of the fee",
        },
        fixed: "Amount per delivery",
        perKm: "Amount per km travelled, round trip",
        percent: "Percentage of the fee charged to the customer (%)",
        percentEmpty: "Enter the percentage of the delivery fee.",
        percentFormat: "Use digits only for the percentage (e.g. 12.5).",
        percentRange: "The percentage must be between 0 and 100.",
        zonesHint:
          "One amount per band, in the same order as the branch delivery bands.",
        zone: "Band {{numero}}",
        missing: "No pay rule",
        fixAction: "Set up pay",
        partial: "Partial",
        reasons: {
          PAY_MODEL_UNSET: "Payment model not defined",
          MISSING_FIXED_AMOUNT: "Missing the fixed amount per delivery",
          MISSING_PER_KM_AMOUNT: "Missing the amount per kilometre",
          MISSING_ZONE_AMOUNTS: "Missing the amount for each band",
          MISSING_PERCENT: "Missing the percentage of the fee",
          DISTANCE_NOT_MEASURED: "Route not measured yet",
          BRANCH_ZONES_MISSING: "Branch distance bands not configured",
          ZONE_WITHOUT_AMOUNT: "Band {{faixa}} has no amount",
          DELIVERY_WITHOUT_FEE: "Delivery with no fee recorded",
        },
      },
      description: "Last-mile operations",
      title: "Couriers",
      closeAria: "Close",
      tabsAria: "Courier sections",
      tabTeam: "Team and registration",
      tabSummary: "Summary by period",
      messages: {
        updated: "Record updated.",
        created: "Courier registered.",
        savedNoPay:
          "Saved — but this person has no pay rule yet. Without it the period settlement cannot be calculated.",
        saveError: "Could not save.",
        updateError: "Could not update.",
        statusError: "Could not change the status.",
      },
      form: {
        editTitle: "Edit record",
        newTitle: "New courier",
        subtitle: "Operational and identification data.",
        name: "Full name",
        phone: "Phone",
        vehicle: "Vehicle",
        vehicleMoto: "Motorcycle",
        vehicleBike: "Bicycle",
        vehicleCar: "Car",
        plate: "Plate",
        document: "Document",
        notes: "Notes",
        photo: "Photo (link)",
        photoHint: "https://… direct image link",
        photoBroken:
          "Could not load that image. Check that the link opens the photo directly in a browser.",
        cancel: "Cancel",
        saveChanges: "Save changes",
        register: "Register",
      },
      privacy: {
        title: "Data-subject rights",
        body: "The courier has no login here, so the request is exercised by the restaurant — which is why both actions ask for a written reason.",
      },
      team: {
        title: "Registered team",
        people_one: "{{count}} person",
        people_other: "{{count}} people",
        loading: "Loading team...",
        loadError: "Could not load the courier team.",
        countUnknown: "Team not loaded",
        noContact: "No plate/phone",
        activeCount_one: "{{count}} active",
        activeCount_other: "{{count}} active",
        inactive: "Inactive record",
        available: "Available",
        onRoute: "On route",
        offline: "Offline",
        edit: "Edit",
        goOffline: "Go offline",
        goAvailable: "Go available",
        deactivate: "Deactivate",
        activate: "Activate",
      },
      summary: {
        period: "Period",
        today: "Today (from 00:00 until now)",
        closed: "closed",
        open: "open",
        loadingPeriod: "Loading period...",
        periodUnavailable: "Period unavailable",
        loadError: "Could not load the period summary.",
        insightKicker: "Sinapse · explainable decision",
        kpiCouriers: "Couriers operating",
        kpiDelivered: "Completed deliveries",
        kpiGross: "Delivered sales",
        kpiReceived: "Received in the register",
        kpiFees: "Delivery fees",
        kpiKmOut: "Outbound km",
        kpiKmReturn: "Return km",
        kpiKmTotal: "Total km",
        kpiAwaitingReturn: "Pending returns",
        kpiReconciliation: "Difference to reconcile",
        colCourier: "Courier",
        colDeliveries: "Deliveries",
        colSales: "Sales",
        colReceived: "Received",
        colRoundTrip: "Round trip",
        colAvgTime: "Average time",
        colOnTime: "On time",
        colPay: "To pay",
        /*
         * The total alone would look settled: `pendentes` counts the deliveries
         * left without a value (no pay rule, route not measured yet), and the
         * server's reasons ride in the `title`.
         */
        payCounted_one: "{{count}} delivery counted",
        payCounted_other: "{{count}} deliveries counted",
        payPending_one: "{{count}} delivery without a value",
        payPending_other: "{{count}} deliveries without a value",
        colPending: "Pending items",
        dispatches_one: "{{count}} dispatch",
        dispatches_other: "{{count}} dispatches",
        feesSuffix: "{{value}} in fees",
        differenceSuffix: "{{value}} difference",
        kmBreakdown: "{{out}} out · {{ret}} back",
        lates_one: "{{count}} delay",
        lates_other: "{{count}} delays",
        pendingBreakdown: "{{settlement}} settlement · {{returns}} return",
        pendingMoney: "{{amount}} still out",
      },
      ledger: {
        title: "Delivery ledger",
        subtitle: "Financial and operational traceability per order",
        records_one: "{{count}} record",
        records_other: "{{count}} records",
        deliveriesCount_one: "{{count}} delivery",
        deliveriesCount_other: "{{count}} deliveries",
        colOrder: "Order",
        colTimeToCustomer: "Time to customer",
        colPayment: "Payment",
        colReceivedChange: "Received / change",
        colOutReturn: "Out / back",
        colSla: "SLA",
        colReturn: "Return",
        linkedCash: "linked to the register",
        noCash: "no register linked",
        changeSuffix: "{{value}} change",
        totalKm: "{{km}} km total",
        onTime: "On time",
        lateFem: "Late",
        returnConfirmed: "Confirmed",
        returnPending: "Pending",
      },
    },
  },
} as const;

export default enUSDelivery;
export type EnUSDeliveryResource = typeof enUSDelivery;
