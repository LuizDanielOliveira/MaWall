import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import { newIdempotencyKey, onAuthExpired } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import { authenticationContextReady } from "../../lib/authentication-transition";
import {
  authorizationFingerprint,
  onAuthenticationTransition,
  onAuthorizationInvalidated,
  readAuthenticationTransition,
} from "../../lib/authorization-session";
import {
  operatorErrorMessage,
  serverErrorCode,
} from "../../lib/operator-error";
import {
  outboxNotificationDispositionApi,
  parseOutboxDispositionScope,
  validOutboxDispositionApproval,
  type OutboxDispositionCommand,
  type OutboxDispositionPreview,
  type OutboxDispositionReceipt,
} from "../../lib/outbox-notification-disposition-api";
import { Button, Input, Textarea, Toggle } from "../../ui/components";
import "./outbox-notification-disposition.css";

type Attempt = {
  body: OutboxDispositionCommand;
  key: string;
  uncertain: boolean;
};
const emptyDraft = {
  tenantId: "",
  branchId: "",
  eventIds: "",
  changeRecordId: "",
  changeRecordSha256: "",
  reason: "",
};

/** Session changes destroy the review; an ordinary /me refresh does not. */
export default function OutboxNotificationDispositionPanel() {
  const auth = useAuth();
  const user = auth.user;
  const identity = user ? authorizationFingerprint(user) : "";
  const authorized = Boolean(
    auth.token &&
    user?.isSuperAdmin &&
    !user.supportSession &&
    !auth.loading &&
    authenticationContextReady(user),
  );
  return (
    <DispositionReview
      key={`${auth.sessionVersion}:${auth.authorizationIdentity}:${identity}`}
      token={auth.token}
      authorized={authorized}
      revision={auth.authorizationRevision}
      contextReady={() => authenticationContextReady(user)}
    />
  );
}

function DispositionReview({
  token,
  authorized,
  revision,
  contextReady,
}: {
  token: string | null;
  authorized: boolean;
  revision: number;
  contextReady: () => boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(emptyDraft);
  const [preview, setPreview] = useState<OutboxDispositionPreview | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [approved, setApproved] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [receipt, setReceipt] = useState<OutboxDispositionReceipt | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [feedback, setFeedback] = useState<{
    message: string;
    code: string | null;
  } | null>(null);
  const [sessionBlocked, setSessionBlocked] = useState(false);
  const generation = useRef(0);
  const request = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const alive = useRef(false);
  const blockedAtRevision = useRef<number | null>(null);
  const transitionGeneration = useRef(readAuthenticationTransition()[2]);
  const current = useRef({
    token,
    authorized,
    revision,
    contextReady,
    draft,
    preview,
    confirmation,
    approved,
    attempt,
  });
  useLayoutEffect(() => {
    current.current = {
      token,
      authorized,
      revision,
      contextReady,
      draft,
      preview,
      confirmation,
      approved,
      attempt,
    };
  });

  function invalidate() {
    generation.current += 1;
    request.current?.abort();
    request.current = null;
    locked.current = false;
    setBusy(null);
    setPreview(null);
    setConfirmation("");
    setApproved(false);
    setFeedback(null);
  }
  useLayoutEffect(() => {
    alive.current = true;
    const blockSession = () => {
      blockedAtRevision.current = current.current.revision;
      invalidate();
      setSessionBlocked(true);
    };
    const cleanups = [
      onAuthenticationTransition(() => {
        const next = readAuthenticationTransition()[2];
        const replaced = transitionGeneration.current !== next;
        transitionGeneration.current = next;
        // /me emits this event even for an unchanged identity. Only a cookie
        // replacement or a mismatched/unconfirmed identity invalidates review.
        if (replaced || !current.current.contextReady()) blockSession();
      }),
      onAuthorizationInvalidated(blockSession),
      onAuthExpired(blockSession),
    ];
    return () => {
      alive.current = false;
      generation.current += 1;
      request.current?.abort();
      cleanups.forEach((cleanup) => cleanup());
    };
  }, []);
  useLayoutEffect(() => {
    if (!authorized) {
      blockedAtRevision.current = revision;
      invalidate();
      setSessionBlocked(true);
    } else if (
      blockedAtRevision.current !== null &&
      revision !== blockedAtRevision.current &&
      current.current.contextReady()
    ) {
      blockedAtRevision.current = null;
      setSessionBlocked(false);
    }
  }, [authorized, revision]);

  function allowed() {
    const now = current.current;
    return (
      alive.current &&
      now.authorized &&
      Boolean(now.token) &&
      blockedAtRevision.current === null &&
      now.contextReady()
    );
  }
  function belongs(ticket: number) {
    return generation.current === ticket && allowed();
  }
  function change(field: keyof typeof draft, value: string) {
    if (current.current.attempt || (locked.current && busy === "apply")) return;
    invalidate();
    setReceipt(null);
    setDraft((old) => ({ ...old, [field]: value }));
  }
  const scope = parseOutboxDispositionScope(
    draft.tenantId,
    draft.branchId,
    draft.eventIds,
  );
  const canApply = Boolean(
    preview &&
    approved &&
    confirmation === preview.confirmation &&
    validOutboxDispositionApproval(draft),
  );
  const unavailable = !authorized || sessionBlocked;

  async function loadPreview() {
    if (!allowed() || locked.current || current.current.attempt) return;
    const now = current.current;
    const input = parseOutboxDispositionScope(
      now.draft.tenantId,
      now.draft.branchId,
      now.draft.eventIds,
    );
    if (!input) return;
    invalidate();
    const ticket = generation.current;
    const controller = new AbortController();
    request.current = controller;
    locked.current = true;
    setReceipt(null);
    setBusy("preview");
    try {
      const result = await outboxNotificationDispositionApi.preview(
        now.token!,
        input,
        controller.signal,
      );
      if (belongs(ticket)) setPreview(result);
    } catch (error) {
      if (belongs(ticket))
        setFeedback({
          message: operatorErrorMessage(
            error,
            t,
            t("platformPage.outbox.previewFailed"),
          ),
          code: serverErrorCode(error),
        });
    } finally {
      if (belongs(ticket)) {
        locked.current = false;
        request.current = null;
        setBusy(null);
      }
    }
  }

  async function apply(retry: boolean) {
    if (!allowed() || locked.current || receipt) return;
    const now = current.current;
    let intent = now.attempt;
    if (retry) {
      if (!intent) return;
    } else {
      const reviewed = now.preview;
      if (
        intent ||
        !reviewed ||
        !now.approved ||
        now.confirmation !== reviewed.confirmation ||
        !validOutboxDispositionApproval(now.draft)
      )
        return;
      intent = {
        key: newIdempotencyKey(),
        uncertain: false,
        body: {
          tenantId: reviewed.tenantId,
          branchId: reviewed.branchId,
          eventIds: [...reviewed.eventIds],
          batchDigest: reviewed.batchDigest,
          confirmation: now.confirmation,
          changeRecordId: now.draft.changeRecordId.trim(),
          changeRecordSha256: now.draft.changeRecordSha256,
          reason: now.draft.reason.trim(),
        },
      };
      // The immutable intent outlives a lost response. No new key on retry.
      setAttempt(intent);
    }
    const ticket = generation.current;
    const controller = new AbortController();
    request.current = controller;
    locked.current = true;
    setBusy("apply");
    setFeedback(null);
    try {
      const result = await outboxNotificationDispositionApi.dispose(
        now.token!,
        intent.body,
        intent.key,
        controller.signal,
      );
      if (belongs(ticket)) {
        setReceipt(result);
        setAttempt(null);
        setPreview(null);
        setApproved(false);
        setConfirmation("");
      }
    } catch (error) {
      if (!belongs(ticket)) return;
      // Only an initial domain refusal proves this command did not commit.
      // A retry can be throttled/blocked before reaching the journal even when
      // the original committed. Pending receipts likewise require the same key.
      const code = serverErrorCode(error);
      const rejected =
        !intent.uncertain &&
        error instanceof ApiError &&
        [400, 409].includes(error.status) &&
        code?.startsWith("OUTBOX_DISPOSITION_") === true;
      if (rejected) {
        setAttempt(null);
        setPreview(null);
        setApproved(false);
        setConfirmation("");
      } else {
        setAttempt({ ...intent, uncertain: true });
      }
      setFeedback({
        message: rejected
          ? operatorErrorMessage(error, t, t("platformPage.outbox.refused"))
          : t("platformPage.outbox.ambiguous"),
        code,
      });
    } finally {
      if (belongs(ticket)) {
        locked.current = false;
        request.current = null;
        setBusy(null);
      }
    }
  }

  const currentStep =
    receipt || attempt || confirmation || approved ? 3 : preview ? 2 : 1;

  return (
    <div className="pc-outbox">
      <ol
        className="pc-outbox-steps"
        aria-label={t("platformPage.outbox.stepsLabel")}
      >
        {["scopeStep", "evidenceStep", "confirmationStep"].map((key, index) => (
          <li
            key={key}
            aria-current={currentStep === index + 1 ? "step" : undefined}
          >
            <span aria-hidden="true">{index + 1}</span>
            {t(`platformPage.outbox.${key}`)}
          </li>
        ))}
      </ol>
      <p>{t("platformPage.outbox.description")}</p>
      <p className="pc-outbox-notice">{t("platformPage.outbox.noEffects")}</p>
      {unavailable && (
        <p role="alert">{t("platformPage.outbox.sessionRequired")}</p>
      )}
      <details
        className="pc-outbox-scope"
        open={!preview && !attempt && !receipt}
      >
        <summary>{t("platformPage.outbox.scopeStep")}</summary>
        <fieldset
          disabled={unavailable || Boolean(attempt) || busy === "apply"}
          className="pc-outbox-fields"
        >
          <legend>{t("platformPage.outbox.scope")}</legend>
          <Input
            id="outbox-tenant"
            label={t("platformPage.outbox.tenant")}
            value={draft.tenantId}
            onChange={(event) => change("tenantId", event.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={36}
            required
          />
          <Input
            id="outbox-branch"
            label={t("platformPage.outbox.branch")}
            value={draft.branchId}
            onChange={(event) => change("branchId", event.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={36}
            required
          />
          <Textarea
            id="outbox-ids"
            label={t("platformPage.outbox.eventIds")}
            hint={t("platformPage.outbox.eventIdsHint")}
            value={draft.eventIds}
            onChange={(event) => change("eventIds", event.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={1000}
            rows={4}
            required
          />
          <Input
            id="outbox-change"
            label={t("platformPage.outbox.changeRecord")}
            value={draft.changeRecordId}
            onChange={(event) => change("changeRecordId", event.target.value)}
            autoComplete="off"
            minLength={8}
            maxLength={120}
            required
          />
          <Input
            id="outbox-hash"
            label={t("platformPage.outbox.changeHash")}
            hint={t("platformPage.outbox.changeHashHint")}
            value={draft.changeRecordSha256}
            onChange={(event) =>
              change("changeRecordSha256", event.target.value)
            }
            autoComplete="off"
            spellCheck={false}
            minLength={64}
            maxLength={64}
            required
          />
          <Textarea
            id="outbox-reason"
            label={t("platformPage.outbox.reason")}
            value={draft.reason}
            onChange={(event) => change("reason", event.target.value)}
            minLength={8}
            maxLength={400}
            rows={3}
            required
          />
        </fieldset>
        <Button
          onClick={() => void loadPreview()}
          disabled={unavailable || !scope || Boolean(busy) || Boolean(attempt)}
        >
          {busy === "preview"
            ? t("platformPage.outbox.previewing")
            : t("platformPage.outbox.preview")}
        </Button>
        <p className="pc-outbox-help">{t("platformPage.outbox.reviewHint")}</p>
      </details>
      {feedback && (
        <div role="alert" className="pc-outbox-notice">
          <p>{feedback.message}</p>
          {feedback.code && <code>{feedback.code}</code>}
        </div>
      )}
      {preview && (
        <section aria-labelledby="outbox-preview-title">
          <h3 id="outbox-preview-title">
            {t("platformPage.outbox.previewTitle")}
          </h3>
          <dl className="pc-outbox-facts">
            <dt>{t("platformPage.outbox.tenant")}</dt>
            <dd>
              <code>{preview.tenantId}</code>
            </dd>
            <dt>{t("platformPage.outbox.branch")}</dt>
            <dd>
              <code>{preview.branchId}</code>
            </dd>
            <dt>{t("platformPage.outbox.batchHash")}</dt>
            <dd>
              <code>{preview.batchDigest}</code>
            </dd>
          </dl>
          <ul className="pc-outbox-evidence">
            {preview.events.map((event) => (
              <li key={event.id}>
                <code>{event.id}</code>
                <span>{event.eventType}</span>
                <span>
                  {t("platformPage.outbox.eventState", {
                    status: event.status,
                    attempts: event.attempts,
                  })}
                </span>
                <span>{t("platformPage.outbox.envelopeHash")}</span>
                <code>{event.envelopeSha256}</code>
              </li>
            ))}
          </ul>
          {preview.pairs.map((pair) => (
            <details key={pair.refundIntentId} className="pc-outbox-proof">
              <summary>
                {t("platformPage.outbox.proof")}{" "}
                <code>{pair.refundIntentId}</code>
              </summary>
              <p>
                {t(
                  pair.evidenceKind === "OWNER_ATTESTATION"
                    ? "platformPage.outbox.ownerEvidence"
                    : "platformPage.outbox.operatorEvidence",
                )}
              </p>
              <dl className="pc-outbox-facts">
                <dt>{t("platformPage.outbox.pairIds")}</dt>
                <dd>
                  <code>{pair.requestedEventId}</code>
                  <br />
                  <code>{pair.deadLetterEventId}</code>
                </dd>
                <dt>{t("platformPage.outbox.closure")}</dt>
                <dd>
                  <code>{pair.closureEventId}</code>
                  <br />
                  <code>{pair.closure.sha256}</code>
                </dd>
                <dt>{t("platformPage.outbox.audit")}</dt>
                <dd>
                  <code>{pair.closureAuditId}</code>
                  <br />
                  <code>{pair.audit.sha256}</code>
                </dd>
                <dt>{t("platformPage.outbox.inbox")}</dt>
                <dd>
                  <code>{pair.inboxReceiptId}</code>
                  <br />
                  <code>{pair.inbox.eventId}</code>
                  <br />
                  <code>{pair.inbox.envelopeHash}</code>
                  <br />
                  {pair.inbox.consumer}
                </dd>
                {pair.ownerStatementSha256 && (
                  <>
                    <dt>{t("platformPage.outbox.ownerHash")}</dt>
                    <dd>
                      <code>{pair.ownerStatementSha256}</code>
                    </dd>
                  </>
                )}
              </dl>
            </details>
          ))}
          {!attempt && (
            <div className="pc-outbox-approval">
              <h3>{t("platformPage.outbox.confirmationStep")}</h3>
              <p>{t("platformPage.outbox.confirmationHint")}</p>
              <code className="pc-outbox-confirmation">
                {preview.confirmation}
              </code>
              <Textarea
                id="outbox-confirmation"
                label={t("platformPage.outbox.confirmation")}
                value={confirmation}
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  setApproved(false);
                }}
                autoComplete="off"
                spellCheck={false}
                maxLength={180}
                rows={3}
                disabled={unavailable || Boolean(busy)}
              />
              <Toggle
                checked={approved}
                onChange={setApproved}
                disabled={unavailable || Boolean(busy)}
                label={t("platformPage.outbox.approval")}
                description={t("platformPage.outbox.approvalHint")}
              />
              <Button
                variant="danger"
                disabled={unavailable || Boolean(busy) || !canApply}
                onClick={() => void apply(false)}
              >
                {t("platformPage.outbox.apply")}
              </Button>
            </div>
          )}
        </section>
      )}
      {attempt && (
        <div className="pc-outbox-approval" aria-live="polite">
          <p>
            {busy === "apply"
              ? t("platformPage.outbox.applying")
              : t("platformPage.outbox.retryHint")}
          </p>
          <p>
            {t("platformPage.outbox.attemptKey")} <code>{attempt.key}</code>
          </p>
          <Button
            disabled={unavailable || Boolean(busy)}
            onClick={() => void apply(true)}
          >
            {t("platformPage.outbox.retryExact")}
          </Button>
        </div>
      )}
      {receipt && (
        <section role="status" className="pc-outbox-receipt">
          <h3>
            {t("platformPage.outbox.receipt", { count: receipt.disposed })}
          </h3>
          <dl className="pc-outbox-facts">
            <dt>{t("platformPage.outbox.commandId")}</dt>
            <dd>
              <code>{receipt.commandId}</code>
            </dd>
            <dt>{t("platformPage.outbox.batchHash")}</dt>
            <dd>
              <code>{receipt.batchDigest}</code>
            </dd>
          </dl>
          <ul>
            {receipt.eventIds.map((id) => (
              <li key={id}>
                <code>{id}</code>
              </li>
            ))}
          </ul>
          <p>{t("platformPage.outbox.noEffects")}</p>
          <p>{t("platformPage.outbox.receiptHint")}</p>
        </section>
      )}
    </div>
  );
}
