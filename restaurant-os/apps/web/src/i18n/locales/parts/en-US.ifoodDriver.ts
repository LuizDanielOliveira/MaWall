/*
 * Parte "ifoodDriver" do catalogo en-US: o texto do painel "Entregador iFood".
 *
 * So `IfoodDriverModal` le estes ramos, e o modal ja e um chunk proprio atras
 * de um toque na linha do pedido. Ate 27/09/2026 o texto dele viajava na parte
 * `delivery`, isto e, junto com a rota `/app/delivery` inteira — ~2,5 KiB
 * comprimidos que toda abertura da Central pagava para um painel que a maioria
 * das filiais (sem logistica do iFood) nunca abre, e que empurravam a rota
 * 0,86 KiB alem do orcamento de script por rota (check-web-bundle-budget.mjs).
 * Agora chega com o chunk do modal (`withLocalePart("ifoodDriver")` em
 * RoutesDeliveries.tsx), e o React so monta o modal quando os dois chegaram.
 *
 * `delivery.ifoodDriver.pill` e `.rowCta` FICAM na parte `delivery`: a pilula e
 * o botao da linha aparecem na propria fila da Central, antes de qualquer
 * toque. A fusao deep do i18next junta as duas metades na mesma arvore.
 */
const enUSIfoodDriver = {
  delivery: {
    ifoodDriver: {
      kicker: "On Demand",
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
    },
  },
} as const;

export default enUSIfoodDriver;
export type EnUSIfoodDriverResource = typeof enUSIfoodDriver;
