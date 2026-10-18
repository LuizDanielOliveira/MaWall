const panel = (
  title: string,
  question: string,
  where: string,
  what: string,
  impact: string,
) => ({ title, question, where, what, impact });
const home = (title: string, description: string) => ({ title, description });
const inicio = (question: string) => ({ inicio: { label: "Home", question } });

export default {
  common: {
    atBranch: "At the branch now",
    reviewTitle: "Choose what to adjust",
    fieldCount_one: "{{count}} setting",
    fieldCount_other: "{{count}} settings",
    on: "On",
    off: "Off",
    empty: "Not provided",
    how: "Edit this task and review the summary. Save applies only this task; Discard restores its previous values.",
    currentValue: "In the branch now: {{value}}",
    saveTask: "Save settings",
    scopeSave:
      "Settings apply to this branch. Drafts in other tasks remain available and are not included in this save.",
    conflict:
      "Someone changed these settings after you started editing. Your draft was kept. Review the new values before overwriting them, or discard your edits.",
    deviceValue: "Printers and device",
    deviceSave: "Pairing and routes are saved through their own controls.",
    previewDraft: "Draft · not applied yet",
    previewSaved: "Settings read from the branch",
    unread: "Wait for settings to load before reviewing the values.",
    scenario: {
      exampleBill: "Example bill",
      items: "Order items",
      service: "Service · {{percent}}%",
      total: "Example total",
      disclaimer:
        "Illustration of this branch's settings, not a real operation.",
      financial: "How the bill is organized",
      cash: "From opening to closing the register",
      stock: "Availability and replenishment",
      orders: "The order journey",
      production: "The pace of production",
      reservations: "The reservation window",
      tables: "The next table session",
      map: "An example of your floor",
      print: "Each printout at the right destination",
      security: "Operational protection and alerts",
      steps: {
        financial: ["Order", "Service", "Payment"],
        cash: ["Opening", "Activity", "Closing"],
        stock: ["Received", "Consumed", "Replenished"],
        orders: ["Sent", "Preparing", "Delivered"],
        production: ["Received", "Preparing", "Ready"],
        reservations: ["Booked", "Arrival", "Closed"],
        print: ["Order", "Queue", "Paper"],
        security: ["Identify", "Authorize", "Notify"],
      },
    },
  },
  financial: {
    preview: { title: "Settings effect" },
    summary: "Bill rules",
    home: home(
      "How can a bill be adjusted?",
      "Review service charges, discounts, complimentary items and payments. Each task groups decisions that need to work together.",
    ),
    areas: inicio("How can a bill be adjusted?"),
    panels: {
      service: panel(
        "Service charge",
        "What service percentage should be used?",
        "Applies to this branch's bills through the billing flow.",
        "Sets the default service charge from 0% to 100%. Zero leaves the charge without an amount.",
        "The percentage changes the service charge. Check your policy before applying it; product prices are not changed.",
      ),
      discounts: panel(
        "Discounts",
        "When may staff give a discount?",
        "Applies to bill discount actions at this branch.",
        "Allow or block discounts, set the default percentage limit, and choose whether a reason is required.",
        "Allowing discounts does not grant user permission. The limit and reason requirement remain subject to server validation.",
      ),
      courtesy: panel(
        "Complimentary items",
        "Are complimentary items allowed?",
        "Applies to complimentary bill actions at this branch.",
        "Control whether staff can grant complimentary items and whether they must provide a reason.",
        "Complimentary items reduce the amount receivable. Financial permissions remain required even when this option is on.",
      ),
      payments: panel(
        "Payments",
        "How can a bill be paid?",
        "Applies when recording payments for this branch's bills.",
        "Choose whether partial payments and payments exceeding the outstanding balance are accepted.",
        "These settings control accepted amounts. They do not create payment methods or replace register and permission checks.",
      ),
    },
  },
  cash: {
    preview: { title: "Settings effect" },
    summary: "Register routine",
    home: home(
      "When can a register receive payments and close?",
      "Keep opening, reconciliation and reopening rules clear for the team.",
    ),
    areas: inicio("When can a register receive payments and close?"),
    panels: {
      opening: panel(
        "Open register",
        "Must a register be open before payment?",
        "Applies when recording payments at this branch.",
        "Require an open register before staff can record payments.",
        "When required, payments are blocked until a register is open. Turning this off does not open a register automatically.",
      ),
      closing: panel(
        "Closing checks",
        "What must be resolved before closing?",
        "Applies when closing this branch's register.",
        "Choose whether pending bills block closing and whether cash differences require a note.",
        "Blocking pending bills prevents closing while bills remain open. A required note records a reason; it does not correct or remove a difference.",
      ),
      reopening: panel(
        "Reopening",
        "Can a closed register be reopened?",
        "Applies to register reopening actions at this branch.",
        "Allow or block reopening a register that has already been closed.",
        "Reopening is an administrative action and still requires its permission. Review the reconciliation impact before allowing it.",
      ),
    },
  },
  stock: {
    preview: { title: "Settings effect" },
    summary: "Stock and sales",
    home: home(
      "How does stock protect sales?",
      "Availability, alerts and consumption timing are separate tasks. Conflicting rules are checked together.",
    ),
    areas: inicio("How does stock protect sales?"),
    panels: {
      availability: panel(
        "Sales availability",
        "What happens when stock runs out?",
        "Applies to stock checks and product availability at this branch.",
        "Choose whether to allow negative stock, block sales without stock and automatically mark products unavailable.",
        "Allowing negative stock and blocking sales without stock are conflicting rules. Stock control depends on configured supplies and recipes.",
      ),
      alerts: panel(
        "Low stock warning",
        "Should the team see low stock?",
        "Applies to this branch's stock alerts.",
        "Enable warnings when an item reaches its configured low stock threshold.",
        "The warning flags an expected shortage; it does not replenish stock or block a sale by itself.",
      ),
      consumption: panel(
        "Consumption timing",
        "When are ingredients deducted?",
        "Applies to stock movements linked to this branch's order items.",
        "Choose the stage: order sent, item ready, item delivered or bill closed.",
        "The selected stage determines when stock moves. Changing it is not a manual balance adjustment; review recipes and operating routines.",
      ),
    },
  },
  orders: {
    preview: { title: "Settings effect" },
    summary: "Order flow",
    home: home(
      "What may happen to an order?",
      "Set the relationship between production, requesting the bill and cancellation.",
    ),
    areas: inicio("What may happen to an order?"),
    panels: {
      bill: panel(
        "Bill requests",
        "Can a bill be requested with production pending?",
        "Applies to bill requests and new orders at this branch.",
        "Choose whether pending production blocks a bill request and whether more orders can be sent after requesting the bill.",
        "These rules organize service while the bill is requested. They do not complete items or close the bill automatically.",
      ),
      cancellation: panel(
        "Item cancellation",
        "When can items be cancelled, and why?",
        "Applies to order cancellation at this branch.",
        "Allow cancellation of sent orders before preparation begins and choose whether a reason is required.",
        "The order stage and operator permission are still checked. Cancellation after preparation may have different rules.",
      ),
    },
  },
  production: {
    preview: { title: "Settings effect" },
    summary: "Production pace",
    home: home(
      "When does an order need attention?",
      "Review KDS thresholds and the stages used by the kitchen and bar.",
    ),
    areas: inicio("When does an order need attention?"),
    panels: {
      deadlines: panel(
        "Late and critical thresholds",
        "After how many minutes should an order stand out?",
        "Applies to production time indicators at this branch.",
        "Set when an order becomes late and when it receives critical emphasis.",
        "The critical threshold must be at least the late threshold. These indicators draw attention without changing order status.",
      ),
      flow: panel(
        "KDS stages",
        "How should production be tracked?",
        "Applies to this branch's production board.",
        "Allow moving directly from open to ready, and choose whether delivered tickets remain visible.",
        "Moving directly to ready skips a recording stage. Showing delivered items adds visible history without returning items to production.",
      ),
    },
  },
  reservations: {
    preview: { title: "Settings effect" },
    summary: "Reservations",
    home: home(
      "How should reservations be organized?",
      "Identification, timing and conflicts define what the reception team needs to check.",
    ),
    areas: inicio("How should reservations be organized?"),
    panels: {
      identification: panel(
        "Customer and table",
        "What is required to book?",
        "Applies when creating reservations at this branch.",
        "Choose whether a reservation may be created without a linked customer or an assigned table.",
        "Allowing empty fields makes initial recording easier, but staff still need to identify the guest and arrange seating.",
      ),
      timing: panel(
        "Duration and arrival",
        "How long should a reservation last and wait?",
        "Applies to this branch's reservation times and arrival indicators.",
        "Set the default duration, arrival tolerance and threshold used to consider a guest absent.",
        "The absence threshold cannot be shorter than arrival tolerance. These times guide the schedule and reservation states.",
      ),
      conflicts: panel(
        "Time conflicts",
        "Can table reservations overlap?",
        "Applies to conflict checks when creating or changing this branch's reservations.",
        "Block reservations that compete for the same table during the same period.",
        "Turning blocking off allows conflicts to be recorded; staff must resolve table availability before service.",
      ),
    },
  },
  tables: {
    preview: { title: "Settings effect" },
    summary: "Table turnover",
    home: home(
      "When is a table ready for service?",
      "Organize cleaning between sessions and dining room time warnings.",
    ),
    areas: inicio("When is a table ready for service?"),
    panels: {
      turnover: panel(
        "Cleaning between sessions",
        "Must a table be clean before opening?",
        "Applies when closing and starting table sessions at this branch.",
        "Choose whether tables become dirty at the end of a session and whether they must be clean before the next one.",
        "Marking a table dirty does not confirm cleaning. If cleaning is required, staff must mark the table clean before opening another session.",
      ),
      timers: panel(
        "Time warnings",
        "When should a waiting table stand out?",
        "Applies to occupied, awaiting payment and dirty table indicators at this branch.",
        "Set a time threshold in minutes for each table situation.",
        "Thresholds control time highlights. They do not charge customers, close bills or mark cleaning automatically.",
      ),
    },
  },
  map: {
    preview: { title: "Settings effect" },
    summary: "Dining room map",
    home: home(
      "What does the team see on the map?",
      "Choose table information and the grid used to arrange the dining room.",
    ),
    areas: inicio("What does the team see on the map?"),
    panels: {
      visibility: panel(
        "Table information",
        "Which details appear on the map?",
        "Applies to this branch's dining room map.",
        "Show or hide table timers, reservation badges and customer names on occupied tables.",
        "Customer names are personal information visible to people with map access. Hiding information does not delete its record.",
      ),
      grid: panel(
        "Floor plan layout",
        "How should tables align when moved?",
        "Applies to this branch's floor plan editor.",
        "Enable snapping to the grid and adjust the distance between grid points in pixels.",
        "The grid helps position tables. Changing its size does not change table capacity or automatically rearrange the whole plan.",
      ),
    },
  },
  print: {
    preview: { title: "Settings effect" },
    summary: "Printing",
    home: home(
      "What should be printed at each stage?",
      "Set branch rules. Under Devices, review printers and destinations for this equipment.",
    ),
    areas: {
      ...inicio("What should be printed at each stage?"),
      devices: {
        label: "Devices",
        question: "Which printer receives each document?",
      },
    },
    panels: {
      kitchen: panel(
        "Kitchen tickets",
        "Print when sending the order?",
        "Applies to kitchen tickets and print triggers at this branch.",
        "Enable kitchen tickets and choose whether sending an order prints them automatically.",
        "Automatic printing requires enabled tickets and an available printer route. Turning it off does not disable the production board.",
      ),
      bar: panel(
        "Bar tickets",
        "Print when sending drinks?",
        "Applies to bar tickets and print triggers at this branch.",
        "Enable bar tickets and choose whether sending an order prints them automatically.",
        "Automatic printing requires enabled tickets and an available printer route. Turning it off does not cancel items sent to the bar.",
      ),
      bill: panel(
        "Customer bill",
        "Make bill printing available?",
        "Applies to consumption bill printing at this branch.",
        "Enable printing the bill for the customer to review.",
        "The consumption bill does not replace a tax document. NFC-e and DANFE are configured under Tax documents.",
      ),
      devices: {
        ...panel(
          "Printers and destinations",
          "Which printer receives each document?",
          "Applies to the device and routes shown in the printer panel.",
          "Pair the device and choose kitchen, bar, bill and other available document destinations.",
          "Branch rules and device connectivity are independent. A configured route does not prove that paper, network and physical printers are working.",
        ),
        how: "Use the panel's pairing, destination and test controls. Results appear next to the operation.",
      },
    },
  },
  security: {
    preview: { title: "Settings effect" },
    summary: "Alerts and access",
    home: home(
      "How should staff be notified and access protected?",
      "Review operational alerts, password policy and session duration.",
    ),
    areas: inicio("How should staff be notified and access protected?"),
    panels: {
      alerts: panel(
        "Operational alerts",
        "Which alerts help the team?",
        "Applies to this branch's operational alerts; sound and notifications also depend on the device.",
        "Control operational alerts, sound and browser notifications.",
        "Enabling notifications does not grant browser permission. Sound may depend on permissions and device interaction. These options do not replace alert delivery settings.",
      ),
      access: panel(
        "Password and session",
        "Which access policy should be used?",
        "Applies to the access policy configured for this branch.",
        "Set the strong password requirement and session timeout in minutes.",
        "This screen does not change your password or configure MFA. Use Personal security for your own account. Session validation remains on the server.",
      ),
    },
  },
};
