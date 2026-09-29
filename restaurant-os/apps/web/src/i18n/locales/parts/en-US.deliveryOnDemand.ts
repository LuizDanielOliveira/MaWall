/*
 * Parte "deliveryOnDemand" do catalogo en-US: o texto dos dois paineis da
 * Central que so existem sob demanda (o ensaio de rota e a recusa do
 * despacho pela corrida anterior). Mesmas chaves da pt-BR; o cabecalho de la
 * conta o porque.
 */
const enUSDeliveryOnDemand = {
  delivery: {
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
