/*
 * Parte "customers" do catalogo en-US.
 *
 * Vive fora do nucleo porque so aparece atras de uma unica fronteira lazy,
 * a rota de Clientes (`/app/customers`): nenhum `t("customers.")` existe
 * fora de `components/customers/`. Quem carrega a rota carrega a parte
 * junto (`withLocalePart("customers")`), entao ninguem renderiza chave crua.
 *
 * Saiu do nucleo em 03/09/2026 junto com `cash` e `admin`, quando o chunk
 * base passou dos 70 KiB gzip do gate de bundle (ver
 * `pt-BR.cash.ts`).
 */
const enUSCustomers = {
  customers: {
    kicker: "People",
    title: "Customers",
    subtitle:
      "Who the customer is, when they came and what they prefer — all in one place.",
    brandScope: "Who has ordered at {{name}} through the link or at the counter.",
    newCustomer: "New customer",
    noAccessTitle: "No access to customers",
    noAccessText: "You don't have permission to view the customer base.",
    metricRegistered: "Registered",
    metricRecentVisit: "Recent visit (30d)",
    metricAvgTicket: "Average ticket",
    searchPlaceholder: "Search by name, phone or email",
    loading: "Loading customers…",
    emptyTitle: "No customers found",
    emptySearchHint: "Try another search term.",
    emptyCreateHint:
      "Create customers to track history, reservations and preferences.",
    noContact: "No contact",
    noVisit: "No visits",
    selectTitle: "Select a customer",
    selectHint: "Pick a customer from the list to see their history.",
    errors: {
      duplicate: "Possible duplicate customer.",
      save: "Error saving customer.",
    },
    detail: {
      edit: "Edit",
      visits: "Visits",
      totalSpent: "Total spent",
      lastVisit: "Last visit",
      never: "Never",
      reservations: "Reservations",
      favoriteTable: "Favorite table",
    },
    // Data subject rights (LGPD art. 18) — 2026-08-29.
    privacy: {
      export: "Export data",
      exporting: "Preparing...",
      erase: "Erase customer",
      eraseTitle: "Erase this customer's data",
      eraseSubtitle:
        "This action is final and fulfils a request from {{name}} about their own data.",
      eraseConfirm: "Erase permanently",
      consequenceProfile:
        "The profile (name, phone, e-mail and birth date) is deleted from the database.",
      consequenceNotes: "Staff notes about this person are deleted.",
      consequenceReservations:
        "Name and phone stored on reservations and the waitlist are replaced.",
      consequenceFiscal:
        "Closed bills and paid orders remain for tax obligations, with no link to the person.",
      confirmLabel: "Confirmation",
      confirmHint: "Type exactly: {{name}}",
      reasonLabel: "Reason for the request",
      reasonHint: "Recorded in the audit trail. At least 10 characters.",
      doneTitle: "Data erased",
      doneSubtitle: "Keep this summary to answer the data subject.",
      doneClose: "Got it",
      deletedRow: "{{resource}}: {{count}} record(s) deleted.",
      redactedRow: "{{resource}}: {{count}} record(s) with the data removed.",
      remaindersTitle: "What remains, and why",
      remainderCount: "{{resource}} — {{count}} record(s)",
      remainderClearsAt: "Clears automatically by {{date}}.",
      elsewhereTitle: "Outside this branch",
      elsewhereCustomers:
        "Profiles for the same person at other branches: {{count}}.",
      elsewhereRecords:
        "Other records linked to this phone outside this branch: {{count}}.",
      exportWarningTitle: "File with personal data, no password",
      exportWarning:
        "The downloaded file is plain text and holds everything the system keeps about this person. Deliver it to the data subject through a channel you trust and delete the copy from this computer afterwards.",
      exportExpiresAt: "Valid until {{date}} — generate a new one after that.",
    },
    notes: {
      kicker: "Notes and preferences",
      placeholder: "E.g.: prefers a window table, shrimp allergy…",
      markImportant: "Mark as important",
      empty: "No notes yet.",
      saveError: "Could not save the note. Try again.",
    },
    visits: {
      kicker: "Recent visits",
      empty: "No visits recorded.",
      table: "Table {{code}}",
      session: "Session",
      peopleUnit: "person(s)",
      orders_one: "{{count}} order",
      orders_other: "{{count}} orders",
    },
    dialog: {
      editTitle: "Edit customer",
      subtitle: "Customer identification, contact and preferences",
      cancel: "Cancel",
      createAnyway: "Create anyway",
      save: "Save",
      create: "Create customer",
      name: "Name*",
      namePlaceholder: "Customer name",
      phone: "Phone",
      email: "Email",
      birthDate: "Date of birth",
      initialNote: "Initial note",
      initialNotePlaceholder: "Preference, note… (optional)",
      duplicateHint: "Click save again to create it anyway.",
    },
  },
} as const;

export default enUSCustomers;
export type EnUSCustomersResource = typeof enUSCustomers;
