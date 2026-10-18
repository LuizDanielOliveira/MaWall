export default {
  common: {
    start: "Start here",
    open: "Open",
    loading: "Loading the controls for this task…",
    topics: "Help with specific controls",
    live: {
      loading: "Checking current status…",
      unread: "Status not confirmed",
      retry: "Check again",
      products: "Products with codes",
      requirements: "Requirements to review",
      environment: {
        HOMOLOGACAO: "Homologation · tests",
        PRODUCAO: "Production · real receipts",
      },
      fiscal: {
        ENABLED: "Issuance enabled",
        READY_TO_ENABLE: "Ready to enable",
        NOT_ENABLED: "Setup incomplete",
      },
      fiscalNext: {
        ENABLED:
          "Open the panel to track receipts, pending items and accountant files.",
        READY_TO_ENABLE:
          "Check the environment and review the confirmation before enabling.",
        NOT_ENABLED:
          "Open setup and resolve the requirements listed for this branch.",
      },
      account: {
        unavailable: "Connection unavailable",
        branch: "Select a branch",
        linked: "Account linked",
        pending: "Authorization pending",
        revoked: "Connection revoked",
        suspended: "Connection suspended",
        unlinked: "Account not linked",
      },
      accountEnvironment: {
        production: "Production",
        sandbox: "Test environment",
      },
      cardReady: "Card integration available on the account.",
      cardPending: "Card integration still needs setup.",
    },
  },
  guides: {
    "fiscal-regime": {
      title: "Tax regime",
      what: "This identifies the issuing company's tax regime, which determines how NFC-e codes and taxes are interpreted.",
      where: "Company profile and receipt taxation",
      how: "Select the regime confirmed by your accountant. It must match the company's fiscal registration, rather than the type of restaurant or an estimated turnover shown on screen.",
      impact:
        "The selection affects required tax fields. Changing the regime without updating related codes can prevent issuance or result in an incorrect classification.",
    },
    "auth-recovery": {
      title: "Recovery codes",
      what: "These provide an alternative when you lose access to your authenticator.",
      where: "Signing in to your personal account",
      how: "Keep the codes provided after activation somewhere separate from your authenticator device. Use a code when you need to recover access.",
      impact:
        "Generating a new list invalidates the previous one. Do not share these codes with the team: they allow access to your account.",
    },
    "fiscal-company": {
      title: "CNPJ and state registration",
      what: "These identify the company issuing the NFC-e. Looking up a CNPJ helps fill the record; it does not by itself confirm fiscal accreditation.",
      where: "Company step and receipt identification",
      how: "Use the issuing restaurant's CNPJ and check its name, address and state registration with the accountant. Also confirm NFC-e accreditation with the state's SEFAZ.",
      impact:
        "The receipt belongs to the registered company. Another company's certificate or an incomplete record may prevent issuance.",
    },
    "fiscal-certificate": {
      title: "A1 certificate and password",
      what: "The A1 file digitally identifies the company. Its password opens the file; it differs from your MaWall sign-in password.",
      where: "Certificate and CSC step",
      how: "Select the issuing company's .pfx or .p12 file and enter the password provided when it was issued. If you do not have it, contact the certificate owner or accountant.",
      impact:
        "The integration checks certificate details before using it. Do not share the file and password in support or help messages. Expired certificates need renewal.",
    },
    "fiscal-csc": {
      title: "CSC and CSC identifier",
      what: "The taxpayer security code and its identifier are provided by SEFAZ for NFC-e. They are not the Focus token or the certificate password.",
      where: "Certificate and CSC step, for the selected environment",
      how: "Obtain the CSC and identifier from the state's SEFAZ portal after accreditation, or ask your accountant. In São Paulo, find Gerenciar Código de Segurança in the NFC-e portal.",
      impact:
        "Use the pair for the correct environment. Homologation and production credentials should not be interchanged. An incorrect code can prevent receipt authorization.",
    },
    "fiscal-environment": {
      title: "Homologation and production",
      what: "Homologation validates the integration in a test environment. Production is the environment for legally valid fiscal receipts.",
      where: "Fiscal profile and issuance activation",
      how: "Complete the homologation details, validate an authorized receipt and check its document. Then configure production credentials and follow the activation checks.",
      impact:
        "Writing 'test' in a description does not turn production issuance into a test. Activate only in the intended environment with the issuing company's details.",
    },
    "fiscal-codes": {
      title: "Product codes and accountant spreadsheet",
      what: "Codes describe the classification and tax treatment of items sold. Suggestions need review by the person responsible for the accounts.",
      where: "Categories and items used in NFC-e",
      how: "Check NCM, CFOP and the other displayed fields with your accountant. For many categories, import the spreadsheet and review the preview before confirming its rows.",
      impact:
        "Incorrect codes can cause rejection or incorrect taxation. Confirm an import only after review; automatic suggestions do not replace that review.",
    },
    "fiscal-archive": {
      title: "Monthly CSV and XML",
      what: "CSV helps with reconciliation; the XML package contains documents available for accounting, including authorized number voids selected for the period.",
      where: "Receipts and accountant files",
      how: "Select the month and download the required file. Check pending notices and give the XML files to your accountant through your agreed channel.",
      impact:
        "Downloading CSV or ZIP does not send anything to your accountant or resolve pending receipts. XML is the electronic document; DANFE represents it for viewing and printing.",
    },
    "fiscal-void": {
      title: "Void unused numbers",
      what: "This informs SEFAZ that an unused number range will not be used. It differs from cancelling an already authorized receipt.",
      where: "NFC-e numbering for this branch and environment",
      how: "With your accountant, check the series, first and last numbers, and reason. Review the confirmation before sending. If the outcome is uncertain, use the offered lookup to reconcile the request.",
      impact:
        "A range authorized as void cannot be used for issuance. Unknown does not mean rejected; do not resend on your own. The system allows another attempt only in the explicitly indicated cases.",
    },
    "arrival-mode": {
      title: "Requested and effective mode",
      what: "The branch's selection is limited by what the account and environment permit. The effective mode shows what can work now.",
      where: "Sinapse planning for this branch",
      how: "Read the effective mode and any blocker explanation before selecting another mode. Enter the requested reason and save the revision.",
      impact:
        "Selecting a mode does not remove server limits or authorize new Sinapse actions. Changes apply according to the configuration actually accepted.",
    },
    "arrival-routing": {
      title: "Routing and courier capacity",
      what: "These parameters guide route calculations and the workload considered for each courier.",
      where: "Delivery planning and estimates",
      how: "Check the policies, limits and provider status shown in the panel. Record actual capacities and review the reason before saving.",
      impact:
        "Configuration influences subsequent plans. Read the displayed status for provider unavailability, limits or blockers; selecting an option does not prove the service is enabled.",
    },
    "team-users": {
      title: "User record and status",
      what: "Each record identifies a person who can access the system with their assigned roles.",
      where: "Individual account access",
      how: "Check the name, identifier and role in the form. Use the person's detail to review status and permitted actions. Follow the displayed first-sign-in guidance.",
      impact:
        "Credentials are personal. Blocking someone affects their access, while changing a role may affect other people using it.",
    },
    "team-roles": {
      title: "Roles and sensitive permissions",
      what: "A role groups the actions its users may perform. Viewing, creating, changing and administering are different permissions.",
      where: "Everyone assigned to the role",
      how: "Open the role matrix, read each permission's description and select only what is needed. Check sensitive permissions before saving.",
      impact:
        "Changing a role may grant or remove actions for several users. The interface and server continue to enforce permissions; hiding a button does not change authorization.",
    },
    "team-flags": {
      title: "Account features",
      what: "These control functionality available to the account, separately from individual permissions.",
      where: "The entire account, depending on the feature",
      how: "The area appears for people authorized to manage the account. Read the feature's description and consequences before changing it.",
      impact:
        "A change can affect several branches and users. Enabling a feature does not automatically grant every person the permissions required to use it.",
    },
  },
  "personal-security": {
    summary: "Protect your account",
    scope: "Security for your personal MaWall sign-in.",
    lead: "Protect your access before you need to recover it.",
    description:
      "Set up your authenticator and keep your recovery codes. Current status and each confirmation are shown inside the panel.",
    areas: {
      inicio: { label: "Overview", question: "How do I protect my access?" },
    },
    panels: {
      authentication: {
        title: "Authenticator and recovery",
        question: "How do I enable or review account protection?",
        where: "Your account, on every device",
        brief: "Second factor, setup key and codes to recover access.",
        saveHint:
          "Each action has its own confirmation. Closing this panel does not enable or disable protection.",
        help: {
          what: "The second factor asks for a temporary code in addition to your password. Recovery codes help if you lose access to your authenticator.",
          how: "Confirm your password, add the key or QR code to your authenticator and enter its six-digit code. Then keep your recovery codes somewhere safe.",
          impact:
            "Protection is enabled only after code confirmation. Generating new recovery codes invalidates the previous ones. Disabling protection requires confirmation. Support sessions cannot change your account security.",
        },
      },
    },
  },
  personalization: {
    summary: "Your operation's appearance",
    scope: "Branch color and device performance have different scopes.",
    lead: "A consistent identity and a comfortable workspace.",
    description:
      "Choose the branch's color and adjust effects for the device you are using. Preview the color before saving it.",
    areas: {
      inicio: {
        label: "Overview",
        question: "How would I like to use the dashboard?",
      },
    },
    panels: {
      color: {
        title: "System color",
        question: "Which color represents this branch?",
        where: "Branch dashboard and public store",
        brief: "Review light and dark previews before applying the color.",
        saveHint:
          "Previewing does not save. Use the color's save button to apply it to the branch.",
        help: {
          what: "The accent color identifies the branch in dashboard buttons and highlights, and in the public store.",
          how: "Choose a suggested color or enter a hexadecimal code. Review the preview and save. Restore lets you return to the default color.",
          impact:
            "The choice applies to the branch after saving. It also changes the appearance customers see in the public store; it does not change products, prices or orders.",
        },
      },
      performance: {
        title: "Light mode",
        question: "How can I make this device more comfortable?",
        where: "This device and browser only",
        brief:
          "Reduce visual effects when the device needs a lighter interface.",
        saveHint: "The light-mode choice applies immediately on this device.",
        help: {
          what: "Light mode reduces visual effects. Automatic chooses the presentation for the device; you can also turn it on or off manually.",
          how: "Choose Automatic, On or Off and check the status line to see which mode is currently in use.",
          impact:
            "The preference is local and does not change the team's devices. Features and permissions stay the same.",
        },
      },
    },
  },
  "alert-delivery": {
    summary: "Bring alerts to you",
    scope: "Notifications in this browser for your account.",
    lead: "Receive alerts without watching the screen.",
    description:
      "Enable notifications on this device and check the browser's permission. The panel explains blockers and the next available step.",
    areas: {
      inicio: {
        label: "Overview",
        question: "How do I receive alerts on this device?",
      },
    },
    panels: {
      notifications: {
        title: "Device notifications",
        question: "Can this browser notify me?",
        where: "Your account in this browser",
        brief: "Browser permission and external notification delivery.",
        saveHint:
          "Use the notification toggle and answer the browser's permission request.",
        help: {
          what: "External notifications deliver operational alerts to this device. Which alerts you receive depends on your account's permissions.",
          how: "Enable notifications and accept the browser prompt. If permission was denied, allow notifications in the browser's site settings and try again.",
          impact:
            "The choice applies to this browser. Turning it off does not resolve or delete operational alerts; they remain in the alert center according to your permissions.",
        },
      },
    },
  },
  "payment-account": {
    summary: "Receive and reconcile",
    scope: "Account, terminal and reconciliation for the current branch.",
    lead: "First the account. Then the terminal and reconciliation.",
    description:
      "Link the receiving account, choose the terminal used by the operation, and compare provider settlements with branch records.",
    areas: {
      inicio: {
        label: "Overview",
        question: "How does this branch receive payments?",
      },
    },
    panels: {
      account: {
        title: "Receiving account",
        question: "Which account receives payments?",
        where: "This branch's receipts",
        brief:
          "Mercado Pago account connection and status, verified by the server.",
        saveHint:
          "Linking, changing and unlinking have their own confirmations. Provider return messages are checked again.",
        help: {
          what: "The connection identifies the provider account used by this branch. The panel shows its actual status and selected environment.",
          how: "Check the account and environment before linking. Authorization opens at the provider and returns to MaWall. For protected actions, set up your second factor under My security first.",
          impact:
            "Changing the account changes where new payments are received and requires confirmation. Unlinking stops using that connection; it does not transfer funds already received.",
        },
      },
      terminal: {
        title: "Payment terminal",
        question: "Which device receives the operation's payments?",
        where: "Terminal payments at this branch",
        brief:
          "Find devices, identify the correct one and choose which stays active.",
        saveHint:
          "Searching only reads available devices. Pairing, activation and removal use their own buttons and confirmations.",
        help: {
          what: "Pairing associates a compatible terminal with the branch. The active device handles integrated charges that request a terminal.",
          how: "Link the account first. Then search for available devices, check the physical device identifier and choose the one for this branch.",
          impact:
            "Activating another terminal changes where subsequent integrated charges appear. Pairing does not prove a physical transaction: verify an authorized real operation before using it in service.",
        },
      },
      reconciliation: {
        title: "Settlement reconciliation",
        question: "Do the provider's settlements match branch records?",
        where: "This branch's receipt reports",
        brief: "Import the settlement report and review differences by day.",
        saveHint:
          "Check the file and use Import. The table shows the reconciliation outcome.",
        help: {
          what: "Reconciliation compares settlements reported by the provider with entries recorded by the branch.",
          how: "Export a compatible provider report, select it in the panel and review its period before importing. Use differences to investigate entries.",
          impact:
            "Importing records evidence for review. Differences are not automatically corrected, and this comparison does not move money.",
        },
      },
    },
  },
  fiscal: {
    summary: "Restaurant fiscal receipts",
    scope: "NFC-e and fiscal data for the current branch.",
    lead: "From setup to receipt, with every step explained.",
    description:
      "Register the company, connect its certificate and CSC, resolve requirements and validate issuance in homologation. Receipts and accountant files stay in the same panel.",
    areas: {
      inicio: {
        label: "Overview",
        question: "How do I prepare and track NFC-e receipts?",
      },
    },
    panels: {
      invoices: {
        title: "Setup and receipts",
        question: "What is missing for issuance, and how do I track receipts?",
        where: "This branch's NFC-e",
        brief:
          "Three-step setup, issued receipts, accountant files and numbering.",
        saveHint:
          "Each step has its own save action. Activation and fiscal operations require the confirmations shown in the panel.",
        help: {
          what: "This panel sets up the restaurant's NFC-e and tracks issuance. Its status depends on server checks and fiscal authority responses.",
          how: "Use the issuing company's details and A1 certificate with its password, CSC and identifier for the correct environment. Confirm the tax regime and product codes with your accountant. Resolve the setup requirements and validate in homologation before production.",
          impact:
            "Homologation is the test environment. Production issues real fiscal documents. Enabling automatic issuance affects subsequent eligible bill closures. Cancellation and number voiding have their own consequences and require review before sending.",
        },
      },
    },
  },
  "sinapse-arrival": {
    summary: "Arrivals and planning",
    scope: "Sinapse delivery rules for this branch.",
    lead: "Adjust planning to the operation you actually run.",
    description:
      "Review the permitted mode, operating times and capacities. See what is running and save without overwriting changes made by someone else.",
    areas: {
      inicio: {
        label: "Overview",
        question: "How should Sinapse support deliveries?",
      },
    },
    panels: {
      arrival: {
        title: "Arrival mode and rules",
        question: "How do I guide delivery planning?",
        where: "This branch's delivery planning",
        brief: "Effective mode, timing, quality, routing and courier capacity.",
        saveHint:
          "Review changes and enter a reason when requested. Groups indicate their own save buttons.",
        help: {
          what: "Rules describe the operation used in estimates and planning. The effective mode also depends on limits enabled for the account and environment.",
          how: "Start with the mode and check what the server permits. Adjust timing and capacities using operational data, read each policy's effect and save with the requested reason.",
          impact:
            "Changes influence subsequent planning. If someone else saves first, the panel reports a revision conflict so you can check the current values. This screen does not authorize actions above the permitted limit.",
        },
      },
    },
  },
  users: {
    summary: "Responsible access",
    scope: "People, roles and permitted account features.",
    lead: "Give each person the access they need.",
    description:
      "Register the team and review roles. Available options follow your user's permissions; account features are reserved for people authorized to manage them.",
    areas: {
      inicio: {
        label: "Overview",
        question: "Who can use each part of the system?",
      },
    },
    panels: {
      team: {
        title: "Team and permissions",
        question: "How do I organize the team's access?",
        where: "Account users, roles and features",
        brief:
          "People, role assignments and permissions for each responsibility.",
        saveHint:
          "Records and permission matrices have their own save actions. Review sensitive permissions before confirming.",
        help: {
          what: "A user identifies a person. A role groups read and change permissions. Account features control the functionality available to the tenant.",
          how: "Check roles and permissions before adding or editing a person. Review sensitive actions in the role matrix and save. Use the user detail for individual actions.",
          impact:
            "Changing a role may affect several people. Blocking a user affects their access. Reading a list does not authorize editing it; controls follow server permissions.",
        },
      },
    },
  },
  subscription: {
    summary: "Account plan and usage",
    scope: "Contract, periods and limits for the entire account.",
    lead: "Know your plan and track usage.",
    description:
      "Review your plan, deadlines and consumption using server data. Contract actions are available only to people authorized to manage the account.",
    areas: {
      inicio: {
        label: "Overview",
        question: "Which plan applies and how much has been used?",
      },
    },
    panels: {
      plan: {
        title: "Plan, periods and usage",
        question: "How do I track and manage the subscription?",
        where: "Subscription for the entire account",
        brief:
          "Current contract, access status, limits and actions available to the account owner.",
        saveHint:
          "Refresh only reads current data. Contract actions show their terms and require their own confirmation.",
        help: {
          what: "The panel brings together the subscription, contracted periods, limits and usage reported by the server.",
          how: "Review the plan, period and deadline notices. Use Refresh to read the latest status. If authorized, review each contract action's terms before confirming.",
          impact:
            "The subscription applies to the entire account. Plan changes and cancellation follow the terms and dates shown in the confirmation. Read access does not authorize contract changes.",
        },
      },
    },
  },
};
