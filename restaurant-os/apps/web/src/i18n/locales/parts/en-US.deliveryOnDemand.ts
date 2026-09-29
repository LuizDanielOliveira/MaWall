/*
 * Parte "deliveryOnDemand" do catalogo en-US: o texto dos paineis da
 * Central que so existem sob demanda (ensaio, recusa de despacho e cadastro
 * do entregador). Mesmas chaves da pt-BR; o cabecalho de la
 * conta o porque.
 */
const enUSDeliveryOnDemand = {
  delivery: {
    // Exclusive registration copy arrives with CourierOperationsModal.
    couriers: {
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
      pay: {
        percentEmpty: "Enter the percentage of the delivery fee.",
        percentFormat: "Use digits only for the percentage (e.g. 12.5).",
        percentRange: "The percentage must be between 0 and 100.",
        zonesHint:
          "One amount per band, in the same order as the branch delivery bands.",
      },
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
    },
    simulation: {
      badge: "Dry run",
      title: "From here to where?",
      closeAria: "Close the dry run",
      from: "From the store",
      to: "To",
      measuredByStreet: "Measured along streets",
      measuredStraight: "Measured as the crow flies",
      notMeasured: "Not measured",
      eta: "Travel time",
      minutes: "{{count}} min",
      fee: "Customer fee",
      radius: "{{max}} km radius",
      noEta:
        "No honest time to promise: the route was not measured along streets.",
      noTrace: "Without the street trace, the map shows only the destination.",
      noFee: "No measurement, no fee to quote.",
      again: "Try again",
      createsNothing:
        "This is only a dry run: nothing was created, nothing was charged, nobody was dispatched.",
    },
    dispatchPresence: {
      someone: "The courier",
      question: "Is {{name}} back at the store?",
      note: "Confirming only records that the person is here at the store; no money is collected. Settling the previous run stays in Collect.",
      confirm: "Confirm presence and dispatch",
      notNow: "Not now",
      runActive_one:
        "{{name}} is still out with {{count}} open stop. Finish or cancel that stop before dispatching again.",
      runActive_other:
        "{{name}} is still out with {{count}} open stops. Finish or cancel those stops before dispatching again.",
      gotIt: "Got it",
    },
  },
} as const;

export default enUSDeliveryOnDemand;
export type EnUSDeliveryOnDemandResource = typeof enUSDeliveryOnDemand;
