// Parte lazy de A1. A2/A3 acrescentam seus ramos de editores neste namespace.
export default {
  storefrontV5: {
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
      customerLoginEnabled: "Allow SMS-verified synchronized accounts",
      otpHourlyCap: "Hourly verification code limit",
    },
    hints: {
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
      title: "Store checklist",
      progress: "{{ready}} of {{total}} configured",
      hint: "Configuration progress. Function availability and providers must be checked separately. Select an item to view its section.",
      jump: "{{item}}: {{state}}. View section.",
      unknown: "not checked",
      configured: "configured",
      pending: "pending",
      items: {
        logo: "Logo",
        cover: "Cover",
        hours: "Hours",
        payment: "Payment",
        delivery: "Delivery",
        table: "Table QR",
        welcome: "Welcome coupon",
        reviews: "Reviews",
        loyalty: "Loyalty club",
        login: "SMS account",
      },
    },
    readiness: {
      title: "Public storefront availability",
      hint: "Saved configuration prepares the function. The public lookup shows what the service offers now. This lookup does not test SMS, images or maps.",
      feature: "Function",
      configured: "Configuration",
      observed: "Public lookup",
      login: "SMS account",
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
        "At this stage, entering a phone creates only a profile on this device. Synchronized accounts, private addresses, history and balances require SMS verification.",
      tablePolicy:
        "If payment policy requires prepayment, table ordering may be unavailable. Do not change charging rules to bypass this condition.",
      tracking:
        "Maps and courier location depend on service availability and valid consent. Configuration does not replace this check.",
    },
    media: {
      choose: "Choose or drop an image",
      limits:
        "JPEG, PNG, WebP or AVIF; source up to 20 MB. Prepared as WebP up to {{pixels}} px and {{megabytes}} MB.",
      unavailable:
        "Image hosting is not configured. You can remove the current image; uploading or replacing requires hosting.",
      configured:
        "Image hosting configuration exists. Upload availability will be confirmed when an image is uploaded.",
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
  },
} as const;
