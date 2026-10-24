import type { PlatformResource } from "./pt-BR.platform";
import commercialSubscription from "./en-US.commercial-subscription.ts";

/** English (US) — mesma arvore de chaves de pt-BR.platform. */
const enUSPlatform: PlatformResource = {
  ...commercialSubscription,
  platformPage: {
    lifecycle: {
      title: "Account state",
      subtitle:
        "Administrative access, subscription and data retention are separate decisions.",
      refresh: "Check state",
      unknown: "The account state could not be confirmed.",
      previous:
        "Showing the last confirmed reading. Refresh before reviewing an action.",
      loading: "Reading account state…",
      policy: "Retention policy",
      changed: "Last change",
      reasonCurrent: "Recorded reason",
      suspend: "Suspend access",
      resume: "Resume access",
      deactivate: "End contract",
      anonymize: "Anonymize personal data",
      stateActive: "Active",
      stateSuspended: "Suspended",
      stateInactive: "Contract ended",
      stateAnonymized: "Anonymized",
      choose: "Review this action",
      reason: "Reason (10–500 characters)",
      confirmation: "Type the exact confirmation",
      force: "Allow suspension with open cash registers or table sessions",
      forceHelp:
        "This choice does not close service or cancel the subscription.",
      review: "Review command",
      submit: "Confirm reviewed action",
      cancel: "Cancel review",
      invalid: "Check the reason and exact confirmation.",
      blocked: "Server-reported blockers",
      warnings: "Warnings before the action",
      irreversible: "This action is irreversible.",
      terminal:
        "Anonymized account: this page cannot restore or permanently delete it.",
      preserved: "Retained and out-of-scope data",
      preserve: "Retained",
      outOfScope: "Out of scope",
      fields: "Fields",
      legalHolds: "Active legal holds",
      live: "Observed operations",
      openRegisters: "Open cash registers",
      openSessions: "Open table sessions",
      paidTickets: "Paid public orders awaiting review",
      paidDeliveries: "Paid deliveries awaiting settlement",
      usersActive: "Active people",
      usersLocked: "People suspended by the platform",
      receipt: "Confirmed result",
      unchanged:
        "The account was already in this state; no new effect was applied.",
      restoredUsers: "Accesses restored",
      lockedUsers: "Accesses suspended",
      revokedSessions: "Sessions revoked",
      cancelledSubscriptions: "Subscriptions cancelled",
      subscriptionNotRestored:
        "This action does not restore a cancelled subscription.",
      affectedRows: "Affected records by model",
      reviewTarget: "Check the account, action and reason before confirming.",
      unavailable: "This action is unavailable for the confirmed state.",
      noReason: "No reason recorded",
      noChange: "No change recorded",
      noFields: "No fields listed",
      denied: "Access to this reading is not authorized.",
    },
    redesign: {
      operation: "Operations",
      clients: "Clients",
      activity: "Activity",
      newClient: "New client",
      outbox: "Review messages",
      queue: "Review queue",
      platform: "Platform",
      skip: "Skip to content",
      navigation: "Platform navigation",
      theme: "Appearance",
      light: "Light",
      dark: "Dark",
      system: "System",
      overview: "Overview",
      people: "People and access",
      commercial: "Commercial",
      onboarding: "Onboarding",
      integrations: "Integrations",
      account: "Account state",
      backClients: "Back to clients",
      notFound: "Page not found",
      notFoundBody: "Choose a platform destination to continue.",
      loading: "Loading",
      updating: "Refreshing",
      confirmed: "Reading confirmed",
      previousError: "Previous snapshot · refresh failed",
      readError: "Reading unavailable",
      unknown: "Unconfirmed",
      search: "Search name or identifier",
      condition: "Condition",
      sort: "Sort",
      all: "All clients",
      review: "Needs review",
      blocked: "Commercial access blocked",
      unconfirmed: "Reading not currently confirmed",
      az: "Name A–Z",
      za: "Name Z–A",
      clearFilters: "Clear filters",
      filteredEmpty: "No clients match these filters",
      client: "Client",
      plan: "Plan and subscription",
      access: "Commercial access",
      expiry: "Period end",
      counts: "Branches / people",
      readings: "Readings",
      open: "Open client",
      effective: "Allowed",
      denied: "Blocked",
      clientCount: "{{count}} clients in this reading",
      newResults: "A new reading is available.",
      applyResults: "Apply update",
      portfolioScope: "Registered platform accounts, across all states.",
      operationIntro: "Review the context before taking action.",
      attention: "Items to review",
      coverage: "Reading coverage",
      commercialReview: "Review commercial conditions and account state",
      queueReview: "Inspect the backlog and queue groups",
      outboxReview: "Inspect messages and action availability",
      queueScope:
        "Backlog: {{total}} envelopes. Manual groups in the sample: {{groups}}.",
      partial:
        "Partial reading: the sample does not represent the entire backlog.",
      queueComplete: "Scan complete for this snapshot.",
      noGlobalHealth:
        "Readings have separate scopes. The stream does not confirm the health of all operations.",
      notConsulted: "Not queried in this context",
      activityScope:
        "Up to 40 events observed in this session. No recoverable history; /platform routes are excluded. Guard refusals and rolled-back transactions may not emit events.",
      activityOffline: "No stream coverage. Traffic is unknown.",
      activityEmpty: "No events received in the observed window.",
      observedRate: "{{count}} events in the last observed second",
      eventTime: "Event time",
      method: "Method",
      route: "Route",
      status: "HTTP status",
      duration: "Duration",
      delivery: "Creation and delivery",
      dataStep: "Account details",
      accessStep: "Initial access",
      reviewStep: "Review",
      resultStep: "Result",
      next: "Continue",
      previous: "Previous",
      uncertain: "Result not yet confirmed. Check the attempt before retrying.",
      runNotFound:
        "Attempt not yet found. This does not confirm creation failed; check again.",
      inspectConflict: "Inspect the attempt identified by the server",
      conflictRun:
        "The server identified another attempt for this email: {{id}}. Verify its target before continuing.",
      deliverySent: "Invitation sent to {{recipient}}.",
      deliveryOther: "Account confirmed. Invitation delivery: {{status}}.",
      journal: "Inspect creation attempt",
      runId: "Attempt identifier",
      reviewProvision:
        "Review the details. Creating the account issues an invitation and may require MFA.",
      retryExact: "Resume the same attempt",
      memoryOnly:
        "Recovery is available in this session; browser storage may be unavailable.",
      resetResult: "Link for {{email}}, valid until {{expires}}.",
      readOnlyRoles: "Displayed roles reflect current permissions.",
      accountOperation: "Account operation",
      noPeople: "No people in this reading.",
      identityMismatch:
        "The response does not match the attempt target. Refresh the reading.",
    },
    commands: {
      review: "Review change",
      submitting: "Submitting attempt",
      uncertain: "Result not yet confirmed",
      pending: "The server is still processing this attempt",
      retryExact: "Resubmit the same attempt",
      retryWarning:
        "The server may complete this attempt if it has not yet been applied.",
      readCurrent: "Check current state",
      readNotReceipt:
        "This read shows current state but does not confirm this attempt’s outcome.",
      blocked: "This attempt requires investigation before another command.",
      conflict: "This account has an unresolved attempt.",
      contextChanged: "Access context changed. Review again before continuing.",
      confirmedRefreshFailed:
        "Command confirmed; current state could not be refreshed.",
      succeeded: "Command confirmed",
      rejected: "Command refused",
      attempt: "Attempt",
      retryAfter: "Wait {{seconds}} s before resubmitting.",
      reviewRequired: "Review the details before confirming.",
    },
    outbox: {
      stepsLabel: "Notification review steps",
      scopeStep: "Define the batch",
      evidenceStep: "Review the evidence",
      confirmationStep: "Confirm the decision",
      title: "Close old outbox notifications",
      loading: "Opening notification review…",
      description:
        "Enter the scope and exact IDs from the approved batch. Preview is read-only; deploying this screen or opening the panel does not close notifications.",
      noEffects:
        "Notifications only: no money movement, financial record changes or broker publishes. There is no redrive or automatic undo.",
      sessionRequired:
        "Use a confirmed, direct administrative session. After a session change or expiry, sign in again or wait for revalidation and review a new preview.",
      scope: "Batch and change record",
      tenant: "Tenant ID",
      branch: "Branch ID",
      eventIds: "Exact event IDs",
      eventIdsHint:
        "2 to 16 unique UUIDs in complete pairs. Separate with lines, spaces or commas. No event is discovered or selected automatically.",
      changeRecord: "Approved change record identifier",
      changeHash: "SHA-256 of the approved file",
      changeHashHint:
        "64 lowercase hexadecimal characters. Keep the approved file private; this screen neither approves nor uploads the document.",
      reason: "Approved reason (8 to 400 characters)",
      preview: "Review read-only preview",
      previewing: "Checking batch…",
      reviewHint:
        "Compare scope, events and evidence with the change record. Any batch or document field change requires a new preview. Do not apply during a mixed-version rollout.",
      previewFailed:
        "The batch could not be checked. No authorization was obtained; retry the read.",
      refused:
        "The server refused the operation. Review the code and request a new preview before deciding.",
      ambiguous:
        "The result could not be confirmed. The operation may have completed. Keep this screen open and retry only this same attempt to recover its receipt; do not create another batch.",
      previewTitle: "Server preview — review before approving",
      batchHash: "Batch hash",
      eventState: "Status: {{status}} · Attempts: {{attempts}}",
      envelopeHash: "Envelope SHA-256",
      proof: "Refund evidence",
      ownerEvidence:
        "Owner statement (OWNER_ATTESTATION). This is not PSP confirmation and the provider was not queried.",
      operatorEvidence:
        "Closure without capture checked by the operator (OPERATOR_NO_CAPTURE).",
      pairIds: "Paired events",
      closure: "Published closure / hash",
      audit: "Closure audit / hash",
      inbox: "Inbox receipt / event / hash / consumer",
      ownerHash: "Owner statement hash",
      confirmationHint:
        "Type the exact confirmation supplied by the server below. Do not change the hash to bypass a refusal.",
      confirmation: "Exact batch confirmation",
      approval:
        "I reviewed the preview and confirm human approval of this batch in the specified change record.",
      approvalHint:
        "Preview does not replace approval by the owner or Incident Commander. A recent second factor is required; the panel will request security confirmation when needed.",
      apply: "Close only these notifications",
      applying: "Waiting for security confirmation and the server receipt…",
      retryHint:
        "This attempt's body and key have been preserved. Retry only to obtain the receipt for the same operation.",
      attemptKey: "Attempt key:",
      retryExact: "Retry the same attempt",
      receipt: "{{count}} notifications closed as superseded",
      commandId: "Command ID",
      receiptHint:
        "Save the receipt with the change record and check audit, Inbox and operational health before the next batch. This receipt does not prove settlement or a PSP query.",
    },
    common: {
      cancel: "Cancel",
      close: "Close",
      refresh: "Refresh",
      refreshing: "Refreshing",
      retry: "Try again",
      reqsPerSec: "req/s",
    },
    dlq: {
      sample:
        "{{count}} envelopes in this query, limited to {{limit}}. This is not the queue total.",
      readUnavailable: "The queue reading has not been confirmed.",
      readAt: "Read at {{date}}",
      previousReading: "Refresh failed. Showing the last confirmed reading.",
      backToSample: "Back to the queue reading",
      title: "Failed queue inspection",
      groups_one: "{{count}} group",
      groups_other: "{{count}} groups",
      description:
        "Inspect groups and their evidence. This reading shows a sample; action availability comes from the server.",
      loading: "Checking the protected queue…",
      schemaUnavailable: "schema unavailable",
      timeUnavailable: "Time unavailable",
      resolutionError: "The DLQ resolution could not be completed.",
      categories: {
        deploymentVersionSkew: "Temporary version skew during deploy",
        obsoleteJob: "Job made obsolete by an operational change",
        invalidLegacyEnvelope: "Invalid legacy envelope",
        operatorConfirmedNoReplay: "Operator confirmed it must not be replayed",
      },
      errors: {
        envelopeWithoutIdentity: "Envelope without a valid identity.",
        previewIncomplete: "Authoritative preview incomplete.",
      },
      notice: {
        alreadyResolved:
          "The decision was already complete; the fence and the absence of artifacts were revalidated.",
        resolved:
          "{{envelopes}} envelope(s) and {{failures}} source failure(s) were resolved with an audit trail.",
      },
      empty: {
        title: "No envelopes in this reading",
        description:
          "The completed query returned no records. Also check the summary for queue coverage.",
      },
      row: {
        invalidEnvelope: "Invalid envelope",
        envelopes_one: "{{count}} envelope",
        envelopes_other: "{{count}} envelopes",
        attempts_one: "{{count}} attempt",
        attempts_other: "{{count}} attempts",
        attemptsUnknown: "— attempts",
        errorSummary: "error {{type}} · {{fingerprint}}",
        resolve: "Inspect group",
      },
      verdict: {
        replaySafe: "Replay-safe",
        expired: "Expired",
        poison: "Not replayable",
        actions: {
          redrive: "recommended: replay",
          discard: "recommended: discard",
          quarantine: "recommended: human decision",
        },
        horizon:
          "Verdict ruler: a slot expires after {{slotHours}}h; a tick expires after {{replayDays}} days.",
      },
      preview: {
        commandNotReleased:
          "MaWall has not released manual actions yet. You can inspect the group; no change will be sent.",
        availabilityUnknown:
          "Availability of this action has not been confirmed. Refresh the reading before continuing.",
        killSwitchOff:
          "The discard kill switch is off. No confirmation will be sent while it stays that way.",
        redriveKillSwitchOff:
          "The redrive kill switch is off. No confirmation will be sent while it stays that way.",
        job: "Job",
        sanitizedRef: "Sanitized reference",
        confirmedScope: "Confirmed scope",
        scopeSummary:
          "{{envelopes}} envelope(s) + {{failures}} source failure(s)",
        attempts: "Attempts",
        versions: "Versions",
        scopeRevision: "Scope revision",
        confirmationCode: "Confirmation code",
      },
      modal: {
        title: "Group inspection",
        subtitle: "Check the scope, reason and availability before deciding.",
        confirming: "Recording resolution…",
        confirm: "Discard with audit trail",
        confirmRedrive: "Replay with audit trail",
        actionLabel: "Action on the group",
        actionRedrive: "Replay (redrive)",
        actionDiscard: "Discard without replay",
        actionHint: "Classifier {{action}}.",
        categoryHint: "Category suggested by the classifier: {{category}}.",
        calculatingScope: "Computing the authoritative scope…",
        scopeWarning:
          "The number above comes straight from the backend. If the group changes before submission, the operation is refused without removing anything.",
        categoryLabel: "Operational category",
        categoryPlaceholder: "Select the proven cause",
        reasonLabel: "Auditable reason",
        reasonPlaceholder:
          "E.g.: version mismatch during the deploy, no failures after the worker update.",
        reasonHint: "{{count}}/200 characters",
        confirmationLabel: "Exact confirmation",
        confirmationHint: "Type exactly: {{code}}",
        confirmationWaiting: "Wait for the authoritative preview.",
      },
    },
    tenant: {
      read: {
        previous: "Previous snapshot",
        refreshFailed: "This reading could not be refreshed.",
        updatedAt: "Read at {{date}}",
        denied: "Access to this reading is not authorized.",
      },
      closeForm: "Close {{title}}",
      subscriptionStatus: {
        trial: "Trial",
        active: "Active",
        pastDue: "Past due (D+1)",
        limited: "Limited (D+15)",
        suspensionScheduled: "Suspension scheduled (D+25)",
        suspended: "Suspended (D+30)",
        cancelled: "Cancelled",
      },
      runStatus: {
        notStarted: "Not started",
        inProgress: "In progress",
        blocked: "Blocked",
        ready: "Ready",
        completed: "Completed",
        cancelled: "Cancelled",
      },
      plan: {
        resources: {
          window: "Usage window",
          unknownSource: "Source not provided",
          planSource: "Plan",
          usageUnavailable: "Usage could not be read.",
          usageTitle: "Usage",
          enabled: "Available under the contract",
          title: "Resources and limits",
          search: "Search resources",
          included: "Included in plan",
          overridden: "Override applied",
          operationUnknown:
            "Operation of these resources has not been checked. Contract inclusion does not confirm configuration or operation.",
          noMatches: "No resources match this filter",
          name: "Resource",
          contract: "Contract",
          usage: "Usage",
          limit: "Limit",
          source: "Source",
          details: "View details",
        },
        loading: "Loading plan and usage…",
        loadError: "The commercial contract could not be fetched.",
        kicker: "Commercial",
        title: "Tenant plan and usage",
        adminActionsAria: "Commercial administration",
        assign: "Assign plan",
        reactivate: "Reactivate access",
        changeStatus: "Change status",
        newOverride: "Create plan exception",
        mfaNote:
          "Sensitive changes require identity confirmation and are recorded.",
        catalogUnavailable: "Plan catalog unavailable; assignment blocked.",
        actionError: "The commercial change could not be completed.",
        confirmAssign:
          "Assign {{plan}} ({{code}} v{{version}}) as {{status}} to tenant {{tenant}}? The previous effective subscription will be cancelled.",
        planLabel: "Plan",
        versionLabel: "Version",
        statusLabel: "Status",
        select: "Select",
        statusActive: "Active",
        statusTrial: "Trial",
        startLabel: "Start",
        periodEndLabel: "Period end",
        trialEndLabel: "Trial end",
        assigning: "Assigning…",
        confirmAssignCta: "Confirm assignment",
        confirmStatusChange:
          "Change the status of plan {{plan}} for tenant {{tenant}} from {{from}} to {{to}}?",
        newStatusLabel: "New status",
        graceEndLabel: "Grace period end",
        updating: "Updating…",
        confirmChangeCta: "Confirm change",
        confirmGrantOverride:
          "Grant override {{capability}} ({{change}}) to tenant {{tenant}}? Reason: {{reason}}",
        capabilityLabel: "Feature",
        availabilityLabel: "Availability",
        unchanged: "Do not change",
        enable: "Enable",
        disable: "Disable",
        optionalLimitLabel: "Optional limit",
        optionalExpiryLabel: "Optional expiry",
        reasonLabel: "Auditable reason",
        granting: "Granting…",
        confirmOverrideCta: "Confirm exception",
        reactivateNote:
          "Reactivation renews commercial access until the selected date and preserves account data. A suspended account must also be resumed in Account status.",
        reactivateUntilLabel: "Access granted until",
        reactivateReasonLabel: "Auditable reason (optional)",
        reactivating: "Reactivating…",
        confirmReactivateCta: "Confirm reactivation",
        confirmReactivate:
          "Return access to tenant {{tenant}} (plan {{plan}}) until {{until}}?",
        confirmReactivateNew:
          "The subscription for {{tenant}} is cancelled. Reactivating opens a NEW subscription on plan {{plan}}, with access until {{until}}; the previous one is kept as history. Confirm?",
        reactivateDone: "Access returned.",
        reactivateDoneBody: "Commercial access is available until {{until}}.",
        reactivateCreatedBody:
          "A new subscription was opened on the same plan, with access until {{until}}. The previous one was kept as history.",
        reactivateNoop: "Nothing was changed.",
        reactivateNoopBody:
          "Access was already granted until {{until}}; no write was made.",
        reactivateStillBlocked: "Reactivation did not return access.",
        reactivateStillBlockedBody:
          "The server answered, but the account still has no access. Do not tell the customer yet: refresh the panel and check the subscription state.",
        dismissOutcome: "Dismiss the reactivation result",
        effectivePlan: "Effective plan",
        contractedPlan: "Contracted plan (no access)",
        noSubscriptionTitle: "No effective subscription",
        noSubscriptionBody:
          "This account has no subscription on record — not suspended, not cancelled. Use “Assign plan” to open the first one.",
        noCapabilities: "No feature linked to the plan.",
        overridesTitle: "Active plan exceptions",
        enabledInherited: "availability defined by the plan",
        enabled: "enabled",
        disabled: "disabled",
        limit: "limit {{value}}",
        revoke: "Revoke",
        confirmRevoke: "Revoke override {{capability}} from tenant {{tenant}}?",
        // The CONSEQUENCES of each commercial decision — what the operator
        // checks against the screen before deciding. The browser box never had
        // anywhere to write any of them.
        consequenceEntitlements:
          "The account capabilities become those of the {{plan}} plan.",
        consequencePeriod: "The paid period becomes {{start}} to {{end}}.",
        consequenceCancelsPrevious:
          "The previous effective subscription is CANCELLED in this same operation.",
        consequenceAccessBack: "Access is valid again until {{until}}.",
        consequenceSameSubscription:
          "The same subscription is reopened — nothing is recreated.",
        consequenceNewSubscription:
          "A NEW subscription is opened on the same plan.",
        consequenceOldIsHistory:
          "The cancelled subscription stays as history and does not come back.",
        consequenceClosesPos:
          "The {{tenant}} POS closes: whoever is working right now loses access.",
        consequenceOpenShiftsStay:
          "Open registers and services stay recorded — nothing is erased.",
        consequenceCancelTerminal:
          "Cancelling is terminal: reopening later creates a new subscription.",
        consequenceSuspendReversible:
          "Suspending is reversible: reactivating restores access on the same subscription.",
        consequenceStatusOnly: "The recorded status becomes {{to}}.",
        consequenceGateFollows:
          "The access gate follows the new status on the customer's next load.",
        consequenceOverrideBeatsPlan:
          "The specific {{capability}} rule will take priority over the account plan.",
        consequenceOverrideExpires: "It expires on its own on {{date}}.",
        consequenceOverrideForever:
          "With no expiry date, it stands until someone revokes it.",
        consequenceBackToPlan:
          "{{capability}} goes back to whatever the customer's plan allows.",
        consequenceRevokeNow:
          "The specific rule ends now; the plan rule takes effect.",
        footnoteAudited:
          "The operation is recorded in the audit trail under your name.",
        footnoteRegrant:
          "It can be granted again later, but the window without it does not come back.",
        footer:
          "Usage is aggregated per tenant, not per branch. Active reservations are shown separately.",
      },
      onboarding: {
        loading: "Loading go-lives…",
        loadError: "The go-live runs could not be fetched.",
        kicker: "Go-live",
        title: "Onboarding by scope",
        emptyTitle: "No onboarding started",
        emptyBody: "The customer has not created a persisted journey yet.",
        branchScope: "Branch {{id}}",
        tenantScope: "Tenant scope",
        stepsCount: "{{complete}}/{{total}} steps",
        progressAria: "Onboarding progress",
      },
      ifoodOrders: {
        reviewTarget:
          "Account {{tenant}} · Branch {{branch}} · Connection {{connection}} · Module {{module}}",
        kicker: "iFood authorizations",
        title: "Authorization per store and module",
        module: "Authorized module",
        modules: {
          ORDERS: "Orders and events",
          MERCHANT: "Merchant",
          REVIEW: "Review",
          CATALOG: "Catalog",
        },
        intro:
          "Each authorization covers only the selected store and module for up to {{days}} days. Record iFood approval for that module and the store authorization. Issuing a grant does not enable traffic: the module release must also be enabled.",
        loading: "Loading stores and grants…",
        loadError: "Could not load iFood authorizations.",
        emptyTitle: "No iFood connection in this account.",
        emptyBody:
          " The store adds the connection in Integrations › iFood › New connection.",
        merchant: "Store (merchantId)",
        clientId: "Application (clientId)",
        revision: "Revision",
        grant: "Grant",
        missing: "Not provided",
        state: {
          valid: "Valid until {{date}}",
          expiring: "Expires soon: {{date}}. Renew before then.",
          expired: "Expired on {{date}}. This module is no longer authorized.",
          stale:
            "No longer valid: the application, store, credential or revision changed. Issue it again.",
          none: "No authorization for this module.",
          blocked: "Cannot be issued yet.",
        },
        identity: {
          IFOOD_PRODUCTION_KEY_MISSING:
            "IFOOD_PRODUCTION_GRANT_KEY (32 bytes, base64) is missing on the API service. Without it, no grant is valid.",
          IFOOD_PRODUCTION_SOURCE_INVALID:
            "The connection has no readable sealed credential. Check IFOOD_PLATFORM_CLIENT_ID and IFOOD_PLATFORM_CLIENT_SECRET on the API and register the connection again.",
          IFOOD_PRODUCTION_MERCHANT_MISSING:
            "The connection has no iFood store ID.",
          IFOOD_SECRET_INVALID:
            "The sealed credential has no readable clientId and clientSecret.",
          unknown: "The connection identity could not be read ({{code}}).",
        },
        closed: "Connection paused or closed: resume the setup before issuing.",
        probeRefused: "Store lookup refused by iFood (Merchant module).",
        confirmedAt:
          "Store authorization confirmed by the iFood read on {{date}}.",
        waiver: "Issued with the owner's confirmation on {{date}}: {{reason}}",
        issue: "Authorize module",
        renew: "Renew",
        revoke: "Revoke",
        revokeWarning:
          "Revoking prevents new operations for this store and module. Other module authorizations remain. Check already started operations in the Partner Portal.",
        revokeConfirm: "Revoke now",
        form: {
          expires: "Valid until (end of day, Brasília time)",
          expiresHint:
            "At most {{days}} days. Renew before expiry to keep this module authorized.",
          applicationApprovalEvidence: "Evidence of the application approval",
          applicationApprovalEvidencePlaceholder:
            "E.g.: dated iFood email or Portal record approving the application for the selected module.",
          merchantAuthorizationEvidence: "Evidence of the store authorization",
          merchantAuthorizationEvidencePlaceholder:
            "E.g.: the store authorized the application in the Partner Portal on MM/DD; Check access confirmed the merchant.",
          reason: "Reason",
          reasonPlaceholder: "E.g.: activating the approved module at store X.",
          checkNote:
            "Before issuing, the server checks iFood access again. If the store listing fails, nothing is issued.",
          waiverNote:
            "iFood does not allow looking up this store. The grant activates the connection and the first events read confirms the authorization.",
          waiverCheck:
            "I confirm the store authorized MaWall in the Partner Portal (Order and Events)",
          waiverReason: "Reason for the confirmation",
          waiverReasonHint:
            "At least {{min}} characters. Audited on the grant.",
          waiverKept:
            "The owner's confirmation recorded on the live grant still applies: renewing does not ask for another.",
          submit: "Issue grant",
          sending: "Issuing…",
          cancel: "Cancel",
        },
        notice: {
          granted: "Grant issued. Valid until {{date}}.",
          renewed: "Grant renewed. Valid until {{date}}.",
          revoked: "Grant revoked.",
        },
        errors: {
          generic: "Could not complete. Try again.",
        },
        footer:
          "One authorization does not enable other modules. Financial, logistics and webhook are not authorized by this panel.",
      },
      integrations: {
        loading: "Loading integrations…",
        loadError: "Integration health could not be fetched.",
        kickerQuality: "Data quality",
        kickerGateway: "Integration Gateway",
        titleDetailed: "Health and reconciliation",
        title: "Connections per branch",
        summaryAria: "Integrations summary",
        metricBranches: "Integrated branches",
        metricConnections: "Connections",
        metricOpenIssues: "Open issues",
        emptyTitle: "No connection configured",
        emptyBody: "The endpoint returned zero branches with integrations.",
        // Turned off by a release decision is not a load failure: the guard
        // answers 404 on purpose, and "Retry" would never work.
        unavailable: "Integrations are off in this release",
        unavailableBody:
          "The INTEGRATION_WRITES_ENABLED capability is disabled in this version. Nothing failed: there is no integration data to read until it is released.",
        branch: "Branch {{id}}",
        connections_one: "{{count}} connection",
        connections_other: "{{count}} connections",
        footer:
          "Read-only. Credentials, configuration and actions stay in the tenant's authenticated context.",
        records: "Records",
        openIssues: "Open issues",
        lastSync: "Last sync",
        never: "never",
        readLabel: "Freshness",
        stale: "stale",
        fresh: "recent",
      },
      /** Customer scale: band and direction, never the amount. */
      scale: {
        kicker: "Scale",
        title: "Customer volume",
        window: "Closed month: {{month}} (UTC)",
        bandLabel: "Revenue band",
        bandSub: "Deliberately wide: the amount never leaves the restaurant.",
        withheldValue: "Did not operate enough to be classified",
        withheldSub:
          "Below the floor of {{floor}} bills in the month the band is not published.",
        trendLabel: "Direction",
        trendSub:
          "Against the account's own history, never against other customers.",
        billsLabel: "Closed bills",
        billsSub: "Floor to classify: {{floor}}.",
        churnSignal:
          "This is a churn signal, not missing data: with {{bills}} bill(s) closed in the month (floor {{floor}}), the account is not operating — it is onboarding, testing, or dead.",
        privacyNote:
          "Band and direction derive from the customer's revenue; the computed amount never leaves the restaurant. Definition used:",
        bands: {
          UP_TO_50K: "Up to R$ 50k",
          FROM_50K_TO_150K: "R$ 50k to R$ 150k",
          FROM_150K_TO_400K: "R$ 150k to R$ 400k",
          FROM_400K_TO_1M: "R$ 400k to R$ 1M",
          ABOVE_1M: "Above R$ 1M",
        },
        trends: {
          RISING: "Growing",
          STEADY: "Steady",
          FALLING: "Falling",
          NO_BASELINE: "No baseline",
        },
      },
      /** Subscription statement: what the CUSTOMER owes the platform. */
      billing: {
        kicker: "Subscription",
        title: "Invoice and payment statement",
        loadError: "The subscription statement could not be read.",
        invoicesLabel: "Invoices in the statement",
        invoicesSub: "The 100 most recent, newest first.",
        openLabel: "Open",
        openSub_one: "{{count}} past due.",
        openSub_other: "{{count}} past due.",
        emptyTitle: "No invoice issued",
        emptyBody:
          "This account has no subscription charge on record yet. This is not a read failure: the statement came back empty.",
        period: "Period {{start}} to {{end}}",
        noPeriod: "No period declared",
        dueAt: "Due on",
        paidAt: "Paid at",
        attempts: "Attempts",
        provider: "Provider",
        none: "—",
        noPayments: "No payment recorded on this invoice.",
        pendingCharge:
          "A charge was issued and is awaiting payment (Pix or bank slip), valid until {{expires}}. Do not issue another: the customer could pay both.",
        footer:
          "This is SaaS money. Nothing here comes from the restaurant's till — the two moneys never mix.",
        status: {
          DRAFT: "Draft",
          OPEN: "Open",
          PAID: "Paid",
          VOID: "Void",
          UNCOLLECTIBLE: "Uncollectible",
        },
        paymentStatus: {
          PENDING: "Pending",
          SUCCEEDED: "Confirmed",
          FAILED: "Failed",
          REFUNDED: "Refunded",
        },
      },
      impact: {
        peopleLink: "Open People and access",
        kicker: "Impact",
        title: "Metrics are not aggregated in the superadmin",
        body: "The cockpit requires tenant and branch context to preserve isolation and the window definition. This account's operational view lives inside the account, not here.",
        // Two sentences because these are two different states of the world:
        // the old copy told you to press a button the screen itself hid when
        // support access was off.
        routeOpen:
          "The way in is support access, on the Summary tab of this drawer.",
        routeClosed:
          "Support access is off in this release, so there is no way to reach these numbers from the platform yet.",
        note: "No number was inferred or mixed across branches.",
      },
    },
    accounts: {
      tabs: {
        summary: "Summary",
        plan: "Plan",
        billing: "Subscription",
        onboarding: "Onboarding",
        integrations: "Integrations",
        dataHealth: "Quality",
        ifoodOrders: "iFood authorizations",
        impact: "Impact",
      },
      errors: {
        provision: "The account could not be created.",
        resetPassword: "Failed to issue the recovery link.",
        updateEmail: "Failed to change the e-mail.",
        impersonate: "Failed to impersonate.",
        tenantLoad: "The customer could not be loaded.",
        // A failed read gets its OWN wording: reusing the empty state made the
        // platform deny the existence of paying customers.
        tenantsLoad: "The customer portfolio could not be read.",
        overviewLoad: "The platform indicators could not be read.",
        supportAuthorization: "Ticket, reason and consent are required.",
      },
      copied: "Copied",
      copyFailed:
        "The browser blocked the copy. Select the link above and copy it manually — it will not be shown again.",
      passwordReset:
        "Recovery link issued. Share it only with the account owner.",
      emailUpdated: "E-mail updated.",
      denied: {
        title: "Restricted area",
        body: "Only the platform super-admin can access the command center.",
        back: "Back to the system",
      },
      backToSystem: "Back to the system",
      kicker: "Command center · Platform",
      title: "Platform operations",
      region: "PRODUCTION · sa-east-1",
      streamConnected: "Connected to the stream",
      offline: "Offline",
      superAdminFallback: "Super Admin",
      kpis: {
        clients: "Customers",
        clientsSub: "isolated active accounts",
        users: "Users",
        usersSub: "across all accounts",
        branches: "Branches",
        branchesSub: "provisioned units",
        openSessions: "Open sessions",
        openSessionsSub: "operating now",
        openRegisters: "Open registers",
        openRegistersSub: "with movement",
        throughput: "Throughput",
      },
      monitor: {
        liveActivity: "Live activity",
        sub: "Each request travels the synapse from the core to the customer",
        exploreTitle: "Explore the customer universe in 3D",
        explore: "Explore universe",
        peakAvg: "peak {{peak}} · average {{avg}}",
        coreTag: "core · platform",
        logTitle: "Request log",
        logCount: "{{count}} events · live",
        logEmpty: "Waiting for customer activity…",
      },
      clients: {
        title: "Customer portfolio",
        accounts_one: "{{count}} account",
        accounts_other: "{{count}} accounts",
        byActivity: "sorted by activity",
        emptyTitle: "No account yet",
        emptyBody: "Provision the first customer below.",
        meta: "{{slug}} · {{users}}u · {{branches}}b",
        reqs: "reqs",
        // The green dot alone said nothing to anyone who cannot see colour.
        liveNow: "live",
        noPlan: "No subscription",
        // Days to the cut-off, in both directions of the clock.
        cutIn_one: "cut-off in {{count}} day",
        cutIn_other: "cut-off in {{count}} days",
        cutOverdue_one: "cut-off was due {{count}} day ago",
        cutOverdue_other: "cut-off was due {{count}} days ago",
        barAria_one: "{{count}} request in the observed window",
        barAria_other: "{{count}} requests in the observed window",
      },
      provision: {
        title: "Provision new customer",
        sub: "Creates an isolated account with an initial branch and owner.",
        nameLabel: "Account / restaurant name",
        namePlaceholder: "E.g.: Joe's Bar",
        branchLabel: "Initial branch",
        branchPlaceholder: "Main branch",
        ownerNameLabel: "Owner name",
        ownerNamePlaceholder: "Full name",
        emailLabel: "Access e-mail",
        emailPlaceholder: "owner@account.com",
        created: "Account created: {{name}}",
        // Replay of the same run: the account already existed and was
        // recovered, not created again. Saying "created" would make the
        // operator believe there are two accounts.
        recovered: "Account recovered: {{name}}",
        inviteReady: "Single-use invitation valid until {{date}}.",
        noInviteNeeded:
          "This account's owner has already set a password — there is no new invitation to issue. Use the recovery link in the customer panel if they need access.",
        copyInvite: "Copy invitation",
        // A failed POST does not prove nothing was created: the server commits
        // even after the client gives up. Re-reading the run is the honest move.
        runPending:
          "This attempt may have completed on the server after the error (run {{id}}).",
        runCheck: "Check what was created",
        runChecking: "Checking…",
        runFound:
          "Account {{name}} ({{email}}) EXISTS: the attempt completed on the server. Provision again with the same data to reissue the invitation, or roll the run back.",
        runMissing:
          "Nothing was created by this attempt. It is safe to provision again.",
        /*
         * The rollback `runFound` had been promising all along. That sentence
         * has ended in "or roll the run back" forever, with no button anywhere:
         * `POST /platform/provision-runs/:id/rollback` existed in the API,
         * audited and idempotent, reachable only with database access.
         */
        rollbackReasonLabel: "Why roll it back? (this is recorded)",
        rollbackReasonPlaceholder:
          "E.g. owner email typed wrong; account recreated right after",
        rollbackCta: "Roll back provisioning",
        rollbackHint:
          "Only works while nobody has activated the account. If the owner already set a password, if onboarding completed, or if any order exists, the system refuses and says which sign of life blocked it.",
        rollbackConfirmTitle: "Roll this provisioning back?",
        rollbackConfirmBody:
          "Account {{name}} ({{email}}) will be removed along with its branches, the users who never activated, and the subscription this run created.",
        rollbackWipesAccount:
          "The account, its branches and the users who never activated are deleted.",
        rollbackInviteDies:
          "The activation invitation already sent stops working.",
        rollbackRefusesLife:
          "If anyone activated the account or an order already exists, the system refuses and nothing is deleted.",
        rollbackFootnote:
          "There is no undo for this undo: to get the account back, provision it again from scratch.",
        rollbackConfirmAction: "Yes, roll back and delete",
        rollbackDone:
          "Provisioning rolled back: {{name}} was removed ({{users}} user(s), {{branches}} branch(es)). The run record stays in history.",
        rollbackAlready:
          "This run had already been rolled back — nothing was deleted now.",
        rollbackReconciled:
          "The run record was closed: the account no longer existed by another path and nothing needed deleting.",
        provisioning: "Provisioning…",
        cta: "Provision customer",
        // The note described ONE path; there are two now and it must say both.
        note: "With no password set here, the owner picks their own through a single-use invitation. Audited either way.",
        setPasswordNow: "Set the owner password now",
        setPasswordNowHint:
          "To hand the credential over by voice in the same call. Leave it off and the e-mail invitation is the only way in.",
        passwordLabel: "Owner password",
        requireChangeHint:
          "Recommended: the password is born provisional, expires in 72 hours and the holder picks their own on first sign-in.",
        passwordCoexists:
          "The single-use invitation is still issued — the two paths coexist.",
        passwordSetProvisional:
          "Password set as provisional: it lasts 72 hours and will be replaced on the holder first sign-in.",
        passwordSetPermanent:
          "Password set as permanent: the holder will not be required to change it.",
      },
      isolation: {
        title: "Isolation",
        ownData: "Own data, tables, products and users",
        noCrossing: "No data crosses between accounts",
        audited: "Platform access is always audited",
      },
      universeLoading: "Loading universe…",
      drawer: {
        kicker: "Customer",
        tabsAria: "Customer sections",
        loadingDetails: "Loading details…",
        statUsers: "Users",
        statBranches: "Branches",
        statOpenSessions: "Open sessions",
        statOpenRegisters: "Open registers",
        usersTitle: "Users · admin powers",
        noRole: "no role",
        impersonateConfirm:
          "Sign in as {{name}} ({{email}})? Your super-admin session will be replaced.",
        supportTicketPrompt: "Enter the authorized support ticket:",
        supportReasonPrompt:
          "Describe the operational reason (at least 12 characters):",
        supportConsentReferencePrompt: "Enter the recorded consent reference:",
        supportConsentConfirm:
          "I confirm that the account holder consented to this read-only access.",
        impersonate: "Sign in as",
        // The button now always exists. Disabled, it has to say why —
        // hiding it also erased the fact that the power exists at all.
        impersonateOff: "Support access is off in this release (SUP-01).",
        password: "Generate link",
        setPassword: "Change password",
        email: "E-mail",
        emailLabel: "New e-mail",
        resetLinkConfirm:
          "Issue a new recovery link for {{email}}? Previous links will be revoked.",
        resetConfirmTitle: "Issue recovery link",
        resetConfirmBody:
          "A new single-use link will be issued for {{name}} ({{email}}).",
        resetRevokesPrevious:
          "Any previous recovery link for this user stops working.",
        resetSingleUse: "The new link works once and expires on its own.",
        resetOnlyCopy:
          "The link is shown once: if the window closes uncopied, you must issue another.",
        resetConfirmAction: "Issue link",
        userStatus: {
          active: "Active",
          inactive: "Inactive",
          blocked: "Blocked",
        },
        copyResetLink: "Copy link",
        save: "Save",
      },
      // The strip that answers "is everything fine?" before any number.
      verdict: {
        aria: "Overall platform situation",
        calm: "Everything steady",
        calmSub:
          "No customer in a critical commercial state and no pending cases in the inspected queue.",
        partial: "The queue inventory is still partial",
        partialSub:
          "The full history has not been classified. The absence of pending cases cannot be confirmed yet.",
        historyDisabled: "History awaiting review",
        historyDisabledSub:
          "Cleanup is disabled. These past failure records do not, by themselves, mean current work is stalled.",
        history: "History awaiting cleanup",
        historySub:
          "No manual case was found in the complete inventory. Historical records remain; this does not establish a current processing failure.",
        needsYou: "Some things are waiting for you",
        needsYouSub: "Each fact opens the block that deals with it.",
        reading: "Reading the platform state…",
        readingSub: "The numbers appear as soon as the read comes back.",
        unreadable: "The platform state could not be read",
        unreadableSub:
          "Until the read comes back, nothing on this screen can be taken as “all fine”.",
        factCommercial_one: "{{count}} customer in a critical commercial state",
        factCommercial_other:
          "{{count}} customers in a critical commercial state",
        factQueue_one: "{{count}} queue case awaiting review",
        factQueue_other: "{{count}} queue cases awaiting review",
        factHistory_one: "{{count}} historical queue record",
        factHistory_other: "{{count}} historical queue records",
        factNothing: "Nothing needs action right now",
      },
      support: {
        title: "Open support access",
        subtitle: "You will browse as {{name}} ({{email}}).",
        consequenceSession:
          "Your super-admin session is replaced by the support session until you end it.",
        consequenceReadOnly:
          "Access is read-only: nothing is written to the customer account by you.",
        consequenceAudited:
          "Ticket, reason and consent are recorded in the audit trail under your name.",
        ticketLabel: "Support ticket",
        ticketHint: "The ticket number that authorizes this access.",
        reasonLabel: "Operational reason",
        consentRefLabel: "Consent reference",
        consentRefHint:
          "Where the holder's consent was recorded (e-mail, protocol, recording).",
        consentLabel: "The account holder consented to this access",
        consentDescription:
          "Without a recorded consent the server refuses to open the session.",
        start: "Open access",
        starting: "Opening…",
      },
      // Direct password change: the sheet exists, the server route does not yet.
      password: {
        title: "Change this user's password",
        subtitle: "The password for {{name}} ({{email}}) will be replaced now.",
        firstCredential:
          "This user had no password of their own — you have just handed over the first one.",
        hadOwnCredential:
          "This user already had their own password. They were signed out of every session and notified by e-mail.",
        noticeSent: "Holder notified at {{recipient}}.",
        // Six of the seven states do NOT authorize saying it was sent.
        noticeNotSent:
          "The notice to the holder did not go out ({{status}}). Reach them another way or issue the recovery link.",
        expiresIn72h:
          "They will be required to change it on first sign-in, and this password expires in 72 hours.",
        offerResetLink: "Issue recovery link",
        confirmationLabel: "Confirm the user's e-mail",
        confirmationHint:
          "Type {{email}} exactly. It is what guarantees this is the affected account.",
        saving: "Saving…",
        errors: {
          refused: "The server refused the password change.",
          reasonRequired:
            "The reason is required and must be at least 12 characters.",
          confirmationMismatch:
            "The e-mail you typed does not match the user's. Nothing was changed.",
          weak: "The password did not pass the privileged-account policy.",
          platformAccount:
            "Platform-owned accounts do not get their password changed here.",
          stateChanged:
            "The user changed while this window was open. The data was reloaded — check it and try again.",
        },
        valueLabel: "New password",
        meterAria: "Password strength",
        strength: {
          empty: "Type the new password.",
          short: "Too short for the server policy.",
          long: "Too long for the server policy.",
          risky: "Easy-to-guess pattern — use a passphrase instead.",
          uncertain: "Acceptable, but a multi-word phrase is better.",
          likelyStrong: "Likely strong. The server is who approves.",
          ok: "Within the length rule.",
        },
        reasonLabel: "Reason",
        reasonHint:
          "Recorded in the audit trail under your name. At least 8 characters.",
        mustChangeLabel: "Require a change on first sign-in",
        mustChangeDescription:
          "The holder sets their own password on entry, and this one stops working.",
        submit: "Save new password",
      },
      // The failed-task queue, read from the summary. Silence is the normal.
      queue: {
        sectionTitle: "Queue of failed tasks",
        kicker: "Needs a person",
        calm_one:
          "Failure queue: up to date. {{count}} envelope stored, none awaiting a decision.",
        calm_other:
          "Failure queue: up to date. {{count}} envelopes stored, none awaiting a decision.",
        awaiting_one: "{{count}} group is waiting on your decision",
        awaiting_other: "{{count}} groups are waiting on your decision",
        reasonCount_one: "{{count}} group",
        reasonCount_other: "{{count}} groups",
        reasons: {
          MONEY: "Involves money",
          POISON: "Cannot be replayed",
          REPLAY_SAFE: "Can be replayed",
          HUMAN_ONLY: "Only a person can decide",
        },
        jobTotals: "{{envelopes}} envelopes · {{groups}} groups",
        floorOnly:
          "The scan stopped at {{scanned}} of {{total}} envelopes: the numbers above are a floor, not a total.",
        automaticOff:
          "Automatic cleanup is off in this environment — nothing leaves the queue on its own.",
        resolveLocked:
          "Manual resolution is off in this environment, so no resolve button appears here: it would only refuse.",
        readFailed: "The queue of failed tasks could not be read.",
      },
    },
    universe: {
      kicker: "Universe · AGI core",
      title: "Real data flowing through the system",
      planets: "Planets",
      crystals: "Crystals",
      nodeReqs: "{{count}} reqs",
      live: "live",
      offline: "offline",
      exit: "Exit",
      walk: "walk",
      space: "Space",
      upDown: "up · down",
      dragLook: "Drag to look around",
      scrollZoom: "Scroll to zoom",
    },
  },
};

export default enUSPlatform;
