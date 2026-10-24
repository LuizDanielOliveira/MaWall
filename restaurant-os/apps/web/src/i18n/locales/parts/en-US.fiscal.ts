/*
 * Parte "fiscal" do catalogo en-US: a aba "Nota fiscal" de Configuracoes e o
 * painel fiscal do produto. Ver o cabecalho de `pt-BR.fiscal.ts`.
 */
const enUSFiscal = {
  fiscal: {
    tax: {
      title: "Tax calculation",
      hint: "Complete with your accountant. Percentages accept up to four decimal places. Zero means a zero rate; an empty field means unspecified or inherited from the category. Rates are never selected automatically.",
      netOfIcms: "Transaction value minus ICMS",
      netOfIcmsFcp: "Transaction value minus ICMS and FCP",
      gross: "Transaction value",
      invalidNfce: "not allowed for this NFC-e",
      reviewFields: "Review with your accountant: {{fields}}.",
      affectedRecords: "Records with tax issues: {{count}}",
      openProductHint:
        "In Menu, open the listed product and its Tax receipt section to review its own fields and values inherited from the category.",
      editLine: "Review fee",
      moreRecords:
        "{{count}} more records have issues. Correct the listed items and refresh to review the next ones.",
    },
    workspace: {
      next: "Next step",
      resolve: "Resolve this requirement",
      review: "Review requirements",
      reviewAndTest: "Review and test",
      testEnvironment:
        "Tests have no fiscal validity · production is enabled separately.",
      everyday: "Day to day",
      documentsHint:
        "Check authorizations, download XML files and prepare your accountant's exports.",
      waitingServer: "Server preparation still needs to be completed",
      reviewActivation: "Review the conditions before enabling issuance",
      followDocuments: "Track receipts issued by this branch",
      seeDocuments: "Receipts and accountant files",
      numbering: "Numbering and voids",
      navigation: "Tax receipt areas",
      branchPending: "Branch requirements",
      serverPending: "MaWall requirements",
      serverHint: "The MaWall team needs to resolve:",
      documentsPending:
        "Receipts and accountant files will appear here after issuance is enabled. First complete the company details, credentials and assistant checks.",
    },
    panel: {
      kicker: "Tax receipt (NFC-e)",
      optional: "Setup pending",
      loading: "Reading the tax setup…",
      loadFailed: "Could not read the tax setup.",
      retry: "Try again",
      readOnly:
        "You can see the setup; whoever manages settings can change it.",
    },
    state: {
      NOT_ENABLED: {
        title: "Tax receipt off",
        body: "Automatic issuance is off for this branch. Resolve the pending items below before enabling it.",
      },
      READY_TO_ENABLE: {
        title: "Ready to turn on",
        body: "Your setup is ready. Issuance stays off until you review the conditions and enable it.",
      },
      ENABLED: {
        title: "Tax receipt on",
        body: "Automatic issuance is on in this environment. Follow each receipt's authorization and XML storage in Daily receipts.",
      },
      homologationWarning:
        "Test environment: receipts are for testing only and have no fiscal validity. Enabling this environment does not activate official production receipts.",
      taxRulesUpdateDue:
        "This version's calculation rules cover receipts issued through {{supportedThrough}}. Issuance from {{changesFrom}} still requires official rules and a MaWall update and validation. Changing account details alone does not release the new period. This notice does not block receipts for the current period.",
      steps: {
        label: "Tax receipt stages",
        cadastro: "Setup",
        ready: "Ready to turn on",
        enabled: "On",
        done: "done",
        current: "current stage",
      },
      environment: {
        HOMOLOGACAO: "Test environment",
        PRODUCAO: "Production environment",
      },
    },
    counters: {
      of: "{{covered}} of {{total}}",
      products: "active products with codes",
      categories: "categories with codes",
      toConfirm: "awaiting the accountant",
      coverage: "{{percent}}% of active products with codes",
    },
    blockers: {
      CBS_REFERENCE_RATE_PENDING: {
        title: "Await the official CBS rate",
        detail:
          "The official source checked does not define a CBS rate for this period yet. Entering a percentage in the setup does not release issuance. MaWall must incorporate and validate the published rule.",
      },
      RTC_2027_REGIME_RULES_PENDING: {
        title: "Await official rules for this tax regime",
        detail:
          "Issuance for this period depends on official guidance for Simples Nacional and MEI. Regular tax regime rules cannot be applied automatically.",
      },
      RTC_2027_CALCULATION_PENDING: {
        title: "Complete tax calculations for the new period",
        detail:
          "The MaWall team must implement and validate tax bases, totals and regime rules. Issuance remains blocked; the customer's charge will not be increased to accommodate taxes.",
      },
      RTC_PERIOD_NOT_IMPLEMENTED: {
        title: "Implement the rules for this period",
        detail:
          "The MaWall team must review legislation and implement this period before issuance. Transitional rates from earlier years will not be reused automatically.",
      },
      TAX_ISSUANCE_CONTEXT_INVALID: {
        title: "Check the issue date and state",
        detail:
          "The tax period could not be determined safely. Check the branch details and contact support if this remains unresolved.",
      },
      TAX_RULES_YEAR_UNSUPPORTED: {
        title: "Update MaWall tax rules",
        detail:
          "Issuance is blocked because the implemented tax rules do not cover this date. The MaWall team must update calculations, totals and tax regime rules before releasing new receipts. Changing account details alone does not resolve it.",
      },
      TAX_CONFIGURATION_INVALID: {
        title: "Review item taxation",
        detail_one:
          "{{count}} item has incompatible codes or calculation parameters. Review the fields indicated in its fiscal settings.",
        detail_other:
          "{{count}} items have incompatible codes or calculation parameters. Review the fields indicated in their fiscal settings.",
      },
      branchTitle: "What is missing",
      mawallTitle: "With the MaWall team",
      mawallHint:
        "These items need the MaWall team. Contact support if they remain here.",
      regulatorTitle: "Awaiting official publication",
      regulatorHint:
        "These definitions depend on the tax authorities. After publication, the MaWall team must incorporate and validate them before releasing issuance.",
      none: "Nothing is missing in the setup.",
      go: "Solve",
      more_one: "{{names}} and {{count}} more",
      more_other: "{{names}} and {{count}} more",
      PROFILE_INCOMPLETE: {
        title: "Complete the company details",
        detail_one: "{{count}} field missing: {{fields}}.",
        detail_other: "{{count}} fields missing: {{fields}}.",
      },
      NO_ACTIVE_PRODUCTS: {
        title: "Activate products in the menu",
        detail: "The receipt needs at least one active product.",
      },
      PRODUCTS_WITHOUT_CODES: {
        title: "Give products their codes",
        detail_one:
          "{{count}} active product with no code, own or from its category.",
        detail_other:
          "{{count}} active products with no code, own or from their category.",
      },
      CODES_TO_CONFIRM: {
        title: "Confirm with the accountant",
        detail_one: "{{count}} suggestion not checked yet.",
        detail_other: "{{count}} suggestions not checked yet.",
      },
      NON_PRODUCT_LINE_CODES_MISSING: {
        title: "Codes for fees sent as items",
        detail_one: "{{count}} fee without codes: {{lines}}.",
        detail_other: "{{count}} fees without codes: {{lines}}.",
      },
      CERTIFICATE_MISSING: {
        title: "Upload the A1 digital certificate",
        detail:
          "Go to step 2, Certificate and CSC, and upload the branch A1 certificate.",
      },
      CERTIFICATE_EXPIRED: {
        title: "Renew the A1 digital certificate",
        detail:
          "The certificate expired. Renew it with your certificate provider and upload the new A1 in step 2, Certificate and CSC.",
      },
      PROVIDER_COMPANY_MISSING: {
        title: "Register the branch at Focus",
        detail:
          "Go to step 2, Certificate and CSC, review the details and register the branch with the issuer.",
      },
      PROVIDER_TOKEN_MISSING: {
        title: "Complete the issuer connection",
        detail:
          "The branch connection is not ready. Try updating the registration or contact MaWall support.",
      },
      GLOBAL_CEILING_CLOSED: {
        title: "Open issuing",
        detail: "Receipt issuing is not open at MaWall yet.",
      },
      XML_STORAGE_UNAVAILABLE: {
        title: "Secure XML storage is not ready",
        detail:
          "The MaWall team needs to configure XML archiving before issuance can be enabled.",
      },
      HOMOLOGATION_REQUIRED: {
        title: "A test receipt is required",
        detail:
          "Use the test environment and authorize a receipt with archived XML for this CNPJ before enabling production.",
      },
      PRODUCTION_NOT_RELEASED: {
        title: "Release production",
        detail: "Production is not released for this branch yet.",
      },
    },
    missing: {
      title_one: "{{count}} product without codes",
      title_other: "{{count}} products without codes",
      show: "See the products",
      hide: "Hide the products",
      noCategory:
        "No category: give it a category in the menu or its own code.",
      fields: "Missing: {{fields}}",
      openCategory: "Open {{category}}",
      more_one: "And {{count}} more product.",
      more_other: "And {{count}} more products.",
    },
    fields: {
      icmsRate: "ICMS rate (%)",
      icmsBaseReduction: "ICMS base reduction (%)",
      fcpRate: "FCP rate (%)",
      fcpBaseReduction: "FCP base reduction (%)",
      icmsBenefitCode: "ICMS tax benefit (cBenef)",
      pisCst: "PIS CST",
      pisRate: "PIS rate (%)",
      cofinsCst: "COFINS CST",
      cofinsRate: "COFINS rate (%)",
      pisCofinsBaseMode: "PIS/COFINS calculation base",
      ibsUfRate: "State IBS rate (%)",
      ibsMunRate: "Municipal IBS rate (%)",
      cbsRate: "CBS rate (%)",
      ibsReduction: "IBS rate reduction (%)",
      cbsReduction: "CBS rate reduction (%)",
      ncm: "NCM",
      cfop: "CFOP",
      csosn: "CSOSN",
      cstIcms: "ICMS CST",
      cest: "CEST",
      origin: "Origin",
      unit: "Unit",
      cClassTrib: "cClassTrib",
      cstIbsCbs: "IBS/CBS CST",
      gtin: "GTIN",
    },
    hints: {
      icmsRate:
        "Percentage confirmed by your accountant; do not enter an estimate.",
      icmsBaseReduction:
        "ICMS base reduction applicable to this tax treatment.",
      fcpRate:
        "Enter 0 when FCP does not apply, after confirming with your accountant.",
      fcpBaseReduction:
        "FCP-specific reduction. This is not copied from ICMS; enter 0 for the full base.",
      icmsBenefitCode: "State code when the tax benefit requires cBenef.",
      pisCst: "Two-digit code defined by your accountant.",
      pisRate: "PIS percentage when required by the CST.",
      cofinsCst: "Two-digit code defined by your accountant.",
      cofinsRate: "COFINS percentage when required by the CST.",
      pisCofinsBaseMode:
        "Your accountant confirms whether ICMS is excluded from the base.",
      ibsUfRate:
        "State rate before reduction, according to the period and classification.",
      ibsMunRate:
        "Municipal rate before reduction; zero must also be entered explicitly.",
      cbsRate: "CBS rate before reduction.",
      ibsReduction:
        "Reduction compatible with the supplied tax classification.",
      cbsReduction:
        "Reduction compatible with the supplied tax classification.",
      ncm: "8 digits",
      cfop: "In-state sale: 5xxx",
      csosn: "Simples Nacional",
      cstIcms: "Regular regime",
      cest: "Only with tax substitution",
      origin: "Where the goods come from",
      unit: "UN, KG, L…",
      cClassTrib: "6 digits",
      cstIbsCbs: "3 digits",
      gtin: "Barcode; empty if none",
    },
    origins: {
      "0": "0 · Domestic",
      "1": "1 · Foreign, direct import",
      "2": "2 · Foreign, local market",
      "3": "3 · Domestic, over 40% imported",
      "4": "4 · Domestic, basic production process",
      "5": "5 · Domestic, up to 40% imported",
      "6": "6 · Foreign direct, no local equivalent",
      "7": "7 · Foreign local, no local equivalent",
      "8": "8 · Domestic, over 70% imported",
    },
    choose: "Choose",
    reasons: {
      CBS_REFERENCE_RATE_PENDING:
        "The CBS rate for this period awaits official publication; entering a percentage does not release issuance.",
      RTC_2027_REGIME_RULES_PENDING:
        "Official guidance for this regime in the new period still needs to be incorporated and validated.",
      RTC_2027_CALCULATION_PENDING:
        "MaWall must complete and validate tax calculations for this period before issuance.",
      RTC_PERIOD_NOT_IMPLEMENTED:
        "MaWall still needs to implement the rules for this period.",
      TAX_ISSUANCE_CONTEXT_INVALID:
        "The issue date and state could not be determined. Check the branch with support.",
      NFCE_ICMS_NOT_ALLOWED:
        "This ICMS tax treatment is not allowed on NFC-e. Check with your accountant.",
      NFCE_CFOP_INCOMPATIBLE:
        "The CFOP does not match this NFC-e tax treatment in this state.",
      TAX_PARAMETER_REQUIRED:
        "Ask your accountant for this parameter; an empty field does not mean zero.",
      TAX_PARAMETER_INVALID: "Check this tax parameter's value and format.",
      TAX_PARAMETER_INAPPLICABLE:
        "This parameter does not apply to the selected tax treatment.",
      TAX_COMBINATION_UNSUPPORTED:
        "This tax combination is not supported for issuance yet. Contact support and your accountant.",
      IBS_CBS_CLASSIFICATION_INVALID:
        "Check cClassTrib and its CST against the classifications allowed on NFC-e.",
      IBS_CBS_CLASSIFICATION_EXPIRED:
        "This classification is not valid on the issue date.",
      IBS_CBS_REDUCTION_MISMATCH:
        "The reduction must match the tax classification confirmed by your accountant.",
      IBS_CBS_RATE_MISMATCH:
        "The rate does not match the rules in force on the issue date.",
      TAX_RULES_YEAR_UNSUPPORTED:
        "MaWall needs updated tax rules for this date before issuing receipts.",
      NCM_FORMAT: "NCM has 8 digits.",
      CFOP_FORMAT: "CFOP has 4 digits.",
      CFOP_NOT_INTERNAL_SALE: "On NFC-e the CFOP starts with 5.",
      CSOSN_UNKNOWN: "CSOSN not in the table.",
      CST_ICMS_UNKNOWN: "ICMS CST not in the table.",
      CEST_FORMAT: "CEST has 7 digits.",
      ORIGIN_RANGE: "Origin goes from 0 to 8.",
      UNIT_FORMAT: "Up to 6 letters or digits.",
      CCLASSTRIB_FORMAT: "cClassTrib has 6 digits.",
      CST_IBS_CBS_FORMAT: "IBS/CBS CST has 3 digits.",
      GTIN_FORMAT: "Invalid GTIN: check the digits.",
      NOT_TEXT: "Invalid value.",
      generic: "Check this field.",
    },
    profile: {
      title: "Company details",
      intro:
        "How the company shows on the receipt. Save bit by bit: nothing turns on by itself.",
      groups: {
        company: "Company",
        address: "Address",
        nfce: "Numbering and environment",
        lines: "Fees and amounts without a product",
      },
      labels: {
        cnpj: "CNPJ",
        stateRegistration: "State registration",
        taxRegime: "Tax regime",
        legalName: "Legal name",
        tradeName: "Trade name",
        addressPostalCode: "Postal code",
        addressStreet: "Street",
        addressNumber: "Number",
        addressComplement: "Complement",
        addressDistrict: "District",
        cityName: "City",
        state: "State",
        cityIbgeCode: "City IBGE code",
        nfceSeries: "NFC-e series",
        sefazEnvironment: "SEFAZ environment",
        serviceFeeMode: "Service fee",
        deliveryFeeMode: "Delivery fee",
        residualLineMode: "Other channel amounts",
        nonProductLineCodes: "Fee codes",
      },
      hints: {
        cnpj: "14 characters, with or without punctuation",
        stateRegistration: "Digits only",
        taxRegime: "The accountant confirms",
        tradeName: "Optional",
        addressPostalCode: "Fills in the address",
        addressComplement: "Optional",
        cityIbgeCode: "Comes with the postal code",
        nfceSeries: "Usually 1",
      },
      regimes: {
        "1": "Simples Nacional",
        "2": "Simples Nacional, above the sub-limit",
        "3": "Regular regime (Presumed or Actual Profit)",
        "4": "MEI",
      },
      environments: {
        HOMOLOGACAO: "Test (homologation)",
        PRODUCAO: "Production",
      },
      productionClosed: "Production opens with the turn-on assistant.",
      postal: {
        searching: "Looking up the address…",
        found: "Address filled from the postal code.",
        ibgeMissing:
          "Check the city: the IBGE code did not come with the postal code.",
      },
      lines: {
        SERVICE_FEE: "Service fee",
        DELIVERY_FEE: "Delivery fee",
        RESIDUAL: "Other channel amounts",
      },
      modes: {
        OMIT: "Left out of the receipt",
        OTHER_EXPENSES: "Other expenses",
        ITEM: "As an item, with codes",
      },
      linesIntro:
        "How each amount that is not a product shows on the receipt. When in doubt, ask the accountant.",
      lineCodes: "Codes for {{line}}",
      locked: "With the receipt on, this changes through the assistant.",
      save: "Save the details",
      saved: "Details saved.",
      savedWithDraft:
        "Submitted details saved. Changes made while saving remain here to save next.",
      nothing: "Nothing changed to save.",
      changedElsewhere:
        "The details changed elsewhere. What you typed stays here.",
      invalid: "Check the marked fields.",
      failed: "Could not save right now.",
      reasons: {
        CNPJ_INVALID: "Invalid CNPJ: check the digits.",
        STATE_REGISTRATION_FORMAT: "2 to 14 digits.",
        TAX_REGIME_RANGE: "Choose a regime.",
        TEXT_TOO_SHORT: "Too short.",
        TEXT_TOO_LONG: "Up to 60 characters.",
        TEXT_INVALID: "It has a character that is not allowed.",
        POSTAL_CODE_FORMAT: "The postal code has 8 digits.",
        CITY_IBGE_FORMAT: "The IBGE code has 7 digits.",
        STATE_UNKNOWN: "Unknown state.",
        CITY_STATE_MISMATCH: "This city is not in this state.",
        NFCE_SERIES_RANGE: "Series from 0 to 889.",
        SEFAZ_ENVIRONMENT_UNKNOWN: "Unknown environment.",
        LINE_MODE_UNKNOWN: "Choose how the amount goes out.",
        LINE_CODES_REQUIRED: "As an item, the fee needs its codes.",
        LINE_CODES_INVALID: "Check the codes of this fee.",
        NOT_TEXT: "Invalid value.",
        LOCKED: "With the receipt on, this does not change here.",
        generic: "Check this field.",
      },
    },
    codes: {
      title: "Codes by category",
      intro:
        "The accountant confirms once per category and every product inherits. A product only keeps its exception.",
      regime: "By the branch regime: {{fields}}.",
      filterLabel: "Show",
      filter: {
        all: "All",
        pending: "Only what is missing",
      },
      category: "Category",
      status: "Status",
      actions: "Actions",
      products_one: "{{count}} product",
      products_other: "{{count}} products",
      inactive: "inactive",
      states: {
        missing: "No codes",
        toConfirm: "Awaiting the accountant",
        incomplete: "Incomplete",
        confirmed: "Confirmed",
      },
      edit: "Edit",
      editAria: "Edit the codes of {{name}}",
      cancel: "Cancel",
      save: "Save",
      confirm: "Confirm",
      confirmAria: "Confirm the codes of {{name}}",
      saved: "Saved.",
      confirmed: "Confirmed.",
      unchanged: "Nothing changed.",
      finishFirst: "Save or cancel this category before opening another.",
      invalid: "Check the marked fields.",
      failed: "Not saved. Try again.",
      empty: "No category in this branch menu.",
      emptyPending: "No pending category.",
      suggested: "MaWall suggestion",
    },
    import: {
      title: "Accountant spreadsheet",
      intro:
        "Download the template, send it to the accountant and upload the file back. Before saving, you see what changes on each line.",
      template: "Download the template",
      choose: "Choose the file",
      chooseAgain: "Choose another",
      reading: "Reading the file…",
      previewing: "Building the preview…",
      size: "{{size}} KB",
      summaryTitle: "What the file does",
      totals: {
        create: "new",
        update: "updated",
        clear: "cleared",
        unchanged: "unchanged",
        errors: "with errors",
      },
      lines: "File lines",
      line: "Line {{line}}",
      kinds: {
        CATEGORY: "Category",
        PRODUCT: "Product",
      },
      actions: {
        CREATE: "Creates",
        UPDATE: "Updates",
        CLEAR: "Clears",
        UNCHANGED: "Same",
      },
      changes: "changes {{fields}}",
      ignored: "Ignored columns: {{columns}}",
      showMore_one: "Show {{count}} more line",
      showMore_other: "Show {{count}} more lines",
      truncated: "The preview shows the first lines; saving takes all of them.",
      blocked: "Fix the marked lines and upload again. Nothing was saved.",
      nothing: "The file changes nothing that is already saved.",
      apply_one: "Save {{count}} change",
      apply_other: "Save {{count}} changes",
      discard: "Discard",
      applied: "Saved. Products already inherit the new codes.",
      failed: "Not saved. Nothing changed.",
      readFailed: "Could not read the file.",
      issues: {
        CSV_EMPTY: "The file is empty.",
        CSV_TOO_LARGE: "The file is over 512 KB.",
        CSV_TOO_MANY_ROWS: "The file is over 5,000 lines.",
        CSV_UNCLOSED_QUOTE: "A quote opens and never closes.",
        CSV_TYPE_COLUMN_MISSING: "The TIPO column is missing.",
        CSV_NO_CODE_COLUMNS: "No code column (NCM, CFOP…).",
        CSV_DUPLICATE_COLUMN: "The {{column}} column appears twice.",
        CSV_COLUMN_COUNT: "Column count differs from the header.",
        CSV_TYPE_INVALID: "TIPO must be CATEGORIA or PRODUTO.",
        CSV_CATEGORY_REQUIRED: "The category name is missing.",
        CSV_PRODUCT_REQUIRED: "The product or SKU is missing.",
        CSV_GTIN_ON_CATEGORY: "GTIN only applies to products.",
        CSV_FIELD_INVALID: "{{column}}: {{reason}}",
        CSV_CATEGORY_NOT_FOUND: "Category not found in the menu.",
        CSV_CATEGORY_AMBIGUOUS: "Two categories with this name.",
        CSV_PRODUCT_NOT_FOUND: "Product not found in the menu.",
        CSV_PRODUCT_AMBIGUOUS: "Two products with this name.",
        CSV_PRODUCT_MISMATCH: "The SKU belongs to another product.",
        CSV_CATEGORY_MISMATCH: "The product is in another category.",
        CSV_DUPLICATE_TARGET: "This item already appeared on another line.",
        generic: "Line with a problem.",
      },
    },
    product: {
      title: "Tax receipt",
      open: "See the tax codes",
      intro: "Empty inherits from the category. Fill in only the exceptions.",
      summary: {
        inherits: "Inherits from {{category}}",
        own: "Has its own exception",
        noCategory: "No category",
        missing_one: "{{count}} code missing",
        missing_other: "{{count}} codes missing",
      },
      origin: {
        own: "own",
        inherited: "from {{category}}",
        missing: "missing",
        empty: "empty",
      },
      inheritPlaceholder: "Inherits: {{value}}",
      edit: "Edit",
      save: "Save",
      cancel: "Cancel",
      clear: "Inherit everything again",
      saved: "Saved.",
      cleared: "Inherits from the category again.",
      invalid: "Check the marked fields.",
      failed: "Not saved. Try again.",
      toConfirm: "Awaiting the accountant",
      loading: "Reading the codes…",
      loadFailed: "Could not read the codes.",
      retry: "Try again",
    },
    setup: {
      title: "Fiscal receipts in three steps",
      intro:
        "Prepare with your accountant, review the details and test before issuing production receipts.",
      position: "Step {{current}} of {{total}}",
      unsaved:
        "You have unsaved changes. Save them in their step before leaving.",
      stepHints: {
        company: "Branch details and accountant codes",
        credentials: "A1 certificate and SEFAZ security codes",
        activate: "Review requirements and run a test",
      },
      beforeStart: {
        title: "Before you start",
        intro:
          "Tests also require the establishment's real CNPJ and a valid A1 certificate. Prepare the following before setup.",
        open: "What to prepare and check before selling",
        company: {
          title: "Company and accreditation · accountant",
          body: "Confirm the CNPJ, state registration and NFC-e accreditation with your state's SEFAZ. Your accountant checks the status and explains any missing registration steps. Enter the details in step 1, Company; Look up CNPJ helps you start, and you review before saving.",
        },
        certificate: {
          title: "A1 certificate and password · certificate authority",
          body: "Obtain a valid A1 file (.pfx) for the establishment's CNPJ and its password from the certificate authority. The software company's A1 cannot replace the restaurant's certificate. Select the file and enter the password in step 2, Certificate and CSC.",
        },
        csc: {
          title: "CSC and ID for each environment · SEFAZ",
          body: "Ask your accountant for the CSC and its ID for testing and, separately, for production. In São Paulo, after accreditation, the NFC-e portal offers the Gerenciar Cód Segurança menu. Enter each pair in the fields for its environment in step 2, Certificate and CSC.",
        },
        rules: {
          title: "Tax rules and numbering · accountant",
          body: "Confirm the tax regime, product tax codes, series and next receipt number before issuing. In step 1, enter the regime, open Advanced fiscal settings for numbering and Accountant's fiscal codes to enter or import codes. If you already use another issuer, ask your accountant to check numbering continuity; do not restart it yourself.",
        },
        rehearsalTitle: "Before the first production sale",
        rehearsal:
          "While still in the test environment, rehearse DANFE printing, QR Code reading, cancellation of a test receipt, and checking a pending issuance after connectivity recovers without issuing a duplicate. Switch to production only after these checks and the required approvals.",
        responsibilities:
          "The accountant checks tax details; MaWall handles connection and XML storage issues; the operator rehearses the service flow. Registering or validating details alone does not prove SEFAZ authorization.",
        copy: "Copy request for accountant",
        copyHint:
          "Copies only this checklist, without entered details, passwords or codes. Nothing is sent.",
        copied:
          "Request copied. You choose how to share it with your accountant.",
        manualHint:
          "The browser did not allow automatic copying. The text below is selected: use your device's Copy command.",
        manualLabel: "Accountant request for manual copying",
        request:
          "Hello! I am setting up the establishment's NFC-e in MaWall. Please help me:\n1. Confirm CNPJ, state registration and SEFAZ NFC-e accreditation.\n2. Obtain a valid A1 certificate for the establishment and learn how to enter its password securely.\n3. Obtain separate CSC and ID values for testing and production. In SP: NFC-e portal, Gerenciar Cód Segurança menu.\n4. Confirm the tax regime, product tax codes, series and next receipt number, considering the previous issuer.\n5. Confirm the conditions for switching from tests with no fiscal validity to production after SEFAZ authorization and stored XML for the same CNPJ.\nThis checklist contains no credentials. Please advise on a secure channel for certificates, passwords and CSC.",
      },
      stepsLabel: "Fiscal setup steps",
      steps: {
        company: "Company",
        credentials: "Certificate and CSC",
        activate: "Test and enable",
      },
      back: "Back",
      next: "Continue",
      saveReminder: "Save each step's changes before continuing.",
      accountantTitle: "Accountant's fiscal codes",
      advancedTitle: "Advanced fiscal settings",
      advancedSummary: "Series {{series}} · {{environment}}",
      accountantHint:
        "Your accountant can provide a spreadsheet to import all codes at once. You can also confirm codes by category; products inherit them.",
      credentialsTitle: "Certificate and security code",
      testHint:
        "After enabling issuance in the test environment, complete a test bill through the normal table, counter or delivery flow. In Daily receipts, confirm the SEFAZ-authorized status and download the XML for the same CNPJ. Tests have no fiscal validity. This proof and branch approval are required before enabling production.",
      noCsc: "I don't have a CSC. How do I get one?",
      cscHelp:
        "In Sao Paulo, open the SEFAZ NFC-e portal and find Gerenciar Cód Segurança. Access depends on company accreditation. Ask your accountant to obtain test and production codes.",
      cscLink: "Open the official SEFAZ-SP portal",
      ownCertificate:
        "The A1 and CSC must belong to this branch's CNPJ. A software company's certificate cannot replace each restaurant's own certificate.",
      providerPending:
        "The MaWall team is still preparing the issuer connection. You do not need to configure tokens.",
      companyLookup: "Look up CNPJ details",
      companyLookupHint: "Fills empty fields. Review before saving.",
      companyFound:
        "Details found. Review the address, state registration and tax regime with your accountant, then save.",
      companyFailed:
        "Could not look up this CNPJ. You can enter the details manually.",
    },
    activation: {
      title: "Turn on the tax receipt",
      intro:
        "The certificate, the password and the CSC go straight to Focus NFe, the issuer. MaWall stores none of them.",
      certificate: "A1 digital certificate (.pfx)",
      certificateHint: "The file the certificate authority delivered.",
      certificateChosen: "File: {{name}}",
      password: "Certificate password",
      cscId: "CSC ID (test)",
      cscCode: "CSC (test)",
      cscHint: "Generated on your state's SEFAZ website. Ask your accountant.",
      productionToggle: "I also have the production CSC",
      cscProductionId: "CSC ID (production)",
      cscProductionCode: "CSC (production)",
      validate: "Validate without registering",
      register: "Register at Focus",
      update: "Update at Focus",
      validated: "Focus accepted the data. Nothing was registered yet.",
      registered: "Certificate and branch details registered with the issuer.",
      validUntil: "Certificate valid until {{date}}.",
      cnpjMismatch:
        "Warning: the certificate belongs to another CNPJ. SEFAZ will refuse the receipts.",
      tokenTitle: "Company token on the server",
      tokenReady: "{{environment}}: ready",
      tokenMissing: "{{environment}}: {{name}} still missing (MaWall team)",
      companyRef: "Company at Focus: {{ref}}",
      enable: "Enable issuance · {{environment}}",
      disable: "Turn off tax receipt",
      enabled:
        "Production issuance enabled. Follow authorizations and XML files in Daily receipts.",
      enabledTest:
        "Test issuance enabled. Test receipts have no fiscal validity; production remains separate.",
      disabled:
        "Automatic issuance disabled. New receipts will not be issued automatically.",
      enabledSince: "On since {{date}}.",
      disableHint: "A receipt already on its way finishes normally.",
      notReady: "Solve what is missing above to turn it on.",
      readOnly: "Whoever manages settings turns the receipt on.",
      failed: "Could not finish. Try again.",
    },
    voids: {
      title: "Advanced: void unused numbers",
      intro:
        "Use only for a numbering gap confirmed with your accountant. This does not cancel issued receipts. The server determines the current year for this branch.",
      range: "Number range",
      series: "Series",
      first: "First number",
      last: "Last number",
      reason: "Reason for SEFAZ",
      hint: "15 to 255 characters. Confirm the series and range with your accountant.",
      review: "Review number void",
      confirmRange:
        "Void numbers {{firstNumber}} to {{lastNumber}} in series {{series}}?",
      irreversible:
        "If SEFAZ authorizes this request, these numbers cannot be used. This operation cannot be undone.",
      confirm: "Confirm number void",
      back: "Go back and review",
      readOnly: "Only users who manage settings can request number voids.",
      loading: "Loading number voids…",
      refresh: "Refresh history",
      empty: "No number voids requested for this branch.",
      failed:
        "Could not complete the operation. Check the history before trying again.",
      record:
        "{{year}} · Series {{series}} · {{firstNumber}} to {{lastNumber}}",
      protocol: "Protocol: {{protocol}}",
      reconcile: "Check result with SEFAZ",
      retry: "Try again",
      retryTitle: "Review resending the rejected range",
      retryHint:
        "Confirm that the rejection cause was corrected. The same numbers, year and reason from this request will be sent.",
      retryConfirm: "Confirm resubmission",
      xml: "Download number void XML",
      truncated: "Showing the latest 100 requests.",
      status: {
        PROCESSING: "Processing",
        UNKNOWN: "Uncertain result",
        AUTHORIZED: "Numbers voided",
        REJECTED: "Rejected",
      },
      result: {
        PROCESSING: "Request processing. Check its result in the history.",
        UNKNOWN:
          "The response is still uncertain. Check the history; do not change the range to force another submission.",
        AUTHORIZED: "SEFAZ authorized this number range void.",
        REJECTED:
          "SEFAZ rejected the number void. Review the reason in the history with your accountant.",
      },
    },
    alerts: {
      title: "Fiscal attention",
      intro: "Certificate and receipts that need attention in this branch.",
      refresh: "Refresh alerts",
      loading: "Checking fiscal status…",
      failed: "Could not refresh alerts. Try again.",
      clear: "No fiscal alerts in this check.",
      checkedAt: "Checked at {{date}}.",
      truncated: "More receipts need checking. These totals are partial.",
      renew: "Update certificate",
      codes: {
        CERTIFICATE_EXPIRED: "Certificate expired",
        CERTIFICATE_EXPIRING: "Certificate expires in {{days}} days",
        DOCUMENTS_REJECTED: "Rejected receipts: {{count}}",
        DOCUMENTS_REPEATEDLY_REJECTED:
          "Repeatedly rejected receipts: {{count}}",
        DOCUMENTS_PENDING: "Pending receipts: {{count}}",
        DELIVERY_AWAITS_RECIPIENT: "Deliveries awaiting CPF/CNPJ: {{count}}",
        XML_MISSING: "Receipts without archived XML: {{count}}",
        XML_STORAGE_UNAVAILABLE: "XML archive unavailable",
      },
      hints: {
        CERTIFICATE_EXPIRED:
          "Upload the renewed A1 certificate in the setup assistant before issuing more receipts.",
        CERTIFICATE_EXPIRING:
          "Arrange renewal and update the A1 certificate in the setup assistant.",
        DOCUMENTS_REJECTED:
          "Check the reason in Daily receipts and correct the details before reissuing.",
        DOCUMENTS_REPEATEDLY_REJECTED:
          "Ask your accountant to check the fiscal codes; retrying without corrections may lead to another rejection.",
        DOCUMENTS_PENDING:
          "Track the receipts in the list. Contact support if they remain pending.",
        DELIVERY_AWAITS_RECIPIENT:
          "Open the bill in Bills or from its delivery and enter the recipient's CPF/CNPJ in the Tax receipt section to allow issuance. If you do not have access, ask a bill manager.",
        XML_MISSING:
          "The accountant package requires all XML files to be archived. Contact support.",
        XML_STORAGE_UNAVAILABLE:
          "The MaWall team needs to restore secure XML archiving.",
      },
    },
    email: {
      open: "Send by email",
      recipient: "Customer email",
      send: "Send receipt",
      sending: "Sending…",
      queued:
        "Delivery requested from the issuer. Delivery depends on the email service.",
      failed: "Could not request delivery. Try again.",
    },
    emission: {
      reviewTitle: "Review required",
      reviewRetry: "Retry after review",
      reviewRetryHint:
        "After checking the sale and tax configuration, confirm the new attempt. The system will validate the data and may send the receipt to the issuer. If anything still prevents it, the receipt will remain under review.",
      reviewRetryConfirm: "Confirm new attempt",
      reviewRetryCancel: "Cancel attempt",
      reviewUnknown:
        "This attempt's data needs review before it can be sent again.",
      reviewHelp:
        "Ask the person responsible for tax operations to review this attempt and check its result with the issuer. Automatic resubmission is paused.",
      authorized: "Receipt authorized. Check the updated document.",
      contingency:
        "Receipt in contingency, without final authorization yet. Check the printing instructions.",
      pending:
        "Issuance has not been confirmed. Check the receipt status before trying again.",
      dispatchExpired:
        "This attempt expired before sending. The receipt is still pending another attempt.",
      awaitsRecipient:
        "The receipt is waiting for the customer's CPF or CNPJ. Check the recipient on this bill.",
      waiting:
        "The receipt is waiting for the sale to meet issuance conditions. Check the bill status.",
      skipped:
        "The receipt was not resent. Check its status and contact the person responsible for tax operations if needed.",
      alreadyDone:
        "This attempt already has a recorded result. Check the receipt's current status.",
    },
    documents: {
      monthlyTitle: "Accountant monthly archive",
      monthlyHint:
        "All receipts for the branch month. The ZIP includes XML files, CSV and a file manifest; the package is withheld if a required XML file is missing.",
      month: "Reference month",
      monthlyCsv: "Download monthly CSV",
      monthlyZip: "Download XML and CSV (ZIP)",
      exported: "File prepared. Check your browser downloads.",
      title: "Receipts of the day",
      intro:
        "Every receipt of the branch on the chosen day, with the receipt link for the customer.",
      day: "Day",
      empty: "No receipts on this day.",
      loading: "Reading receipts…",
      loadFailed: "Could not read the receipts.",
      truncated: "Showing the first {{count}} receipts of the day.",
      csv: "Download accountant CSV",
      columns: {
        time: "Time",
        number: "Number",
        total: "Amount",
        status: "Status",
        actions: "Actions",
      },
      totals: "{{count}} receipts · {{total}}",
      status: {
        PENDING: "Queued",
        PROCESSING: "Sending",
        AUTHORIZED: "Authorized",
        CONTINGENCY: "In contingency",
        REJECTED: "Refused",
        DENIED: "Denied",
        CANCELLED: "Cancelled",
        DISCARDED: "Discarded",
      },
      environment: { HOMOLOGACAO: "test", PRODUCAO: "production" },
      open: "Open receipt",
      cancel: "Cancel",
      cancelLeft: "Cancel ({{minutes}} min)",
      cancelReason: "Cancellation reason",
      cancelHint: "15 to 255 characters. It goes to SEFAZ.",
      cancelConfirm: "Confirm cancellation",
      cancelBack: "Back",
      cancelled: "Receipt cancelled.",
      reissue: "Send again",
      failed: "Could not finish. Try again.",
    },
    bill: {
      loadFailed: "Could not check this bill's fiscal receipt.",
      retry: "Check again",
      title: "Tax receipt",
      test: "test",
      recipientLabel: "CPF or CNPJ on the receipt (optional)",
      recipientHint:
        "Required for delivery. Once the receipt is issued, it no longer changes.",
      recipientInvalid: "Invalid CPF or CNPJ. Check the numbers.",
      recipientSave: "Add to receipt",
      recipientSaved: "CPF saved for this bill's receipt.",
      recipient: "On the receipt: {{kind}} {{value}}",
      issuing: "Issuing the tax receipt…",
      slow: "The receipt is taking long. It shows up in Receipts of the day when issued.",
      status: {
        AUTHORIZED: "Receipt no. {{number}} authorized",
        CONTINGENCY: "Receipt no. {{number}} in contingency",
        REJECTED: "SEFAZ refused the receipt",
        DENIED: "SEFAZ denied the receipt",
        CANCELLED: "Receipt cancelled",
        DISCARDED: "This bill did not generate a receipt",
      },
      providerPrintHint:
        "Open the original Focus DANFE, print it, and check the paper before confirming.",
      providerPrintWaiting:
        "The original DANFE is not available yet. Waiting for the provider; retry from the receipt if the wait continues.",
      providerPrint: "Open original DANFE to print",
      paperConfirmed: "I confirmed the paper was printed",
      paperRecorded: "Printing confirmed on this register.",
      contingencyHint:
        "SEFAZ was offline. Print and hand it over: the confirmation arrives on its own.",
      print: "Print receipt",
      whatsapp: "Send via WhatsApp",
      whatsappText: "Your tax receipt: {{link}}",
      open: "Open receipt",
      reissue: "Send again",
      dismiss: "Not now",
      autoPrint:
        "Open the receipt print preview automatically on this register",
      failed: "Could not finish. Try again.",
    },
    danfe: {
      title:
        "DANFE NFC-e - Auxiliary Document of the Electronic Consumer Invoice",
      cnpj: "CNPJ {{cnpj}}",
      ie: "IE {{ie}}",
      homologation: "ISSUED IN TEST ENVIRONMENT - NO TAX VALUE",
      contingency: "ISSUED IN CONTINGENCY - pending authorization",
      itemCount: "Total items",
      gross: "Total amount",
      discount: "Discount",
      other: "Surcharges",
      total: "Amount due",
      change: "Change",
      taxes: "Total taxes (Federal Law 12.741/2012): {{value}}",
      consult: "Look up by Access Key",
      consumer: "CONSUMER {{kind}}: {{value}}",
      noConsumer: "CONSUMER NOT IDENTIFIED",
      number: "NFC-e no. {{number}} Series {{series}} {{date}}",
      protocol: "Authorization protocol: {{protocol}}",
      authorizedAt: "Authorization date: {{date}}",
      qrAlt: "Tax receipt QR Code",
    },
    errors: {
      FISCAL_SNAPSHOT_LEGACY_REVIEW:
        "This older attempt lacks the original data required for safe resubmission. Ask the person responsible for tax operations to check the result with the issuer.",
      FISCAL_SNAPSHOT_INVALID:
        "The tax data stored for this attempt is inconsistent. Ask the person responsible for tax operations and support to review the record before resubmitting.",
      FISCAL_SNAPSHOT_PERIOD_CHANGED:
        "The tax validity period changed since this attempt. Ask the person responsible for tax operations to review the original data before resubmitting.",
      FISCAL_SNAPSHOT_ISSUER_CHANGED:
        "The issuer or tax environment changed since this attempt. Ask the person responsible for tax operations to check the result with the original issuer.",
      FISCAL_SNAPSHOT_SALE_CHANGED:
        "The sale data changed since this attempt. Ask the person responsible for tax operations to review the sale and receipt before resubmitting.",
      FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE:
        "The original tax configuration for this attempt could not be confirmed. Ask the person responsible for tax operations and support to review the record.",
      FISCAL_NUMBER_VOID_INVALID:
        "Check the series, numbers and 15 to 255 character reason.",
      FISCAL_NUMBER_VOID_RETRY_NOT_ALLOWED:
        "Only a rejected request can be resubmitted. Check its current result.",
      FISCAL_NUMBER_VOID_YEAR_CLOSED:
        "The request year has ended. Ask your accountant for guidance.",
      FISCAL_NUMBER_VOID_ATTEMPTS_EXHAUSTED:
        "The attempt limit was reached. Contact support.",
      FISCAL_NUMBER_VOID_PROFILE_CHANGED:
        "The branch setup changed. Review the request with support before continuing.",
      FISCAL_NUMBER_VOID_OVERLAP:
        "This range overlaps an existing request. Check the history.",
      FISCAL_NUMBER_VOID_NUMBER_USED:
        "This range contains a number already in use. Review the numbering with your accountant.",
      FISCAL_NUMBER_VOID_UNAVAILABLE:
        "The service is unavailable. Check the history before trying again.",
      FISCAL_NUMBER_VOID_NOT_FOUND: "Number void not found in this branch.",
      FISCAL_NUMBER_VOID_XML_PENDING:
        "The number void XML is not available yet. Check the result again.",
      FISCAL_NUMBER_VOID_XML_UNAVAILABLE:
        "Could not retrieve the number void XML. Contact support.",
      FISCAL_NUMBER_VOID_DISABLED:
        "Number voids are not enabled for this branch. Check setup and contact support.",
      FISCAL_COMPANY_LOOKUP_INVALID:
        "Lookup accepts a 14-digit CNPJ. If your CNPJ contains letters, enter the details manually.",
      FISCAL_COMPANY_LOOKUP_NOT_FOUND:
        "CNPJ not found. Check the number or enter the details manually.",
      FISCAL_COMPANY_LOOKUP_UNAVAILABLE:
        "CNPJ lookup is unavailable. Try again or enter the details manually.",
      FISCAL_EXPORT_XML_PENDING:
        "Some receipts do not have archived XML yet. Wait for file recovery before downloading the ZIP.",
      FISCAL_EXPORT_XML_UNAVAILABLE:
        "Could not read archived XML files. Try again or contact support.",
      FISCAL_EXPORT_INVALID_DOCUMENT:
        "A receipt has inconsistent export data. Contact support.",
      FISCAL_EXPORT_TOO_LARGE:
        "This month's volume exceeds the export limit. Request the complete archive from support.",
      FISCAL_MONTH_INVALID: "Choose a valid month.",
      FISCAL_DANFE_NOT_PRINTABLE:
        "Only an authorized receipt has a DANFE to print.",
      FISCAL_DANFE_UNAVAILABLE:
        "Could not build the DANFE. Open the receipt on the Focus page.",
      FISCAL_RECIPIENT_INVALID: "Invalid CPF or CNPJ. Check the numbers.",
      FISCAL_RECIPIENT_LOCKED:
        "This bill's receipt was already issued; the CPF no longer changes.",
      FISCAL_RECIPIENT_NOT_APPLICABLE:
        "This bill will not generate a tax receipt.",
      FISCAL_COMPANY_INVALID:
        "Focus refused the registration. Check the marked fields.",
      FISCAL_CERTIFICATE_REJECTED:
        "Focus refused the certificate. Check the file, the password and the validity.",
      FISCAL_PROVIDER_ACCOUNT_MISSING:
        "MaWall's Focus account is not configured yet. Contact support.",
      FISCAL_PROVIDER_ACCOUNT_REJECTED:
        "Focus refused MaWall's account. Contact support.",
      FISCAL_PROVIDER_UNAVAILABLE: "Could not reach Focus now. Try again.",
      FISCAL_COMPANY_CHANGED:
        "The Focus registration just changed. Reload and check.",
      FISCAL_NOT_READY: "Solve what is missing before turning the receipt on.",
      FISCAL_CANCEL_REASON_INVALID:
        "Write the cancellation reason (15 to 255 characters).",
      FISCAL_NOT_CANCELLABLE: "Only an authorized receipt can be cancelled.",
      FISCAL_CANCEL_WINDOW_CLOSED:
        "The 30-minute window has passed. Talk to your accountant.",
      FISCAL_CANCEL_REFUSED: "SEFAZ refused the cancellation.",
      FISCAL_CANCEL_PENDING: "SEFAZ did not answer. Try cancelling again.",
      FISCAL_DOCUMENT_BUSY:
        "Another attempt is in progress. Wait and check the receipt status.",
      FISCAL_ATTEMPTS_EXHAUSTED:
        "This bill has tried the receipt too many times. Contact support.",
      FISCAL_DOCUMENT_NOT_FOUND: "Receipt not found in this branch.",
      ACTIVE_BRANCH_REQUIRED: "Choose a branch to manage the tax receipt.",
      FISCAL_PROFILE_INVALID: "Check the marked fields.",
      FISCAL_PRODUCTION_CLOSED:
        "Production not released yet. The branch stays in test.",
      FISCAL_ENABLED_PROFILE_LOCKED:
        "With the receipt on, these details change through the assistant.",
      FISCAL_CODES_INVALID: "Check the marked codes.",
      FISCAL_CATEGORY_NOT_FOUND:
        "This category no longer exists at this branch.",
      FISCAL_PRODUCT_NOT_FOUND: "This product no longer exists at this branch.",
      FISCAL_POSTAL_CODE_INVALID: "The postal code has 8 digits.",
      FISCAL_POSTAL_CODE_NOT_FOUND:
        "Postal code not found. Check it or fill in by hand.",
      FISCAL_POSTAL_CODE_UNAVAILABLE:
        "The postal code lookup did not answer. Try again or fill in by hand.",
      FISCAL_CSV_INVALID: "The file has lines to fix. Nothing was saved.",
      FISCAL_CSV_CHANGED:
        "The file changed since the preview. Choose the file again.",
      FISCAL_CODES_CONFLICT:
        "Someone else changed the codes just now. Open again.",
      FISCAL_STORAGE_REJECTED:
        "Some tax data is out of format. Check and save.",
      IDEMPOTENCY_COMMAND_PENDING:
        "Still saving the previous tap. Tap again in a moment.",
      IDEMPOTENCY_COMMAND_STILL_PENDING:
        "Still saving the previous tap. Tap again in a moment.",
      IDEMPOTENCY_OUTCOME_UNKNOWN:
        "Could not tell whether it saved. Tap again to check.",
      IDEMPOTENCY_KERNEL_UNAVAILABLE:
        "The server did not answer. Tap again; nothing saves twice.",
    },
  },
} as const;

export default enUSFiscal;
export type EnUSFiscalResource = typeof enUSFiscal;
