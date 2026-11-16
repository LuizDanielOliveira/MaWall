import ordersTerminal from "./en-US.settings-orders-terminal.ts";
import branches from "./en-US.settings-branches.ts";
import sections from "./en-US.settings-sections.ts";
import commercialSubscription from "./en-US.commercial-subscription.ts";
import { personalWorkspaceLabels } from "./en-US.settings-personal-workspaces.ts";
import { businessWorkspace } from "./en-US.settings-business-workspaces.ts";
import { branchExampleLabels } from "./en-US.settings-branch-examples.ts";
/**
 * "settings" part of the en-US catalog. It lives outside the core because it
 * only shows up behind one lazy boundary — the Settings route — and whoever
 * never opens that screen never downloads these lines. Loading the route loads
 * the part with it (`withLocalePart`), so no component ever renders a raw key.
 *
 * WHY IT LEFT THE CORE, and not just as tidying. The base catalog chunk
 * measured 69.45 KiB against a 70.00 ceiling in the bundle gate: 0.55 KiB of
 * headroom, meaning the NEXT new screen would fail the gate whatever it was.
 * `settings` was the largest namespace still in the core and the only large one
 * consumed entirely inside a single route — no `t("settings.…")` exists outside
 * `components/settings/`. What does cross that boundary is `settings.view` /
 * `settings.manage`, which are PERMISSION names and not translation keys.
 */
const enUSSettings = {
  ...commercialSubscription,
  settings: {
    ordersTerminal,
    personalWorkspace: personalWorkspaceLabels,
    businessWorkspace,
    branchExamples: branchExampleLabels,
    branches,
    sections,
    kit: {
      help: {
        open: "Help about",
        what: "What it does",
        where: "Where it appears",
        how: "How to use",
        impact: "Effect of this change",
      },
      crumb: {
        root: "Settings",
        open: "Switch Settings section",
        sections: "Settings sections",
        draftElsewhere: "there are unsaved changes in another section",
        draftNote:
          "Unsaved changes in another section: save or discard them there.",
      },
      // Read only in two lines at 360 px (the long `settings.readOnly`
      // sentence took three).
      readOnly: "Read only: you lack the permission to change settings.",
      nav: {
        label: "Destinations in this section",
        group: "Settings",
        ok: "All good",
        issues_one: "{{count}} item needs attention",
        issues_other: "{{count}} items need attention",
        index: "All settings",
      },
      save: {
        saved: "All saved",
        savedAt: "All saved · {{time}}",
        saving: "Saving…",
        error: "Not saved · check",
        draft: "Unsaved change",
        session: "Updating your access…",
        readonly: "Read only",
        idle: "Nothing changed",
        loading: "Loading…",
        unread: "Not confirmed",
      },
      board: { edit: "Edit" },
      drawer: {
        close: "Close",
        where: "Applies to: {{where}}",
        tabs: "Parts of {{title}}",
      },
      footer: {
        simple: "Each choice saves on its own, right away.",
        readOnly: "Read only: nothing here saves.",
        blocked: "Nothing saves until the data is read again.",
        listHint: "Each item has its own save button.",
        done: "Done",
        draftIdle: "Nothing changed yet",
        dirty: "Not saved",
        dirtyHint: "Save or discard before leaving.",
        saving: "Saving…",
        savedAt: "Saved at {{time}}",
        retry: "Try again",
        discard: "Discard",
        discardAsk: "Discard the changes that were not saved?",
        keepEditing: "Keep editing",
        discardConfirm: "Discard",
      },
      field: {
        saving: "Saving…",
        saved: "Saved",
        savedTime: "at {{time}}",
        notSaved: "Not saved",
        retry: "Try again",
      },
      preview: {
        title: "Preview",
        current: "At the branch",
        show: "See how it looks",
        close: "Close the preview",
        example: "Example",
        draft: "Preview · not saved yet",
      },
      mobile: {
        back: "Back to home",
        areaOk: "Up to date",
        areaIssues_one: "{{count}} pending item",
        areaIssues_other: "{{count}} pending items",
      },
      index: {
        title: "All settings",
        search: "Search a setting",
        close: "Close the index",
        result_one: "{{count}} setting",
        result_other: "{{count}} settings",
      },
    },
    arrivalLeave: {
      title: "Leave without saving ALI settings?",
      description: "Unsaved changes on this screen will be discarded.",
      discard: "Discard and leave",
      keep: "Keep editing",
    },
    fiscalLeave: {
      title: "Leave without saving invoice changes?",
      description:
        "Unsaved details, an unapplied spreadsheet and the certificate, password or CSC entered on this screen will be discarded.",
      discard: "Discard and leave",
      keep: "Keep editing",
    },
    general: {
      leave: {
        title: "Discard delivery changes?",
        description:
          "The address, map point or delivery ranges you edited have not been saved. Leaving this section loses those changes.",
        discard: "Discard and leave",
        keep: "Keep editing",
      },
      help: {
        fuso: {
          what: "Sets the official clock for this branch.",
          how: "Select the city time zone, check the preview and confirm the change.",
          impact:
            "Changes store hours and report, reservation and cash day boundaries. Devices update their region.",
        },
        moeda: {
          what: "Sets the currency used to display and charge branch amounts.",
          how: "Check prices and agreements before selecting and confirming the currency.",
          impact:
            "Amounts are not converted. An item priced at 10 keeps the number 10 in the new currency.",
        },
        idioma: {
          what: "Selects the language and number/date formats in the dashboard.",
          how: "Select the option, review the preview and confirm.",
          impact:
            "The whole branch team receives this change. Monetary amounts stay the same.",
        },
        saida: {
          what: "Marks the address and entrance used to depart and return from deliveries.",
          how: "Enter the address, locate it on the map, adjust the pin at the entrance and save the confirmed point.",
          impact:
            "Distances, routes and fees use this point after saving. Locating alone does not save it.",
        },
        faixas: {
          what: "Defines the delivery area and fee by distance.",
          how: "Review the radius and each distance/fee range, then choose Save zones.",
          impact:
            "New delivery rules take effect after saving; orders use the server-confirmed quote.",
        },
      },
      areas: {
        inicio: {
          label: "Home",
          question: "Does the branch keep the right time, money and language?",
        },
        entregas: {
          label: "Deliveries",
          question:
            "Where do deliveries leave from and what does each distance cost?",
        },
      },
      panels: {
        fuso: {
          title: "Time zone",
          question: "What time is it at your branch?",
          where: "reservations, cash, shifts and reports",
        },
        moeda: {
          title: "Currency",
          question: "Which currency does the branch charge in?",
          where: "menu, online store, bills and reports",
        },
        idioma: {
          title: "Language",
          question: "Which language and format does the team read?",
          where: "the whole panel of this branch, dates and numbers",
        },
        saida: {
          title: "Departure point",
          question: "Where do deliveries leave from?",
          where: "routes, distance and fee of each delivery",
          tabs: { endereco: "Address", mapa: "Point on the map" },
          tabsShort: { endereco: "Address", mapa: "Map" },
        },
        faixas: {
          title: "Bands and fees",
          question: "How much does each delivery distance cost?",
          where: "the order delivery fee and the served radius",
        },
      },
      home: {
        now: "Now at the branch",
        checks: "Is everything right?",
        hourOk: "Branch time: {{zone}} · {{offset}}",
        hourDevice:
          "This device shows {{time}} ({{zone}}): the panel follows the branch.",
        currencyOk: "Prices in {{currency}}",
        localeOk: "Panel in {{locale}}",
        deliveryOk: "Deliveries leave from {{address}}",
        delivery_missing: "Deliveries have no departure point",
        delivery_unknown: "Could not check deliveries",
        delivery_loading: "Checking deliveries…",
      },
      summary: { now: "Now at the branch" },
      cards: {
        saidaPoint: "point marked on the map",
        saidaOk: "Confirmed on the map",
        saidaPin: "Departure and return",
        saidaMissing: "Not set yet",
        saida_missing: "No departure point",
        saida_unknown: "Could not read it",
        saida_loading: "Checking…",
        faixasUnread: "Bands not read yet",
        faixasValue_one: "{{count}} band · {{km}} km radius",
        faixasValue_other: "{{count}} bands · {{km}} km radius",
      },
      fuso: {
        deviceSame:
          "This device ({{zone}}) shows the same time as the branch: {{time}}.",
        deviceDiffers:
          "This device is in {{zone}} and shows {{time}}. The panel always shows the branch time.",
        deviceUnknown:
          "The panel always shows the branch time, whatever time zone this device uses.",
        // The in-card question (decision of 2026-10-11): the time zone moves
        // the online store hours and the day cut-off of reports, cash and
        // reservations, and reloads every device of the branch. Each sentence
        // fits two lines at 360 px.
        confirm: {
          question: "Change the branch time zone?",
          store:
            "Online store, reports, cash and reservations will follow {{zone}} time.",
          devices: "Every device in this branch reloads now.",
          back: "To go back, change the time zone here again.",
          keep: "Keep {{from}}",
          confirm: "Change time zone",
        },
      },
      moeda: {
        keep: "Keep {{from}}",
        // The old dialog sentence, in two lines at 360 px.
        noConversion:
          "No price is converted: each product keeps its number, in the new currency.",
      },
      idioma: {
        effect: "Changes the panel language for the whole team of this branch.",
        confirm: {
          question: "Change the panel language for this branch?",
          team: "The whole team of this branch will see the panel in {{to}}.",
          format: "Dates, numbers and money switch to the {{to}} format.",
          back: "To go back, change the language here again.",
          keep: "Keep {{from}}",
          confirm: "Change the language",
        },
      },
      entregas: {
        readOnly:
          "You can see it but not change it: you lack the permission to configure deliveries.",
        saidaHint: "The point only applies after “Save confirmed point”.",
        faixasHint: "The bands only apply after “Save zones”.",
        // With a pending edit in a delivery panel (2 lines at 360 px).
        dirtyHint: "Not saved: save above or discard.",
      },
      preview: {
        title: "How it looks",
        order: "Order 0128 · Table 4",
        item1: "Lunch special",
        item2: "Orange juice",
        total: "Total",
        reservation: "Reservation · {{date}} · {{time}}",
        cash: "Cash closing · {{date}}",
        hint: "Example numbers, in the branch time zone, currency and language.",
        deliveryTitle: "Fee by distance",
        upTo: "up to {{km}} km",
        beyond: "beyond {{km}} km",
        outOfRange: "out of range",
        lastZone: "Between {{from}} and {{to}} km the last band's fee applies.",
        deliveryLine: "Delivery at {{km}} km · fee {{fee}}",
        noZones: "Delivery bands have not been read yet.",
      },
    },
    kicker: "Branch settings",
    title: "Settings",
    changeSection: "Change section",
    subtitle: "Tune the restaurant's operating rules without touching code.",
    usersTab: "Users and roles",
    noPermission: "You don't have permission to access settings.",
    loading: "Loading settings…",
    loadError: "Could not load settings.",
    saveError: "Error saving.",
    sensitive: "Sensitive",
    tabs: {
      general: "General",
      financial: "Financial",
      cash: "Cash",
      stock: "Inventory",
      orders: "Orders",
      production: "Production",
      reservations: "Reservations",
      tables: "Tables",
      map: "Floor map",
      print: "Printing",
      security: "Security & alerts",
      personalization: "Personalization",
      alertDelivery: "Alert delivery",
      storefront: "Public store",
      paymentAccount: "Payouts",
      sinapseArrival: "ALI Arrival",
      fiscal: "Tax receipt",
    },

    /*
     * "Print" tab, second half: which printer on THIS terminal each document
     * role goes to, and how to undo a wrong pairing.
     */
    printers: {
      native: {
        title: "Printers on this computer",
        description:
          "Select ESC/POS-compatible thermal printers installed in Windows. Routes apply only to this computer.",
        refresh: "Refresh list",
        openSettings: "MaWall devices",
        loading: "Loading printers…",
        loadError: "Could not load printers on this computer.",
        empty:
          "No printers installed. Add one in Windows and refresh the list.",
        unassigned: "No printer selected",
        unavailable: "unavailable",
        missing:
          "The saved printer is unavailable. Refresh the list or select another printer.",
        save: "Save",
        saving: "Saving…",
        saveError: "Could not save. The previous route was kept.",
        saved: "Route saved on this computer.",
        settingsError: "Could not open MaWall devices.",
        submittedHint:
          "Submission confirms acceptance by the Windows queue. Check the paper output.",
      },
      connectivityTitle: "Orders from every device",
      connectivityDescription:
        "Phones, tablets and computers send orders to the branch. Configure printers on the central computer; waiters' devices do not need to pair with them. Keep MaWall for Windows open with a user authorized to view orders and documents and print at each configured destination.",
      connectivityNetwork:
        "Network or Wi-Fi: install the thermal printer on the central computer using its IP address or manufacturer's driver. Select the kitchen, bar or register queue below.",
      connectivityBluetooth:
        "Bluetooth or USB: pair and install the printer in the central computer's operating system. It must appear as an installed printer and accept ESC/POS. Bluetooth models requiring a proprietary app are not automatically compatible.",
      connectivityBrowser:
        "Direct browser connections depend on the device and model. iPhone and iPad can send orders normally while the central computer handles printing.",
      title: "Printers on this terminal",
      description:
        "Each kind of document prints on the printer you picked here, on this device. The pairing belongs to this terminal's browser: it does not apply to the branch's other terminals and is never sent to the server.",
      unpaired: "Not paired — the next print will ask",
      forget: "Forget",
      forgetHint:
        "Forgetting prints nothing and deletes no document: it only undoes the pairing. On the next print of that kind the browser asks again which printer to use, and your new choice applies from then on.",
      ambiguous_one: "Only printer of this model.",
      ambiguous_other:
        "{{count}} printers of the same model are authorised here and the browser can't tell them apart: the choice will be asked again every time this terminal reloads.",
      unsupported:
        "Direct thermal printing is unavailable in this browser. Orders still reach the central computer; use a compatible Chrome or Edge browser to configure a local serial connection.",
      roleKitchen: "Kitchen (prep tickets)",
      roleBar: "Bar (drink tickets)",
      roleCashier: "Register (pre-bill, bill, receipt and summary)",
    },

    /*
     * "Payouts" tab. The account that receives the money from THIS branch.
     *
     * Every state carries its own explanation because every state has a
     * different way out. Collapsing "never linked" into "the link broke" is the
     * exact 180-day defect the audit described: the owner read that they had
     * never linked an account they had linked six months earlier.
     */
    pagbank: {
      kicker: "Money",
      title: "PagBank",
      subtitle:
        "A second option next to Mercado Pago: connect the restaurant at PagBank and the money goes straight to it. You authorize on PagBank's own screen; MaWall never sees your password.",
      loading: "Loading…",
      loadFailed: "Could not read the PagBank link.",
      state: {
        NEVER_LINKED: "Not connected",
        PENDING_AUTHORIZATION: "Waiting for authorization",
        ACTIVE: "Receiving",
        REVOKED: "Disconnected",
        SUSPENDED: "Suspended",
      },
      notConfigured:
        "PagBank is not enabled in this MaWall environment yet. Contact support.",
      account: "Account",
      card: "Card",
      cardReady: "Ready",
      cardPending: "No card key — reconnect",
      identity: "Account holder",
      identityHint: "PagBank requires the holder e-mail and tax ID on every charge.",
      identityEmail: "E-mail registered at PagBank",
      identityTaxId: "Holder CPF or CNPJ",
      identitySave: "Save",
      identitySaved: "Saved.",
      connect: "Connect PagBank",
      reconnect: "Reconnect",
      opening: "Opening PagBank…",
      disconnect: "Disconnect",
      disconnectConfirm: "Disconnect PagBank? Pix and card go back to Mercado Pago.",
      disconnecting: "Disconnecting…",
      cancel: "Cancel",
      returned: {
        vinculado: "PagBank connected.",
        recusado: "Authorization was cancelled on PagBank.",
        other: "Could not finish connecting. Try again.",
      },
      routing: {
        title: "Who receives on the public link",
        hint: "Choose per payment method. Past charges stay in the account that received them.",
        pix: "Pix",
        card: "Credit card",
        mercadopago: "Mercado Pago",
        pagbank: "PagBank",
        saved: "Choice saved.",
        fallback: "{{chosen}} is not ready to receive. {{effective}} is receiving for now.",
      },
      storefrontCardReady:
        "The card is ready through PagBank. The badge above says what the published store offers.",
      mfaRequired: "Turn on two-step verification to connect receiving accounts.",
      errors: {
        generic: "Could not finish. Nothing was changed.",
      },
    },
    paymentAccount: {
      kicker: "Money",
      title: "Receiving account",
      subtitle:
        "Online sales from this branch land straight in the Mercado Pago account you authorize here. MaWall never stores your password or your key: you authorize on Mercado Pago's own screen and can revoke it there whenever you want.",
      loading: "Loading…",
      loadFailed:
        "Could not load the receiving account. Nothing here was changed — try again.",
      sandbox: "Test account",
      environment: {
        label: "Environment for the next authorization",
        production: "Production — real sales",
        sandbox: "Test — no real money",
        help: "The choice takes effect after authorization is completed. It applies to Pix, cards and Point for this branch.",
        testNotice:
          "Use test accounts and test cards. Simulated payments do not represent money received; switch to production before selling.",
        sessionHint:
          "Mercado Pago uses the account signed in to this browser. Sign in to the intended seller account before continuing.",
        confirm: "This authorization will use: {{environment}}.",
      },
      branchHint:
        "Enter a branch to see and change its receiving account. Each branch has its own.",
      cardPending:
        "This account receives by Pix but not yet by card: it was authorized before card existed here. Re-link to enable it — Pix keeps working the whole time.",
      state: {
        VINCULADA: "Receiving",
        VINCULADA_SANDBOX: "Test mode",
        VINCULADA_VENCIDA: "Authorization expired",
        PENDENTE: "Authorization not finished",
        REVOGADA: "Link revoked",
        SUSPENSA: "Link suspended",
        NUNCA: "No account linked",
        SEM_OAUTH: "Unavailable in this environment",
        SEM_FILIAL: "Choose a branch",
      },
      explain: {
        VINCULADA:
          "Online Pix for this branch credits the account below. Re-linking changes the receiving account from the next sale on; charges already issued still point at the previous account.",
        VINCULADA_SANDBOX:
          "This link uses the Mercado Pago test environment. Simulated payments do not move real money. Authorize in production before selling.",
        PENDENTE:
          "You started the link but did not finish authorizing on Mercado Pago. Until then this branch cannot charge by online Pix. Click again to resume.",
        REVOGADA:
          "This branch's link was undone — either here, or by revoking access in the Mercado Pago panel. Until it is redone, online Pix does not charge for this branch.",
        SUSPENSA:
          "This branch's link is suspended by MaWall. Talk to support before re-linking.",
        NUNCA:
          "This branch has no receiving account yet. Without one, online Pix is not offered to the customer — no sale lands in the wrong account, it simply does not happen.",
        SEM_OAUTH:
          "This environment is not configured to link Mercado Pago accounts. There is nothing to do on this screen.",
        SEM_FILIAL:
          "You are in a session that spans the whole account, and the receiving account is per branch. Enter the branch to see its state.",
      },
      facts: {
        name: "Account name",
        account: "Mercado Pago account",
        authorizedAt: "Authorized at",
        revokedAt: "Revoked at",
      },
      renewal: {
        soon_one:
          "This account's authorization expires in {{count}} day. Renewal is automatic, but if it fails this branch's Pix stops. Re-linking now costs one click.",
        soon_other:
          "This account's authorization expires in {{count}} days. Renewal is automatic, but if it fails this branch's Pix stops. Re-linking now costs one click.",
        today:
          "This account's authorization expires today. If automatic renewal fails, this branch's Pix stops — re-linking now costs one click.",
        expired:
          "This account's authorization expired. Online Pix for this branch will not charge until the link is redone.",
      },
      callback: {
        linkedSandbox:
          "Test account linked. Payments for this branch will be simulated.",
        environment_mismatch:
          "Mercado Pago returned credentials for a different environment. The previous link was preserved; check the account and authorize again.",
        state_stale:
          "The account link changed while authorization was open. The current account was preserved. Reload the panel and start again.",
        linked:
          "Account linked. The next online sales from this branch land in it.",
        linkedUnverified:
          "Mercado Pago says it authorized, but we do not see the account active here yet. Reload shortly; if it stays like this, re-link.",
        refused:
          "Authorization was not completed. Nothing changed — the account that was receiving before is still the same.",
        account_already_linked_elsewhere:
          "This Mercado Pago account is already linked to another establishment. Check that you authorized with the right account — the personal one and a partner's are the most common mix-ups.",
        state_invalid:
          "The authorization expired on the way back. Start again; it takes one click.",
        exchange_refused:
          "Mercado Pago refused the authorization exchange. Try again; if it persists, check that the account used is a seller account.",
        oauth_not_configured:
          "This environment is not configured to link Mercado Pago accounts.",
        account_not_pending:
          "We could not find the link that was in progress. Start again.",
      },
      actions: {
        link: "Link Mercado Pago account",
        relink: "Change the receiving account",
        unlink: "Unlink",
        opening: "Opening Mercado Pago…",
        cancelPending: "Cancel the pending authorization",
      },
      unlink: {
        reasonLabel: "Reason (optional)",
        reasonPlaceholder: "e.g. I authorized with my personal account",
        warning:
          "After unlinking, this branch stops receiving through the three methods that use this account: Pix in the link, card in the link and the Point terminal. Until a new link, none of them charges. Payments already made and the history of which account received what stay intact.",
        working: "Unlinking…",
        done: "Account unlinked. This branch does not receive online until a new link.",
        confirm: "Unlink this account",
        cancel: "Keep it as is",
      },
      errors: {
        notConfigured:
          "This environment is not configured to link Mercado Pago accounts.",
        branchRequired:
          "Enter the branch that will receive the payments to link the account.",
        generic: "Could not complete. Nothing here was changed.",
        suspended:
          "This branch's link is suspended by MaWall. Talk to support before re-linking.",
      },
      relink: {
        body: "Today this branch's online sales land in account {{account}}. If you continue, you pick another account at Mercado Pago; the change applies from the next sale.",
        confirm: "Continue and pick another account",
        cancel: "Keep this account",
      },
      storefront: {
        pixOff:
          "The account is linked, but this branch's store does not offer online Pix right now — Pix is off in the store settings or closed in this environment. No customer sees Pix until that changes.",
        cardOff:
          "The account accepts cards, but this branch's store does not offer online card right now — it is off in the store settings or closed in this environment.",
      },
      updatedAt:
        "State read at {{at}}. Refreshes on its own every two and a half minutes.",
      mfaRequired:
        "Linking or switching the account requires two-factor authentication. Set it up under My security and come back here.",
    },

    /*
     * THE CARD MACHINE PAIRED WITH THIS BRANCH.
     *
     * Same shape as the panel beside it — derived situation, explanation and
     * action — but with one state the account link does not have: the machine
     * can be paired, active, listed, and still IGNORE everything the system
     * sends it. That is standalone mode, and it raises no error anywhere: the
     * waiter taps "Debit" and the device simply does not light up. Hence its
     * own badge, its own sentence and a highlighted warning.
     */
    pointTerminal: {
      kicker: "Card machine",
      title: "Branch card machine",
      subtitle:
        "Pair this branch's Mercado Pago Point machine and the waiter starts charging debit and credit from the screen: the device wakes up asking for the card, and the receipt carries an authorization code like any card-present sale.",
      subtitleReleaseOff:
        "Once charging on the card machine is enabled, the waiter starts charging debit and credit from the screen. Until then, this tab is for seeing and unpairing devices that are already paired.",
      loading: "Loading…",
      releaseOff: "Charging on the card reader is not enabled in this release.",
      releaseOffBody:
        "Pairing is built and ready, but it stays behind a block only a real device can clear: a sale, a cancellation, a dropout and a recovery on the terminal itself. Until then, staff charge on the reader by hand and record the payment on the bill — Pix and card on the public link do not depend on this.",
      releaseOffExit:
        "Devices paired before this block stay listed below and can be unpaired: the wall does not lock the exit.",
      loadFailed:
        "Could not read this branch's card machine state. Nothing here was changed — try again.",
      state: {
        SEM_CONTA: "No account linked",
        SEM_MAQUININHA: "No card machine paired",
        INATIVA: "Card machine deactivated",
        MODO_AUTONOMO: "In standalone mode",
        PRONTA: "Ready to charge",
      },
      explain: {
        SEM_CONTA:
          "Without a linked receiving account there is no way to talk to any card machine: the account is what says whose devices these are. Link the account in the panel above and come back here.",
        SEM_MAQUININHA:
          "The account is linked, but no device has been paired with this branch. Meanwhile the waiter keeps charging on the machine by hand and recording the payment afterwards.",
        INATIVA:
          "A card machine is paired with this branch, but it is deactivated and takes no charge from the system. Reactivate it below, or unpair it if the device left this store.",
        MODO_AUTONOMO:
          "The card machine is paired and active, but set to work on its own: it ignores the charges the system sends. Turn integrated mode on so the waiter's screen can wake the device.",
        PRONTA:
          "The waiter can now tap Debit or Credit on the bill: the amount goes to the device below, the customer taps their card, and the payment lands on the bill by itself.",
      },
      /*
       * THE WARNING THAT PREVENTS THE QUIETEST FAILURE IN THIS FLOW.
       *
       * Without it the panel would say "paired" and the owner would conclude
       * everything is up. The one who finds out is the waiter, customer in
       * front of him, tapping a button that does nothing.
       */
      autonomousWarning:
        "Nothing lights up on the card machine when the waiter charges. The device is in the mode where the amount is typed on it, and charges coming from the system are dropped with no error — neither the waiter's screen nor this one could notice.",
      facts: {
        device: "Serial number",
        lastSeen: "Confirmed by the provider at",
        never: "Not checked with the provider yet: tap Find card machines.",
      },
      badges: {
        autonomous: "Standalone mode",
        inactive: "Deactivated",
        ready: "Accepts charges from the system",
      },
      actions: {
        discover: "Find card machines",
        discovering: "Searching…",
        rediscover: "Search again and check the mode",
        pair: "Pair",
        pairing: "Pairing…",
        activate: "Reactivate",
        activating: "Reactivating…",
        enableRemote: "Turn integrated mode on",
        enablingRemote: "Turning integrated mode on…",
        unpair: "Unpair",
        unpairing: "Unpairing…",
        cancel: "Close",
        keepPaired: "Keep it paired",
        keepCurrent: "Keep the current one",
      },
      switchActive: {
        title: "Switch the active card machine?",
        body: "The branch charges through one card machine at a time. If you continue, {{next}} starts receiving the charges and {{current}} stops right away — a waiter charging on it right now gets no answer.",
        confirm: "Switch to {{next}}",
      },
      labelCounter: "{{used}} of {{max}} characters",
      discover: {
        title: "Devices Mercado Pago sees on this account",
        empty:
          "The account has no devices. Plug the card machine in, put it on wi-fi, wait for it to show up in the Mercado Pago app, and search again.",
        labelLabel: "Device nickname",
        labelPlaceholder: "e.g. dining room machine",
        /* The nickname is what the WAITER reads when charging. A serial number
           there does not say which device to look at when two sit on the bar. */
        labelHint:
          "This is the name the waiter sees on screen when charging. Use the place, not the model.",
        autonomous:
          "This device is in standalone mode and will ignore charges from the system until integrated mode is turned on for it.",
        reconciled:
          "The mode of every card machine already paired was just checked with the provider.",
      },
      unpair: {
        confirm: "Unpair this card machine",
        warning:
          "Unpairing erases nothing that was already charged: this device's payments stay on the bill, with authorization code and receipt. What stops is sending new charges to it — and the device goes back to standalone mode, where the amount is typed on it.",
        restored:
          "{{label}} was unpaired and is back in standalone mode: it accepts amounts typed on the device again.",
        notRestored:
          "{{label}} was unpaired, but the device did NOT go back to standalone mode: the provider refused the change. Until someone switches the mode in the card machine's own menu (Settings → Operating mode → Standalone), it accepts neither typed amounts nor charges from the system.",
      },
      /*
       * THE SERVER'S SIX REFUSAL REASONS, from the administrator's side. They
       * are the same six causes the waiter sees, except that here there is
       * something to click for almost all of them.
       */
      unavailable: {
        NO_ACCOUNT_LINKED:
          "This branch has no receiving account linked. Link the account in the panel above; without it there is no way to list or pair any device.",
        ACCOUNT_REVOKED:
          "This account's link was revoked at Mercado Pago. Redo the authorization in the panel above — the card machine answers again as soon as the account does.",
        CREDENTIAL_UNREADABLE:
          "Could not read this account's credential right now. It usually clears on its own: try again in a moment. If it persists, redo the link in the panel above.",
        NO_TERMINAL_PAIRED:
          "No card machine is paired with this branch. Tap Find card machines to list the devices on the account.",
        TERMINAL_NOT_ACCEPTING:
          "The device is in standalone mode and refuses orders coming over the network. Tap Turn integrated mode on next to it on this screen — the same thing the system does when pairing — and try again.",
        DISABLED_FOR_BRANCH:
          "Charging on the card machine is turned off for this branch. That is a configuration decision, not a device failure.",
        PROVIDER_UNREACHABLE:
          "The card machine provider did not respond right now. Nothing here was changed — try again in a moment.",
      },
      errors: {
        generic: "Could not finish. Nothing here was changed.",
        labelRequired: "Give the device a nickname before pairing.",
      },
    },
    /*
     * "Public link" tab. Every string of that screen lives here — including
     * the caps, which is the part that has to be READ under pressure and so
     * cannot be a label carrying the database column name.
     */

    coupons: {
      title: "Promotions",
      hint: "Coupons customers type on the public link. Whoever manages the branch creates, pauses and ends them.",
      wall: {
        blockedTitle: "Customers cannot use these coupons yet. ",
        blocked:
          "Coupon redemption on the public store is off in this release, so a code advertised now would be refused with no warning to the customer. What you register is kept and starts working once it is enabled.",
      },
      status: {
        ALL: "All",
        ACTIVE: "Active",
        PAUSED: "Paused",
        SCHEDULED: "Scheduled",
        EXPIRED: "Expired",
      },
      type: {
        PERCENT: "Percentage discount",
        FIXED: "Fixed amount off",
        FREE_SHIPPING: "Free delivery",
      },
      field: {
        code: "Code",
        codePlaceholder: "WELCOME10",
        codePreview: "The customer will type: {{code}}",
        type: "Type",
        percent: "Discount (%)",
        amount: "Discount amount",
        minSubtotal: "Minimum order",
        noFloor: "No minimum",
        maxRedemptions: "Total redemption cap",
        noCap: "No cap",
        perPhone: "Uses per phone",
        perPhoneWarning:
          "With 1, each customer uses it once — that is a first-purchase promotion. Use 0 to allow it every time.",
        pickup: "Applies to pickup",
        delivery: "Applies to delivery",
      },
      new: "New promotion",
      save: "Create promotion",
      update: "Save promotion",
      cancel: "Cancel",
      pause: "Pause",
      resume: "Resume",
      endNow: "End now",
      endNowHint:
        "Lowers the cap to the number of uses already made. History is kept.",
      loading: "Loading promotions…",
      reload: "Reload",
      empty: "No promotion matches this filter.",
      valuePercent: "{{value}}% off",
      valueFixed: "{{value}} off",
      floor: "minimum {{value}}",
      usage: "{{redeemed}} of {{cap}} uses",
      noCapShort: "unlimited",
      exhausted: "Cap reached: it no longer applies.",
      showUsage: "See usage",
      hideUsage: "Hide usage",
      ledger: "{{count}} redemption(s) recorded",
      lastRedeemed: "Last used on {{date}}",
      neverRedeemed: "Never used.",
      ledgerMismatch:
        "Mismatch: the counter says {{counter}} and the record has {{ledger}}. Tell support.",
      errors: {
        CODE_TOO_SHORT: "The code needs at least 3 characters.",
        CODE_CHARSET:
          "Use letters and numbers only — the customer retypes it on a phone.",
        CODE_TAKEN: "A promotion with this code already exists in this branch.",
        PERCENT_REQUIRED: "Enter the percentage discount.",
        PERCENT_OUT_OF_RANGE: "The percentage discount goes from 1% to 100%.",
        AMOUNT_REQUIRED: "Enter the discount amount.",
        AMOUNT_OUT_OF_RANGE:
          "The discount amount is outside the accepted limit.",
        VALUE_NOT_FOR_TYPE: "This type does not carry that value. Pick one.",
        MIN_SUBTOTAL_OUT_OF_RANGE:
          "The minimum order is outside the accepted limit.",
        WINDOW_INVERTED: "The end date must come after the start date.",
        NO_FULFILLMENT:
          "The promotion must apply to pickup, to delivery, or to both.",
        unknown: "Could not save the promotion.",
      },
    },
    storefront: {
      title: "Public ordering link",
      subtitle:
        "An address of your own to share with customers. Whoever opens it sees the menu and orders without an account.",
      loading: "Loading…",
      saveFailed: "Could not save.",
      fieldRefused: "Not saved · check the value.",
      // One per completed mutation: each field saves on blur on its own and,
      // without this, "saved" and "nothing happened" looked identical.
      saved: "Change saved. The store already answers with the new value.",
      loadFailed:
        "Could not load the public link settings. Nothing here was changed — try again.",
      address: {
        label: "Link address",
        placeholder: "your-restaurant-name",
        hint: "Lowercase letters, digits and hyphens. When you change it, the previous address keeps working and redirects to the new one — but stays reserved forever and cannot be used by another restaurant.",
        save: "Save address",
        saving: "Saving…",
      },
      link: {
        copy: "Copy link",
        copied: "Copied",
        open: "Open",
      },
      published: {
        label: "Link published",
        on: "The link is published. Check hours, fulfillment and payment before sharing it.",
        off: "The link answers as if it did not exist. Nobody can order.",
      },
      pickup: {
        label: "Accept pickup",
        on: "The customer can choose to pick the order up at the store.",
        off: "Nobody can order for pickup; only delivery is left.",
      },
      delivery: {
        label: "Accept delivery",
        on: "The customer enters the address, the system prices the fee and the order is born as a delivery.",
        off: "The link offers no delivery. Pin where the branch is, under Deliveries, first — otherwise the fee comes out as zero.",
      },
      autoAccept: {
        label: "Accept orders automatically",
        on: "The order becomes a ticket on its own and goes to the kitchen. If a price changed or an item ran out, it falls back to the queue waiting for you.",
        off: "Every order from the link waits for you to accept it. This is the safest setting.",
      },
      minOrder: "Minimum order",
      prepMin: "Prep time — minimum",
      prepMax: "Prep time — maximum",
      // The inverted pair blocked at the field, with the number that would
      // fix it: the generic "out of range" line does not work here, because
      // the range is the OTHER field, not the DTO.
      prepOrder: {
        minAboveMax:
          "The minimum cannot exceed the maximum, currently {{max}} min.",
        maxBelowMin:
          "The maximum cannot go below the minimum, currently {{min}} min.",
      },
      unitCurrency: "currency",
      unitMinutes: "min",
      notice: {
        label: "Notice on top of the store",
        placeholder: "E.g.: delivery only until 10pm today",
        hint: "Shown to everyone who opens the link. Leave it empty to show nothing.",
      },
      retired: {
        label: "Previous addresses",
        hint: "They keep redirecting to the current link and stay reserved.",
      },

      /*
       * Opening hours (C1). The empty-grid warning is the most important text
       * of the block: without windows the public store opens and closes with
       * the CASH REGISTER SHIFT — a fallback no customer knows about.
       */
      hours: {
        title: "Opening hours",
        subtitle:
          "When the public store takes orders. The weekly grid applies every week; date exceptions override the grid on the marked day.",
        loadFailed:
          "Could not load the opening hours. Nothing here was changed — try again.",
        emptyWarning:
          "Without a grid, the store opens and closes with the cash register shift — set the hours.",
        timezone: "Branch time zone: {{tz}}.",
        midnightHint:
          "Closing before opening is valid and means past midnight (e.g. 18:00 to 02:00).",
        days: {
          0: "Sunday",
          1: "Monday",
          2: "Tuesday",
          3: "Wednesday",
          4: "Thursday",
          5: "Friday",
          6: "Saturday",
        },
        closedDay: "Closed — no windows on this day.",
        addWindow: "Add window",
        removeWindow: "Remove this window",
        opensAt: "Opens",
        closesAt: "Closes",
        save: "Save hours",
        saving: "Saving…",
        saved: "Hours saved. The store now opens and closes by this grid.",
        savedEmpty:
          "Grid removed. The store goes back to opening and closing with the cash register shift.",
        errors: {
          time: "Use HH:MM between 00:00 and 23:59.",
          duplicate: "Two windows start at the same time on this day.",
          tooMany: "The week takes at most {{max}} windows.",
        },
        exceptions: {
          title: "Date exceptions",
          hint: "A closed holiday or a day with special hours. On the marked day the exception wins and the grid does not.",
          empty: "No upcoming exceptions.",
          closedBadge: "Closed",
          dateLabel: "Date",
          noteLabel: "Note (optional)",
          notePlaceholder: "E.g.: holiday, staff party",
          kindLabel: "What happens on that day",
          kindClosed: "Closed all day",
          kindSpecial: "Opens at special hours",
          add: "Add exception",
          adding: "Adding…",
          added: "Exception saved.",
          removed: "Exception removed.",
          remove: "Remove the exception on {{date}}",
          errors: {
            date: "Pick the exception date.",
            times: "A day open at special hours needs both times.",
          },
        },
      },
      /*
       * Temporary pause. The reason hint tells the SERVER's truth: the text
       * stays with the staff and never enters the anonymous store route —
       * free-form config text on a public route would become open publishing.
       */
      pause: {
        title: "Temporary pause",
        subtitle:
          "“We are slammed, back in 40 minutes.” The pause expires on its own: the store reopens on time without anyone having to remember.",
        statusPaused: "Store paused until {{until}}.",
        reasonShown: "Reason on record: “{{reason}}”.",
        statusActive:
          "No pause in effect. The store follows the hours grid above.",
        reasonLabel: "Reason (optional)",
        reasonPlaceholder: "E.g.: kitchen at capacity",
        reasonHint:
          "The reason stays here, for your team. The customer sees the store paused and when it comes back — this text is not shown to them.",
        minutes: "Pause {{minutes}} min",
        resume: "Reopen now",
        pausedToast: "Store paused until {{until}}.",
        resumedToast: "Pause ended. The store follows the grid again.",
        failed: "Could not change the pause.",
      },

      funnel: {
        title: "Is the link selling?",
        window: "Last {{hours}} hours",
        visits: "Opened the store",
        orders: "Placed an order",
        conversion: "Conversion",
      },
      payment: {
        title: "Payment on the site",
        subtitle:
          "How the customer pays inside the link. The badge next to each method shows whether it already appears in the published store. What is paid at the door lives in Payment on delivery.",
        status: {
          active: "Live in the store",
          off: "Off",
          pending: "Awaiting release",
          unpublished: "On · store not published",
          unverified: "On · not checked yet",
          blocked: "On · no order gets through",
        },
        pending: {
          onlinePix:
            "On here, but the store does not show Pix yet: the branch's Mercado Pago account (in Payouts) or the platform's online Pix release is missing.",
          onlineCard:
            "On here, but the store does not show card yet: the branch's Mercado Pago account (in Payouts) or the platform's online card release is missing.",
          voucher:
            "On here, but the store does not show meal vouchers yet: the platform's meal voucher release is off.",
          cashOnDelivery:
            "On here; the published store still shows the previous version. Check again in a moment.",
          cardOnDelivery:
            "On here; the published store still shows the previous version. Check again in a moment.",
          pixOnDelivery:
            "On here; the published store still shows the previous version. Check again in a moment.",
        },
        pixLabel: "Pix online",
        pix: {
          disabled: "Do not accept",
          offered: "Offer",
          required: "Require above an amount",
        },
        pixHint: {
          disabled: "The customer pays only at pickup or on delivery.",
          offered:
            "The customer chooses. Anyone who prefers not to pay upfront carries on as before.",
          required:
            "Orders above the amount below are only sent once Pix is paid.",
        },
        onlineOnly:
          "With 0 here, this link accepts ONLY online payment: cash, card on delivery and meal voucher stop appearing to the customer. To keep the at-the-door methods, enter the amount above which prepayment is required.",
        prepayAbove: "Require Pix above",
        // Ver a nota longa no pt-BR: este texto se inverteu em 25/08/2026 com o
        // canario do Pix. Os dois catalogos precisam dizer a MESMA coisa, senao
        // a versao em ingles continua prometendo que ligar aqui nao faz nada.
        releaseNotice:
          "Pix and card paid on the site land in the branch's linked Mercado Pago account, not the cash drawer. Reconcile those payments from that account's statement.",
        voucher: {
          label: "Meal voucher on delivery",
          on: "Customers pick meal voucher on the site and the card reader goes with the courier. Only turn this on if it accepts Sodexo, Alelo, VR or Ticket.",
          off: "Customers paying with a meal voucher find no option and close the store without ordering. Turn it on if your card reader accepts Sodexo, Alelo, VR or Ticket.",
        },
        card: {
          label: "Card paid on the site",
          on: "Customers pay by card when they place the order, with issuer verification. The money lands in the provider account, minus their fee and on their schedule — reconcile it against the statement, not the drawer.",
          off: "Customers who only carry a card have to wait for the courier and the card reader — and they give up on the expensive order, which is the one that hurts most to lose.",
          installments: "Installments up to",
          installmentsUnit: "x",
          installmentsHint:
            "Installments delay payout: the provider deposits one instalment at a time. At 1x the customer pays in full.",
          minInstallment: "Minimum per installment",
          minInstallmentHint:
            "Below this the store does not offer the installment. Zero allows any amount; the ceiling is the largest order the link accepts — above it no installment could exist.",
          // Sem `releaseNotice` desde 01/10/2026 (X21): o estado e o selo do
          // cartao; ver pt-BR.settings.ts.
        },
        paymentFirst: {
          label: "Payment confirmed before preparation",
          enforced:
            "Safety rule active for online Pix and card: the order reaches the kitchen only after payment is confirmed. It cannot be turned off.",
        },
      },
      onDelivery: {
        title: "Payment on delivery",
        hint: "What the courier accepts at the door. Turn all three off so the store only takes orders paid on the site.",
        cash: {
          label: "Cash on delivery",
          on: "The customer says how much they will hand over and the courier brings change.",
          off: "Cash-only customers find no way to order. Turn this off only if your operation does not take change to the street.",
        },
        card: {
          label: "Card on delivery",
          on: "The card reader goes with the courier. It is the most used option for customers who do not pay upfront.",
          off: "Customers paying by card at the door find no option — and they are most of the people who will not pay upfront.",
        },
        pix: {
          label: "Pix on delivery",
          on: "The customer transfers to the store key at delivery time. It lands straight in the account, with no fee.",
          off: "Customers who preferred transferring at the door find no option.",
        },
      },
      identity: {
        title: "How the store looks",
        subtitle:
          "What the customer sees before looking at the menu. Without it, two different stores open exactly alike.",
        themeLabel: "Store theme",
        theme: {
          light: "Light",
          dark: "Dark",
          auto: "Match the customer's device",
        },
        themeHint: {
          light:
            "The store opens light for everyone, even on a phone set to dark mode.",
          dark: "The store opens dark for everyone, even on a phone set to light mode.",
          auto: "Each customer sees the store in the theme their phone already uses.",
        },
        hosting:
          "The system does not host images yet: paste the address of a picture already on the internet. It must start with https:// — the store blocks http images and the customer would see an empty space.",
        logoLabel: "Logo",
        logoHint:
          "The house mark, square. With no logo the customer sees the name initials — exactly as shown in the preview.",
        coverLabel: "Cover",
        coverHint:
          "The wide image of the store. Use 1200 × 630 pixels: that is the crop messaging apps use when they show a link.",
        urlPlaceholder: "https://…",
        insecureUrl:
          "This address starts with http://. The store only loads https:// images — as it stands, the customer sees an empty space.",
        descriptionLabel: "About the store",
        descriptionHint:
          "One or two sentences about the house, for whoever arrived from Instagram and never heard of you.",
        descriptionPlaceholder:
          "E.g.: fresh pasta every day and a wood-fired oven since 1998.",
        counter: "{{chars}} of {{max}} characters",
        phoneLabel: "Contact phone",
        // Says WHERE the customer sees it — including the error screens,
        // which without a phone tell the customer to "contact the store"
        // with no way to do it.
        phoneHint:
          "Shown in the store contact block and on the link error screens — this is the number the customer calls when the order goes wrong. Leave it empty to show no phone.",
        phonePlaceholder: "(11) 98765-4321",
        phoneTooShort:
          "A number with fewer than 8 digits does not show up in the store: the customer would not see this phone.",
        previewTitle: "Preview",
        previewHint:
          "This is what the customer sees. An address that fails to load falls back the same way here and there.",
        previewNoCover: "No cover",
        previewBrokenLogo:
          "The logo address did not load. The customer sees the initials.",
        previewBrokenCover:
          "The cover address did not load. The customer sees an empty band.",
        previewNoDescription:
          "With no description the customer reads only the name.",
        storeNameFallback: "Your store",
      },

      defense: {
        title: "Link defense",
        subtitle:
          "A public link takes orders from anyone, including whoever wants to hurt you. These are the brakes — and the button for the bad hour.",
        shieldTitle: "Defensive mode",
        shieldBody:
          "Tightens the brakes in one go, without taking the store off the air. Unpublishing the link is what the attacker wants: selling slowly beats not selling.",
        shieldWhat:
          "10 orders per hour · automatic accept off · no change on an order · no change total per hour",
        shieldApply: "Turn on defensive mode",
        shieldApplying: "Turning on…",
        shieldOn: "Defensive set applied",
        shieldOnHint:
          "The four brakes are on the conservative values. Touching any of them below already takes the store out of this set.",
        shieldRestore: "Restore the previous caps",
        shieldRestoring: "Restoring…",
        shieldRestoreHint: "Kept on this device at {{when}}.",
        shieldNoSnapshot:
          "There are no values kept on this device to go back to: the server does not remember how it was. Adjust the caps below, one by one.",
        capsTitle: "The caps, one by one",
        capsSubtitle:
          "Each cap says what happens when it closes, not just the number. Current usage shows where the server measures it — and it measures one.",
        range: "Accepts {{min}} to {{max}}.",
        outOfRange: "Out of range: accepts {{min}} to {{max}}.",
        whenFullLabel: "When it closes",
        zeroLabel: "At 0",
        notReported:
          "This server does not report the current value of this cap yet. Writing a new number works; checking what is there does not.",
        badgeOff: "Off",
        badgeStoreStopped: "No order gets through",
        badgeNoChange: "No change carried",
        quotaLine: "{{used}} of {{limit}} this hour",
        quotaReset: "resets in {{minutes}} min",
        quotaUnlimited: "No cap: the server counts no lookups at all.",
        needsAutoAccept:
          "Only comes into play with automatic accept on, which is off today.",
        groups: {
          volume: "How many orders per hour",
          money: "How much money per hour",
          order: "How much fits in one order",
          quote: "How much the map may cost",
        },
        caps: {
          hourlyCap: {
            label: "Orders per hour",
            unit: "orders",
            does: "How many orders the link takes in an hour, across the whole store.",
            closes:
              "Once full, whoever tries to order hears that the store took too many orders and comes back in a few minutes. An order you rejected takes no slot.",
            zero: "0 turns it off: no cap on how many orders per hour.",
          },
          autoAcceptHourlyCap: {
            label: "Automatic accepts per hour",
            unit: "orders",
            does: "How many orders automatic accept sends to the kitchen with nobody looking.",
            closes:
              "Once full the order is not rejected: it drops into the queue and waits for someone to accept it.",
            zero: "0 turns it off: automatic accept is left with no brake of its own.",
          },
          hourlyValueCapCents: {
            label: "Money per hour",
            unit: "currency",
            does: "How much food the link may commit in one hour.",
            closes:
              "Once full the next order is refused even though it fits the single-order cap.",
            zero: "0 turns it off: no value cap per hour.",
          },
          changeHourlyCapCents: {
            label: "Change per hour",
            unit: "currency",
            does: "How much cash goes out on the street in an hour, across every order.",
            closes:
              "Once full, whoever asks for change hears the store cannot guarantee change now and pays exact or by card.",
            zero: "0 turns it off: no change total per hour.",
          },
          maxOrderCents: {
            label: "Value of one order",
            unit: "currency",
            does: "The largest basket the link takes, counting food only — the delivery fee stays out.",
            closes:
              "A basket above this is refused before it becomes a ticket.",
            zero: "{{zero}} does NOT turn this cap off: at zero no basket gets through and the link stops selling.",
          },
          maxItems: {
            label: "Items in one order",
            unit: "items",
            does: "How many units fit in one basket.",
            closes:
              "A basket with more units is refused before it becomes a ticket.",
            zero: "This is the only one that does not turn off: the minimum accepted is 1 item.",
          },
          maxChangeCents: {
            label: "Change on one order",
            unit: "currency",
            does: "The largest change the courier carries.",
            closes:
              "Whoever asks for more change than this picks another way to pay before checking out.",
            zero: "{{zero}} does NOT turn this cap off: at zero the store carries no change at all — exact cash, card or Pix only.",
          },
          quoteHourlyCap: {
            label: "Address lookups per hour",
            unit: "lookups",
            does: "Every address typed into the link becomes a map lookup, and the map charges per lookup.",
            closes:
              "Once full, whoever types an address gets no fee and cannot finish a delivery. Pickup keeps working.",
            zero: "0 turns it off: no cap on lookups per hour.",
          },
        },
      },
    },
    alertDelivery: {
      title: "Alert delivery on this device",
      subtitle:
        "The system warns on screen. Turn this on to be reached with the device in your pocket and the app closed.",
      on: "On for this device. Critical alerts will arrive even with the app closed.",
      off: "Off for this device. Alerts still show in the operations center.",
      enable: "Turn on for this device",
      disable: "Turn off for this device",
      unsupported:
        "This browser cannot receive alerts outside the screen. On iPhone, add the app to the home screen first.",
      serverMissingKey:
        "The server has no sending key configured yet. Without it nobody is reached outside the screen.",
      permissionDenied:
        "Notifications are blocked for this site. Allow them in the browser settings and come back.",
      permissionUnanswered:
        "The browser asked and got no answer. Click “Turn on for this device” again and choose “Allow” in the prompt at the top of the screen.",
      askingPermission:
        "Asking the browser for permission. Answer “Allow” in the prompt that appeared at the top of the screen.",
      failures: {
        statusUnavailable:
          "Could not tell whether alerts are on for this device: the server did not answer. Alerts still show in the operations center.",
        serverUnreachable:
          "Could not reach the server to turn alerts on. Check the connection and try again.",
        permissionRequestFailed:
          "The browser refused the permission request. Click the button again — the request has to come from your click.",
        serviceWorkerTimeout:
          "Alerts did not become ready on this device in time. Reload the page and try again.",
        subscribeFailed:
          "The browser could not register this device with the push service. This is usually a network block or notifications turned off in the device settings.",
        subscriptionIncomplete:
          "The browser returned an incomplete registration and it was discarded. Try again.",
        serverRefused:
          "The server refused to register this device, so alerts were NOT turned on.",
        unsubscribeFailed:
          "Could not turn it off: the server did not confirm. Alerts are still on for this device.",
        unexpected:
          "Could not finish, and the reason came back unidentified. Try again; if it repeats, tell support the time it happened.",
      },
      scopeHint:
        "Recipients are this branch managers — whoever can manage alerts. Turning it on here applies to this device only.",
    },
    personalization: {
      kicker: "Personalization",
      title: "System color",
      // The TRUE reach: the color also crosses over to the public store
      // (accentColor in the link payload). The old text said "the whole
      // operation" and owners changed the store's face without knowing.
      subtitle:
        "Choose the Restaurant OS action color. It applies across the whole operation and to your online store, in light and dark themes.",
      publicScope:
        "This changes your online store too: whoever opens your public ordering link will see this color on buttons and highlights.",
      previewLight: "Light",
      previewDark: "Dark",
      previewAction: "Action",
      presets: "Suggested colors",
      custom: "Custom color",
      defaultTag: "Default",
      apply: "Apply color",
      reset: "Restore default",
      resetHint: "Back to the default coral",
      saved: "System color updated.",
      saveError: "Could not save.",
      hexHint: "Use a hex #rrggbb.",
      pickerAria: "Color picker",
      hexAria: "Hex code",
      readonly: "You don't have permission to change the system color.",
      preset: {
        coral: "Coral",
        tangerine: "Tangerine",
        amber: "Amber",
        emerald: "Emerald",
        teal: "Teal",
        ocean: "Ocean",
        indigo: "Indigo",
        violet: "Violet",
        magenta: "Magenta",
        slate: "Slate",
      },
    },
    // Lite mode (round 3, 10/04/2026): THIS device's choice, applied at once.
    powerMode: {
      kicker: "This device",
      title: "Lite mode",
      subtitle:
        "Fewer effects, smoother panel. On automatic, it turns on by itself on a Mac.",
      auto: "Automatic",
      on: "On",
      off: "Off",
      stateOn: "On for this device now.",
      stateOff: "Off for this device now.",
    },
    personalSecurityTab: "My security",
    subscriptionTab: "Plan and usage",
    applied: "Setting applied to the operation.",
    readOnly:
      "You can see these settings but not change them: the manage-settings permission is missing.",
    unknownGroup: "This section does not exist. Pick a tab on the side.",
    unsavedInTab: "Unsaved changes in this tab",
    draftRetention:
      "General settings changes stay as a draft while you navigate in this session. They only take effect when saved; signing out discards the draft.",
    saveBlocked: "Fix the highlighted fields before saving.",
    conflict_one:
      "Someone else changed {{count}} of these settings while you were editing. Saving replaces their value with yours.",
    conflict_other:
      "Someone else changed {{count}} of these settings while you were editing. Saving replaces their values with yours.",
    discard: {
      title: "Discard the changes?",
      consequence_one: "{{count}} unsaved change will be lost.",
      consequence_other: "{{count}} unsaved changes will be lost.",
      keep: "The settings in effect stay the same.",
      confirm: "Discard",
    },
    currencyConfirm: {
      title: "Change the branch currency?",
      from: "The currency changes from {{from}} to {{to}}.",
      noConversion:
        "No price is converted: every product keeps the same number, shown in the new currency.",
      everywhere:
        "Menu, online store, bills and reports start showing {{to}} right away.",
      footnote:
        "To go back, change the currency again here — the numbers will not be converted either.",
      confirm: "Change currency",
    },
    rules: {
      title: "The server will reject this combination:",
      criticalBelowLate:
        "The critical order time must be greater than or equal to the late time.",
      noShowBelowTolerance:
        "The no-show deadline must be greater than or equal to the arrival tolerance.",
      negativeStockVsBlock:
        "Allowing negative stock and blocking sales without stock are incompatible: pick one.",
      autoPrintKitchenWithoutPrint:
        "Turn on kitchen printing before kitchen auto-printing.",
      autoPrintBarWithoutPrint:
        "Turn on bar printing before bar auto-printing.",
    },
    fieldErrors: {
      empty: "Enter a number.",
      belowMin: "The minimum is {{min}}.",
      aboveMax: "The maximum is {{max}}.",
    },
    mfa: {
      title: "Two-factor authentication",
      subtitle:
        "Protect access and re-confirm sensitive administrative operations.",
      checking: "Checking account protection…",
      statusLoadError: "Could not load the MFA status.",
      retry: "Try again",
      statusOn: "Active",
      statusOff: "Inactive",
      enabledAt: "Enabled on",
      codesRemaining: "Codes remaining",
      lowCodesWarning:
        "Only a few recovery codes are left. Generate a new set and replace the previous one.",
      regenerate: "Generate new codes",
      regenerating: "Generating…",
      disable: "Disable MFA",
      step1Title: "Add the account to your authenticator",
      step1Body:
        "Use the manual key or copy the setup URI. This data stays only on this screen and expires on {{expiresAt}}.",
      manualKey: "Manual key",
      copyKey: "Copy key",
      keyCopied: "Copied",
      advancedUri: "Advanced setup via URI",
      copyUri: "Copy URI",
      uriCopied: "URI copied",
      step2Title: "Confirm the first code",
      step2Body: "Enter the current code shown by your authenticator.",
      codeLabel: "6-digit code",
      cancel: "Cancel",
      activate: "Enable MFA",
      activating: "Enabling…",
      startIntro:
        "You will need a TOTP-compatible authenticator app. Confirm your password to generate a temporary activation key.",
      previousEnrollmentExpires:
        "A previous activation expires on {{expiresAt}}. Confirm your password to generate a new key.",
      currentPassword: "Current password",
      start: "Start activation",
      preparing: "Preparing…",
      copyBlocked:
        "The browser blocked the copy. Select the value and copy it manually.",
      startError: "Could not start the activation.",
      invalidCode: "Enter the 6 digits generated by your authenticator.",
      confirmError: "Could not confirm the code.",
      regenerateError: "Could not generate new codes.",
      disableError: "Could not disable MFA.",
      reauthMessage: "MFA disabled. Sign in again to continue securely.",
      disableConfirmTitle: "Disable two-factor authentication?",
      disableConfirmDescription:
        "Your account will lose the extra protection and all recovery codes will be invalidated. An MFA confirmation will be required before the change.",
      supportSessionNotice:
        "You are in a support session. Two-factor authentication and the recovery codes of this account can only be changed by the account holder.",
      noCodesWarning:
        "No recovery codes are left. If you lose the authenticator there is no way into this account. Generate a new set now.",
      regenerateConfirmTitle: "Generate new recovery codes?",
      regenerateConfirmDescription:
        "The codes are shown only once, right after generating. Have somewhere to keep them before you continue.",
      regenerateConsequenceOld:
        "The {{count}} current codes stop working immediately, including the ones you stored.",
      regenerateConsequenceNew:
        "A new set of 10 codes replaces the previous one.",
      regenerateFootnote:
        "Once the screen is closed, the codes cannot be viewed again.",
      regenerateConfirm: "Generate and replace",
      disableConsequenceProtection:
        "The account signs in with the password alone.",
      disableConsequenceCodes: "All recovery codes stop working.",
      disableConsequenceDevices:
        "Every device signed in to this account is disconnected, including this one.",
      disableConsequenceReauth:
        "You sign in again with your password right after.",
      disableFootnote:
        "An MFA confirmation is requested before the change. Enabling it again later requires registering the account in the authenticator anew.",
      resumeTitle: "An activation key was already generated",
      resumeBody:
        "It is valid until {{expiresAt}}. If you already added the account to your authenticator, confirm the code below — no need to generate another key.",
      resumeNewKeySummary:
        "Did not add it to the authenticator? Generate a new key",
      resumeNewKeyBody:
        "The previous key stops working and a new one appears with a QR code. Confirm your password to generate it.",
      resumeNewKey: "Generate new key",
      qrLabel: "Scan the QR code with your authenticator",
      qrHint:
        "Point the authenticator app camera at the code. The manual key below is the same one, for those who prefer typing.",
      qrAlt: "QR code with the authenticator activation key",
      qrLoading: "Generating QR code…",
    },
    config: {
      warnings: {
        financial: "Sensitive financial action.",
        admin: "Sensitive administrative action.",
        recipes: "Requires complete recipe sheets.",
        privacy: "Privacy: review before enabling.",
        currency: "Changing the currency converts no price.",
      },
      fields: {
        timezone: {
          label: "Time zone",
          description:
            "Used in reservations, cash register, shifts and reports.",
          options: {
            saoPaulo: "São Paulo (BRT)",
            manaus: "Manaus (AMT)",
            rioBranco: "Rio Branco (ACT)",
          },
        },
        currency: {
          label: "Currency",
          description: "Currency used to format amounts.",
          options: {
            brl: "Real (BRL)",
            usd: "Dollar (USD)",
            eur: "Euro (EUR)",
          },
        },
        locale: {
          label: "Language/locale",
          description: "Date, number and currency formatting.",
          options: {
            ptBR: "Português (pt-BR)",
            enUS: "English (en-US)",
          },
        },
        serviceFeePercent: {
          label: "Default service fee",
          description:
            "Applied automatically to new bills. Does not change bills already open.",
        },
        allowDiscounts: {
          label: "Allow discounts",
          description:
            "Defines whether authorized users can apply discounts to bills.",
        },
        defaultDiscountLimitPercent: {
          label: "Discount limit",
          description: "Above this limit, a special permission is required.",
        },
        requireDiscountReason: {
          label: "Require reason for discounts",
          description:
            "Requires recording the reason when applying a discount.",
        },
        allowCourtesy: {
          label: "Allow courtesy",
          description:
            "Courtesies reduce or zero the charge and require auditing.",
        },
        requireCourtesyReason: {
          label: "Require reason for courtesy",
          description:
            "Blocks the record until the operator provides an auditable justification.",
        },
        allowPartialPayments: {
          label: "Allow partial payments",
          description: "Allows recording partial payments on a bill.",
        },
        allowOverpayment: {
          label: "Allow payment above the remaining amount",
          description:
            "Accepts the cash amount received, credits only the bill and calculates the change separately.",
        },
        requireOpenCashRegisterForPayments: {
          label: "Require open cash register for payments",
          description:
            "Without an open register, the operator cannot record payments.",
        },
        blockCashCloseWithPendingBills: {
          label: "Block closing with pending bills",
          description:
            "Prevents closing the register while bills are still being paid.",
        },
        requireCloseNoteOnCashDifference: {
          label: "Require note on differences",
          description:
            "If the drawer closes with a difference, a justification is required.",
        },
        allowCashRegisterReopen: {
          label: "Allow reopening the register",
          description:
            "Allows reopening a register that was already closed (administrative use).",
        },
        allowNegativeStock: {
          label: "Allow negative stock",
          description:
            "When enabled, sales can take stock below zero and raise an alert.",
        },
        blockSaleWithoutStock: {
          label: "Block sales without stock",
          description:
            "Depends on well-maintained recipe sheets. Be careful when enabling early on.",
        },
        autoMarkProductUnavailableWithoutStock: {
          label: "Mark products unavailable automatically",
          description:
            "When a critical ingredient runs out, affected products become unavailable.",
        },
        lowStockAlertEnabled: {
          label: "Alert on low stock",
          description:
            "Shows alerts when ingredients reach their minimum stock.",
        },
        stockConsumptionTiming: {
          label: "Stock deduction moment",
          description: "When the system deducts ingredients from stock.",
          options: {
            onOrderSent: "When the order is sent",
            onItemReady: "When marked ready",
            onItemDelivered: "On delivery (recommended)",
            onBillClosed: "When the bill is closed",
          },
        },
        blockBillRequestWithPendingProduction: {
          label: "Block requesting the bill with pending production",
          description:
            "Prevents requesting the bill before all items are delivered.",
        },
        allowNewOrdersAfterBillRequested: {
          label: "Allow new orders after the bill is requested",
          description:
            "After the bill is requested, new orders can create discrepancies.",
        },
        allowCancelSentOrderBeforePreparation: {
          label: "Allow cancelling sent orders before preparation",
          description:
            "A sent order can be cancelled if production has not started yet.",
        },
        requireCancelReason: {
          label: "Require reason for cancellation",
          description:
            "Requires recording the reason when cancelling an order.",
        },
        lateOrderThresholdMinutes: {
          label: "Order late after",
          description:
            "Time before an order is considered late in the kitchen/bar.",
        },
        criticalOrderThresholdMinutes: {
          label: "Order critical after",
          description: "Must be greater than or equal to the late threshold.",
        },
        allowDirectReadyFromOpen: {
          label: "Mark ready without starting preparation",
          description:
            "Allows skipping the 'in preparation' step (useful in small venues).",
        },
        showDeliveredTicketsInKds: {
          label: "Show delivered tickets in the KDS",
          description:
            "Keeps already delivered tickets visible on the kitchen screen.",
        },
        // Ready by time. The Settings route has little room left: the card
        // hints and the rest of the text live in the lazy `settingsReady`
        // part (the `BranchReadyExtras` chunk).
        readyAuthority: {
          label: "Who says the order is ready",
          description:
            "Applies to the Everything screen and the kitchen screen at this branch.",
          // The option key is the value itself (`choices` in settings.config.ts).
          options: {
            KITCHEN_SCREEN: "I have a kitchen screen",
            TIME_CONFIRM: "I don't have a kitchen screen",
          },
        },
        readyClockCounter: {
          label: "Counter too",
          description: "The counter uses the same prep time.",
        },
        readyOverdueAlert: {
          label:
            "Alert the manager in the Operations center when nobody confirms",
          description: "The alert only alerts: nothing changes in the order.",
          options: {
            AT_DEADLINE: "At the deadline",
            AFTER_5: "5 min later",
            AFTER_10: "10 min later",
            OFF: "Don't alert",
          },
        },
        allowReservationWithoutCustomer: {
          label: "Allow reservations without a customer",
          description:
            "When disabled, every reservation requires an identified customer.",
        },
        defaultReservationDurationMinutes: {
          label: "Default reservation duration",
          description: "Used when the reservation does not specify a duration.",
        },
        reservationArrivalToleranceMinutes: {
          label: "Arrival tolerance",
          description:
            "After this time without arrival, a delay alert is raised.",
        },
        reservationNoShowAfterMinutes: {
          label: "Suggest no-show after",
          description:
            "Time before suggesting to mark the reservation as a no-show.",
        },
        blockReservationConflict: {
          label: "Block reservation conflicts",
          description:
            "Prevents two reservations on the same table with overlapping times.",
        },
        allowReservationWithoutTable: {
          label: "Allow reservations without a table",
          description:
            "Allows recording a reservation without assigning a table right away.",
        },
        requireCleanBeforeNewSession: {
          label: "Require cleaning before a new session",
          description: "A dirty table cannot open a new service session.",
        },
        autoSetTableDirtyAfterSessionClose: {
          label: "Mark dirty when the session closes",
          description:
            "When service ends, the table is automatically marked dirty.",
        },
        occupiedTableAlertMinutes: {
          label: "Long-occupied table alert",
          description: "Highlights tables occupied longer than this time.",
        },
        waitingPaymentAlertMinutes: {
          label: "Bill awaiting payment alert",
          description: "Highlights bills in payment for longer than this time.",
        },
        dirtyTableAlertMinutes: {
          label: "Dirty table alert",
          description:
            "Highlights tables that have been dirty longer than this time.",
        },
        showTableTimers: {
          label: "Show table timers",
          description: "Displays how long occupied tables have been seated.",
        },
        showReservationBadgesOnMap: {
          label: "Show upcoming reservations on the map",
          description: "Discreetly flags tables with an upcoming reservation.",
        },
        showCustomerNameOnOccupiedTable: {
          label: "Show customer name on the table",
          description: "Can clutter the map and expose personal data.",
        },
        floorMapSnapToGrid: {
          label: "Snap to grid (editor)",
          description: "In the map editor, aligns objects to the grid.",
        },
        floorMapGridSize: {
          label: "Grid size",
          description: "Grid spacing in the map editor.",
        },
        printKitchenTickets: {
          label: "Print kitchen tickets",
          description: "Enables the print action on kitchen tickets.",
        },
        printBarTickets: {
          label: "Print bar tickets",
          description: "Enables the print action on bar tickets.",
        },
        printCustomerBill: {
          label: "Print the customer bill",
          description:
            "Enables pre-bill, final bill and receipts in the Billing Center.",
        },
        autoPrintKitchenOnOrderSent: {
          label: "Auto-print kitchen on send",
          description:
            "Sends the ticket to the kitchen automatically when the order is sent.",
        },
        autoPrintBarOnOrderSent: {
          label: "Auto-print bar on send",
          description:
            "Automatically opens the bar document when a new ticket is sent.",
        },
        autoPrintTicketCopies: {
          label: "Copies of each ticket",
          description: "How many times each ticket prints when it prints on its own.",
        },
        autoPrintCourierCopies: {
          label: "Courier copies",
          description:
            "How many courier slips the automatic print adds to a delivery. 0 = none.",
        },
        enableOperationalAlerts: {
          label: "Enable operational alerts",
          description:
            "Shows alerts for delays, idle tables, waiting bills, etc.",
        },
        enableSoundAlerts: {
          label: "Enable alert sounds",
          description:
            "Plays a sound when a new alert comes in. Enable with care on the floor.",
        },
        enableBrowserNotifications: {
          label: "Enable browser notifications",
          description:
            "Shows a system notification when a new alert comes in (the browser will ask for permission).",
        },
        requireStrongPassword: {
          label: "Require strong passwords",
          description:
            "When creating a user or resetting a password, requires min. 8 characters with uppercase, lowercase and a number.",
        },
        sessionTimeoutMinutes: {
          label: "Session timeout",
          description:
            "Automatically signs out after this idle time. 0 = never expires.",
        },
      },
    },
    // Ate 10/10/2026 este bloco morava em `admin`, e o painel pedia
    // `settings.settlement.*`: a tela inteira mostrava as chaves cruas. O
    // teste global de chaves (i18n-static-keys.contract) achou e prende.
    /*
     * D+1 reconciliation: the Mercado Pago released-money report against the
     * ledger, on the Payouts tab. Mirror of pt-BR, key for key.
     */
    settlement: {
      kicker: "Reconciliation",
      title: "Mercado Pago releases",
      subtitle:
        "Upload the released-money report you download from Mercado Pago. MaWall matches each line against this branch's charges and refunds and shows, day by day, what closed and what did not. Only the operation id, dates, amounts, fees and the match result are kept — no payer data is read.",
      loading: "Loading reconciliation…",
      loadFailed:
        "Could not load the reconciliation. Nothing here was changed — try again.",
      upload: {
        label: "Released-money report (.csv)",
        hint: "In Mercado Pago: Reports › Releases › export as CSV, semicolon-separated. The file is read in your browser and sent whole; the same file sent twice is not recorded again.",
        fileChosen: "Chosen file",
        fileSummary: "{{name}} ({{size}} KB)",
        sha256: "SHA-256 computed in the browser",
        reasonLabel: "Reason for the import",
        reasonPlaceholder: "E.g. September closing",
        reasonTooShort:
          "Write a reason with at least {{min}} characters — it is what remains for whoever checks later.",
        submit: "Import and reconcile",
        working: "Reconciling…",
        done: "Report reconciled: {{rows}} lines read, {{matched}} matched against the ledger.",
        duplicate:
          "This file had already been imported on {{importedAt}}. Nothing was recorded again.",
        rematched_one:
          "This file had already been imported on {{importedAt}}. Matching was redone against the current ledger and {{count}} line changed.",
        rematched_other:
          "This file had already been imported on {{importedAt}}. Matching was redone against the current ledger and {{count}} lines changed.",
        rematchSkipped:
          "This file had already been imported on {{importedAt}}, but it no longer passes today's reading; the previous import was left as it was.",
        ignoredColumns:
          "Columns ignored because they are not in the known list: {{columns}}. Their values were not read.",
        mfaRequired:
          "Importing a report requires a second factor. Enable it under Settings › Account security and come back.",
      },
      days: {
        title: "How each day closed",
        desc: "Released and refunded are the report's net amounts; the last four columns count differences between the report and the ledger.",
        from: "From",
        to: "To",
        empty:
          "No report imported yet. Upload the first one above to see the daily closing.",
        emptyRange:
          "No releases or charges in this range. Widen the dates or import the report for the period.",
        columns: {
          day: "Day",
          credits: "Released",
          debits: "Refunded",
          fees: "Fee",
          chargebacksAndWithdrawals: "Chargeback and withdrawal",
          matched: "Matched",
          unmatchedNoCharge: "Released without charge",
          chargesWithoutRelease: "Charge without release",
          amountMismatch: "Amount mismatch",
          refundMismatch: "Refund mismatch",
        },
        balanceOk:
          "The report balance closes: opens at {{opening}} and ends at {{closing}}.",
        balanceBroken:
          "The report balance does NOT close: opening + credits − debits differs from the closing. Check that the file came through whole.",
      },
      status: {
        MATCHED: "Matched",
        UNMATCHED_NO_CHARGE: "Released without charge",
        AMOUNT_MISMATCH: "Amount mismatch",
        REFUND_MATCHED: "Refund matched",
        REFUND_MISMATCH: "Refund mismatch",
        REFUND_WITHOUT_INTENT: "Refund without intent",
        RESERVE: "Refund reserve",
        BALANCE_ROW: "Balance line",
        IGNORED: "Ignored",
      },
      errors: {
        csvInvalid:
          "The file is not a semicolon-separated CSV, or it is empty.",
        csvInvalidLine:
          "Line {{line}} of the file could not be read: it has a different number of columns than the header, or it is missing a readable date or a description. Export the report again, without opening and saving it in Excel. Nothing was recorded.",
        importInProgress:
          "This same file is being imported right now by another upload. Wait a few seconds and reload the reconciliation.",
        headerUnknown:
          "The header does not have the released-money report columns (DATE, SOURCE_ID, DESCRIPTION, GROSS_AMOUNT…). Export the right report.",
        tooLarge:
          "The file exceeds 5 MB or 50,000 lines. Export a shorter period.",
        hashMismatch:
          "The file the server received is not what the browser read. Choose the file again and resend.",
        branchRequired:
          "Enter the branch that receives the payments to reconcile the report.",
        unreadable: "Could not read the chosen file.",
        generic: "Could not reconcile the report. Nothing was recorded.",
      },
      updatedAt_one: "Updated at {{at}} · {{count}} report imported",
      updatedAt_other: "Updated at {{at}} · {{count}} reports imported",
    },
  },
  /*
   * `admin` mora na parte de Configuracoes desde 03/09/2026: o unico lugar
   * que o renderiza e `AdminCenter`, importado estaticamente por
   * `SettingsCenter` - a mesma fronteira lazy. Saiu do nucleo (~3,5 KiB
   * gzip) quando o chunk base passou dos 70 KiB gzip do gate de bundle.
   */
  admin: {
    restrictedBody: "You do not have permission to access administration.",
    kicker: "Security",
    title: "Users and roles",
    subtitle: "Control who accesses the system and what each person can do.",
    tabs: {
      users: "Users",
      roles: "Roles and permissions",
      flags: "Features",
    },
    flags: {
      title: "Account features",
      subtitle:
        "Turn features on and off for the whole company. The change applies immediately, for every user.",
      on: "On",
      off: "Off",
      confirm: "Turn it on?",
      confirmYes: "Turn on",
      turnedOn: "{{feature}} turned on.",
      turnedOff: "{{feature}} turned off.",
      needsTenantManage:
        "Only who manages the company can turn features on and off.",
      loadFailed: "Could not read this account's features",
      saveFailed: "The flag could not be saved.",
      loadFailedHint:
        "Without that read there is no way to show what is on — and showing everything as off would be made up. Try again.",
      items: {
        AI_LLM_ENABLED: {
          title: "AI with a language model",
          what: "ALI starts reading the operation with the language model (Claude, by Anthropic), which receives minimized operational facts — no phone, email, ID document or address. Off, it keeps working deterministically — fixed rules, no wording of its own.",
          warn: "Spends the paid provider key on every read. The server daily cap still applies and cuts spending before it overruns.",
        },
        AI_CONVERSATIONS_V2_ENABLED: {
          title: "ALI conversations",
          what: "Enables conversation history with the AI instead of loose, independent questions.",
          warn: "Requires the language model AI to be on.",
        },
        AI_CONTEXTUAL_DRAWER_ENABLED: {
          title: "AI panel in context",
          what: "Opens ALI beside the screen you are on, with that screen's context, instead of taking you to another page.",
        },
        INTEGRATION_HUB_V2_ENABLED: {
          title: "New integrations center",
          what: "Replaces the integrations screen with the cursor-paginated version and the webhook portal.",
        },
        HELP_CENTER_ENABLED: {
          title: "Help Center",
          what: "Shows the help button in the header and the search by screen, surface and action.",
        },
        SINAPSE_ARRIVAL_ASSIST_ENABLED: {
          title: "ALI departure suggestions",
          what: "Lets each branch turn on departure suggestions in the Routes center. The branch still has to turn on assisted mode.",
        },
      },
    },
    common: {
      new: "New",
      cancel: "Cancel",
    },
    modules: {
      system: "System",
      dashboard: "Dashboard",
      table: "Floor and tables",
      floorMap: "Floor map",
      tableSession: "Table sessions",
      order: "Orders",
      kitchen: "Kitchen",
      bar: "Bar",
      bill: "Bill",
      cashRegister: "Cash register",
      shift: "Shifts",
      category: "Menu",
      product: "Menu",
      modifier: "Menu",
      inventory: "Inventory",
      ingredient: "Inventory",
      stock: "Inventory",
      stockMovement: "Inventory",
      recipe: "Recipes",
      supplier: "Suppliers",
      purchaseOrder: "Purchasing",
      customer: "Customers",
      reservation: "Reservations",
      waitlist: "Waitlist",
      report: "Reports",
      settings: "Settings",
      branch: "Branch",
      tenant: "Company",
      user: "Users",
      role: "Roles",
      permission: "Permissions",
      ai: "Intelligence",
      audit: "Audit",
    },
    status: {
      active: "Active",
      blocked: "Blocked",
      inactive: "Inactive",
    },
    users: {
      count_one: "{{count}} user",
      count_other: "{{count}} users",
      countUnknown: "Users",
      loadError: "Could not load the users",
      detailLoadError: "Could not load this user",
      unexpectedEmpty:
        "The read went through but returned no user — and every account has at least its owner. Try again; if it keeps happening, contact support.",
      noRoles: "This user has no role.",
      rolesNeedRoleView:
        "Editing roles requires the permission to view roles (role.view). Below are the roles this person has today.",
      rolesLoadError:
        "Could not load the role list. Below are the roles this person has today.",
      createNeedsRoles:
        "Creating a user requires the role list, and it is not available right now. Reload the roles before creating.",
      createNeedsRoleView:
        "Creating a user requires at least one role, and picking a role requires the permission to view roles (role.view). Ask an administrator for it.",
      selfRoleLocked:
        "Changing your own role requires another authorized administrator.",
      selfNotice:
        "This is your own user: you cannot change your own role or block yourself. Ask another administrator for those changes.",
      rolesFloor:
        "A user needs at least one role. To remove access without deleting the account, use Deactivate or Block — the roles stay saved and come back when you reactivate.",
      blockSelf:
        "Blocking yourself removes your access immediately and only another administrator can undo it.",
      revokeSessionsSelf: "End my sessions",
      revokeSessionsSelfConfirmTitle: "This ends this session too",
      revokeSessionsSelfConfirmBody:
        "The system deletes all of your sessions, including the one open here. You are signed out now and sign back in with the same password.",
      revokeSessionsSelfConfirmYes: "End and sign out",
      selectTitle: "Select a user",
      selectBody: "Pick a user to see details and roles.",
      created: "User created.",
      lastLogin: "Last sign-in: {{date}}",
      password: "Password",
      block: "Block",
      blockHint:
        "Suspends access for security. Different from deactivating: it is recorded as a block in the audit trail. To restore, use Activate.",
      revokeSessions: "End sessions",
      streetViewOn: "Enable street view",
      streetViewOff: "Disable street view",
      deactivate: "Deactivate",
      activate: "Activate",
      newPasswordPlaceholder: "New password (min. 8 characters)",
      passwordSaved: "Password reset.",
      savePassword: "Save password",
      rolesKicker: "Roles",
      rolesSaved: "Roles updated.",
      saveRoles: "Save roles",
      effectivePermissions: "Effective permissions ({{count}})",
    },
    userForm: {
      title: "New user",
      subtitle: "Create the access and set the initial roles",
      creating: "Creating…",
      create: "Create user",
      selectRole: "Select at least one role.",
      name: "Name*",
      email: "Email*",
      initialPassword: "Initial password* (min. 8)",
      roles: "Roles",
    },
    roles: {
      count_one: "{{count}} role",
      count_other: "{{count}} roles",
      countUnknown: "Roles",
      loadError: "Could not load the roles",
      detailLoadError: "Could not load this role",
      permissionsLoadError: "Could not load the permissions",
      unexpectedEmpty:
        "The read went through but returned no role — and every account is created with the template roles. Try again; if it keeps happening, contact support.",
      selfRoleConfirmTitle: "You are editing the role you wear yourself",
      selfRoleConfirmBody:
        "Saving ends your session and applies these permissions to you as well. If you remove administration here, you may not be able to give it back on your own.",
      selfRoleConfirmYes: "Save anyway",
      usersCount_one: "{{count}} user",
      usersCount_other: "{{count}} users",
      permissionsCount_one: "{{count}} permission",
      permissionsCount_other: "{{count}} permissions",
      noDescription: "No description",
      selectTitle: "Select a role",
      selectBody: "View and edit the role's permissions.",
      created: "Role created.",
      protected: "Protected",
      markPermissions: "Check the permissions for this role.",
      saving: "Saving…",
      savePermissions: "Save permissions",
      savePermissionsDone: "Permissions updated.",
      protectedNote:
        "This role is maintained by the system and cannot be edited here. The checkboxes below show what it actually holds today; if any key is missing, the system update restores the role — nothing for you to do.",
      sensitiveTitle: "Sensitive financial or administrative action",
      cashSegregationTitle: "This role both counts and rewrites the drawer",
      cashSegregationBody:
        "Whoever closes the drawer can also adjust its expected balance — an adjustment moves no money, it only rewrites what the system expects to find, so a closing difference can be silenced without a trace. Unchecking “Adjust expected cash balance” keeps opening, closing, counting and cash withdrawals. Roles in new accounts already ship this way.",
    },
    roleForm: {
      title: "New role",
      subtitle: "Create the role and configure its permissions in the matrix",
      creating: "Creating…",
      create: "Create role",
      name: "Role name*",
      description: "Description",
      afterCreate: "After creating it, check the permissions in the matrix.",
    },
    errors: {
      unexpected: "Unexpected error.",
    },
  },
} as const;

export default enUSSettings;
