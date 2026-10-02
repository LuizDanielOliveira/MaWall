// Parte lazy de A1. A2/A3 acrescentam seus ramos de editores neste namespace.
export default {
  storefrontV5: {
    builderGuideTitle: "Pizza, platters and half-and-half builders",
    builderGuide: "In Menu, create the Size, Halves and side dish option groups. For each size, enter the amount added to the base price and the flavor multiplier. Then choose Build half and half on the product and link the groups. Names, photos and prices come from your menu.",
    builderGuideLink: "Configure products and options in Menu",
    setup: {
      subtitle:
        "Set up your store in five steps. Start with the basics and open the details when you need them.",
      steps: {
        store: "Your store",
        display: "Storefront",
        service: "Service",
        customers: "Promotions and customers",
        share: "Review and share",
      },
      stepHints: {
        store:
          "Introduce your brand with photos, a tagline and store contact details.",
        display:
          "Choose your menu entrance and create banners and stories for your products.",
        service:
          "Set how, when and where customers receive orders and how they can pay.",
        customers:
          "Manage coupons, reviews and accounts. Enable loyalty when your store is ready.",
        share:
          "Review the setup, open the store and test an order before sharing your link.",
      },
      tasksLabel: "What to configure in this step",
      tasks: {
        aparencia: "Photos and brand",
        visao: "Link address",
        vitrine: "Menu",
        banners: "Banners",
        stories: "Stories",
        atendimento: "Orders and hours",
        pagamento: "Payment",
        mesas: "Tables and QR",
        acompanhamento: "Tracking",
        cupons: "Coupons",
        avaliacoes: "Reviews",
        clube: "Loyalty",
        "clube-banner": "Loyalty banner",
        contas: "Accounts and privacy",
        publicacao: "Link and review",
        capacidade: "Diagnostics and protection",
      },
      status: {
        session: "Updating your access…",
        error: "A change has not been saved",
        saving: "Saving configuration…",
        draft: "There are changes being edited",
        saved: "Last configuration change saved",
        loaded: "Configuration loaded",
      },
      saveHint:
        "Simple fields save when you leave them. For images, hours and campaigns, confirm with the form's button. Switching steps preserves your edits.",
      stepActions: "Navigate setup steps",
      previousStep: "Back: {{name}}",
      nextStep: "Continue: {{name}}",
      headline: "{{name}} · Adjust one thing at a time",
      topicLabel: "Topic",
      taskLabel: "What do you want to adjust?",
      previewOption: "Preview your store",
      previewShow: "View preview",
      previewHide: "Back to settings",
      optional: "optional",
      optionalTools: "Optional features",
      optionalHint:
        "Choose what fits your store. These features do not reduce basic setup progress.",
      identityDetails: "Names, theme and WhatsApp contact",
      displayDetails: "More menu options",
      displayDetailsHint:
        "Customize how products open, checkout steps and the details customers see.",
      publicationTitle: "Publish your store",
      publicationOff: "Publish the store to check its public link.",
      publicationFailed:
        "We could not open the store data now. Try again before sharing the link.",
      publicationChecking: "Checking the public link…",
      publicationRead:
        "The store data responded to the check. Open the link and verify a complete order before sharing it.",
      publicationUnknown: "The public link check has not been confirmed yet.",
      receivingTitle: "How to receive orders",
      receivingHint:
        "Choose pickup, delivery and how incoming orders are accepted.",
      accountsTitle: "Customer account",
      accountsHint:
        "Customers create an account with a phone number and password. They can add their name and an optional email later. Their account keeps their details across devices.",
      accountsAvailable:
        "Account access is available in the public response. Check registration, sign-in and recovery on the store link.",
      accountsUnavailable:
        "Accounts are not publicly available yet. Prepare the configuration and complete access service activation. The store can continue accepting guest orders.",
      accountsRequiredUnavailable:
        "Accounts are required to finish an order, but sign-in is not available on the public link yet. New orders are blocked until access works or you turn off this requirement.",
      accountRequiredBeforeDisable:
        "Turn off the account requirement before disabling sign-in, so that new orders are not blocked.",
      accountsUnknown:
        "Account access has not been checked on the public link yet. Typing a phone number alone does not grant access to someone else's details.",
      accountLimits: "Optional SMS: limit for future activation",
      scheduleDetails: "Scheduling and free delivery",
    },
    admin: {
      destinationSearch: "Search destination",
      savedDestination: "Saved destination unavailable in this list",
      savedProduct: "Saved product unavailable in this list",
      gradientfry: "Golden fried",
      gradientember: "Embers",
      gradientshrimp: "Shrimp",
      gradientbeer: "Beer",
      gradientsoda: "Soda",
      gradientbroth: "Broth",
      gradientflan: "Flan",
      gradientmand: "Cassava",
      gradientsea: "Sea",
      authTransition: "Confirming the session and branch before continuing…",
      failed:
        "The change could not be confirmed. Check the saved state before trying again.",
      loadFailed: "Could not load the data.",
      retry: "Try again",
      loading: "Loading…",
      save: "Save",
      cancel: "Cancel",
      add: "Add",
      edit: "Edit",
      remove: "Remove",
      confirm: "Confirm",
      confirmRemove: "Remove this item? Existing orders are unchanged.",
      moveUp: "Move up",
      moveDown: "Move down",
      active: "Active",
      paused: "Paused",
      enabled: "Enable loyalty",
      name: "Name",
      title: "Title",
      label: "Label",
      eyebrow: "Short lead",
      subtitle: "Subtitle",
      image: "Image",
      gradient: "Background artwork",
      emoji: "Emoji",
      focalX: "Horizontal image framing",
      focalY: "Vertical image framing",
      destination: "On tap, open",
      destinationItem:
        "Search the destination by name and select its reference",
      targetPRODUCT: "Product",
      targetCATEGORY: "Category",
      targetCOUPON: "Coupon",
      targetBUILDER: "Build half and half",
      targetSCREEN: "Store screen",
      targetNONE: "No action",
      startsAt: "Starts (local time)",
      endsAt: "Ends (local time)",
      dateOrder: "The end must be after the start.",
      artRequired: "Choose an image or background artwork with an emoji.",
      draftPreview: "Draft preview — save to publish.",
      campaignHint:
        "Up to {{max}} items per branch. Drag to reorder or use the arrows. Choose either an image or background artwork.",
      banners: "Banners",
      stories: "Stories",
      coupons: "Coupons",
      orders: "Orders",
      loyalty: "Loyalty club",
      reviews: "Reviews",
      tables: "Tables and QR",
      accounts: "Accounts and privacy",
      networkOnly:
        "Loyalty belongs to the network. Only network administrators can view and change this program.",
      loyaltyHint:
        "Points come from delivered orders, on products minus discounts, excluding delivery fees. Orders paid on delivery mature after 24 hours; cancellations and refunds reverse points.",
      pointsRate: "{{points}} points per R$ 1",
      verifiedPrerequisite:
        "Enabling loyalty requires phone-and-password accounts available on the server. Entering a phone number alone does not grant access to points or another account's data.",
      pointsPerReal: "Points per R$ 1",
      ratingBonusPoints: "Review bonus",
      maxPointsPerDay: "Maximum points per customer per day",
      pointsExpireMonths:
        "Months without earning points before expiry (0 = never)",
      expiryHint:
        "Expiry uses inactivity since the last point earning. Zero keeps points without expiry.",
      levels: "Levels (up to 5)",
      levelName: "Level name",
      minPoints: "Minimum points",
      levelOrder:
        "Enter names and nonnegative integer point limits in ascending order.",
      removeLevel: "Remove level {{name}}",
      addLevel: "Add level",
      rewards: "Rewards",
      addReward: "Add reward",
      rewardCost: "{{points}} points",
      costPoints: "Point cost",
      product: "Reward product",
      choose: "Select",
      sortOrder: "List position",
      reviewPrivacy:
        "This list uses public codes without names or phone numbers. Comments remain as submitted; reviews cannot be edited here.",
      reviewSummary:
        "Rating {{average}} · {{count}} reviews · {{days}}-day window",
      noAverage: "not available yet",
      reviewRating: "{{rating}} out of 5 stars",
      reviewTagSABOR: "Taste",
      reviewTagTEMPERATURA: "Temperature",
      reviewTagEMBALAGEM: "Packaging",
      reviewTagRAPIDEZ: "Speed",
      reviewTagPORCAO: "Portion",
      reviewTagDEMOROU: "Slow",
      reviewTagFRIO: "Cold",
      reviewTagFALTOU_ITEM: "Missing item",
      previous: "Previous",
      next: "Next",
      isPublic: "Show in the coupon showcase",
      isWelcome: "Branch welcome coupon",
      firstOrderOnly: "First order only",
      headline: "Public headline",
      description: "Public description",
      publicCouponRules:
        "Public coupons require a headline, end date, positive global limit and at least one allowed use per phone. Welcome coupons must be public and first-order-only; only one may be active per branch.",
      firstOrderWarning:
        "Without verified login, first order is checked against the entered phone and can be bypassed. A local profile does not make this phone an authenticated account.",
      tablePermissions:
        "Viewing tables requires table and branch configuration access. Issuing QR also requires table management permission.",
      qrHint:
        "Issuing another QR invalidates the old sheet. The secret appears once and cannot be recovered from the list. Table links use a fragment. To accept orders, enable At table under Service and check availability under Capacity and security. Required prepayment can prevent this service.",
      qrNeedsSlug: "Reserve the store public address before issuing a sheet.",
      refresh: "Refresh status",
      qrUnknown:
        "The issue response was not confirmed. The previous QR may have been invalidated. Refresh the list; explicitly confirm another issue if you need a new sheet.",
      qrActive: "Active QR",
      qrMissing: "No active QR",
      rotateQr: "Replace QR",
      issueQr: "Issue QR",
      rotateConfirm:
        "Replace this table QR? All previous sheets will stop working.",
      issueConfirm: "Issue the first sheet for this table?",
      noTables: "No tables registered in this branch.",
      secretLifetime:
        "The secret stays on this screen for up to 5 minutes, until printing or closing. This clears the screen; the printed QR stays valid until replaced.",
      tableQrAlt: "QR to order at {{table}}",
      qrInstructions:
        "Scan the QR with your camera, choose items and place an order at this table.",
      print: "Print A4 sheet",
      forgetSecret: "Close and forget secret",
      qrFailed:
        "Could not prepare the QR. Close this sheet and confirm another issue if needed.",
      customerPermission:
        "Privacy actions require customer management permission.",
      accountScope:
        "Exact phone search across the network verified accounts. Results remain on this screen only. Exports and deletions are logged by the server.",
      localProfileBoundary:
        "Details saved only on the customer's device do not appear here as an account. An account has password-protected access; entering a phone number alone does not retrieve someone else's details.",
      exactPhone: "Account holder exact phone",
      search: "Find account",
      noAccounts: "No verified account found for this phone.",
      export: "Export personal data",
      exportReady:
        "Personal data download prepared. Keep it only to fulfill the holder request.",
      revokeSessions: "Revoke sessions",
      erase: "Erase personal data",
      confirmationPhone: "Confirm full phone or last 4 digits",
      reason: "Reason (3 to 280 characters)",
      erasureWarning:
        "Verify the holder identity before erasing. Addresses, sessions and personal data will be erased or anonymized. Legally required records may remain. The server may block erasure while orders are in progress.",
      revokeWarning:
        "Revoke all account sessions? The holder will need to verify their phone again.",
      erasureReady:
        "Erasure confirmed by the server. Legal retention may remain under the privacy policy.",
      sessionsRevoked: "Sessions revoked by the server.",
    },
    saving: "Saving…",
    dirty: "Not saved",
    saved: "Saved",
    error: "Not saved. Try again.",
    range: "Enter a whole number between {{min}} and {{max}}.",
    none: "None",
    unlimited: "no limit per slot",
    productSearch: "Search products",
    catalogPermission:
      "Your access must allow viewing the menu to choose categories and products.",
    catalogFailed:
      "The menu could not be loaded. Your saved choices are preserved.",
    networkPermission:
      "Only a network manager can change this name shared by all branches.",
    accentHint: "The storefront uses the branch accent color.",
    accentLink: "Open Personalization",
    slotPreview:
      "Schedule: at least {{lead}} min ahead, up to {{days}} days, {{minutes}} min slots; {{capacity}}. Store opening hours must be configured.",
    disableFreeDelivery: "Disable automatic free delivery",
    freeDeliveryFailed:
      "Free delivery could not be saved. The previous value still applies.",
    trackingReadiness:
      "The map depends on the map service, monthly limit and tracking availability. Courier location requires valid consent.",
    sections: {
      identity: "Brand identity",
      vitrine: "Storefront",
      schedule: "Schedule and fulfillment",
      tracking: "Tracking",
    },
    sectionHints: {
      identity:
        "This is how customers recognize {{name}} and find your contact details.",
      vitrine:
        "Choose how your storefront, products and checkout are presented.",
      schedule: "Set the fulfillment modes and times available to customers.",
      tracking: "Choose what customers see after placing their order.",
    },
    fields: {
      networkName: "Network name",
      branchLabel: "Short branch name",
      tagline: "Brand tagline",
      logoUrl: "Logo",
      coverUrl: "Store cover",
      description: "About the store",
      contactPhone: "Contact phone",
      contactWhatsApp: "Store contact through WhatsApp",
      theme: "Store theme",
      notice: "Store notice",
      homeVariant: "Store home",
      productVariant: "Product details",
      checkoutVariant: "Checkout",
      featuredCategoryId: "Featured category",
      showRating: "Show store rating",
      ratingMinReviews: "Minimum reviews required to show the rating",
      showDistance: "Show branch distance",
      showBranchSwitcher: "Allow branch switching",
      newBadgeDays: "Days to label a product as new",
      upsellProductIds: "Order add-on suggestions",
      acceptsTable: "Accept table orders",
      deliveryExtraMinutes: "Extra estimated delivery minutes",
      scheduleEnabled: "Allow scheduled orders",
      scheduleMinLeadMinutes: "Minimum lead time in minutes",
      scheduleMaxDays: "Days available to schedule",
      scheduleSlotMinutes: "Time slot interval in minutes",
      scheduleSlotCapacity: "Maximum orders per slot",
      freeDeliveryAboveCents: "Free delivery above",
      trackingShowsItems: "Show items in tracking",
      trackingShowsCourier: "Show courier name",
      trackingShowsMap: "Show courier map",
      trackingMapMonthlyCap: "Monthly map lookup limit",
      acceptsDebitOnDelivery: "Accept debit cards on delivery",
      reviewsEnabled: "Accept reviews",
      reviewWindowDays: "Review window in days",
      customerLoginEnabled: "Allow customer accounts",
      requireCustomerAccountBeforePayment: "Require an account before payment",
      customerSavedCardsEnabled: "Allow saved cards at this branch",
      otpHourlyCap: "Hourly verification code limit",
    },
    hints: {
      reviewsEnabled: "Invite customers to review their order after delivery.",
      reviewWindowDays: "Allow 1 to 30 days after delivery to submit a review.",
      customerLoginEnabled:
        "Allows phone and password accounts when the service is available for this store. Recovery email is optional. Does not activate SMS sending.",
      requireCustomerAccountBeforePayment:
        "Ask customers to sign in or create an account to finish an order. The menu remains open. Enable Allow customer accounts first.",
      customerSavedCardsEnabled:
        "Allows saving and using account cards when the service and payment provider are available. Customers need to verify an optional email to save cards. Turning this off blocks new saves and use; existing cards can still be removed.",
      otpHourlyCap:
        "From 1 to 500 sends per hour for this branch. Service security limits still apply.",
      networkName:
        "Up to 48 characters. Shown by branches of the same network.",
      branchLabel:
        "Up to 24 characters. Identifies this branch in the switcher.",
      tagline: "Up to 48 characters. Shown above the name on the cover.",
      description: "Up to 280 characters about your store.",
      contactPhone:
        "Store business contact. This field does not configure login or verify customer identity.",
      contactWhatsApp:
        "Opens a chat with your business contact; this is not the customer login channel.",
      theme: "Choose light, dark or follow the customer device.",
      notice:
        "Up to 200 characters. This notice appears at the storefront entrance.",
      productVariant: "Dedicated page or panel over the menu.",
      checkoutVariant:
        "All fields together or short steps. Payment rules remain the same.",
      featuredCategoryId:
        "The selected category appears before the others in the menu.",
      showRating:
        "The rating appears only after the minimum review count is reached.",
      ratingMinReviews: "From 1 to 1,000 reviews.",
      showDistance:
        "The branch needs valid latitude and longitude. The server rejects enabling this option when they are missing.",
      showBranchSwitcher:
        "Shown only when at least two branches are published.",
      newBadgeDays: "From 0 to 90 days. Zero disables the new badge.",
      upsellProductIds: "Select up to 6 active products. Selected: {{count}}.",
      acceptsTable:
        "There are {{count}} active QR codes. Enabling requires an active QR; availability also depends on service release. Table orders do not support scheduling, coupons or online payment.",
      deliveryExtraMinutes: "From 0 to 120 minutes beyond preparation time.",
      scheduleEnabled:
        "Scheduling follows opening hours and exceptions. Table orders cannot be scheduled.",
      scheduleMinLeadMinutes:
        "From 10 to 240 minutes before the selected time.",
      scheduleMaxDays: "From 1 to 14 days.",
      scheduleSlotMinutes: "Choose 15, 30 or 60 minute intervals.",
      scheduleSlotCapacity:
        "From 0 to 500. Zero does not limit orders per slot.",
      freeDeliveryAboveCents:
        "Empty keeps free delivery disabled. Entering zero grants free delivery to every qualifying delivery order. The button disables this automatic promotion.",
      trackingShowsItems: "Shows ordered products with order progress.",
      trackingShowsCourier: "Shows the name when a courier has been assigned.",
      trackingShowsMap:
        "The map may be unavailable without consent, location or service access.",
      trackingMapMonthlyCap:
        "From 0 to 100,000 lookups. Zero disables map lookups.",
      acceptsDebitOnDelivery:
        "Tells customers that the terminal accepts debit cards. It does not change charging, reservations or online payment rules.",
    },
    options: {
      "15": "15 minutes",
      "30": "30 minutes",
      "60": "60 minutes",
      CAPA: "Cover",
      PROMO: "Promotions",
      PAGE: "Page",
      SHEET: "Panel",
      SINGLE: "One page",
      STEPS: "Step by step",
      light: "Light",
      dark: "Dark",
      auto: "Automatic",
    },
    variantHints: {
      CAPA: "Brand-first home with the branch cover.",
      PROMO: "Campaign-first home with a compact header.",
    },
    preview: {
      title: "Store preview",
      draft: "Draft",
      saved: "Saved configuration",
      hint: "Visual simulation of the entrance. It is not a real order or availability proof. Campaigns and products come from loaded data.",
      follow: "Follow configuration",
      phone: "Mobile storefront entrance simulation",
      status: "Preview",
      minutes: "min",
      pickup: "Pickup",
      delivery: "Delivery",
      table: "At the table",
      freeDelivery: "Free delivery above {{amount}}",
      noBanner: "No published campaign",
      menu: "Menu",
      noProducts: "The menu appears here when products can be loaded.",
      imageFallback:
        "An image did not load. The store uses artwork or initials as a fallback.",
      qr: "Store public URL QR code",
      publicHint: "This QR opens the public storefront. It is not a table QR.",
      open: "Open store",
      noSlug:
        "Create the public address to open the store and generate its QR.",
      show: "Show preview",
      hide: "Collapse preview",
    },
    checklist: {
      title: "Review the basics",
      progress: "{{ready}} of {{total}} basic items configured",
      hint: "Select an item to review it. A complete setup does not replace testing an order on the public link.",
      jump: "{{item}}: {{state}}. View section.",
      unknown: "not checked",
      configured: "configured",
      pending: "pending",
      items: {
        address: "Link address",
        service: "How to receive",
        catalog: "Menu products",
        logo: "Logo",
        cover: "Cover",
        hours: "Hours",
        payment: "Payment",
        delivery: "Delivery",
        table: "Table QR",
        welcome: "Welcome coupon",
        reviews: "Reviews",
        loyalty: "Loyalty club",
        login: "Customer account",
      },
    },
    readiness: {
      title: "Public storefront availability",
      hint: "Saved configuration prepares the function. The public lookup shows what the service offers now. This lookup does not test SMS, images or maps.",
      feature: "Function",
      configured: "Configuration",
      observed: "Public lookup",
      login: "Customer account",
      reviews: "Reviews",
      table: "Table ordering",
      coupons: "Coupons",
      release: "Service release",
      on: "On",
      off: "Off",
      unknown: "Not checked",
      available: "Available",
      unavailable: "Unavailable",
      failed:
        "The public lookup failed. Availability cannot be confirmed; saved configuration remains visible.",
      unpublished:
        "The store must be published and have an address to check public availability.",
      loading: "Checking availability…",
      deviceProfile:
        "Accounts, private addresses, history and balances require authentication. Typing a phone number alone does not grant account access.",
      tablePolicy:
        "If payment policy requires prepayment, table ordering may be unavailable. Do not change charging rules to bypass this condition.",
      tracking:
        "Maps and courier location depend on service availability and valid consent. Configuration does not replace this check.",
    },
    media: {
      wait: "Wait for image confirmation or cancel the upload before saving.",
      draftReady: "Image attached to the draft. Save the form to publish.",
      removeDraftQuestion:
        "Remove the draft image? Save the form to publish the change.",
      removeDraftConfirm: "Yes, remove from the draft",
      savingDraft: "Updating the draft image…",
      choose: "Choose or drop an image",
      limits:
        "JPEG, PNG, WebP or AVIF; source up to 20 MB. Prepared as WebP up to {{pixels}} px and {{megabytes}} MB.",
      unavailable:
        "Image hosting is not configured. You can remove the current image; uploading or replacing requires hosting.",
      configured: "Choose an image to upload to the store library.",
      cropX: "Horizontal crop",
      cropY: "Vertical crop",
      cropHint:
        "The selected position crops pixels in the uploaded file. The original image is unchanged.",
      send: "Prepare and upload",
      saveFailed:
        "The image was uploaded but could not be saved to the store. Try again.",
      broken: "This image could not be loaded.",
      libraryUrl: "Image library HTTPS URL",
      remove: "Remove image",
      removeQuestion:
        "Remove the image from the store? The original file will not be deleted.",
      removeConfirm: "Yes, remove from store",
      stages: {
        preparing: "Preparing image…",
        uploading: "Uploading image…",
        confirming: "Confirming upload…",
        saving: "Saving to the store…",
      },
      errors: {
        type: "Choose JPEG, PNG, WebP or AVIF.",
        timeout: "The upload took too long. Try again.",
        origin: "Use an image library URL from this installation.",
        size: "The image exceeds the limit. Choose a smaller file.",
        image: "The image could not be prepared. Choose another file.",
        configuration:
          "Image hosting is not ready to accept uploads. Check its configuration.",
        permission: "Your access does not allow uploading this image.",
        rate: "Too many uploads. Wait and try again.",
        upload: "The upload did not finish. Try again.",
        aborted: "Upload canceled.",
      },
    },
    workspace: {
      previous: "Previous",
      next: "Next",
      goToPage: "Go to page",
      pageOf: "Page {{page}} of {{total}}",
      pageStatus: "Page {{page}} of {{total}}. {{label}}",
      checkField: "Check this field before saving.",
    },
    club: {
      heading: "Loyalty banner",
      intro:
        "Invite your customers to earn rewards right inside the menu. The balance and the points rule come from the loyalty program.",
      previewLabel: "Loyalty banner preview",
      show: "Show the banner in the menu",
      messageGroup: "Message",
      artGroup: "Art and colors",
      actionsGroup: "What the customer can do",
      fields: {
        eyebrow: "Short eyebrow",
        title: "Title",
        description: "Optional description",
        buttonLabel: "Button text",
      },
      artLabel: "Banner art",
      artHint:
        "Without a custom image we use the 3D loyalty art. Pick a square image, ideally with a transparent background.",
      colors: {
        backgroundFrom: "Background start",
        backgroundTo: "Background end",
        textColor: "Text",
        accentColor: "Button",
      },
      contrastHint: "The system checks text contrast before saving.",
      destination: "On tap, open",
      destinationACCOUNT: "Account and loyalty",
      destinationCOUPONS: "This branch's coupons",
      showRate: "Show how many points each R$ 1 earns",
      showPoints: "Show the signed-in customer's balance",
      save: "Save banner",
      reset: "Use default look",
      // Conteudo da LOJA PUBLICA, que fala pt-BR: o mesmo
      // DEFAULT_LOYALTY_TEASER do servidor, e nao uma traducao. Traduzir aqui
      // faria "Use default look" gravar um banner em ingles numa loja em
      // portugues — e diferente do que a loja mostra sem personalizacao.
      defaults: {
        eyebrow: "CLUBE DA CASA",
        title: "Seu pedido vale recompensas",
        description: "Peça o que você gosta e troque seus pontos por recompensas.",
        buttonLabel: "Conhecer o Clube",
      },
    },
  },
} as const;
