import type { WaiterResource } from "./pt-BR.waiter";

/** English (US) — mesma arvore de chaves de pt-BR.waiter. */
const enUSWaiter: WaiterResource = {
  waiter: {
      intelligence: {
        billHidden: "Bill amounts are not available to this profile.",
        waitUnknown: "Time not available",
        sessionAge: "Session open for {{count}} min",
        inconsistentSession:
          "The session link is inconsistent. Refresh before operating this table.",
        incompleteOrders:
          "Orders for this session have not loaded yet. Refresh the data.",
        blocked: {
          draft: "Send or cancel the draft before closing this session.",
          production:
            "Finish preparation and delivery before closing this session.",
          incomplete: "Refresh this session before continuing.",
        },
      },
      demo: {
        badge: "Demo",
        bannerTitle: "Demo",
        bannerBody: "Fictional tables · protected actions",
        banner: "Fictional 8-table scenario. No action changes real data.",
        enter: "Open demo",
        exit: "Exit demo",
        readOnly:
          "Demo mode: the action was simulated without changing real data.",
        productMain: "House special",
        productMainDetail: "Side dish and salad",
        productDrink: "Fresh juice",
        productSoldOut: "Dessert of the day",
      },
      shell: {
        navAria: "Waiter navigation",
        brandAria: "Restaurant OS Waiter",
        mode: "Waiter mode",
        synced: "Operation in sync",
        tables: "Floor",
        tablesDetail: "Tables and service",
        priorities: "Priorities",
        actionsNow_one: "{{count}} action now",
        actionsNow_other: "{{count}} actions now",
        yourShift: "Your shift",
        shiftTables_one: "{{count}} table",
        shiftTables_other: "{{count}} tables",
        watchPoints_one: "{{count}} point to watch",
        watchPoints_other: "{{count}} points to watch",
        waiterFallback: "Waiter",
        logout: "Sign out",
        prioritiesCount_one: "{{count}} priority",
        prioritiesCount_other: "{{count}} priorities",
        onTrack: "Shift on track",
        hello: "Hi, {{name}}",
        mainNavAria: "Main navigation",
        syncFailed: "Sync failed",
        syncConflict: "Sync conflict",
        reconnecting: "Realtime unavailable",
        online: "Online",
        profileMenu: "Open profile menu",
        actionsSynced_one: "{{count}} action synchronized.",
        actionsSynced_other: "{{count}} actions synchronized.",
        offlineBody:
          "Offline · your actions will be sent when the network returns.",
        failedBody_one:
          "{{count}} action was not applied. Review it and perform it manually if it is still needed.",
        failedBody_other:
          "{{count}} actions were not applied. Review them and manually perform what is still needed.",
        conflictBody_one:
          "{{count}} action conflicts with a newer change. Review the table and perform it manually if needed.",
        conflictBody_other:
          "{{count}} actions conflict with newer changes. Review the tables and perform them manually if needed.",
        pendingBody_one: "{{count}} action is awaiting server confirmation.",
        pendingBody_other: "{{count}} actions are awaiting server confirmation.",
        staleBody_one:
          "{{count}} action sat unsent for too long and was not replayed — redo it now if it still applies.",
        staleBody_other:
          "{{count}} actions sat unsent for too long and were not replayed — redo now the ones that still apply.",
        storageBlocked: "Device cannot save",
        storageBlockedBody:
          "This device is refusing to save. Stop entering orders here and call support — whatever already reached the server is safe.",
        orphanQueueBody_one:
          "{{count}} action from another operator is stuck on this device. Only its author can send it: ask that person to sign in here.",
        orphanQueueBody_other:
          "{{count}} actions from other operators are stuck on this device. Only their authors can send them: ask those people to sign in here.",
        logoutFlushing: "Sending pending actions...",
        logoutPendingTitle: "Some actions were never sent",
        logoutPendingBody_one:
          "{{count}} action never reached the server. If you sign out now, it stays stuck on this device.",
        logoutPendingBody_other:
          "{{count}} actions never reached the server. If you sign out now, they stay stuck on this device.",
        logoutPendingWarning:
          "These actions will only be sent when YOU sign in again ON THIS device. Nobody else can send them.",
        logoutStay: "Stay in the app",
        logoutAnyway: "Sign out anyway",
        realtimeBody:
          "Internet is available, but realtime updates are reconnecting.",
        syncingBody: "Confirming your latest actions.",
        retry: "Try again",
        rejectedItem: "Rejected: {{item}}",
        dismiss: "Acknowledge",
      },
      offline: {
        summary: {
          addItem: "1× {{product}} · Table {{table}}",
          sendOrder: "Send order · Table {{table}}",
          unknownProduct: "Menu item",
        },
        sendOrder: "Send order",
        addItem: "Add item",
        updateItem: "Update item",
        cancelItem: "Cancel item",
        cancelOrder: "Cancel order",
        tableStatus: "Update table status",
        transferTable: "Transfer table",
        invalidPayload: "Invalid offline action",
        offline: "Offline",
        offlinePending_one: "Offline · {{count}} pending",
        offlinePending_other: "Offline · {{count}} pending",
        offlineAria_one: "Offline. {{count}} action is waiting to sync.",
        offlineAria_other: "Offline. {{count}} actions are waiting to sync.",
        pending_one: "{{count}} pending",
        pending_other: "{{count}} pending",
        pendingAria_one: "{{count}} action waiting for connection — tap to sync",
        pendingAria_other:
          "{{count}} actions waiting for connection — tap to sync",
        syncing: "Syncing…",
        dropped_one: "{{count}} not applied",
        dropped_other: "{{count}} not applied",
        droppedAria_one:
          "{{count}} action was not applied. Tap to acknowledge this notice.",
        droppedAria_other:
          "{{count}} actions were not applied. Tap to acknowledge this notice.",
      },
      haptics: {
        enable: "Enable vibration",
        disable: "Disable vibration",
        on: "Vibration on",
        off: "Vibration off",
        label: "Vibration",
        feedbackOn: "Haptic feedback on",
        feedbackOff: "Haptic feedback off",
      },
      // Why a button is greyed out. VISIBLE text, never `title`: /waiter is a
      // touch PWA, where tooltips never fire and browsers suppress mouse events
      // on `disabled` elements.
      permissions: {
        generic: "Your profile does not allow this action.",
        tableManage:
          "Only table managers can change this table's state — ask your manager.",
        sessionOpen:
          "Your profile cannot open a service. Ask your manager to open the table.",
        sessionClose:
          "Your profile cannot close a service. Ask your manager to finish the table.",
        orderCreate:
          "Your profile cannot create orders. Ask your manager to place this order.",
        orderItemAdd:
          "Your profile cannot add items. Ask your manager to add to the order.",
        orderItemCancel:
          "Your profile cannot cancel items. Ask your manager to cancel.",
        paymentRegister:
          "Your profile cannot record payments. Call the cashier or your manager.",
        billRequest:
          "Your profile cannot request the bill. Ask your manager to close it.",
      },
      denied: {
        title: "No floor access",
        body: "Your user does not have permission to operate tables.",
        // Street view is NOT a missing permission: whoever lands here holds the
        // table keys, and asking a manager for them again would unlock nothing.
        streetTitle: "You are on street view",
        streetBody:
          "The dining room sits outside street view, so waiter mode does not open for you. Your selling, customer and report screens stay available. Ask your manager if you need the full view back.",
        back: "Back",
      },
      tables: {
        filters: {
          mine: "My tables",
          attention: "Act now",
          all: "All",
          free: "Free",
          busy: "Occupied",
          production: "In production",
          bill: "Bill",
          cleaning: "Cleaning",
          blocked: "Blocked",
        },
        action: {
          open: "Open table",
          receive: "Collect",
          clean: "Table cleaned",
          recover: "Send to cleaning",
          unblock: "Unblock",
          follow: "Follow up",
          serve: "Serve",
        },
        statusLine: {
          arrived: "Arrived {{time}}",
          open: "Service open",
          awaitingCleaning: "Awaiting cleaning",
          outOfUse: "Out of use",
          free: "Free for service",
        },
        ownerBadge: "Your table",
        pendingActions_one: "{{count}} pending action",
        pendingActions_other: "{{count}} pending actions",
        headerKicker: "Floor command",
        headerTitle: "Your shift, without missing a table.",
        headerPending_one: "{{count}} point needs follow-up.",
        headerPending_other: "{{count}} points need follow-up.",
        headerCalm: "No critical items right now.",
        metricMine: "My tables",
        metricMineDetail_one: "{{count}} open on the floor",
        metricMineDetail_other: "{{count}} open on the floor",
        metricCalls: "Calls",
        metricCallsDetail: "answer now",
        metricReady: "Ready",
        metricReadyDetail: "take to the table",
        metricBills: "Bills",
        metricBillsDetail: "awaiting the cashier",
        metricCleaning: "Cleaning",
        metricCleaningDetail: "turnover blocked",
        railTitle: "ALI · suggested order",
        railSubtitle: "real-time operational evidence",
        act: "Act",
        searchAria: "Search table",
        searchPlaceholder: "Search table...",
        loading: "Loading tables...",
        loadError: "Could not load.",
        emptyFilter: "No tables match this filter.",
        emptyMine:
          "No tables open under your name. Tap All to see the floor.",
        emptySetup: "No tables registered in this branch.",
        emptySetupHintManager:
          "Register the tables in the Floor Map to start operating.",
        emptySetupHintWaiter:
          "Ask your manager to register the tables for this branch.",
        recoverBody:
          "Table occupied with no open service. Send it to cleaning to return it to the floor.",
        stuckSession:
          "Table locked by an inconsistent session ({{id}}). Support has to fix it in the system - the app has no action for this.",
        nowKicker: "Now",
        nowCount_one: "{{count}} action needs you",
        nowCount_other: "{{count}} actions need you",
        nowCalm: "Everything is in order for now",
        viewQueue: "View queue",
        nowCalmBody: "You will be notified when something needs your action.",
        nextActions: "Next actions",
        shiftSummary: "Shift summary",
        tableCount_one: "{{count}} table",
        tableCount_other: "{{count}} tables",
        searchExpanded: "Table, customer or bill",
        clearSearch: "Clear and close search",
        clearFilters: "Clear",
        sinapseSuggests: "ALI · operational rule",
        people_one: "{{count}} person",
        people_other: "{{count}} people",
      },
      detail: {
        finishEffect:
          "Closes the bill and service. Then check whether the table needs cleaning.",
        tableFallback: "Table",
        notFound: "Table not found.",
        backAria: "Back",
        commandKicker: "Table {{code}} · operational context",
        commandSession: "{{people}} guest(s) · {{elapsed}}",
        commandSeats: "{{seats}} seats available",
        commandCustomer: "Customer: {{name}}",
        commandWaiter: "Assigned to: {{name}}",
        commandNoCustomer: "Service without an identified customer",
        commandReady: "Ready for a new service",
        suggestRuleKicker: "ALI · operational rule",
        suggestKicker: "ALI suggests",
        suggestCall: "Answer the call now",
        suggestReady_one: "Deliver {{count}} ready item",
        suggestReady_other: "Deliver {{count}} ready items",
        suggestDraft: "Send or cancel the draft",
        suggestReceive: "Follow cashier payment status",
        suggestProduction: "Follow up on production",
        suggestKeep: "Keep the service going",
        suggestOpen: "Open with the right party size",
        callTitle: "Customer calling",
        callBody: "Confirm that you took over the service.",
        callConfirming: "Confirming...",
        callAction: "Answer call",
        readyBanner_one: "{{count}} ready item",
        readyBanner_other: "{{count}} ready items",
        readyBannerBody:
          "Pick up at production and confirm delivery in operations.",
        deliverReady_one: "Take {{count}} item to the table",
        deliverReady_other: "Take {{count}} items to the table",
        deliveryConfirmed: "Delivery confirmed and operation synchronized.",
        deliverPartial_one:
          "{{delivered}} of {{total}} items confirmed; {{failed}} still pending - try again.",
        deliverPartial_other:
          "{{delivered}} of {{total}} items confirmed; {{failed}} still pending - try again.",
        recoverTitle: "Table stuck with no service",
        recoverBody:
          "This table is occupied with no open service. Send it to cleaning and then release it to the floor.",
        recoverAction: "Send to cleaning",
        followProduction: "Follow production",
        evidenceCall: "Active call from this table.",
        evidenceReady_one: "{{count}} item marked ready by production.",
        evidenceReady_other: "{{count}} items marked ready by production.",
        evidencePayment: "{{amount}} still needs to be collected.",
        evidenceSession: "Service open for {{elapsed}}.",
        confidenceHigh: "High confidence · live data",
        ruleTitle: "Bill protected by the production rule",
        // "may be blocked" was a hedge from when the screen did not know. It
        // knows now: same status list as the server (READY included — food on
        // the pass that nobody delivered yet) plus the branch flag.
        ruleBody:
          "Closing is blocked while items are in preparation or ready and awaiting delivery.",
        openKicker: "Open table",
        openQuestion: "How many people are at the table?",
        capacity: "Capacity: {{seats}} seats",
        decreaseParty: "Decrease party size",
        increaseParty: "Increase party size",
        customerOptional: "Customer (optional)",
        customerSearchPlaceholder: "Search by name, phone, or email",
        customerSearching: "Searching customers...",
        customerSearchFailed: "Could not search customers.",
        customerEmpty: "No customer found.",
        customerClear: "Remove",
        opening: "Opening...",
        openTable: "Open table",
        block: "Block",
        dirtyTitle: "Table awaiting cleaning",
        dirtyBody: "Release the table once it is ready to seat the next party.",
        cleanAction: "Table cleaned",
        blockedTitle: "Table blocked",
        blockedBody: "Release the table when it can return to operation.",
        unblockAction: "Unblock table",
        heroPaid: "Payment complete",
        heroRemaining: "Left to collect",
        heroCurrent: "Current bill",
        heroFinish: "Wait for the cashier to complete the bill",
        heroPartial: "{{amount}} already collected",
        heroReceive: "Payment is handled by the cashier",
        heroInProgress: "Service in progress",
        summaryPeople: "Guests",
        summaryTime: "Time",
        summaryOrders: "Orders",
        summaryTotal: "Total",
        summaryPaid: "Paid",
        summaryRemaining: "Remaining",
        // Missing data is NOT zero. Without `bill.view` the server omits the
        // bill; printing "$0.00" would tell the operator the table owes nothing.
        summaryHidden: "No access",
        billSummary: "Bill summary",
        billStatus: {
          open: "Consuming",
          requested: "Waiting for the cashier",
          partial: "Partially paid",
          paid: "Paid",
          closed: "Closed",
        },
        lineSubtotal: "Items subtotal",
        lineService: "Service",
        lineServicePct: "Service {{percent}}%",
        lineDiscount: "Discount",
        lineTotal: "Bill total",
        linePaid: "Paid",
        lineRemaining: "Remaining",
        draftKicker: "Open draft",
        draftTitle: "Order not sent yet",
        draftBody: "You can continue or cancel without requesting the bill.",
        continue: "Continue",
        cancelling: "Cancelling...",
        cancel: "Cancel",
        continueOrder: "Continue order",
        newOrder: "New order",
        closing: "Sending to cashier...",
        closeBill: "Request bill",
        closeBillBlocked:
          "Items are in preparation or ready awaiting delivery. Deliver everything before closing.",
        receive: "Collect",
        resuming: "Resuming...",
        resumeBill: "Resume bill",
        resumeConfirm:
          "This table already has a recorded payment. Resume for new consumption?",
        transferTable: "Transfer table",
        finishing: "Finishing...",
        finishTable: "Finish table",
        cancelService: "Cancel service",
        itemsTitle: "Table items",
        itemsEmptyTitle: "No items placed",
        itemsEmptyBody: "Use New order to add products to this table.",
        orderStatus: {
          draft: "Draft",
          sent: "Sent",
          preparing: "In preparation",
          partiallyReady: "Partially ready",
          ready: "Ready",
          delivered: "Delivered",
          fallback: "Order",
        },
        itemStatus: {
          draft: "In draft",
          queued: "Queued",
          preparing: "In preparation",
          ready: "Ready to deliver",
          delivered: "Delivered",
          cancelled: "Cancelled",
          fallback: "Item",
        },
        paymentsTitle: "Payments",
        timelineTitle: "Table control",
        timelineArrival: "Arrival",
        timelineOrder: "Order",
        timelineProduction: "Production",
        timelineBill: "Bill",
        timelinePayment: "Payment",
        timelineExit: "Departure",
        timelineReady: "Ready",
        timelinePreparing: "In preparation",
        timelineConsuming: "Consuming",
        timelinePending: "Pending",
        timelineServing: "Being served",
        transferKicker: "Audited move",
        transferTitle: "Transfer service",
        transferBody: "Orders and bill follow the session to the new table.",
        transferCloseAria: "Close table transfer",
        transferGridAria: "Available tables",
        transferEmpty: "No free tables to transfer to.",
        transferring: "Transferring...",
        transferConfirm: "Confirm transfer",
        moreActions: "Other actions",
        cancelConfirm:
          "Cancel this service? The action will be recorded in the history.",
        statusQueued:
          "Change waiting for connection. The current status remains visible until the server confirms it.",
        transferQueued:
          "Transfer waiting for connection. Stay on the source table until the server confirms it.",
        hintDraft: "Cancel or send the draft before requesting the bill.",
        errors: {
          open: "Could not open the table.",
          status: "Could not change the table status.",
          requestBill: "Could not request the bill.",
          resumeBill: "Could not resume the bill.",
          cancelOrder: "Could not cancel the order.",
          cancelSession: "Could not cancel the service.",
          transfer: "Could not transfer the table.",
          finish: "Could not finish the table.",
          deliver: "Could not confirm delivery.",
          noReadyTicket: "No ready ticket was found for this table.",
          noSession: "Table has no open service.",
          openAmount: "There is still an outstanding amount.",
        },
      },
      reasons: {
        draftCancelled: "Order cancelled by the waiter before sending",
        sessionCancelled: "Service cancelled by the waiter",
        transferRequested: "Transfer requested in waiter mode",
        billRequestedToFinish: "Bill requested to finish the table",
        billClosed: "Bill closed by the waiter",
        sessionClosed: "Table finished by the waiter",
        tableDirty: "Service ended; table awaiting cleaning",
        callAnswered: "Call answered by the waiter",
        tableBlocked: "Table blocked by the waiter",
        tableCleaned: "Table cleaned by the waiter",
        tableRecovered:
          "Table occupied with no open service, sent to cleaning by the waiter",
        tableUnblocked: "Table unblocked by the waiter",
        orderSent: "Order sent by the waiter",
        itemRemoved: "Item removed by the waiter before sending",
      },
      order: {
        reviewDraft: "Review order",
        savingChanges: "Saving changes…",
        loadingOptions: "Loading item options…",
        finishingDraft: "Wait for this order to finish before continuing.",
        title: "New order",
        openFirst: "Open the table before placing orders.",
        header: "Table {{code}} · Order",
        searchAria: "Search product",
        searchPlaceholder: "Search product...",
        allCategories: "All",
        loadingMenu: "Loading menu...",
        loadingDraft: "Syncing the table draft...",
        draftTitle: "Current draft",
        draftEmpty: "No items in this draft.",
        decreaseAria: "Decrease {{name}}",
        increaseAria: "Increase {{name}}",
        removeAria: "Remove item",
        cancellingOrder: "Cancelling order...",
        cancelOrder: "Cancel order",
        cancelConfirm:
          "Cancel this draft? The action will be recorded in the history.",
        sending: "Sending...",
        send: "Send to preparation",
        sendQueued: "Order waiting for connection before it can be sent.",
        addQueued:
          "Item queued — it is listed below with a waiting tag. Do not tap again.",
        itemQueued: "Waiting for network",
        cancelQueued:
          "Cancellation is waiting for a connection. The draft is locked until confirmation.",
        pendingSync_one: "{{count}} change is waiting to sync.",
        pendingSync_other: "{{count}} changes are waiting to sync.",
        sendWaitingSync_one: "Sending unlocks after {{count}} change syncs",
        sendWaitingSync_other: "Sending unlocks after {{count}} changes sync",
        catalogError:
          "Could not load this branch's menu. This is a read failure, not an empty menu.",
        catalogEmpty:
          "No active products in this branch. Ask the manager to set up the menu.",
        noResults: "No product matches the search or category.",
        clearFilters: "Clear search and category",
        nextRoundOpen: "Previous order sent. This is a new order.",
        tablesUnavailable:
          "Could not read this branch's tables. That is a read failure, not a closed table.",
        modifierGroupEmpty:
          "{{name}} has no active options, so this product cannot be added. Tell your manager.",
        blocked: {
          cancelQueued:
            "Order cancellation waiting for connection: the menu stays locked until the server confirms.",
          noPermission:
            "Your profile cannot add items. Ask your manager to add to the order.",
          noOrderPermission:
            "Your profile cannot start a new order. Ask your manager to start this table's order.",
        },
        recent: "Recent",
        recentDetail: "shortcuts on this device",
        soldOut: "Sold out",
        queuedTitle: "Send queued",
        queuedBody:
          "The order has not reached production yet. It will retry with the same key when the connection returns.",
        sentTitle: "Order sent",
        sentBody: "Production received the order.",
        sentStations: "Sent to: {{stations}}",
        backToTable: "Back to table",
        errors: {
          add: "Could not add.",
          modifiers: "Could not load the product options. Try again.",
          startDraftOnline:
            "Connect to start the order. Only actions targeting an existing draft can wait to sync.",
          send: "Failed to send.",
          sendReplayRejected:
            "The server rejected the pending send. Review the draft before trying again.",
          cancel: "Could not cancel the order.",
          removeItem: "Could not remove the item.",
          quantity: "Could not change the quantity.",
        },
      },
      checkout: {
        receipt: {
          remaining: "Balance not confirmed by cashier",
          title: "Declared receipts",
          description:
            "Already received money from the guest? Enter the amount and method. The cashier checks the proof or cash and confirms the payment.",
          confirmed: "Confirmed by cashier",
          pending: "Awaiting review",
          available: "Not yet declared",
          pendingDetail: "{{amount}} declared · awaiting cashier review",
          unknown: "Check the bill's receipts before collecting from the guest.",
          allDeclared:
            "The full balance has already been declared. Wait for the cashier to review it; do not collect again.",
          empty: "No receipts declared.",
          method: "Receipt method",
          amount: "Amount received",
          amountHint:
            "Enter the net amount, excluding change returned. For mixed methods, declare one receipt at a time.",
          split: "Bill split",
          wholeBill: "Whole bill",
          reference: "Proof reference (optional)",
          referenceHint:
            "For example, the PIX or card terminal transaction reference. Do not enter card details.",
          note: "Receipt note (optional)",
          submit: "Declare receipt",
          sending: "Declaring receipt…",
          retry: "Check and resend the same receipt",
          uncertain:
            "The submission could not be confirmed. Keep these details and retry: the same receipt will not be duplicated.",
          noPermission:
            "Your role can follow the bill but cannot declare receipts. Ask the cashier to review it.",
          requestFirst:
            "End consumption and send the bill to the cashier before declaring a receipt.",
          unavailable:
            "Receipts could not be verified. Refresh the bill before declaring another amount.",
          failure: "The receipt could not be declared.",
          declaredBy: "Declared by {{name}}",
          rejectedReason: "Reason: {{reason}}",
          fullAmountRequired:
            "This branch requires the full balance of the bill or selected split in one receipt.",
          status: {
            PENDING_REVIEW: "Awaiting cashier review",
            CONFIRMED: "Confirmed by cashier",
            REJECTED: "Rejected by cashier",
          },
        },
        handoff: {
          noBalanceTitle: "No outstanding balance",
          noBalanceBody: "This bill has no outstanding amount. The cashier must review and complete it before service can end.",
          cashierCompletion: "The cashier must review and complete the bill before the table can be released.",

          reviewBill: "Review and send to cashier",
          splitBalance: "Total {{total}} · Remaining {{remaining}}",
          reversed: "Reversed: {{amount}}",
          closedTitle: "Bill completed by the cashier",
          closedBody: "The cashier reviewed and completed the bill. Return to the table to end service when the guests leave.",
          paidTitle: "Payment confirmed",
          paidBody: "Payment is confirmed. Wait for the cashier to complete the bill before ending service.",
          cancelledTitle: "Bill cancelled",
          cancelledBody: "This bill was cancelled. Check with the cashier before continuing service.",
          openTitle: "Review and send to the cashier",
          openBody: "Review the items and finish ordering by sending the bill to the cashier. Sending does not record payment.",
          waitingTitle: "Waiting for the cashier",
          waitingBody: "Bill sent. If you already received money from the guest, declare it below. The cashier reviews receipts and completes the bill.",
          cashierOnly: "You can collect from the guest and declare the receipt. Only the cashier confirms payments and completes the bill.",
          noteLabel: "Note for the cashier (optional)",
          backToTable: "Back to table",
          viewBill: "View bill status",
        },
        releasedDirty:
          "This table needs cleaning. Mark Table clean on the floor when it is ready.",
        releasedAvailable: "The table is available for new guests.",
        header: "Table {{code}} · Cashier handoff",
        heroRemaining: "Left to collect",
        heroDetail: "Total {{total}} · Paid {{paid}}",
        heroChange: " · Change {{change}}",
        amountTitle: "Payment amount",
        splitAria: "Select bill split",
        splitFallback: "Split {{count}}",
        splitTitle: "Split bill",
        splitOptional: "Optional · configure before the first payment",
        splitCreated_one: "{{count}} split created",
        splitCreated_other: "{{count}} splits created",
        splitOpen: "Configure",
        splitAdjust: "Adjust",
        splitLocked: "The split is protected after the first payment.",
        splitModeAria: "Bill split mode",
        splitModes: {
          EQUAL: "Equal",
          BY_SEAT: "By person",
          BY_ITEM: "By item",
        },
        splitCount: "Number of splits",
        splitDecrease: "Decrease number of splits",
        splitIncrease: "Increase number of splits",
        splitPreview: "Approximately {{amount}} per split",
        splitCreate: "Create split",
        splitting: "Splitting...",
        splitReplaceConfirm:
          "Replace the current split? This is only allowed before any payment.",
        splitItemHint:
          "Select the current person's items. Anything left becomes the final split automatically.",
        splitItemQuantity: "{{count}} units · {{amount}} each",
        splitItemDecrease: "Decrease {{name}} for this person",
        splitItemIncrease: "Increase {{name}} for this person",
        splitPersonName: "Person {{count}}",
        splitPersonSummary: "Person {{count}} · {{items}} units",
        splitClosePerson: "Finish person {{count}}",
        splitUnitsRemaining_one: "{{count}} unit left to assign",
        splitUnitsRemaining_other: "{{count}} units left to assign",
        splitReset: "Start over",
        splitCreateItems: "Split by item",
        applied: "Amount applied to the bill",
        changeToCustomer: "Change for the customer",
        changeDisabled:
          "This branch does not allow change: collect the exact amount.",
        cashAuditNote: "Received {{received}} · change {{change}}",
        quickExact: "Exact",
        quickNext10: "Next {{amount}}",
        quickNext50: "Next {{amount}}",
        quickRemaining: "Remaining",
        quickHalf: "50%",
        quickQuarter: "25%",
        methodTitle: "Payment method",
        noteLabel: "Note",
        notePlaceholder: "E.g.: received via Pix on card machine 2",
        registering: "Recording...",
        register: "Record {{amount}}",
        successTitle: "Payment recorded",
        successMethod: "Received via {{method}}",
        successRemaining: "Bill remaining",
        finishTable: "Close service",
        continuePayment: "Continue collecting",
        settledTitle: "Bill fully paid",
        releaseTitle: "Bill settled",
        releaseBody:
          "Close service when the guests leave. Then check whether the table needs cleaning.",
        finishConfirm: "Confirm closing the bill and service for this table?",
        cancelRelease: "Not now",
        confirmRelease: "Yes, close service",
        releasing: "Closing...",
        releasedTitle: "Service closed",
        releasedBody:
          "Bill and service closed. The final status was confirmed by the server.",
        backToFloor: "Back to floor",
        amountMode: "Collection type",
        totalPayment: "Full payment",
        partialPayment: "Partial payment",
        remainingChanged:
          "The bill changed after this amount was entered. {{amount}} is now left to collect — check before recording.",
        useNewRemaining: "Use the new amount",
        confirmationPending:
          "The payment was recorded; the supplemental confirmation will retry automatically.",
        paymentErrors: {
          cashRegisterRequired:
            "No cash register is open at this branch. Open it (or ask someone with permission) and record the payment right after — nothing was charged.",
          pixChargeActive:
            "There is an open Pix charge for this amount. Confirm or cancel it in Cash before collecting another way — nothing was charged.",
          deliveryCancelled:
            "The delivery for this bill was cancelled, so it no longer accepts payment. Check the order with your manager before collecting.",
          commandPending:
            "This payment is still being processed. Wait a few seconds and tap Record again with the same amount — it will not be charged twice.",
          commandUnknown:
            "The outcome of this payment could not be confirmed. Check the bill's payments: if the amount is already there, move on; if not, record it again.",
          commandReconciled:
            "This payment was closed manually by management and will not be replayed. Check the bill and record again only if the amount is still missing.",
          commandFingerprintMismatch:
            "This attempt changed something about the payment. Review amount, method and note, then tap Record again.",
          commandEffectConflict:
            "This payment is linked to another bill. Do not retry: ask your manager to check it first.",
          commandAmbiguousLimit:
            "Too many payments on this account are awaiting reconciliation. Management must clear them in Cash before new payments.",
          activeBranchRequired:
            "Your session has no active branch. Sign out and back in choosing the branch before collecting.",
          kernelUnavailable:
            "Payment recording is unavailable right now. Nothing was charged — try again shortly.",
        },
        wallet: {
          title: "No cash register open: hold in the wallet?",
          body:
            "The amount is recorded in the branch wallet and management reconciles it in Cash later. Nothing has been charged yet.",
          reasonLabel: "Reason (required)",
          reasonPlaceholder: "e.g. cash register not opened for this shift yet",
          cancel: "Not now",
          confirm: "Hold in the wallet",
        },
        blocked: {
          noPermission:
            "Your profile cannot record payments. Call the cashier or your manager.",
          splitsSettled:
            "Every split is already paid and there is no balance outside them. Redo the split on the POS or call your manager.",
          splitSurplus:
            "The existing splits are already paid: this amount goes to the bill balance.",
          pixLive:
            "There is an open Pix on this bill. Recording by hand now would charge twice — wait for the customer to pay, or for the code to expire.",
          /*
           * Same rule as Pix, for the same defect: while the card machine is
           * charging, recording "debit card" by hand puts TWO payments on the
           * same bill — one typed by the waiter and one written when the device
           * approves. Neither is easy to find later.
           */
          terminalLive:
            "The card machine is charging this bill. Recording by hand now would charge twice — wait for the customer to tap, or cancel the charge.",
        },
        /*
         * Online Pix in the waiter app. It sits apart from the five methods
         * beside it because it is the only one where the SYSTEM charges: the
         * others are records of money that already happened.
         */
        pixOnline: {
          title: "Charge by Pix",
          hint:
            "Generates a code for the customer to pay from their phone. The system confirms on its own when the money lands — you do not have to record anything afterwards.",
          create: "Generate a {{amount}} code",
          creating: "Generating…",
          qrAlt: "Pix QR code for this bill",
          copy: "Copy code",
          copied: "Code copied",
          copyError: "Could not copy. Show the QR to the customer.",
          waiting: "Waiting for payment…",
          paidSettling: "Payment received, closing the bill…",
          expired:
            "The code expired without payment. Generate another, or record by another method.",
          cancelled: "The charge was cancelled. Generate another if you still need to charge.",
          failed:
            "The charge failed at the provider. Generate another, or record by another method.",
          dismiss: "Dismiss",
          unavailable:
            "This branch has not linked a receiving account yet. The owner sorts it out in Settings → Payouts; until then, charge by another method.",
          demoBlocked: "The demo does not generate a real Pix. Leave it to charge.",
        },
        /*
         * THE CARD MACHINE AS A PERIPHERAL.
         *
         * A second section of its own, for the same reason as online Pix: the
         * five methods beside it are RECORDS of money that already happened,
         * and here it is the system that wakes the device up. The material
         * difference is that on this rail the card is PRESENT — there is an
         * authorization code and there is a receipt — which is why the copy
         * talks about the device and the card, never about "confirming" a
         * payment.
         */
        terminal: {
          title: "Charge on the card machine",
          hint:
            "Sends the amount to the card machine paired with this branch. It wakes up asking for the card and the result comes back on its own — you record nothing afterwards.",
          kindLabel: "How the customer will pay",
          kind: {
            debit: "Debit",
            credit: "Credit",
          },
          installmentsLabel: "Installments",
          installmentsOption: "{{count}}x",
          /* Credit only: debit does not split into installments, and offering
             the choice there would promise what the machine refuses after the
             customer already heard "how many payments?". */
          installmentsHint: "Debit has no installments.",
          charge: "Charge {{amount}} on the machine",
          sending: "Sending to the card machine…",
          /* The line the waiter says out loud to the customer. It comes before
             any technical state on purpose. */
          tapCard: "Ask the customer to tap their card",
          device: "Device: {{device}}",
          state: {
            OPEN: "Waking the card machine…",
            ON_TERMINAL: "The card machine is asking for the card.",
            PROCESSING: "Card read. Authorizing with the bank…",
            FINISHED: "Approved. Closing the bill…",
            CANCELED: "The charge was canceled. Nothing was debited.",
            ERROR:
              "It did not go through. The bank or the machine declined — nothing was debited. Try again, or collect by another method.",
          },
          cardLine: "{{brand}} •••• {{last4}}",
          authorizationCode: "Auth {{code}}",
          cancel: "Cancel charge",
          canceling: "Canceling…",
          cancelFailed:
            "Could not reach the server to cancel. The charge is still on the card machine — check the device before trying again.",
          /*
           * THE THREE OUTCOMES OF CANCELING, and none of them is "it failed".
           *
           * `alreadyPaid` is the one the screen cannot get wrong: the tap
           * arrived after the card did. Saying "failed" here would make the
           * waiter charge a customer who was ALREADY debited a second time.
           */
          cancelVerdict: {
            alreadyPaid:
              "Too late: the customer had already paid. The card was debited and the bill is being closed — do not charge again.",
            canceled:
              "Charge canceled. The card machine stopped and nothing was debited.",
            unknown:
              "Could not confirm the cancellation. Check the card machine before charging again: if the customer paid, the bill closes on its own in a moment.",
          },
          /* O stop-ship do PRODUTO (409), diferente dos seis motivos de
             filial (503): ali o dono conserta, aqui nao ha o que consertar. */
          disabled:
            "Charging on the card machine is not released in this version yet. It is not this branch nor the device — charge on the machine by hand and record it as debit or credit.",
          retry: "Try again",
          dismiss: "Dismiss",
          demoBlocked:
            "The demo does not talk to the card machine. Leave it to charge.",
          /*
           * THE SIX REFUSAL REASONS, each with its own way out.
           *
           * A generic line here ("card machine unavailable") sends the waiter
           * to support for three things the owner fixes in one click and for
           * one that clears on its own. Six sentences because there are six
           * different ways out, and two of them are not even his to take.
           */
          unavailable: {
            NO_ACCOUNT_LINKED:
              "This branch has not linked a receiving account yet, so there is no way to talk to any card machine. The owner sorts it out in Settings → Payouts; until then, collect by another method.",
            ACCOUNT_REVOKED:
              "This branch's receiving account was revoked at Mercado Pago. Until it is linked again the card machine takes no charge from the system — collect by another method and tell your manager.",
            CREDENTIAL_UNREADABLE:
              "The system could not read this branch's account credential right now. This usually clears on its own: try again in a moment; if it persists, collect by another method.",
            NO_TERMINAL_PAIRED:
              "No card machine is paired with this branch. Only the owner can pair one, in Settings → Payouts. Charge on the machine by hand and record it as debit or credit.",
            TERMINAL_NOT_ACCEPTING:
              "This branch's card machine is in standalone mode: it ignores charges sent by the system. Type the amount on the device itself and record it by hand; the owner turns integrated mode on in Settings → Payouts.",
            DISABLED_FOR_BRANCH:
              "Charging on the card machine is turned off for this branch. This is not a failure — collect by another method and talk to your manager if it needs turning on.",
            PROVIDER_UNREACHABLE:
              "The card machine provider did not respond right now. Nothing was changed: try again in a moment; if it persists, collect by another method.",
          },
        },
        errors: {
          noBill: "Bill not found.",
          billUnavailable:
            "Could not read this table's bill. That is a read failure, not a missing bill.",
          sessionWithoutBill: "This table is open with no bill.",
          sessionWithoutBillHint:
            "No item has been added yet, or the bill was never created. Go back to the table and add the order; if it persists, tell your manager.",
          staleBill:
            "The last read of this bill failed. The amounts below may be out of date.",
          noAmount: "Enter an amount to collect.",
          /* `pixOnline` and the card machine both called this key from day one
             and it never existed in any catalog: i18next runs with no textual
             fallback, so the waiter literally read
             "waiter.checkout.errors.invalidAmount" when charging with an empty
             field. */
          invalidAmount: "Enter a valid amount before charging. Nothing was sent.",
          overCash:
            "An amount above the remaining balance is only allowed in cash for change calculation.",
          overpaymentDisabled:
            "This branch does not allow change. Collect exactly {{amount}}.",
          notRequested: "Request the bill before recording a payment.",
          split: "Could not split the bill.",
          splitLocked: "The bill cannot be split again after a payment.",
          splitPermission: "You do not have permission to split this bill.",
          release: "Could not release the table.",
          releaseOpenAmount:
            "There is still an outstanding balance. Finish collecting before release.",
          releasePermission:
            "Your profile cannot close both the bill and the table.",
          generic: "Could not record.",
        },
      },
      orders: {
        kicker: "Personal shift queue",
        title: "Priorities",
        subtitle:
          "What needs to leave the counter, reach the table, or be collected first.",
        criticalActions: "critical actions",
        ready: "Ready",
        production: "Production",
        calls: "Calls",
        actionNow: "Act now",
        all: "All",
        loading: "Loading priorities...",
        calmTitle: "All under control",
        calmBody: "No order requires action right now.",
        otherTitle: "Other floor actions",
        otherSubtitle: "Calls, bills, drafts and integrity",
        review: "Review",
        mine: "Your table",
        floor: "Floor",
        ago: "{{elapsed}} ago",
        status: {
          sent: "Sent",
          preparing: "In preparation",
          partiallyReady: "Partially ready",
          ready: "Ready to deliver",
          delivered: "Delivered",
        },
        queueCount_one: "{{count}} action ordered by urgency and wait.",
        queueCount_other: "{{count}} actions ordered by urgency and wait.",
        queueCountAria_one: "{{count}} action in queue",
        queueCountAria_other: "{{count}} actions in queue",
        categoryAria: "Filter priorities by category",
        loadError: "Could not load priorities.",
        calmDetailedBody:
          "You will be notified when something needs your action.",
        viewMyTables: "View my tables",
        emptyCategory: "No priorities in this category.",
        showAll: "Show all",
        queueAria: "Priority queue",
        viewEvidence: "View evidence",
        categories: {
          all: "All",
          ready: "Ready",
          calls: "Calls",
          bills: "Bills",
          cleaning: "Cleaning",
          production: "Production",
          incidents: "Incidents",
        },
      },
      modifierSheet: {
        subtitle: "Pick the options before adding to the order",
        adding: "Adding...",
        add: "Add",
        addWithPrice: "Add · +{{price}}",
        required: "Required",
        upTo: "Up to {{max}}",
        groupEmpty:
          "{{name}} has no active options. Tell your manager - this item cannot be added like this.",
        notesLabel: "Item notes (optional)",
        notesPlaceholder: "E.g.: no onion, sauce on the side",
      },
      status: {
        available: "Available",
        occupied: "Occupied",
        production: "In production",
        calling: "Calling",
        payment: "Awaiting payment",
        dirty: "Dirty",
        blocked: "Blocked",
      },
      priorities: {
        urgent: "Urgent",
        next: "Next action",
        callTitle: "Table {{code}} called",
        callDetail: "Service request awaiting a response",
        paymentTitle: "Cashier · Table {{code}}",
        paymentDetail: "{{amount}} awaiting the cashier",
        readyTitle: "Take to table {{code}}",
        readyDetail: "Order ready at the pass",
        draftTitle: "Draft on table {{code}}",
        draftDetail: "Order not yet sent to production",
        overdueTitle: "Review table {{code}}",
        overdueDetail: "Service open for {{elapsed}}",
      },
  },
};

export default enUSWaiter;
