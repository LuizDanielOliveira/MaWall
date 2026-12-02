import type { IntegrationsResource } from "./pt-BR.integrations";

/** English (US) — mesma arvore de chaves de pt-BR.integrations. */
const enUSIntegrations: IntegrationsResource = {
  integrations: {
    center: {
      workspace: {
        eyebrow: "PART OF YOUR EVERYDAY OPERATION",
        subtitle:
          "Your store, your menu and your customer conversations. Everything in its place.",
        title: "What would you like to take care of?",
        hint: "Choose an area. Each panel shows its own permissions and module status.",
        navAria: "Go to an area of this connection",
        areasAria: "iFood management areas",
        scopeDetails: "Understand limits and authorizations",
        scopeShort:
          "Each module needs its own authorization. An active connection does not mean certification.",
        connectionTools: "Your store connections",
        connectionDetails: "Technical connection details",
        adapter: "Connector version",
        mirrorMode: "Mirror mode",
        modulePermissions:
          "Mirror mode does not authorize changes on iFood. Store, menu and reviews use their own permissions and release controls.",
        tasks: {
          store: {
            title: "Look after your store",
            body: "Check availability, organize opening hours and manage pauses.",
          },
          catalog: {
            title: "Prepare your menu",
            body: "Bring in your products, review prices and track publication.",
          },
          reviews: {
            title: "Hear from your customers",
            body: "Read reviews and take care of replies waiting for you.",
          },
        },
        areas: {
          overview:
            "Start with the connection status and choose your next step.",
          orders: "Follow incoming orders and open their details when needed.",
          store:
            "From opening time to the last order: your store availability, pauses and hours.",
          catalog:
            "Check what comes from iFood, prepare prices and review before publishing.",
          reviews:
            "Every review is a conversation. Check deadlines and track reply delivery.",
          finance:
            "View the amounts reported by the channel and follow reconciliation.",
          activity:
            "See what arrived, what was processed and what needs attention.",
          health:
            "Check the latest reading and investigate synchronization issues.",
          settings:
            "Choose what MaWall may do and review this connection's configuration.",
        },
        setupPath: "How to connect your store to iFood",
        setup: {
          connect: {
            title: "Register your store",
            body: "Enter the store you want to connect.",
          },
          authorize: {
            title: "Check access",
            body: "Authorize on iFood and review each module's permissions.",
          },
          operate: {
            title: "Take care of operations",
            body: "Open the released features and follow everything here.",
          },
        },
      },
      commandResolution: {
        title: "Changes awaiting confirmation",
        description:
          "These requests have no final outcome. Further changes to the same product wait for the earlier attempt to finish.",
        saved:
          "Decision recorded with the supplied evidence. The attempt was closed locally; subsequent changes remain subject to normal authorization. No command was resent.",
        loading: "Loading pending attempts…",
        loadError: "Unable to load pending attempts.",
        empty:
          "No catalog attempts with an uncertain outcome for this merchant.",
        product: "Product: {{id}}",
        option: "Option: {{id}}",
        merchant: "iFood merchant: {{id}}",
        receipt: "Batch receipt: {{id}}",
        identifiers: "View identifiers and receipt",
        review: "Review final outcome",
        permission:
          "Resolution requires product and settings management permissions.",
        decision: "Record the operator-reported final outcome",
        warning:
          "Use only a definitive iFood confirmation for this request or batch. Current product price or availability does not prove that a delayed request has finished. This action closes the attempt in MaWall without resending it. For a publication, applied allows dependent price and availability changes to proceed; not applied cancels dependents that have not been sent.",
        outcome: "Final outcome at the partner",
        choose: "Select the final outcome",
        applied: "Request completed and applied",
        notApplied: "Request terminated without applying",
        evidence:
          "Evidence of this change request's final outcome (receipt, record or support confirmation, with date and time)",
        reason: "Reason for the decision",
        confirm: "Enter the command identifier shown above",
        finality:
          "I confirm the evidence refers to this request or batch and establishes its final completion at the partner; I am not relying only on the product's current state.",
        save: "Record decision and release subsequent changes",
        cancel: "Cancel",
        reload: "Refresh pending attempts",
        previous: "Previous",
        next: "Next page",
        saveError:
          "Unable to record the decision. Refresh the pending attempt if the command changed.",
        incomplete: "Provide evidence, a reason and all confirmations.",
        types: {
          PUBLISH_CATALOG_ITEM: "Product and option publication",
          UPDATE_CATALOG_ITEM_PRICE: "Price change",
          PAUSE_CATALOG_ITEM: "Pause product",
          RESUME_CATALOG_ITEM: "Resume product",
          UPDATE_CATALOG_OPTION_PRICE: "Option price change",
          PAUSE_CATALOG_OPTION: "Pause option",
          RESUME_CATALOG_OPTION: "Resume option",
        },
      },
      catalog: {
        title: "Connect your store's services",
        subtitle: "Choose an integration to set up or review.",
        orders: "Orders",
        payments: "Payments",
        mercadoPagoName: "Mercado Pago",
        fiscal: "Tax",
        data: "Data",
        ifood:
          "Orders, store, menu and reviews closer to you. Set up the connection and check the features released for your restaurant.",
        mercadoPago: "Link the account that receives Pix and card payments.",
        fiscalBody:
          "Review the tax integration and features available to your store.",
        csvBody: "Import data from your system using a file.",
        ninetyNineFoodBody:
          "Receive, accept and dispatch 99Food orders in MaWall. The connection uses the MaWall app: the store only authorizes it.",
        configure: "Set up iFood",
        open: "Open integration",
        paymentAction: "Set up payments",
        back: "All integrations",
        partialError: "Other services could not be loaded right now.",
      },
      stores: {
        title: "Your stores",
        totals:
          "{{stores}} stores · {{receiving}} receiving · {{paused}} paused · {{orders}} orders today · {{gross}}",
        loading: "Reading the stores...",
        branchPaused: "Whole branch paused until {{time}}: reopening one store does not reopen its link.",
        moneyHiddenShort: "—",
        moneyHidden: "Payout only shows for people who can see reports.",
        loadError: "Could not read the stores right now.",
        retry: "Try again",
        refresh: "Refresh",
        mainStore: "{{name}} (main store)",
        receiving: "Receiving orders",
        notReceiving: "Not receiving: {{reason}}",
        reasonPaused: "polling paused",
        reasonGrant: "no production grant",
        reasonGrantStale: "grant from another connection version",
        reasonOff: "connection stopped",
        reasonNeverRead: "no read yet",
        reasonSilent: "no read for {{minutes}} min",
        partnerOpen: "Open on iFood",
        partnerClosed: "Closed on iFood",
        partnerPaused: "Paused on iFood until {{time}}",
        partnerPausedNoEnd: "Paused on iFood",
        partnerUnknown: "iFood not answering now",
        partnerNotLive: "Connection not active yet",
        publicPaused: "Store link paused until {{time}}",
        publicPausedBranch: "Link closed by the branch pause until {{time}}",
        brandOff: "Brand switched off: switch it on under Brands to pause or reopen",
        today_one: "order today · {{gross}}",
        today_other: "orders today · {{gross}}",
        todayHidden_one: "order today",
        todayHidden_other: "orders today",
        awaiting_one: "{{count}} awaiting acceptance",
        awaiting_other: "{{count}} awaiting acceptance",
        held_one: "{{count}} held without order",
        held_other: "{{count}} held without order",
        disputes_one: "{{count}} dispute",
        disputes_other: "{{count}} disputes",
        reviews_one: "{{count}} unanswered review",
        reviews_other: "{{count}} unanswered reviews",
        grantValid_one: "Grant valid for {{count}} day",
        grantValid_other: "Grant valid for {{count}} days",
        grantExpiring_one: "Grant expires in {{count}} day",
        grantExpiring_other: "Grant expires in {{count}} days",
        grantToday: "Grant expires today",
        grantExpired: "Grant expired",
        grantStale: "Grant from another version: renew it in the console",
        grantNone: "No production grant",
        pause: "Pause",
        reopen: "Reopen",
        pauseAll: "Pause all",
        reopenAll: "Reopen all",
        pauseTitle: "Pause {{name}} for how long?",
        pauseAllTitle: "Pause all stores for how long?",
        minutes: "{{count}} min",
        hours_one: "{{count}} h",
        hours_other: "{{count}} h",
        withPublicStore: "Also the public store link",
        reasonLabel: "Reason",
        reasonPlaceholder: "e.g. kitchen is full",
        confirmPause: "Pause now",
        pausing: "Pausing...",
        cancel: "Keep as it is",
        failed: "Could not pause right now.",
        publicDone: "Public store paused until {{time}}.",
        publicReopened: "Public store reopened.",
        branchStillPaused: "The link stays closed by the branch pause until {{time}}.",
        brandFailed: "{{name}}: failed ({{error}}).",
        notesAt: "at {{time}}",
        storePaused: "{{name}}: paused on iFood until {{time}}.",
        storeReopened: "{{name}}: reopened on iFood.",
        storePausedByOther: "{{name}}: still paused by another pause until {{time}}.",
        storePausedByOtherNoEnd: "{{name}}: still paused by another pause.",
        storeFailed: "{{name}}: {{error}}",
        openOperation: "Open operation",
        summaryTitle: "Reviews and payout by store ({{days}} days)",
        store: "Store",
        reviewsHeader: "Reviews",
        rating: "Rating",
        unanswered: "Unanswered",
        orders: "Orders",
        gross: "Gross",
        commission: "Commission and fee",
        net: "Net",
        total: "Total",
      },
      onboarding: {
        operationTitle: "Follow operations",
        operationHint:
          "Open the workspace to take care of your store, menu and reviews with the features released for you.",
        managedTitle: "Connect through MaWall",
        managedReady:
          "The server prepares application access. You only need to authorize your store on iFood.",
        managedPending:
          "MaWall still needs to prepare application access. You can save the store now; it will wait for that setup.",
        managedReadyLabel: "Prepared by MaWall",
        managedPendingLabel: "Waiting for MaWall setup",
        ownApp: "Use your own application's credentials",
        useMawall: "Connect through MaWall",
        credentialsPendingTitle:
          "Store saved. Application access still needs setup.",
        credentialsPendingHint:
          "MaWall's integration administrator handles this step. Once the application is prepared, you can check store authorization.",
        eyebrow: "IFOOD + MAWALL",
        title: "Your iFood. In good company.",
        subtitle:
          "Connect your store once. Then take care of operations in MaWall, with clarity at every step.",
        connectionsTitle: "Your restaurant on iFood",
        connectionsHint:
          "Add the store, check access and follow each step here.",
        preparing: "Setup",
        benefitOrders: "Orders in one place",
        benefitFlow: "From confirmation to delivery",
        progressAria: "Steps to connect iFood",
        savedStep: "Store details",
        savedHint: "Details saved",
        accessStep: "iFood access",
        accessChecked: "Checked this session",
        journey: {
          title: "STEP BY STEP",
          count: "{{done}} of {{total}} steps",
          elsewhere:
            "Done under “Get ready for real orders”, by whoever manages integrations.",
          pilotOff: "Available once MaWall turns on the orders pilot.",
          owner: {
            you: "With you",
            store: "With the store, in the Partner Portal",
            mawall: "With MaWall",
            auto: "Automatic",
          },
          store: {
            missing: "The store ID is missing: use Edit details.",
          },
          authorization: {
            pending:
              "The store approves MaWall's access in the Partner Portal. Then click Verify access.",
            stored: "Checked on {{time}}",
            live: "Checked: the connection is activated.",
            notOwned:
              "The store has not approved MaWall in the Partner Portal yet, or the ID is different.",
            probeFailed:
              "iFood refused the store lookup. This is on MaWall's side, not the store's.",
            moduleRefused:
              "iFood did not enable the store lookup (Merchant module). The store's authorization in the Partner Portal counts; MaWall confirms it on the first read.",
            notAuthorized:
              "The store has not authorized MaWall in the Partner Portal yet.",
            confirmed: "Confirmed by the iFood read on {{time}}",
            failed: "iFood did not confirm the access. Code: {{code}}.",
          },
          authority: {
            title: "Who handles the order",
            pending:
              "Under “Get ready for real orders”, choose “The sale is ours” and turn on “Open the order here”.",
            done: "Saved: the iFood order opens here and opens a kitchen ticket.",
            doneNoKitchen:
              "Saved: the order opens here, but no kitchen ticket is opened.",
            blocked:
              "As it is, the iFood order does not enter the queue: turn on “Open the order here”.",
          },
          menu: {
            title: "iFood menu linked",
            pending:
              "Under “Get ready for real orders”, link the products sold on iFood.",
            done: "{{linked}} of {{total}} active products linked",
            linked_one: "{{count}} product linked",
            linked_other: "{{count}} products linked",
            held_one:
              "{{count}} held item: link it now, iFood cancels in 8 minutes.",
            held_other:
              "{{count}} held items: link them now, iFood cancels in 8 minutes.",
          },
          release: {
            title: "MaWall activation",
            done: "Activated: the connection is live.",
            waiting: "The store is ready. MaWall checks and activates.",
            todo: "After the steps above.",
            console: "Authorize real orders in the console",
          },
          orders: {
            done: "Last iFood read: {{time}}.",
            waiting: "Activated. Waiting for the first iFood read.",
            stale: "Activated, but the last iFood read was on {{time}}.",
            degraded: "The iFood read is failing. MaWall retries on its own.",
            paused: "Connection paused: nothing is read from iFood.",
          },
        },
        ordersStep: "Receive orders",
        ordersHint: "After activation",
        nextStep: "NEXT STEP",
        verifyTitle: "Let's check your store's access",
        verifyHint:
          "This checks whether the application can access the restaurant you entered. Run it again after the store authorizes the connection.",
        waitingTitle: "Access checked. Operations still need activation.",
        waitingHint:
          "Receiving orders requires application approval, store authorization on iFood and activation by MaWall. Checking access does not start operations.",
        pausedTitle: "This connection is paused",
        pausedHint:
          "Resume setup to check access before returning to operations.",
        disconnectedTitle: "This connection was closed",
        disconnectedHint:
          "Create a new connection to link the restaurant again.",
        verifying: "Checking access…",
        connectionDetails: "Connection details",
        guideTitle: "What needs to happen before starting?",
        guideHint: "Each step has an owner. Follow the process here.",
        guide: {
          application: {
            title: "MaWall requests access to your store",
            body: "Using the store's CNPJ, MaWall requests access on iFood.",
            owner: "MaWall",
          },
          permission: {
            title: "The store approves in the Partner Portal",
            body: "The owner approves the request in the iFood Partner Portal, where the store ID also is.",
            owner: "Store owner",
          },
          operation: {
            title: "Register here, and MaWall activates",
            body: "Register the store with its ID and verify access. The connection's step by step shows what is missing and who does it.",
            owner: "You and MaWall",
          },
        },
        openPartner: "Open Partner Portal",
        diagnostics: "Detailed integration diagnostics",
        formTitle: "Let's connect your store",
        formHint:
          "Enter your store name and iFood ID. MaWall handles application access.",
        formProgress: "Connection setup",
        detailsStep: "Enter details",
        reviewStep: "Review and save",
        storeSection: "Your restaurant",
        merchantHint:
          "This ID identifies your store on iFood. It is not the business tax ID.",
        findId: "Where can I find the store ID?",
        findIdHelp:
          "Sign in to the Partner Portal with the restaurant account and check its store details. If you cannot find the ID, ask the person managing the integration. Copy the entire identifier, including dashes.",
        appSection: "Application access",
        appHint:
          "These are the integration application's credentials, not the restaurant's iFood password. If MaWall manages the application, ask the technical administrator to complete this section.",
        secretHint:
          "The server protects the key. It will not be displayed again after saving.",
        optionalTitle: "Internal reference and commission",
        optionalTag: "Optional",
        reviewTitle: "Do these details look right?",
        reviewHint:
          "Check the restaurant before saving. You can then verify iFood access.",
        afterSave:
          "Saving keeps the connection in setup. Orders start arriving only after authorization and operational activation.",
        protected: "Key protected when saved",
      },
      setup: {
        step: "Step {{step}} of 2",
        emptyTitle: "Start with your store",
        emptyBody:
          "Select New connection to enter your store name and iFood store ID.",
        boundary:
          "Saving details prepares the connection. To receive and manage real orders, iFood must approve the application, the store must authorize it, and MaWall must enable operations.",
        saved: "Details saved. Check access to verify the store connection.",
        checked:
          "Access checked. Review the conditions below before operating real orders.",
        checkFailed:
          "iFood did not confirm access to this store. Check the ID, credentials and authorization in the Partner Portal. Code: {{code}}.",
        failed: "Could not save or verify the connection. Please try again.",
        edit: "Edit details",
        openOperation: "Open operations",
        viewOrders: "View orders",
        save: "Save details",
        verify: "Check access",
        pause: "Pause connection",
        reopen: "Resume setup",
        reopened:
          "Setup reopened. Check access and the requirements before resuming operations.",
        credentials: "Credentials",
        credentialsSaved: "Stored securely",
        credentialsMissing: "Not provided yet",
        notInformed: "Not provided yet",
        keepSecret:
          "Leave blank to keep the stored credential. It is never displayed again.",
      },
      prepare: {
        title: "Get ready for real orders",
        intro:
          "Complete these two steps before the first real order. An iFood order only enters the acceptance queue when every item in it has a product here. If one is missing, the order is held and iFood cancels it after 8 minutes.",
        loading: "Loading products and links…",
        loadError: "Could not load the products and links.",
        retry: "Try again",
        held: {
          title: "Items from held orders: {{count}}",
          body: "Pick the product here for each item. Once linked, the order enters the queue on the next iFood read, within 30 seconds.",
          noName: "unnamed item",
          code: "code {{code}}",
          quantity: "qty {{count}}",
          order: "order {{order}}",
          pick: "Product here",
          pickPlaceholder: "Choose the product",
          link: "Link",
          replaceWarning:
            "This product is already linked to “{{name}}”. Linking here replaces that link.",
        },
        authority: {
          step: "1. Who handles the order",
          hint: "For the order to enter the acceptance queue and reach the kitchen, choose “The sale is ours” and turn on “Open the order here” and “Open a kitchen ticket when the order arrives”. Keep “Issue the tax invoice” off during the pilot.",
          pilot: "Use the pilot default",
        },
        menu: {
          step: "2. iFood menu",
          hint: "For each product sold on iFood, type the item name exactly as it appears on the iFood menu. If the store filled in the “PDV code” in the Partner Portal, enter it too: it keeps working if the name changes.",
          search: "Search product",
          searchAria: "Search product by name or SKU",
          progress: "{{linked}} of {{total}} active products linked",
          bulk: "Link by the same name ({{count}})",
          bulkConfirm_one:
            "{{count}} active product without a link will be linked using the name here as the iFood name. First check that the name matches the iFood menu.",
          bulkConfirm_other:
            "{{count}} active products without a link will be linked using the name here as the iFood name. First check that the names match the iFood menu.",
          bulkSkipped_one:
            "{{count}} product is left out because the name repeats or already belongs to another link. Link it by hand.",
          bulkSkipped_other:
            "{{count}} products are left out because the name repeats or already belongs to another link. Link those one by one.",
          confirm: "Confirm",
          cancel: "Cancel",
          truncated:
            "Showing the first 500 products. Search by name and press Enter to find the others.",
          empty: "No product found.",
          other_one: "{{count}} link belongs to a product outside this list.",
          other_other: "{{count}} links belong to products outside this list.",
          columns: {
            product: "Product here",
            name: "Name on iFood",
            code: "PDV code (optional)",
            state: "Status",
            actions: "Actions",
          },
          state: {
            linked: "Linked",
            changed: "Changed, not saved",
            unlinked: "Not linked",
            inactive: "Inactive",
          },
          noStation:
            "No station of its own: the ticket goes to the default station.",
          nameAria: "iFood name of {{product}}",
          codeAria: "PDV code of {{product}}",
          unlinkAria: "Remove the link of {{product}}",
          link: "Link",
          save: "Save",
          unlink: "Unlink",
        },
        reason: {
          label: "Reason (kept in the audit trail)",
          default: "iFood menu link made while preparing the store.",
          tooShort: "Write a reason with at least 12 characters.",
        },
        notice: {
          saved: "Link saved.",
          savedMany_one: "{{count}} link saved.",
          savedMany_other: "{{count}} links saved.",
          resolved:
            "Link saved. The held order enters the queue on the next iFood read.",
          removed: "Link removed.",
        },
        errors: {
          generic: "Could not save the link. Try again.",
          taken:
            "This iFood item is already linked to another product. Remove that link first.",
          takenBy:
            "This iFood item is already linked to “{{name}}”. Remove that link first.",
          INTEGRATION_PRODUCT_LINK_DOES_NOT_COVER_ISSUE:
            "This link does not resolve the held item: the iFood name or code does not match.",
          INTEGRATION_PRODUCT_LINK_DUPLICATED:
            "The same product, iFood name or code appears twice. Link those one by one.",
          INTEGRATION_PRODUCT_LINK_CODE_INVALID:
            "The PDV code has up to 120 characters, no spaces, and cannot start with “nome:” or “sem-referencia:”.",
          INTEGRATION_PRODUCT_LINK_NAME_REQUIRED:
            "Type the item name as it appears on iFood (up to 160 characters).",
          INTEGRATION_PRODUCT_LINK_REASON_REQUIRED:
            "Write a reason with 12 to 500 characters.",
          INTEGRATION_PRODUCT_LINK_PRODUCT_NOT_FOUND:
            "One of the products no longer exists in this branch. Reload the list.",
          INTEGRATION_PRODUCT_LINK_NOT_FOUND:
            "This product no longer has an iFood link. Reload the list.",
          INTEGRATION_CONNECTION_TERMINAL:
            "This connection is closed and does not accept links.",
          INTEGRATION_PRODUCT_LINK_CATEGORY_INVALID:
            "That category is not on this brand's menu. Pick another one.",
          INTEGRATION_PRODUCT_LINK_ISSUE_NOT_FOUND:
            "This item is no longer held. Reload the list.",
          INTEGRATION_PRODUCT_LINK_PRICE_INVALID:
            "Enter a valid price for the product.",
        },
        create: {
          open: "Create product and link",
          aria: "Create the product “{{name}}” and link it",
          lead: "“{{name}}” joins this brand's menu under this name and is linked right away.",
          category: "Category",
          categoryPlaceholder: "Choose the category",
          price: "Price",
          submit: "Create and link",
          submitting: "Creating…",
          cancel: "Cancel",
          done: "“{{name}}” created and linked. The order enters the queue on the next iFood read.",
          noCategories:
            "To create the product here, add a category for this brand to the menu.",
          nameTaken:
            "A product with this name already exists. Pick it in “Product here” and link.",
          forbidden: "Your access does not allow creating products.",
          generic: "Could not create the product. Try again.",
        },
      },
      hub: {
        openConnection: "Open connection",
        backToHub: "All connections",
        tabNavAria: "Connection areas",
        asOf: "Consistent snapshot at {{value}}",
        asOfUnavailable: "Snapshot not available yet",
        tabs: {
          overview: "Overview",
          orders: "Orders",
          store: "Store",
          catalog: "Catalog",
          reviews: "Reviews",
          finance: "Finance",
          activity: "Activity",
          health: "Diagnostics",
          settings: "Connection and permissions",
        },
      },
      catalogUnavailable: {
        title: "Catalog available, publishing not supported",
        body: "This adapter declares catalog capabilities, but it does not yet provide a safe publishing operation on this screen.",
      },
      orders: {
        title: "Orders for this connection",
        subtitle:
          "Aggregated summary and stable page; details load only after selection.",
        total: "Total",
        active: "Active",
        awaiting: "Awaiting review",
        late: "Late",
        status: "Status",
        items: "Items",
        customerUnknown: "Customer not provided",
        loading: "Loading orders…",
        reload: "Try again",
        empty: "No orders for this connection.",
        detailLoading: "Loading order details…",
      },
      activity: {
        navAria: "Connection activity journals",
        summary: "Summary",
        receipts: "Inbound events",
        commands: "Outbound commands",
        webhooks: "Public webhooks",
        receiptsTitle: "Events received from the provider",
        commandsTitle: "Commands sent to the provider",
        filteredJournal: "Sanitized journal, limited to 25 items per snapshot.",
        loading: "Loading journal…",
        reload: "Try again",
        empty: "No records on this page.",
      },
      finance: {
        title: "iFood finance",
        subtitle:
          "Sales, commissions, fees, payouts and reconciliation read straight from iFood, next to our own numbers.",
        refresh: "Refresh",
        readAt: "Read at {{time}}",
        notRead: "Not read yet",
        loading: "Reading from iFood…",
        range: {
          begin: "From",
          end: "To",
          today: "Today",
          last7: "7 days",
          last30: "30 days",
          limits:
            "iFood accepts up to {{sales}} days per sales query and {{events}} days of events; longer periods are trimmed from the end.",
        },
        unavailable: {
          generic: "Could not read the finance data from iFood right now.",
          financialUnavailable:
            "This connection's credential has no Financial module enabled (production requires its own homologation; sandbox requires the homologation header).",
          adapterUnsupported: "This partner does not offer finance reads.",
          fileNotFound:
            "iFood has not generated the reconciliation file for this month yet.",
          other: "iFood did not answer ({{reason}}). {{detail}}",
        },
        sales: {
          title: "Sales",
          clamped:
            "Showing {{begin}} to {{end}}: iFood limits sales queries to {{days}} days.",
          exportCsv: "Export CSV",
          truncated:
            "Read {{read}} pages and iFood still announced more — shorten the period to see everything.",
          empty: "No sales in the period.",
          unmatched_one:
            "{{count}} iFood sale has no matching order here (before the connection or from another system).",
          unmatched_other:
            "{{count}} iFood sales have no matching order here (before the connection or from another system).",
          ourOrder: "Our order {{code}}",
          notOurs: "No order of ours",
          noEstimate: "No estimate of ours",
          matches: "Commission matches our estimate",
          diverges: "Differs from our estimate by {{value}}",
          summary: {
            count: "orders",
            gross: "gross (bag)",
            commission: "iFood commission",
            paymentFee: "payment fee",
            serviceFee: "service fee",
            subsidy: "iFood subsidy",
            balance: "sales balance",
          },
          columns: {
            order: "Order",
            createdAt: "Created",
            status: "Status",
            gross: "Bag",
            commission: "Commission",
            paymentFee: "Pay. fee",
            balance: "Balance",
            ours: "Our commission",
          },
        },
        events: {
          title: "Financial events",
          clamped:
            "Showing {{begin}} to {{end}}: iFood limits event queries to {{days}} days.",
          truncated:
            "There are more events than fit in one read — shorten the period.",
          empty: "No financial events in the period.",
          noImpact: "no payout impact",
          impactYes: "Yes",
          impactNo: "No",
          showAll_one: "Show the event",
          showAll_other: "Show all {{count}} events",
          summary: {
            count: "events",
            transferImpact: "net with payout impact",
            expectedDates: "next expected payouts",
          },
          columns: {
            date: "Date",
            name: "Event",
            reference: "Reference",
            amount: "Amount",
            expectedDate: "Expected payout",
            liability: "Liability",
            impact: "Affects payout",
          },
        },
        settlements: {
          title: "Payouts (settlements)",
          window: "Payments from {{begin}} to {{end}}.",
          schedule:
            "Weekly Mon–Sun statement, paid on Wednesday, D+30 by default; D+1/D+7 with an anticipation plan.",
          balance: "Balance reported by iFood: {{value}}",
          empty: "No payouts in the period.",
          columns: {
            date: "Payment",
            type: "Type",
            status: "Status",
            amount: "Amount",
            account: "Account",
          },
        },
        anticipations: {
          title: "Anticipations",
          hint: "Only shown for stores with a payout anticipation plan (D+1/D+7).",
          empty: "No anticipations in the period.",
          columns: {
            original: "Original amount",
            fee: "Anticipation fee",
            originalDate: "Original payment",
          },
          split: {
            regular: "Regular payout: {{count}} line(s), {{value}}.",
            anticipated:
              "Anticipated payout: {{count}} line(s), {{value}} received — original amount {{original}}, fee paid {{fee}}.",
            unreadable:
              "{{count}} line(s) with no readable amount: iFood did not publish the number and the table shows “—”.",
            mismatch:
              "{{count}} anticipation(s) do not add up: original amount minus fee does not match the amount received. Check with iFood before reconciling.",
          },
        },
        reconciliation: {
          title: "Monthly reconciliation",
          competence: "Month",
          generatedAt: "File generated by iFood on {{at}}.",
          generated: "File generated by iFood.",
          download: "Download iFood CSV",
          noSummary:
            "Could not read the file ({{reason}}). The download link still works.",
          showSample_one: "Show the file row",
          showSample_other: "Show the first {{count}} rows of the file",
          summary: {
            rows: "entries",
            orders: "orders",
            impactRows: "with payout impact",
            impactTotal: "reconciled net",
          },
        },
        onDemand: {
          title: "On-demand reconciliation",
          body: "Asks iFood for a reconciliation file from {{begin}} to {{end}}. It takes a few minutes to be ready.",
          request: "Request reconciliation for the period",
          check: "Check",
          noPermission:
            "Requesting reconciliation requires the integrations settings permission.",
          status: "Request {{id}} · status: {{status}} · month {{competence}}",
          pending:
            "iFood is still generating the file. Check again in a few minutes.",
          listTitle: "Reconciliation requests for this connection",
          listEmpty: "No on-demand reconciliation requests yet.",
          polling:
            "A request has no file yet — checking iFood every {{seconds}} s.",
          rowPeriod: "{{begin}} to {{end}}",
          rowRequestedAt: "requested at {{at}}",
          rowPending: "waiting for the file",
          view: "View summary",
        },
      },
      reviews: {
        title: "Store reviews",
        subtitle: "Read and answer iFood reviews without leaving this screen.",
        filtersAria: "Review filters",
        filter: {
          unanswered: "Unanswered",
          answered: "Answered",
          all: "All",
        },
        minRatingLabel: "Minimum rating",
        minRatingAny: "Any rating",
        minRatingOption: "{{rating}} stars or more",
        summaryUnavailable:
          "iFood did not return the summary right now — the list below is still valid.",
        summaryUnavailableMirrorDown:
          "iFood did not return the summary right now — and the list below is not being updated either.",
        mirrorDown:
          "Reviews are not being mirrored ({{reason}}), so this list does not prove there is nothing pending. Check the iFood app until the review module is enabled in the portal.",
        averageUnknown: "No average",
        validCountLabel: "{{total}} valid reviews",
        countLabel: "{{total}} reviews",
        countUnknown: "Total not reported",
        distributionUnavailable:
          "The partner did not return the rating distribution.",
        ratingAria: "Rating {{rating}} out of 5",
        ratingMissing: "No rating",
        anonymous: "Unnamed customer",
        noOrder: "No linked order",
        noComment: "The customer rated without writing a comment.",
        answerLabel: "Your answer",
        answerTextMissing: "Answer sent (the partner did not return the text).",
        answerCta: "Answer",
        answerFieldLabel: "Answer on behalf of the store",
        answerPlaceholder:
          "e.g. Thanks for the feedback! We already tightened our prep time.",
        counter: "{{used}}/{{max}} characters (minimum {{min}})",
        send: "Send answer",
        sending: "Sending…",
        queued:
          "Answer saved and queued for iFood. Publishing there is asynchronous.",
        answerError: "Could not save the answer right now.",
        answerLength:
          "iFood accepts answers between {{min}} and {{max}} characters. Adjust the text and send again.",
        delivery: {
          PENDING: "Queued for iFood",
          IN_FLIGHT: "Sending to iFood…",
          SENT: "Published on iFood",
          REJECTED: "iFood refused this answer — send it again",
          FAILED: "Sending to iFood failed — send it again",
          ABANDONED: "Sending gave up after several attempts — send it again",
          NOT_ANSWERABLE: "This review status does not allow an answer",
          ALREADY_ANSWERED:
            "iFood already had a published answer for this review — recorded as answered",
          PARTNER: "Answered in the iFood app",
        },
        policyLink: "iFood Review Policy",
        rules:
          "iFood rules: the store has {{days}} days to answer each review; a published answer can be edited for {{minutes}} minutes, in the iFood app.",
        deadline: "Answer by {{at}} ({{days}} days)",
        deadlineOver: "Answer deadline passed on {{at}}",
        deadlineUnknown:
          "{{days}}-day deadline from publication (date not provided)",
        editWindow:
          "Once published, the answer can be edited for {{minutes}} minutes — in the iFood app.",
        partnerCheck: "Check on iFood",
        partnerChecking: "Checking iFood…",
        partnerAnswered: "On iFood, at {{at}}: already has a published answer",
        partnerUnanswered: "On iFood, at {{at}}: still unanswered",
        partnerUnavailable: "iFood could not be checked ({{reason}}).",
        partnerGone:
          "iFood did not find this review (it may have been removed).",
        partnerError: "Could not check iFood right now.",
        alreadyAnswered:
          "This review already has an answer sent — reload to see it.",
        answerLocked: "Answering a review requires the settings permission.",
        loading: "Loading reviews…",
        loadError: "Could not load the reviews.",
        empty: "No reviews under this filter.",
        emptyUnanswered:
          "No review is waiting for an answer. Nothing pending with the customer.",
        previous: "Previous",
        next: "Next",
        pageOf: "Page {{page}} of {{pages}} · {{total}} reviews",
      },
      reviewsLive: {
        connection: "iFood store",
        title: "Live iFood lookup",
        subtitle:
          "Every search, detail and answer goes straight to iFood. This is the path used for the review module homologation.",
        from: "From",
        to: "To",
        pageSize: "Per page",
        search: "Search iFood",
        searching: "Querying iFood…",
        windowRule:
          "iFood accepts periods up to 90 days back. Beyond that, its refusal shows here.",
        lookupLabel: "Review ID on iFood",
        lookupTitle: "Find a review by its identifier",
        homologationDetails: "Guidance for recording certification scenarios",
        lookupPlaceholder: "Paste the review id",
        lookup: "Open review",
        idle: "Pick the period and click Search iFood.",
        empty: "iFood returned no reviews for this period (queried at {{at}}).",
        meta: "Page {{page}} of {{pages}} · {{total}} reviews in the period · {{returned}} on this page · requested {{requested}} / returned {{size}} · read from iFood at {{at}}",
        order: "Order {{order}}",
        publishedAnswer: "Answer published on iFood",
        detail: "Read detail on iFood",
        detailRead: "Detail read on iFood at {{at}}",
        sendNow: "Publish on iFood",
        outOfRange:
          "iFood accepts {{min}} to {{max}} characters. If you send it like this, iFood will refuse it and the refusal shows here.",
        answered: "Answer published on iFood at {{at}}.",
        failure: "HTTP {{status}} · {{code}} · iFood status: {{partner}} —",
        failureGeneric: "Could not reach iFood right now.",
        status: "iFood status",
        visibility: "Visibility",
        version: "Version",
        survey: "Survey",
        orderDetails: "Order details",
        conversation: "Review conversation",
        limitTest: "100 — test iFood limit",
        checkRefusal: "Check iFood rejection",
        testRefusal:
          "I confirm submission to verify the iFood rejection in this homologation scenario.",
        portalEvidence:
          "The regular limit is 50 per page. Selecting 100 tests the provider rejection. Obtain homologation request logs from the Developer Portal.",
      },
      readiness: {
        title: "Production readiness",
        subtitle: "What is still missing to serve real customers on iFood.",
        score: "{{ready}} of {{total}} ready",
        readOnly: {
          subtitle:
            "Read-only conditions for this connection, without configuration actions.",
          scopeNote:
            "This is a general diagnostic. The list may include optional modules; requirements depend on the approved scope for this connection's application. This diagnostic does not prove that approval or enable operations.",
          score: "{{ready}} of {{total}} checks satisfied",
          nextLabel: "Main observed issue",
          allReady:
            "No pending issues in the checks received. This does not prove production approval.",
        },
        loading: "Checking each item…",
        loadError: "Could not build the checklist right now.",
        empty: "No readiness item for this account.",
        next: {
          label: "Next step",
          allReady: "Everything is ready to serve real customers.",
          running: "Running…",
          merchantHint:
            "This is resolved in the Partner Portal — it cannot be confirmed from here.",
          actions: {
            sync: "Sync now",
            test: "Test connection",
            goTo: "Go to the panel",
          },
        },
        list: {
          toggle: "Show the {{count}} checklist items",
        },
        status: {
          READY: "Ready",
          BLOCKED: "Blocked",
          ACTION_REQUIRED: "Action required",
          UNKNOWN: "Not verifiable",
        },
        owner: {
          SYSTEM: "System",
          MERCHANT: "You",
        },
        items: {
          ifood_application_review: {
            title: "iFood application approval",
            detail: "Check the application status in the Developer Portal.",
            details: {
              unknown:
                "No documented observation matches the clientId declared in this connection. Check the application's identity and status in the Developer Portal; an active connection does not prove approval.",
              approved:
                "The latest documented observation shows an approved application. Store authorization and system activation remain separate checks.",
              pending:
                "The latest Portal observation does not show production approval for the application. The approved Order/Events test is preserved; follow the application review without repeating the test because of this notice.",
            },
          },
          ifood_merchant_authorization: {
            title: "Store authorization for this application",
            detail: "Confirm the application's access to this store in iFood.",
            details: {
              unknown:
                "Authorization for this store has not been documented. A merchantId or an active MaWall connection does not prove iFood authorization.",
              documented:
                "This store appears in the application's latest documented observation. Verify access with the corresponding credential before activation; this read does not contact the partner.",
              missing:
                "This store does not appear as authorized in the application's latest observation. Request and confirm iFood access before receiving real orders.",
            },
          },
          ifood_runtime: {
            title: "Production operation in MaWall",
            detail:
              "System activation is separate from application homologation.",
            details: {
              blocked:
                "iFood production operation remains disabled in this environment. Homologation, application review and store authorization are separate steps; this screen does not activate the integration or allow commands.",
              enabled:
                "The production environment allows the integration to execute. This does not replace application approval, store authorization or evidence for each module.",
            },
          },
          connection_active: {
            title: "Connection active and syncing",
            readOnlyDetail:
              "Operation requires an active connection and an event read within the last 5 minutes, checked in the event intake item. Connection tests and synchronization are not available in this diagnostic.",
            detail:
              "The connection must be active with a sync in the last 5 minutes. If it stalled, test the connection and run a sync on this screen.",
          },
          polling_recent: {
            title: "Recent event intake",
            detail:
              "The last event read must be under 5 minutes old. If it stalled, check the integration scheduler and this connection credentials.",
          },
          catalog_published: {
            title: "Menu published on iFood",
            readOnlyDetail:
              "Checks menu publication by MaWall through the Catalog module. Publishing is not available in this diagnostic.",
            detail:
              "Publish the menu in the publication panel on this screen. Without it the customer sees neither price nor availability.",
          },
          products_unmapped: {
            title: "Products without mapping",
            readOnlyDetail:
              "Unmapped products may prevent local order processing. Mappings cannot be changed in this diagnostic.",
            detail:
              "Every product sold on the channel needs a mapping. Clear the pending ones in the divergence list on this screen.",
          },
          commission_configured: {
            title: "Commission configured",
            readOnlyDetail:
              "The configured commission supports order financial estimates. Editing is not available in this diagnostic.",
            detail:
              "Enter your contract commission in the channel fees panel. Without it the financial report estimates the wrong number.",
          },
          finance_reconciliation: {
            title: "Financial reconciliation by the partner",
            detail:
              "Depends on iFood Financial homologation (company tax id plus form). Until then reconciliation uses the contract estimate.",
          },
          cancellation_reasons: {
            title: "Cancellation reasons reachable",
            detail:
              "The dynamic reason list must answer. Without it there is no way to reject an order at the partner.",
          },
          disputes_pending: {
            title: "No open disputes",
            detail:
              "Answer the Negotiation Platform disputes before the deadline. After it expires iFood decides alone.",
          },
          homologation_order: {
            title: "Order and Events homologation test",
            detail:
              "Check the application's report under Homologation in the Developer Portal. The test, application review and access to stores are separate steps.",
            details: {
              approved:
                "This application's Order/Events test was approved using polling. Test approval does not enable other modules, finish the application review or automatically authorize restaurants.",
              unknown:
                "No homologation report has been identified for the application declared in this connection. Check Homologation in the Developer Portal; a missing local record is not a rejection and does not require repeating an approved test.",
            },
          },
          homologation_logistics: {
            title: "Logistics module homologation",
            detail:
              "Only for integrators that run a fleet on behalf of the store. A store with its own delivery closes the loop through the Order module (dispatch as MERCHANT). If homologating: ~45 minute remote-access session, order assignDriver > goingToOrigin > arrivedAtOrigin > dispatch > arrivedAtDestination and mandatory delivery code; failing costs a 15 day wait.",
          },
          homologation_financial: {
            title: "Financial module homologation",
            detail:
              "Submit the Financial homologation form with the store company tax id in the Partner Portal.",
          },
          client_secret_rotation: {
            title: "clientSecret rotation",
            detail:
              "Rotate the clientSecret in the Developer Portal and update this connection credential right after.",
          },
          webhook_public_url: {
            title: "Public webhook URL",
            detail:
              "iFood requires public HTTPS and allowlisted IPs. Register the URL in the Developer Portal; from here we cannot confirm the registration.",
          },
          widget_configured: {
            title: "Widget configured",
            readOnlyDetail:
              "Checks the Widget configuration. Chat, notifications and tracking are not loaded in this diagnostic.",
            detail:
              "Configure the Widget in the Developer Portal to embed chat, notifications and tracking on this screen.",
          },
          orders_awaiting_reprocess: {
            readOnlyDetail:
              "Checks received orders still awaiting local processing. Reprocessing is not available in this diagnostic.",
          },
        },
      },
      widget: {
        title: "iFood Widget",
        subtitle: "Customer chat, notifications and tracking, embedded.",
        frameTitle: "iFood Widget",
        openExternal: "Open in a new tab",
        notConfigured: "No widget configured for this connection.",
        invalidUrl:
          "The widget URL is not HTTPS — the browser would block it, so nothing was loaded.",
        portalStep:
          "The Widget is configured in the iFood Developer Portal. Once configured there, the URL shows up here and the panel embeds it by itself.",
        urlLabel: "Widget URL",
        urlPlaceholder: "https://…",
        urlHint:
          "Paste the URL generated in the Developer Portal. Only HTTPS embeds. Leave it blank to turn the widget off for this connection.",
        save: "Save URL",
        saving: "Saving…",
        saved: "Widget URL saved.",
        saveError: "Could not save the widget URL.",
        urlInvalid:
          "The URL must start with https:// — the browser would block anything else inside the panel.",
      },
      webhookUrl: {
        title: "iFood webhook URL",
        subtitle:
          "Register this address in the developer portal to receive events in real time.",
        copy: "Copy",
        copied: "Copied",
        hint: "The URL is not a secret: every event is authenticated by a signature made with this connection's clientSecret.",
      },
      authority: {
        title: "Who owns what",
        subtitle: "What an order from this channel is allowed to do in here.",
        loading: "Reading the configuration…",
        loadError: "Could not read who owns what on this connection.",
        retry: "Try again",
        default: {
          badge: "Default: mirror mode",
          body: "Nobody has decided anything here yet. Until then the channel order only SHOWS UP: it opens no kitchen ticket, deducts no stock, hits no register and issues no invoice. Nothing happens until you turn it on below.",
        },
        decidedBy: "Decided by {{who}} on {{when}}",
        decidedByUnknown: "someone no longer in the system",
        mode: {
          label: "Who owns the sale on this channel",
          mirror: {
            title: "Mirror only",
            body: "The order shows up so you can follow it, and nothing else happens. This is the default, and it is the right call when another system already bills that order.",
          },
          assisted: {
            title: "Operate the channel from here",
            body: "You accept, dispatch and cancel from Restaurant OS, but stock, billing and invoicing stay with the other system.",
          },
          owner: {
            title: "The sale is ours",
            body: "The channel order becomes a real sale here. Only in this mode do the items below take effect.",
          },
        },
        capabilities: {
          title: "What happens when the order arrives",
          order: {
            title: "Open the order here",
            body: "The channel order becomes a restaurant order. Without it, none of the items below have anything to attach to.",
          },
          kitchen: {
            title: "Open a kitchen ticket when the order arrives",
            body: "Kitchen and bar get the order on the production screens.",
          },
          stock: {
            title: "Deduct stock",
            body: "Every sale takes the ingredients out. Only turn this on if the other system is NOT deducting too — a double deduction does not undo itself.",
          },
          billing: {
            title: "Post the bill to the register",
            body: "The sale joins the register close and the revenue reports here.",
          },
          fiscal: {
            title: "Issue the tax invoice",
            body: "The tax document is issued from here. A duplicate invoice means work with your accountant and the tax authority.",
          },
        },
        incoherent:
          "{{fields}} only makes sense once an order exists. Turn “{{gate}}” on, or turn those items off, to be able to save.",
        inertInMode:
          "These items are stored but take no effect in this mode — only under “{{mode}}”.",
        effects: {
          title: "What happens today",
          order: "Open the order here",
          kitchen: "Open a kitchen ticket",
          stock: "Deduct stock",
          billing: "Post the bill to the register",
          fiscal: "Issue the tax invoice",
          command: "Accept, dispatch and cancel on the channel",
          on: "Yes",
          off: "No",
          pending:
            "This summary reflects what is saved. It changes after you save.",
        },
        reason: {
          label: "Why this decision",
          placeholder:
            "E.g.: the old POS is gone; iFood orders are billed from here now.",
          tooShort:
            "Write the reason (at least 8 characters) — it stays in the audit trail.",
        },
        stale:
          "Someone changed this configuration while you were editing. Reload so you do not undo their decision.",
        reload: "Reload",
        save: "Save who owns what",
        saving: "Saving…",
        saved: "Authority matrix saved.",
      },
      merchant: {
        title: "Store on iFood",
        subtitle:
          "Store state, pause and hours — without opening the partner portal.",
        brand: "iFood",
        statusAria: "iFood store state by operation",
        statusEmpty: "iFood returned no operation for this store.",
        loading: "Checking with iFood…",
        unavailable: "Could not reach iFood right now.",
        unavailableWithReason: "Could not reach iFood: {{reason}}",
        // iFood Merchant homologation checklist, item 1: the store record read
        // from the partner (GET /merchants and GET /merchants/{id}) shown in UI.
        profile: {
          title: "iFood store record",
          aria: "Store record on iFood",
          refresh: "Refresh",
          refreshing: "Refreshing…",
          loading: "Reading the store record on iFood…",
          failed: "Could not read the store record on iFood: {{reason}}",
          name: "Name",
          corporateName: "Legal name",
          merchantId: "Merchant ID",
          kind: "Type / status",
          operations: "Operations",
          operationsEmpty: "iFood reported no operations for this store.",
          address: "Address",
          addressEmpty: "iFood reported no address for this store.",
          notInformed: "Not provided",
          listed: "Stores visible to this credential",
          listedHint:
            "Page {{page}}, up to {{size}} per page — {{count}} found.",
          listedEmpty: "No stores on this page.",
          previousPage: "Previous page",
          nextPage: "Next page",
          paginationLabel: "Linked store pages",
          pageLabel: "Page {{page}}",
          description: "Description",
          averageTicket: "Average ticket reported by iFood",
          exclusive: "Exclusive to iFood",
          createdAt: "Registered with iFood",
          coordinates: "Coordinates",
          enabled: "enabled",
          disabled: "disabled",
          yes: "Yes",
          no: "No",
          listedFailed: "Could not list the stores: {{reason}}",
          // iFood Merchant checklist (29/08/2026): `?page=1&size=10` must
          // return at most 10 stores.
          pageSizeLabel: "Stores per page",
          linked: "Linked to this connection",
          fetchedAt: "Read from iFood at {{time}}.",
          reason: {
            notFound:
              "iFood did not find the merchant of this connection — check the merchant ID in the settings",
            forbidden:
              "the credential has no access to the Merchant module (401/403 from iFood)",
            unsupported: "this connection does not expose the store record",
          },
        },
        state: {
          ok: "Open",
          warning: "Attention",
          closed: "Closed",
          error: "Error",
          unavailable: "Unavailable",
        },
        // `available` from GET /merchants/{id}/status (iFood Merchant
        // checklist, 29/08/2026): open store answers OK/WARNING with
        // available:true, closed store answers CLOSED with available:false.
        // Missing is NOT false — it gets its own sentence.
        available: {
          yes: "Taking orders right now",
          no: "Not taking orders right now",
          unknown: "iFood did not report whether it is taking orders",
        },
        operation: {
          delivery: "Delivery",
          takeout: "Takeout",
          indoor: "Dine-in",
        },
        validation: {
          isConnected: "System connected to iFood",
          openingHours: "Within opening hours",
          catalogEnabled: "Menu published and active",
          deliveryArea: "Delivery area configured",
          unavailabilities: "No active pause",
          radiusRestriction: "No radius restriction",
          payoutBlocked: "Payout released",
          termsServiceViolation: "No terms-of-service violation",
        },
        days: {
          monday: "Monday",
          tuesday: "Tuesday",
          wednesday: "Wednesday",
          thursday: "Thursday",
          friday: "Friday",
          saturday: "Saturday",
          sunday: "Sunday",
        },
        storeAuthorization: {
          title: "Authorize the store on 99Food",
          appShopId:
            "This store's code in MaWall (AppShopID): {{id}}. If the link does not bind the store, bind it on the 99Food portal with this code.",
          hint: "For 99Food to send a real store's orders here, the store's 99Food admin must authorize MaWall. Generate the link, open it with the store admin login and pick the right store (picking the wrong one links the wrong store's orders).",
          generate: "Generate authorization link",
          generating: "Generating…",
          open: "Open link",
          copy: "Copy link",
          copied: "Link copied.",
        },
        menuUpload: {
          title: "Menu on 99Food",
          hint: "Sends this branch's whole menu. Each item carries this product's code, so orders match products by themselves. Photos are not sent (99Food only accepts images uploaded through it).",
          preview: "{{items}} items in {{categories}} categories will be sent.",
          skipped: "{{count}} products are left out:",
          send: "Send menu to 99Food",
          sending: "Sending…",
          sent: "Menu sent. 99Food is processing it.",
          status0: "Queued at 99Food…",
          status1: "Menu published on 99Food.",
          status2: "99Food rejected the menu: {{message}}",
          status3: "99Food will retry…",
          status4: "99Food is processing…",
        },
        customerRequests: {
          title: "Customer requests from the app",
          hint: "Off (99Food's default), their support decides alone. On, customer cancellation and refund requests arrive in Orders for the store to accept or deny. Without an answer, the cancellation is denied in 5 minutes and the refund is accepted.",
          cancel: "Receive cancellation requests",
          refund: "Receive refund requests",
          save: "Save on 99Food",
          saving: "Saving…",
          saved: "Preference saved on 99Food.",
        },
        pause: {
          untilReopened:
            "On 99Food the store stays closed until you reopen it here (it does not reopen by itself).",
          notReopenable:
            "Pause applied by iFood — only the partner portal can reopen it.",
          activeNow: "Store paused right now, until {{end}}.",
          alreadyGone:
            "That pause no longer existed on iFood — the store was not paused.",
          // The reply was lost AFTER the command left. Retrying sends a shifted
          // window, which iFood records as a SECOND pause — hence "check", not
          // "try again".
          unconfirmed:
            "Could not confirm the pause on iFood. Check the pause list before pausing again — retrying now may create a second pause.",
          reasonPlaceholder: "e.g. kitchen backed up",
          title: "Pause the store",
          cta: "Pause",
          presetLabel: "For how long",
          preset30: "30 minutes",
          preset60: "1 hour",
          preset120: "2 hours",
          preset240: "4 hours",
          reasonLabel: "Reason (customers do not see it)",
          confirm: "Pause now",
          pausing: "Pausing…",
          paused: "Store paused on iFood.",
          overlap:
            "A pause already covers this window. Reopen the current one before creating another.",
          none: "No active pause.",
          listFailed:
            "Could not read the pauses right now — the store MAY be paused. Try again before concluding it is selling.",
          noReason: "Pause with no reason given",
          window: "From {{start}} to {{end}}",
          reopen: "Reopen now",
          reopening: "Reopening…",
          reopened: "Store reopened on iFood.",
          listUnavailable: "Could not list pauses right now.",
        },
        hours: {
          removeShift: "Remove shift",
          invalidError:
            "Invalid shift on {{day}}: check the start (HH:MM) and the duration (1 to 1440 minutes).",
          overlapError:
            "The shifts on {{day}} overlap; adjust the start or the duration.",
          staleWarning:
            "The hours changed on iFood after this screen read them. Reload before saving: saving now would close the days you cannot see.",
          staleError:
            "Nothing was saved: the hours changed on iFood mid-edit. Reload and redo the change.",
          reload: "Reload hours",
          title: "Opening hours",
          closedWarning:
            "A day with no shift is CLOSED on iFood. Saving sends the whole week.",
          closedDay: "Closed",
          addShift: "Add shift",
          start: "Start",
          duration: "Duration (min)",
          save: "Save hours",
          saving: "Saving…",
          saved: "Hours updated on iFood.",
        },
        autoAccept: {
          title: "Automatic acceptance",
          body: "iFood cancels an unconfirmed order after 8 minutes, with a penalty for the store. With automatic acceptance the order goes straight to production — only turn it on when menu and stock are up to date.",
          on: "On",
          off: "Off",
          enabled: "Automatic acceptance on.",
          disabled: "Automatic acceptance off.",
        },
      },
      title: "Your integrations workspace",
      headActionsAria: "Integration actions",
      connectionsNavAria: "Configured connections",
      shadowMode: "Shadow mode · read only",
      uncertified: {
        title: "Each integration has its own operating scope",
        decision:
          "The checklist separates the homologation test, application review, store access and activation in MaWall.",
        notHomologated:
          "Order/Events approval applies to that scope; other modules need their own permissions and evidence.",
        noCredential:
          "The credential must match the application and the authorized store. A connection marked active does not confirm those steps on its own.",
        cost: "Reading readiness does not activate the integration. Operations remain subject to each environment's permissions and rules.",
        docLink:
          "Documented evidence identifies the date and application it belongs to.",
      },
      refresh: "Refresh",
      newConnection: "New connection",
      backgroundRefresh:
        "Refreshing in the background; the last reading remains visible.",
      requiresPermission:
        "Ask your store administrator for permission to manage integrations.",
      loading: "Loading your connections…",
      loadError: "Could not load your connections.",
      retry: "Try again",
      cancel: "Cancel",
      auditReason: "Auditable justification",
      kpis: {
        aria: "Data health summary",
        connections: "Connections",
        mirroredRecords: "Mirrored records",
        noPending: "No pending issues",
        openIssues: "Open issues",
      },
      notices: {
        created: "{{name}} created in shadow mode.",
        testDone: "Test completed by the backend: {{code}}.",
        syncQueued: "Sync safely queued. Follow the run on the timeline.",
        syncResult:
          "Sync {{status}}: {{persisted}} record(s) confirmed, {{discarded}} discarded, {{deduplicated}} deduplicated.",
        reconcilePassed:
          "Reconciliation passed: {{coverage}}% ({{reconciled}}/{{total}}), above the 95% target.",
        reconcileBlocked:
          "Reconciliation blocked: {{coverage}}% coverage; {{missing}} missing and {{drifted}} drifted.",
        replayQueued:
          "Full replay {{id}} queued on adapter v{{version}}; cursor reset with audit trail.",
        disconnected: "Connection disconnected.",
        resumePrepared: "Resume prepared. Test the connection before syncing.",
        paused: "Connection paused.",
        mappingSaved: "Mapping saved and reconciled: {{coverage}}% coverage.",
        mappingSavedWithoutReconciliation:
          "Mapping saved. Orders that were waiting for this link come in on their own at the next partner read: do not enter them by hand. The full reconciliation does not run because this partner offers no complete baseline.",
      },
      errors: {
        operationFailed: "The operation could not be completed.",
      },
      empty: {
        title: "No connection configured",
        body: "Start with the fixture to validate the flow without committing productive capacity.",
        cta: "Set up the first connection",
        ninetyNineFoodBody:
          "Connect 99Food in one click. Then, in the Store tab, generate the link for the store admin to authorize.",
        ninetyNineFoodCta: "Connect 99Food",
      },
      detail: {
        shadowReadOnly: "shadow, read only",
        readOnly: "read only",
        defaultReadiness: "Capability declared by the adapter.",
      },
      actions: {
        testing: "Testing…",
        testBeforeActivate: "Test before activating",
        validationRequired: "Validation required",
        validationRequiredBody:
          "Sync and replay will be unlocked after a successful test.",
        testConnection: "Test connection",
        syncing: "Syncing…",
        sync: "Sync {{stream}}",
        fullReplay: "Full replay",
        pausedLock: "Connection paused",
        disconnectedLock: "Connection disconnected",
        lockBody:
          "Testing and syncing are blocked. Resuming requires a new configuration.",
        prepareResume: "Prepare resume",
        reconcile: "Reconcile",
        pause: "Pause",
        disconnectConfirm:
          "Disconnect this integration? Resuming requires a new configuration.",
        disconnect: "Disconnect",
      },
      replay: {
        title: "Reset the cursor and re-read the source",
        body: "Replay is idempotent, preserves history and requires step-up MFA. Explain why this re-read is necessary.",
        preparing: "Preparing replay…",
        confirm: "Confirm replay",
      },
      commission: {
        title: "Channel fees",
        body: "Estimate used by the channels report — iFood does not expose the real commission through the API. Applies to upcoming orders: already recorded orders keep the commission from their time.",
        label: "Commission — own delivery (%)",
        unset:
          "No commission configured: iFood orders come in without a fee estimate and the channels report warns about it.",
        saving: "Saving…",
        ifoodDeliveryLabel: "Commission — iFood delivery (%)",
        paymentFeeLabel: "Online payment fee (%)",
        paymentFeeHint:
          "Charged only when the order was paid through the app (3.2% on the official plans). Orders paid on delivery do not pay this fee.",
        presetLabel: "iFood contract plan",
        presets: {
          basic: "Basic plan — 12% (own delivery)",
          delivery: "Delivery plan — 23% (iFood delivery)",
          flex: "Flex delivery plan — 12% own / 23% iFood",
          custom: "Custom (contract values)",
        },
        portalWarning:
          "Presets are the published official plans — fees vary by contract, region and category. The value that counts is the one in your contract on the Partner Portal.",
        saveFees: "Save fees",
        feesSaved: "Channel fees saved. They apply to upcoming orders.",
      },
      wizard: {
        step: "Step {{step}} of 3",
        // The title cannot promise shadow mode: the mode belongs to the
        // adapter, and iFood runs READ_ONLY. Promising shadow to someone
        // connecting a read-only provider claims nothing is really read.
        title: "New integration connection",
        closeAria: "Close configuration",
        defaultDescription: "Adapter registered by the backend.",
        noAdapters: "No adapter registered by the backend.",
        connectionName: "Connection name",
        externalRef: "Optional external reference",
        externalRefPlaceholder: "Account/establishment at the provider",
        sourceRefLabel: "Server-managed sourceRef",
        sourceRefHint:
          "There is no browser upload. Without CSV_SOURCE_LOADER on the backend, the test will fail closed.",
        ninetyNineFood: {
          managed:
            "The 99Food app is already set up in MaWall: nothing to type. After connecting, generate on the Store tab the link for the store admin to authorize.",
          store:
            "Store being connected: {{name}}. Each brand has its own 99Food store — for another brand, switch the brand at the top before connecting.",
          appShopId: "AppShopID",
          appShopIdHint: "The store ID you registered in the 99Food portal.",
          appId: "APP ID",
          appSecret: "App secret",
        },
        sandboxSecret: "Sandbox credential",
        secretHint:
          "The credential is stored securely on the server and will not be displayed again.",
        clientId: "Sandbox client ID",
        documentIds: "Optional NFC-e IDs",
        documentIdsPlaceholder: "One Nuvem Fiscal generated ID per line",
        brand: "Which brand owns this store",
        brandNone: "Main store",
        ifoodMerchantId: "iFood merchant ID",
        ifoodMerchantIdHint:
          "Enter the identifier of the store that authorized this application in iFood.",
        ifoodClientId: "Application client ID",
        ifoodSecret: "Application client secret",
        ifoodCommission: "Channel commission (%)",
        ifoodCommissionHint:
          "Estimate used in the reports (0 to 50%, comma or dot accepted). iFood does not expose the real commission through the API. Optional — it can be configured later on the connection.",
        ifoodCommissionInvalid:
          "Enter a percentage between 0 and 50 — for example 12.5.",
        review: {
          provider: "Provider",
          mode: "Mode",
          environment: "Environment",
          credential: "Credential",
          sealed: "will be sealed on the server",
          notRequired: "not required",
          missing: "required — not provided yet",
          commissionUnset: "not configured — the channels report will warn",
          aside:
            "Check the store and application before saving. A security confirmation may be required to protect the credentials.",
        },
        back: "Back",
        continue: "Continue",
        creating: "Creating…",
        create: "Create connection",
      },
      providers: {
        fixture: {
          title: "Fixture BR-POS",
          badge: "Validation",
          description:
            "Deterministic dataset to prove the pipeline without connecting a real POS.",
          readiness:
            "Available for test environments; never represents production.",
        },
        csv: {
          title: "CSV BR-POS",
          badge: "Contract ready",
          description: "Shadow import from a server-managed file reference.",
          readiness: "The secure CSV loader must be configured on the backend.",
        },
        nuvemFiscal: {
          title: "Nuvem Fiscal",
          badge: "Sandbox-ready",
          description:
            "Read-only mirror of NFC-e documents in the Nuvem Fiscal sandbox.",
          readiness:
            "Requires a sealed, scoped credential on the server; it does not replace issuance or fiscal obligations.",
        },
        ifood: {
          title: "iFood",
          badge: "Read-only",
          description:
            "Mirror of marketplace orders through the Merchant API. It does not accept, dispatch or cancel orders on iFood.",
          readiness:
            "Use the credentials of the application authorized for this store. Saving prepares the connection; operation depends on the readiness checks below.",
        },
        ninetyNineFood: {
          title: "99Food",
          badge: "Orders",
          description:
            "99Food orders in MaWall: accept, dispatch, cancel and close the store from the panel.",
          readiness:
            "Uses the MaWall app. After connecting, the store admin authorizes it through the link in the Store tab.",
        },
      },
      health: {
        title: "Data health",
        canonical: "canonical reading",
        noSample: "no sample",
        records: "records",
        issues: "pending issues",
        lastSync: "last sync",
        yes: "Yes",
        no: "No",
        staleReading: "stale reading",
        reconciliation: "reconciliation",
        reconciliationStatus: {
          passed: "Passed",
          blocked: "Blocked",
          stale: "Stale",
          notEvaluated: "Not evaluated",
        },
        overallCoverage: "Overall coverage {{coverage}}%",
        fiscalCoverage: " · fiscal {{coverage}}%",
        noFiscalSample: " · no fiscal sample",
        baselineComplete: " · baseline complete",
        baselineIncomplete: " · baseline incomplete",
        noSuccessfulSync: "No successful sync has been recorded.",
      },
      misuse: {
        title: "iFood API usage",
        subtitle: "Last 24 h · partner misuse policy",
        loading: "Reading API usage…",
        error: "Could not read the API usage.",
        unsupported: "This provider has no measured usage policy.",
        noSample:
          "No call to iFood recorded in the last 24 h. If polling is active, the process running it has not mirrored its samples yet.",
        mirrorProcesses_one: "{{count}} process",
        mirrorProcesses_other: "{{count}} processes",
        mirrorUnconfigured: "this process only (no Redis)",
        mirrorError: "mirror unavailable: {{code}}",
        observedAt: "read at {{time}}",
        stats: {
          requests: "calls",
          errors: "errors (4xx/5xx)",
          transportFailures: "no response",
          ackRatio: "event ACK",
          ackDetail: "{{acknowledged}} of {{received}} acknowledged",
          redelivered: "redelivered (strike)",
          pollingMinInterval: "shortest polling interval",
          pollingRequests: "polls",
          orderReads: "order reads",
          orderReadsDetail:
            "{{reads}} reads across {{orders}} orders · max {{max}}",
          overRead: "orders read > {{limit}}x",
          notMeasured: "—",
          seconds: "{{value}} s",
          pollingStreak: "consecutive polling failures",
          tokenFailures: "token failures",
        },
        families: {
          heading: "By endpoint",
          endpoint: "Endpoint",
          requests: "Calls",
          status400: "400",
          status403: "403",
          errors4xx: "4xx",
          errors5xx: "5xx",
          rate: "Error rate",
          threshold: "Warning / limit",
          limits: "{{warn}}% / {{threshold}}%",
          noThreshold: "no limit",
          empty: "No call in the last 24 h.",
          names: {
            polling: "Event polling",
            ack: "Event acknowledgment (ack)",
            "order-detail": "Order detail",
            confirm: "Accept (confirm)",
            startPreparation: "Start preparation",
            readyToPickup: "Ready to pickup",
            dispatch: "Dispatch",
            requestCancellation: "Cancellation request",
            merchants: "Store (merchants)",
            "merchant-status": "Store status",
            interruptions: "Pauses (interruptions)",
            "opening-hours": "Opening hours",
            catalog: "Catalog",
            financial: "Financial",
            token: "Token (authentication)",
            other: "Other",
          },
        },
        violations: {
          heading: "Violations now",
          none: "No policy violation in the last 24 h.",
          ERROR_RATE_ENDPOINT:
            "Error rate of {{rate}}% on {{family}} (limit {{threshold}}%: {{errors}} of {{requests}} calls).",
          ACK_RATIO_LOW:
            "Only {{ratio}}% of the events were acknowledged (minimum {{threshold}}%: {{acknowledged}} of {{received}}). 100 strikes block the integration for 5 min.",
          ORDER_DETAIL_OVERREAD:
            "{{orders}} order(s) read more than {{limit}} times (max {{max}}).",
          POLLING_TOO_FAST:
            "Polling under {{limit}} s on {{count}} interval(s); the shortest was {{min}} s.",
          INACTIVITY:
            "Integration unused for more than {{days}} days; the partner deactivates the app.",
          unknown: "Unknown violation.",
        },
        warnings: {
          heading: "Warnings (still within the policy)",
          ERROR_RATE_NEAR_LIMIT:
            "Error rate of {{rate}}% on {{family}}: past the {{warn}}% warning band, and the iFood limit is {{threshold}}% ({{errors}} of {{requests}} calls).",
          ACK_RATIO_NEAR_LIMIT:
            "{{ratio}}% of the events acknowledged: below the {{warn}}% warning band, minimum is {{threshold}}% ({{acknowledged}} of {{received}}).",
          INACTIVITY_NEAR:
            "Integration unused for more than {{days}} days; at {{limit}} iFood deactivates the app.",
          POLLING_FAILURE_STREAK:
            "{{count}} consecutive polling failures (limit {{limit}}). While it lasts, new iFood orders do not arrive.",
          TOKEN_REFRESH_FAILING:
            "Token failed to renew {{count}} times in a row across {{requests}} attempts. Without a token no iFood call works.",
          unknown: "Unknown warning.",
        },
        application: {
          heading: "Application total (Client ID)",
          shared_one: "{{count}} connection on this Client ID",
          shared_other: "{{count}} connections on this Client ID",
          requests: "{{requests}} calls combined",
          ref: "fingerprint {{ref}}",
          none: "No violation on the application total.",
          note: "iFood measures per Client ID: a block hits every store on this application, not just this one.",
        },
        topOrders: "Most-read orders",
        topOrderReads_one: "{{count}} read",
        topOrderReads_other: "{{count}} reads",
        thresholdsNote:
          "iFood limits: error >2% on order/accept/cancellation/store/pauses and >1% on polling/status; ACK <95%; same order >10 reads; polling <30 s; 90 days unused. The warning band fires at 70% of the limit (ACK at 97%, inactivity at 60 days).",
      },
      timeline: {
        title: "Sync timeline",
        subtitle: "Last 50 persisted runs",
        loading: "Loading runs…",
        reload: "Reload timeline",
        empty: "No run recorded.",
        counters:
          "{{persisted}} confirmed · {{discarded}} discarded · {{deduplicated}} deduplicated · {{tombstoned}} tombstones · {{rejected}} rejected",
      },
      issues: {
        severity: {
          CRITICAL: "Critical",
          WARNING: "Warning",
        },
        station: {
          title: {
            CHANNEL_ORDER_STATION_DIVERTED:
              "Ticket diverted to the default station",
            CHANNEL_ORDER_WITHOUT_STATION:
              "Order at a branch with no active station",
          },
          detail: {
            CHANNEL_ORDER_STATION_DIVERTED:
              "{{products}}: the station is inactive, the ticket went to {{to}}.",
            CHANNEL_ORDER_WITHOUT_STATION:
              "{{products}}: check with the kitchen. Activate a station.",
          },
        },
        catalog: {
          type: {
            CATALOG_PRICE_DRIFT: "Different price at the partner",
            CATALOG_NAME_DRIFT: "Different name at the partner",
            CATALOG_AVAILABILITY_DRIFT: "Availability out of sync",
            CATALOG_PARTNER_ONLY_ITEM: "Item exists only at the partner",
          },
          priceEvidence: "Here {{expected}} · there {{actual}}",
          priceFromHouse:
            "That amount is the dining-room price: nobody decided a price for this channel. Fix it under Menu > Price on this channel, not at the partner.",
          nameEvidence: "Here “{{expected}}” · there “{{actual}}”",
          availabilityPartnerSells:
            "The partner is selling what the kitchen cannot make: the order comes in and never goes out.",
          availabilityPartnerPaused:
            "Paused at the partner and available here: lost sales.",
          partnerOnlyEvidence:
            "It is at the partner for {{price}} and has no product here. Point it at the local product.",
        },
        productEvidence: "{{quantity}}x · order {{order}}",
        noReferenceWarning:
          "The partner sent no code for this item: the link applies to this name only.",
        title: "Reconciliation",
        subtitle: "Real mapping issues",
        exactMatches_one: "{{count}} exact match",
        exactMatches_other: "{{count}} exact matches",
        batchHint:
          "Unique SKU and order code; the batch is recalculated on the server before commit.",
        confirmPublicId: "Confirm the public ID",
        batchError:
          "The batch changed or a target was taken. Refresh and review.",
        applying: "Applying…",
        applyMatches_one: "Apply {{count}} match",
        applyMatches_other: "Apply {{count}} matches",
        loading: "Loading issues…",
        reload: "Reload issues",
        allClearTitle: "No open issues",
        allClearBody: "Run reconcile after every relevant sync.",
        entityFallback: "entity",
        noExternalId: "no ID",
        seenAt: "seen {{date}}",
        map: "Map",
        searchTarget: "Search for a target in this branch",
        searchPlaceholder: "Name, code or ID",
        localTarget: "Local target",
        loadingOption: "Loading…",
        selectTarget: "Select a target",
        confirmExternalId: "Confirm the external ID",
        targetsError: "Could not list targets.",
        mapError: "Could not save the mapping.",
        mappingProgress: "Saving mapping…",
        confirmMapping: "Confirm mapping",
      },
      channelPrice: {
        title: "Price on this channel",
        subtitle:
          "What the {{channel}} customer pays. With no decision here, the channel publishes the dining-room price — commission included.",
        rule: "Clearing is not writing zero: clearing returns the product to the house price; zero is a decided price (a giveaway).",
        noPermission:
          "You can see this channel's prices, but changing them requires menu permission.",
        disconnected:
          "Disconnected connection: it accepts no new price. Clearing is still allowed.",
        loading: "Loading this channel's menu…",
        reload: "Reload",
        empty: "No product matches this filter.",
        caption:
          "House price, price published on the channel, and the decision that applies to this channel.",
        searchLabel: "Search",
        searchPlaceholder: "Product or category",
        filterAria: "Filter by price source",
        filters: {
          all: "All",
          house: "Using the house price",
          channel: "With their own price",
        },
        summary: {
          products: "{{count}} product(s)",
          usingHouse: "{{count}} publishing the house price",
        },
        col: {
          product: "Product",
          house: "House price",
          published: "Published on the channel",
          decision: "This channel's price",
          actions: "Actions",
        },
        source: {
          CHANNEL_PRICE: "decided for this channel",
          HOUSE_PRICE: "house price",
        },
        noCategory: "No category",
        notSellable: "Not for sale here",
        inputAria: "{{product}} price on this channel",
        inputPlaceholder: "House price",
        decidedAt: "Decided on {{date}}",
        save: "Save",
        clear: "Clear",
        clearHint: "Returns to the house price. Not the same as writing zero.",
        feedback: {
          saved: "This channel's price updated.",
          cleared:
            "Decision cleared: the channel goes back to publishing the house price.",
        },
        errors: {
          CHANNEL_PRICE_NOT_SET:
            "This product no longer had its own price on this channel — the list was reloaded.",
          CHANNEL_PRICE_ALREADY_CLEARED:
            "Someone else cleared this price while you were looking. The list was reloaded.",
          INTEGRATION_CONNECTION_TERMINAL:
            "A disconnected connection accepts no new price. Clearing is still allowed.",
          unknown: "Could not save this channel's price.",
        },
      },
      import: {
        confirmSourceLabel: "This connection's id (copy from here):",
        confirmCopy: "Copy",
        confirmCopied: "Copied",
        confirmMismatch:
          "The typed value does not match the id above — use the Copy button instead of typing.",
        confirmPublicId: "Confirm the id of the connection the menu comes from",
        title: "Bring the partner's menu here",
        subtitle:
          "Mirrors what is already published there — categories, items, option groups and prices",
        brandLabel: "iFood",
        intro:
          "For the store that already had a menu at the partner before having one here. Nothing is created until you review the plan item by item; reading the catalog is a live call and only happens when you ask.",
        lockedTitle: "Import unavailable on this connection",
        lockedBody:
          "A paused or disconnected connection cannot read the catalog. Resume the connection before importing.",
        review: "Review the partner's menu",
        reviewAgain: "Read the catalog again",
        reviewing: "Reading the partner's catalog…",
        reloadPlan: "Try reading again",
        planError: "Could not read the partner's catalog.",
        emptyPlan:
          "The partner's catalog is empty. Register the items in their portal, or publish your menu from here.",
        readAt: "Plan read at {{time}}",
        skippedSharedOption_one: "{{group}}: {{options}} is not added here.",
        skippedSharedOption_other: "{{group}}: {{options}} are not added here.",
        skippedSharedWhy_one:
          "This group is also used by another store. iFood orders are not affected.",
        skippedSharedWhy_other:
          "These groups are also used by another store. iFood orders are not affected.",
        expiredTitle: "This plan expired",
        expiredBody:
          "The reading is more than {{minutes}} minutes old and the partner's catalog may have changed since. Read it again before importing: the prices on screen no longer hold.",
        staleTitle: "Something changed during the review",
        staleBody:
          "The partner's catalog or your menu changed after the reading, so the plan you confirmed no longer describes both sides. Read again and review.",
        nothingTitle: "Your menu already mirrors the partner's",
        nothingBody_one:
          "{{count}} partner item already matches a product here. Nothing to bring over.",
        nothingBody_other:
          "{{count}} partner items already match products here. Nothing to bring over.",
        preview: {
          aria: "Summary of what would come into your menu",
          itemsToCreate_one: "new product",
          itemsToCreate_other: "new products",
          itemsToComplete_one: "product to complete",
          itemsToComplete_other: "products to complete",
          itemsToLink_one: "product to link",
          itemsToLink_other: "products to link",
          itemsUnchanged: "already matching",
          categoriesToCreate_one: "new section",
          categoriesToCreate_other: "new sections",
          groupsToCreate_one: "option group",
          groupsToCreate_other: "option groups",
          optionsToCreate_one: "new option",
          optionsToCreate_other: "new options",
          localOnly_one: "only in your menu",
          localOnly_other: "only in your menu",
        },
        blockers: {
          title_one: "{{count}} partner item will be skipped",
          title_other: "{{count}} partner items will be skipped",
          body: "These items cannot become products here. The rest of the import proceeds normally — fix them in the partner's portal if you want to bring them later.",
          withoutName:
            "An item without a name at the partner cannot become a product.",
          invalidPrice: "Invalid price at the partner: {{name}}.",
          duplicateName:
            "Another partner item already uses this name: {{name}}. Two products with the same name cannot coexist in the menu.",
        },
        housePrice: {
          title_one:
            "{{count}} product will be born with the partner's price as its house price",
          title_other:
            "{{count}} products will be born with the partner's price as their house price",
          body: "There is no other price source for a product that does not exist here yet. Marketplace prices usually already carry the commission — if the same product also sells in the dining room, review the house price after importing. The partner's price is stored as the channel price and will not change when you adjust the dining-room one.",
          fixInMenu: "Open the menu",
          acknowledge:
            "I understand the house price will be born equal to the partner's and that I need to review it.",
        },
        nameMatch: {
          title_one:
            "{{count}} item will be matched to one of your products by name",
          title_other:
            "{{count}} items will be matched to your products by name",
          body: "A similar name is not proof. Check in the table below that each match is really the right product: a wrong match writes the channel price and the link onto the wrong product, and undoing it means going through reconciliation.",
          acknowledge: "I reviewed the name matches in the table.",
        },
        stockless: {
          title_one: "{{count}} product will sell without drawing down stock",
          title_other:
            "{{count}} products will sell without drawing down stock",
          body: "These products have no recipe, so a sale on iFood goes out without deducting a single ingredient — and it is silent: the order comes in, the kitchen cooks, and the gap only shows up in the end-of-month inventory. iFood does not know your ingredients; the recipe can only be entered here. You can import now and enter them later, but the sooner the less wrong stock.",
          fixInStock: "Set up recipes",
        },
        divergence: {
          title_one:
            "{{count}} product has a channel price different from the partner's",
          title_other:
            "{{count}} products have channel prices different from the partner's",
          body: "Someone already decided a channel price for these products and it does not match what is published at the partner. The import does not overwrite that decision — the number stays. Publish to push your price, or adjust it in the menu.",
        },
        paused: {
          title_one: "{{count}} item arrives unavailable",
          title_other: "{{count}} items arrive unavailable",
          body: "They are paused at the partner, so they come in here as unavailable. Enable them in the menu when they sell again.",
        },
        overCap: {
          title_one: "{{count}} item will be left out of this import",
          title_other: "{{count}} items will be left out of this import",
          body: "The import is capped per round: only the first {{limit}} come in now. Import, read the plan again, and bring the rest.",
        },
        items: {
          title: "Item by item",
          aria: "What each partner item does to your menu",
          colProduct: "Item at the partner",
          colAction: "What happens",
          colPartnerPrice: "Partner price",
          colHousePrice: "House price",
          colStatus: "Availability",
          noCategory: "No section at the partner",
          houseKept: "Stays as is",
          channelKept: "Your channel price kept: {{amount}}",
          statusAvailable: "Available",
          statusPaused: "Unavailable",
          hideUnchanged_one: "Hide {{count}} already matching",
          hideUnchanged_other: "Hide {{count}} already matching",
          showUnchanged_one: "Show {{count}} already matching",
          showUnchanged_other: "Show {{count}} already matching",
          groupsBadge_one: "{{count}} group",
          groupsBadge_other: "{{count}} groups",
          optionsBadge_one: "{{count}} option",
          optionsBadge_other: "{{count}} options",
          action: {
            create: "Create product",
            complete: "Complete",
            link: "Link",
            unchanged: "Nothing to do",
          },
          match: {
            externalCode: "published by you",
            mapping: "already linked",
            name: "matched by name",
          },
          fill: {
            category: "fills section",
            description: "fills description",
            image: "fills photo",
            channelPrice: "stores channel price",
          },
        },
        localOnly: {
          title: "Exist only in your menu",
          body_one:
            "{{count}} of your products has no counterpart at the partner.",
          body_other:
            "{{count}} of your products have no counterpart at the partner.",
          keepNotice:
            "Nothing will be deleted or sent: importing brings things from there to here. To take them to the partner, use Publish menu.",
        },
        station: {
          label: "Production station for the new products",
          placeholder: "Choose the station…",
          help: "A product without a station falls into the default station of the branch. Pick one for all new products now — you can change it product by product later, in the menu.",
          noneTitle: "This branch has no production station registered",
          noneBody:
            "The products will be created without production routing, and the iFood order will not show up in the kitchen. Register the stations in Menu › Production.",
          openProduction: "Open Menu › Production",
        },
        permissionTitle: "You do not have permission to change the menu",
        permissionBody:
          "Importing creates products, sections and option groups in the house menu. Ask whoever administers the system for menu management permission.",
        import: "Bring into my menu",
        importing: "Bringing in…",
        importError: "Could not complete the import.",
        result: {
          title: "Import finished",
          created_one: "{{count}} product created",
          created_other: "{{count}} products created",
          completed_one: "{{count}} completed",
          completed_other: "{{count}} completed",
          linked_one: "{{count}} linked",
          linked_other: "{{count}} linked",
          summary_one:
            "{{count}} item came into the menu, with {{categories}} section and {{groups}} option group created.",
          summary_other:
            "{{count}} items came into the menu, with {{categories}} sections and {{groups}} option groups created.",
          skipped_one:
            "{{count}} item was left for the next round because of the cap. Read the plan again to bring it.",
          skipped_other:
            "{{count}} items were left for the next round because of the cap. Read the plan again to bring them.",
          claim: {
            title_one: "One step left: publish to close the link",
            title_other: "{{count}} items left to close: publish the menu",
            body: "The items are linked here, but the partner does not carry this system's code yet. Publish the menu to stamp it onto the items that already exist there — publishing now updates those items instead of creating copies. Until that happens the link depends on this connection and is lost if it is reset.",
          },
          outcome: {
            created: "Product created",
            completed: "Completed",
            linked: "Linked",
            unchanged: "Already matching",
            skipped: "Left for next round",
          },
        },
        notices: {
          imported_one:
            "Import finished: {{count}} item in the menu, {{pending}} awaiting publication.",
          imported_other:
            "Import finished: {{count}} items in the menu, {{pending}} awaiting publication.",
        },
      },
      publication: {
        confirmSourceLabel: "This connection's id (copy from here):",
        confirmCopy: "Copy",
        confirmCopied: "Copied",
        confirmMismatch:
          "The typed value does not match the id above — use the Copy button instead of typing.",
        title: "Publish the menu to the partner",
        subtitle: "Review each change before sending it to the partner store",
        brandLabel: "iFood",
        intro:
          "Nothing is sent before you review the plan item by item. Reading the partner catalog is a live call and only happens when you ask for it.",
        lockedTitle: "Publishing is unavailable on this connection",
        lockedBody:
          "A paused or disconnected connection does not write to the store. Resume the connection before publishing.",
        review: "Review the menu before publishing",
        reviewAgain: "Read the catalog again",
        reviewing: "Reading the partner catalog…",
        reloadPlan: "Try reading again",
        planError: "Could not read the partner catalog.",
        emptyPlan:
          "No active product to publish. Activate the products in the menu first.",
        readAt: "Plan read at {{time}}",
        preservedPauses: "Existing group and option pauses will be preserved.",
        expiredTitle: "This plan expired",
        expiredBody:
          "The reading is over {{minutes}} minutes old and the partner catalog may have changed since. Read it again before publishing: the numbers on screen no longer hold.",
        staleTitle: "The catalog changed during the review",
        staleBody:
          "The partner catalog changed after your reading, so the plan you confirmed no longer describes the store. Read it again and review the numbers.",
        uncertainTitle: "An earlier change is still unconfirmed",
        uncertainBody:
          "The partner may still be processing a change to this catalog. Check the pending case in “{{panel}}” and establish the final outcome of that same operation before publishing again. The current price alone does not prove it finished. After resolution, read a new plan.",
        nothingTitle: "No pending changes in this plan",
        nothingBody_one:
          "{{count}} item has no publication changes. Existing group and option pauses remain unchanged.",
        nothingBody_other:
          "{{count}} items have no publication changes. Existing group and option pauses remain unchanged.",
        preview: {
          aria: "Summary of what would be published",
          categoriesToCreate_one: "category to create",
          categoriesToCreate_other: "categories to create",
          itemsToCreate_one: "item to create",
          itemsToCreate_other: "items to create",
          itemsToUpdate_one: "item to update",
          itemsToUpdate_other: "items to update",
          itemsUnchanged: "unchanged",
          itemsPublishedPaused_one: "goes up paused",
          itemsPublishedPaused_other: "go up paused",
          priceIncreases_one: "price going up",
          priceIncreases_other: "prices going up",
          priceDecreases_one: "price going down",
          priceDecreases_other: "prices going down",
          largestSwing: "largest swing",
        },
        blockers: {
          title: "Publishing is blocked",
          body: "Fix the items below in the menu and read the plan again.",
          invalidPrice: "Invalid price to publish: {{name}}.",
          zeroPrice:
            "{{name}} has a zero price. iFood does not accept items without a price: set a channel price above zero (giveaways are set up as promotions in the partner portal).",
          nameTooLong:
            "{{name}}: the name has {{length}} characters and iFood accepts up to {{limit}}. Shorten it in the menu and read the plan again.",
          descriptionTooLong:
            "{{name}}: the description has {{length}} characters and iFood accepts up to {{limit}}. Shorten it in the menu and read the plan again.",
          missingCategory:
            "A product without a category cannot be published: {{name}}.",
          requiredGroupEmpty:
            "{{name}}: the required group “{{groupName}}” has no active option — the customer could not complete the order. Reactivate one of its options in the menu (or make the group optional) and read the plan again.",
        },
        housePrice: {
          title_one: "{{count}} item with no channel price",
          title_other: "{{count}} items with no channel price",
          body: "They would go up with the dining-room price. The marketplace withholds a commission on every sale, so the counter price sells there with the margin cut by the fee.",
          acknowledge:
            "I understand I am publishing dining-room prices to a channel that charges a commission.",
          fixInMenu: "Set a channel price in the menu",
        },
        priceRisk: {
          title: "Largest price swing: {{amount}}",
          body: "A price going down is a loss you do not get back: the store sells cheaper until someone notices. Check the swing column before confirming.",
          acknowledge: "I reviewed the price swings in the list.",
        },
        paused: {
          title_one: "{{count}} item would go up paused",
          title_other: "{{count}} items would go up paused",
          body: "An item unavailable here goes up as unavailable there: it stays visible at the partner without taking orders, instead of vanishing from the menu.",
        },
        partnerPaused: {
          title_one: "{{count}} target section is paused at the partner",
          title_other: "{{count}} target sections are paused at the partner",
          body: "The partner hides the items of a paused section: they would go up invisible to customers until someone reactivates the section in the portal.",
        },
        overCap: {
          title_one: "{{count}} item will be left out of this publication",
          title_other: "{{count}} items will be left out of this publication",
          body: "The write to the partner is capped per publication: only the first {{limit}} items go up now. The rest will come back as “Not sent” — publish, read the plan again, and publish what is left.",
        },
        items: {
          title: "Item by item",
          aria: "Items in the publication plan",
          showUnchanged_one: "Show {{count}} unchanged item",
          showUnchanged_other: "Show {{count}} unchanged items",
          hideUnchanged_one: "Hide {{count}} unchanged item",
          hideUnchanged_other: "Hide {{count}} unchanged items",
          colProduct: "Product",
          colAction: "Action",
          colPublished: "Published today",
          colNew: "Will become",
          colDelta: "Swing",
          colStatus: "State",
          action: {
            create: "Create",
            update: "Update",
            unchanged: "Unchanged",
          },
          source: {
            channel: "Channel price",
            house: "Dining-room price",
          },
          statusAvailable: "Available",
          statusPaused: "Goes up paused",
          newCategoryBadge: "new category",
          absent: "not there yet",
          groupsBadge_one: "{{count}} group",
          groupsBadge_other: "{{count}} groups",
          optionsBadge_one: "{{count}} option",
          optionsBadge_other: "{{count}} options",
          photoBadge: "photo goes up too",
        },
        orphans: {
          title: "Only at the partner",
          body_one:
            "{{count}} item is published there and is not in your menu.",
          body_other:
            "{{count}} items are published there and are not in your menu.",
          keepNotice:
            "Nothing will be deleted. Publishing removes no item from the store: if one of these should stop selling, pause it in the partner portal.",
        },
        confirmPublicId: "Confirm the public ID of this connection",
        connectionBlockedTitle: "This connection cannot publish right now",
        permissionTitle: "Publishing requires menu authority",
        permissionBody:
          "Reviewing the plan is allowed, but publishing changes price and availability in the customer-facing store. Ask an administrator for the manage-menu permission.",
        publish: "Publish the menu now",
        publishing: "Publishing item by item…",
        publishError: "Could not finish the publication.",
        result: {
          title: "Publication result",
          published_one: "{{count}} item published",
          published_other: "{{count}} items published",
          failed_one: "{{count}} failure",
          failed_other: "{{count}} failures",
          unconfirmed_one: "{{count}} unconfirmed item",
          unconfirmed_other: "{{count}} unconfirmed items",
          queued_one: "{{count}} item awaiting dependent changes",
          queued_other: "{{count}} items awaiting dependent changes",
          partial_one: "{{count}} item partially published",
          partial_other: "{{count}} items partially published",
          unconfirmedCategories_one: "{{count}} unconfirmed category",
          unconfirmedCategories_other: "{{count}} unconfirmed categories",
          allOk:
            "The plan's items were published or already matched the store.",
          hasFailures:
            "Check each item's outcome and address the reported reason. A rejection or an item not sent does not establish the store's current state.",
          hasUnconfirmed:
            "The partner may have applied some changes or may still be processing them. Do not repeat an unconfirmed operation: establish its final outcome from the receipt or partner support. Checking the current price or reading the catalog again does not resolve it.",
          hasQueued:
            "Product details were confirmed, but dependent price or availability changes are still queued. The new values are not yet confirmed at the partner. Wait for completion; do not publish again to try to speed it up.",
          hasPartial:
            "Some changes were confirmed, but other steps were not sent and will not resume automatically. Check each item's details and read the catalog again to review what remains.",
          requiresReview:
            "Some outcomes need review. Wait for queued changes and resolve unconfirmed operations first, then read a new plan before deciding on another submission.",
          outcome: {
            published: "Published",
            unchanged: "Unchanged",
            queued: "Details confirmed; dependent changes queued",
            partial: "Partially published; review required",
            rejected: "Refused by the partner",
            retryable: "Temporary failure",
            unknown: "Not confirmed",
            skipped: "Not sent",
          },
          noReason: "The partner gave no reason.",
          rejection: {
            conflict:
              "Conflict at the partner: an item or section with that name already exists there. Adjust the name (or import the iFood menu) and read the plan again.",
            notFound:
              "The partner could not find the item or section. Read the plan again to recreate what is missing.",
            validation:
              "The partner rejected one of the item fields. Check the detail, fix it in the menu and read the plan again.",
            rejected: "The partner rejected the item.",
          },
          imageWarning: "Photo needs attention: {{reason}}",
        },
        notices: {
          published_one:
            "Publication result: {{count}} item published, {{failed}} pending review.",
          published_other:
            "Publication result: {{count}} items published, {{failed}} pending review.",
        },
      },
      streams: {
        fiscalDocuments: "fiscal documents",
        products: "products",
      },
      status: {
        draft: "Draft",
        active: "Active",
        degraded: "Degraded",
        paused: "Paused",
        disconnected: "Disconnected",
        // The channel authenticates but no event comes in. Saying just
        // "Active" here already cost hours of blind hunting.
        notReceiving: "{{status}}, but not receiving",
      },
    },
    partners: {
      title: "Applications and credentials",
      subtitle:
        "Explicit control per tenant or branch. Keys are shown once and never enter the interface cache.",
      refreshing: "Refreshing…",
      refresh: "Refresh",
      newCredential: "New credential",
      newApplication: "New application",
      stale: "Refreshing applications; the last reading remains visible.",
      cancel: "Cancel",
      wholeTenant: "Whole tenant",
      loading: "Loading partner applications…",
      loadError: "Could not load the applications.",
      retry: "Try again",
      emptyTitle: "No partner application",
      emptyBody:
        "Create the first application to issue a key and unlock webhook registration.",
      credentialCount_one: "{{count}} credential",
      credentialCount_other: "{{count}} credentials",
      noDescription: "No description.",
      credentialEmpty: "No credential issued.",
      scopesAria: "Scopes",
      expires: "Expires",
      noExpiry: "No expiry",
      lastUse: "Last use",
      never: "Never",
      revoking: "Revoking…",
      createdFooter: "Created on {{date}} · ID {{id}}",
      scopeLegend: "Minimum read scopes",
      specificBranch: "Specific branch",
      errors: {
        nameAndScope: "Provide a name and at least one read scope.",
        selectAppNameScope:
          "Select an application, provide the name and at least one scope.",
        createApplication: "The partner application could not be created.",
        createCredential: "The credential could not be issued.",
        revokeCredential: "The credential could not be revoked.",
      },
      notices: {
        applicationCreated:
          "Application created and initial key issued. Store the key before closing.",
        credentialCreated:
          "Additional credential issued. Store the key before closing.",
        credentialRevoked: "Credential {{name}} revoked.",
      },
      revoke: {
        lastKeyWarning:
          "This is the last active key and the integration will lose access immediately.",
        confirm:
          "Revoke {{name}} ({{prefix}}) from {{application}}?{{warning}} This action cannot be undone.",
        action: "Revoke",
      },
      createForm: {
        title: "New partner application",
        stepUpHint: "The security step-up will be requested automatically.",
        nameLabel: "Application name",
        initialKeyName: "Initial key name",
        descriptionLabel: "Optional description",
        orgScope: "Organizational scope",
        branchesUnavailable:
          "Branches unavailable; only the whole tenant can be chosen.",
        creating: "Creating…",
        createAndIssue: "Create and issue key",
      },
      credentialForm: {
        title: "Additional credential",
        hint: "Use separate keys per consumer to allow selective rotation and revocation.",
        application: "Application",
        select: "Select",
        credentialName: "Credential name",
        issuing: "Issuing…",
        issueKey: "Issue key",
      },
      scopes: {
        branches: "Branches",
        products: "Products",
        orders: "Orders",
        payments: "Payments",
      },
      environment: {
        label: "Environment",
        live: "Live",
        test: "Test",
        prodOnlyLive: "This environment issues live keys only.",
        testIsolated: "Test stays isolated from the live environment.",
        expiryLabel: "Optional expiry",
      },
      credentialState: {
        active: "Active",
        expired: "Expired",
        revoked: "Revoked",
      },
      status: {
        active: "Active",
        suspended: "Suspended",
        revoked: "Revoked",
      },
    },
    webhooks: {
      endpointsNavAria: "Webhook endpoints",
      title: "Deliveries and signing",
      subtitle:
        "Operational metadata, controlled replay and ephemeral secrets. The payload is never displayed.",
      loading: "Loading endpoints and deliveries…",
      loadError: "The webhook portal could not be loaded.",
      retry: "Try again",
      cancel: "Cancel",
      refreshing: "Refreshing…",
      refresh: "Refresh",
      newEndpoint: "New endpoint",
      stale: "Refreshing endpoints; the last reading remains visible.",
      partnersUnavailable:
        "Partner applications unavailable; creating an endpoint is blocked, but existing operation remains accessible.",
      createPartnerFirst:
        "Create a partner application in the section above before registering a webhook.",
      emptyTitle: "No endpoint registered",
      emptyBody:
        "Link an active partner application and start with strictly public events.",
      endpointMeta: "{{events}} events · {{deliveries}} deliveries",
      errors: {
        selectActiveApplication: "Select an active partner application.",
        invalidUrl:
          "Provide a public HTTPS URL without credentials, query, fragment or alternative port, and at least one public event.",
        createFailed: "The endpoint could not be created.",
        statusFailed: "The endpoint status could not be changed.",
        rotateFailed: "The signing secret could not be rotated.",
        replayFailed: "The delivery could not be re-queued.",
      },
      notices: {
        endpointCreated: "Endpoint created. Store the signing secret now.",
        statusChanged: "Endpoint {{status}}.",
        rotated: "Secret rotated. Update the consumer within the grace period.",
        replayQueued: "Delivery re-queued with attempts reset.",
      },
      confirms: {
        disable:
          "Disable {{url}}? No new delivery will be sent until an explicit reactivation.",
        activate: "Activate {{url}}?",
        pause: "Pause {{url}}?",
        rotate:
          "Rotate the secret of {{url}}? The current key will remain valid only during the grace period informed by the server.",
        replay:
          "Re-queue {{eventType}} ({{id}})? The destination may receive the event again.",
      },
      createForm: {
        title: "New HTTPS endpoint",
        hint: "The secret will appear a single time after the step-up MFA.",
        partnerApplication: "Partner application",
        select: "Select",
        branchSuffix: "branch",
        tenantSuffix: "tenant",
        urlLabel: "HTTPS destination URL",
        urlPlaceholder: "https://partner.example.com/webhooks/restaurant-os",
        descriptionLabel: "Optional description",
        eventsLegend: "Public events",
        creating: "Creating…",
        createAndIssue: "Create and issue secret",
      },
      detail: {
        keyLabel: "Key {{id}}",
        noDescription: "No description.",
        actionsAria: "Endpoint actions",
        pause: "Pause",
        activate: "Activate",
        disable: "Disable",
        rotateSecret: "Rotate secret",
      },
      facts: {
        consecutiveFailures: "Consecutive failures",
        scope: "Scope",
        branch: "Branch",
        tenant: "Tenant",
        updated: "Updated",
        subscriptions: "Subscriptions",
      },
      journal: {
        title: "Latest deliveries",
        stateFilter: "State",
        all: "All",
        loading: "Loading delivery metadata…",
        loadError: "Could not load the journal.",
        empty: "No delivery in this filter.",
        attempts: "Attempts",
        errorLabel: "Error",
        replaying: "Re-queuing…",
        replay: "Replay",
        footer:
          "Allowlisted metadata only. The event body is neither requested nor rendered.",
      },
      deliveryStatus: {
        pending: "Pending",
        processing: "Processing",
        delivered: "Delivered",
        failed: "Failed",
        deadLetter: "Dead letter",
      },
      endpointStatus: {
        active: "Active",
        paused: "Paused",
        disabled: "Disabled",
      },
      events: {
        orderCreated: "Order created",
        orderSent: "Order sent",
        orderCancelled: "Order cancelled",
        billPaymentRegistered: "Payment registered",
        billClosed: "Bill closed",
        tableSessionOpened: "Table opened",
        tableSessionClosed: "Table closed",
      },
      secret: {
        copied: "Value copied to the clipboard.",
        copyBlocked:
          "The browser blocked the copy. Select the value manually before closing.",
        onceKicker: "Shown once",
        credentialCreatedTitle: "Partner API key created",
        rotatedTitle: "Signing secret rotated",
        createdTitle: "Signing secret created",
        keepPrefix: "Store this value now for",
        keepSuffix: ". After closing, it cannot be recovered.",
        copiedButton: "Copied",
        copyButton: "Copy securely",
        signingKey: "Signing key",
        keyPrefix: "Key prefix",
        previousKey: "Previous key",
        previousGrace: "Previous key grace period",
        graceUntil: "until {{date}}",
        acknowledge:
          "I confirm I stored this value in a secure vault and I understand it will be discarded.",
        finish: "Finish and clear from screen",
      },
    },
  },
};

export default enUSIntegrations;
