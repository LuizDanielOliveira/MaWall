/*
 * Part "privacy" of the en-US catalog: data-subject rights for the people
 * who WORK here, staff and couriers. Same keys as `pt-BR.privacy.ts`, out of
 * the core for the same reason; `components/privacy/privacy-locale.ts`
 * registers both languages when the privacy code arrives.
 */
import type { PrivacyResource } from "./pt-BR.privacy";

const enUSPrivacy: PrivacyResource = {
  privacy: {
    common: {
      close: "Close",
      cancel: "Cancel",
      export: "Export my data",
      exporting: "Exporting…",
      exportDone:
        "File generated. It has left the system: hand it only to the data subject.",
      retry: "Try again",
      saving: "Saving…",
      processing: "Working…",
      anonymizeConfirm: "Anonymize permanently",
      confirmLabel: "Confirmation",
      confirmHint: 'Type "{{name}}" exactly to enable the button.',
      reasonLabel: "Reason for the request",
      reasonHint:
        "At least 10 characters. It stays in the audit trail and is the only possible answer to “why did this person disappear from the list?” months later.",
      none: "None",
      never: "Never",
      yes: "Yes",
      no: "No",
    },
    me: {
      title: "My data",
      subtitle:
        "What this system stores about you, and what you can fix yourself.",
      loadError: "Your data could not be read right now.",
      identityTitle: "Identification",
      name: "Name",
      email: "Email",
      roles: "Roles",
      since: "Registered on",
      lastLogin: "Last sign-in",
      permissions: "Permissions",
      accessTitle: "Access",
      activeSessions: "Active sessions",
      mfa: "Second factor",
      devices: "Devices receiving alerts",
      workTitle: "Recorded work",
      ordersCreated: "Orders placed",
      registersOpened: "Cash registers opened",
      auditRows: "Acts in the trail",
      correctTitle: "Correct my name",
      correctBody:
        "Name only. Email is the login identifier: changing it drops the session and revokes account links, so it goes through an administrator, with a second factor.",
      nameLabel: "Name",
      nameHint: "Between 2 and 100 characters.",
      saveName: "Correct name",
      nameSaved:
        "Name corrected to “{{name}}”. The header will show it on your next sign-in.",
      nameUnconfirmed:
        "The server replied but did not confirm the name sent. Check the value before trying again.",
      exported: "File generated with your data.",
    },
    user: {
      export: "Export data",
      anonymize: "Anonymize",
      anonymizeTitle: "Anonymize staff member",
      anonymizeSubtitle: "Erasure of {{name}}'s personal data.",
      reasonWhy:
        "Anonymization is irreversible and takes the person offline. The written reason stays in the trail next to whoever ran it.",
      consequenceIdentity:
        "Name and email are replaced by markers; the user row remains, with nobody behind it.",
      consequenceSessions:
        "Sessions, devices and second factor are deleted, and pending account links are revoked.",
      consequenceAudit:
        "The audit trail stays: it is the authorship of every money movement this person recorded.",
      consequenceIrreversible: "There is no undo.",
    },
    courier: {
      export: "Export data",
      anonymize: "Anonymize",
      anonymizeTitle: "Anonymize courier",
      anonymizeSubtitle: "Erasure of {{name}}'s personal data.",
      reasonWhy:
        "The courier has no login here: the restaurant acts on their behalf, for a request that arrived from outside. The written reason is the only record of HOW the request arrived — “asked by phone today”, “asked at the end of the shift”.",
      consequenceIdentity:
        "Name, phone, document, plate and team notes are replaced by markers.",
      consequenceRuns: "Open run links are deleted.",
      consequenceDeliveries:
        "Completed deliveries stay: they are evidence of service rendered and of money still owed.",
      consequenceIrreversible: "There is no undo.",
    },
    refusal: {
      confirmationMismatch:
        "The confirmation must repeat the data subject's name exactly.",
      self: "Nobody anonymizes their own identity: the record of the act would be attributed to the identity the act just erased. Ask another administrator.",
      legalHold:
        "There is an active legal hold on this account. Anonymization can only happen after it is released — and the refusal was recorded in the trail.",
      openCashRegister:
        "This person has {{total}} open cash register(s). Close it first: the closing count needs the author of the opening.",
      openOrders:
        "This person has {{total}} open order(s) placed by them. Close or transfer the service first.",
      deliveryInFlight:
        "This courier has {{total}} delivery(ies) on the road. Whoever holds the customer's order must keep a name until it arrives.",
      awaitingReturn:
        "This courier delivered {{total}} order(s) and has not confirmed the return. Close the shift settlement first.",
      lostRace:
        "The record changed during anonymization and nothing was written. Try again.",
      unconfirmed:
        "The server replied without confirming the anonymization. Reload and check before repeating.",
      unknown: "The data-subject request could not be completed.",
    },
    report: {
      title: "Anonymization complete",
      subtitle: "Executed at {{at}}.",
      redacted:
        "{{resource}}: {{total}} record(s) with the personal data erased.",
      deleted: "{{resource}}: {{total}} record(s) deleted.",
      revoked: "{{resource}}: {{total}} record(s) revoked.",
      remaindersTitle: "What stayed, and why",
      remainder: "{{resource}}: {{total}} record(s)",
    },
  },
};

export default enUSPrivacy;
