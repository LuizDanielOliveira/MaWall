/*
 * "managerApproval" part of the en-US catalog: the box where the manager
 * confirms an adjustment on the cashier's device (11/11/2026). Outside the
 * core and outside `LOCALE_PARTS`: it arrives with the box itself
 * (`components/manager-approval`). Messages of up to 2 lines.
 */
const enUSManagerApproval = {
  managerApproval: {
    region: "Manager confirmation",
    whatDiscount: "Discount of {{amount}} · {{why}}",
    whatFee: "Delivery fee: {{amount}} (was {{was}})",
    whatService: "Service: {{pct}}%",
    hint: "The manager confirms with the app code.",
    youChip: "You",
    hintSelf: "Type the code from your app.",
    codePlaceholderSelf: "Your code",
    codeAriaSelf: "The 6-digit code from your app",
    errCodeSelf: "The code does not match. Check the code in your app.",
    errSelfLockedFor: "Your access locked after wrong codes: try in {{minutes}} min.",
    errSelfThrottle: "Too many codes in one minute. Wait a moment and type again.",
    errNoMfaSelf: "You have no code app. Set it up in Settings › My security.",
    errLockedDaily: "This manager's approvals are locked for security. They unlock by signing in to their account.",
    who: "Who confirms",
    codePlaceholder: "Code",
    codeAria: "6-digit code from {{name}}",
    cancel: "Cancel",
    confirm: "Confirm",
    loading: "Looking for managers…",
    noneFound: "No one in this store has the code app.",
    noneWhere: "Set up the code app in Settings › My security.",
    back: "Back",
    retry: "Try again",
    errDigits: "The code has 6 digits (the one in the manager's app).",
    errCode: "The code does not match. Ask the manager for a new code.",
    errUsed: "That code was already used. Wait for the next one in the app.",
    errBusy: "Another approval for this manager is in progress. Try again.",
    errLocked: "Approvals locked for a while. Try again shortly.",
    errLockedFor: "Approvals locked for {{name}}: try in {{minutes}} min.",
    errLacks: "{{name}} cannot approve discounts.",
    errLacksFee: "{{name}} cannot approve the fee.",
    errLacksService: "{{name}} cannot approve the service.",
    errNoMfa: "{{name}} has no app set up.",
    errGone: "This manager is no longer in this store.",
    errNetwork: "No connection to the server. Try again.",
    errRefused: "The server refused the confirmation. Try again.",
    errAmount: "Amount outside what the manager can approve. Check the adjustment.",
    errAction: "The server did not recognize this adjustment. Refresh the screen.",
    errBranch: "Pick the branch before asking the manager.",
    errUnavailable: "Manager approval is down. Try again shortly.",
  },
} as const;

export default enUSManagerApproval;
