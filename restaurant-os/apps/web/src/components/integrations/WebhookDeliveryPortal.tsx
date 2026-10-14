import { DialogPresence, DialogSurface } from "../../ui/dialog-presence";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Ban,
  Check,
  Copy,
  Inbox,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCcw,
  RotateCcw,
  Send,
  ShieldCheck,
  Webhook,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type PartnerCredentialOneTimeSecret,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEndpointStatus,
  type WebhookOneTimeSecret,
} from "../../lib/api";
import { formatDateTime as formatBranchDateTime } from "../../ui/formatters";
import {
  PUBLIC_WEBHOOK_EVENTS,
  buildWebhookEndpointPayload,
  canReplayWebhookDelivery,
  isWebhookDestinationShapeAllowed,
  safeWebhookUrlLabel,
  toWebhookDeliveryView,
} from "../../lib/webhook-ui";
import { PartnerApplicationManager } from "./PartnerApplicationManager";
import { CursorPager } from "./CursorPager";
import {
  advanceCursor,
  currentCursor,
  INITIAL_CURSOR_WINDOW,
  retreatCursor,
  type CursorWindow,
} from "./cursor-window";
import "./webhook-deliveries.css";

type Props = {
  token: string;
  experience?: "legacy" | "hub-v2";
};
type SecretContext = {
  id: string;
  secret: string;
  displayedOnce: true;
  operation: "webhook-created" | "webhook-rotated" | "credential-created";
  subjectLabel: string;
  identifierKind: "signingKey" | "keyPrefix";
  identifier: string;
  previousIdentifier?: string;
  previousValidUntil?: string;
};

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

const emptyDraft = {
  applicationId: "",
  url: "",
  description: "",
  eventTypes: ["order.sent"] as string[],
};

const eventLabelKeys: Record<string, string> = {
  "order.created": "integrations.webhooks.events.orderCreated",
  "order.sent": "integrations.webhooks.events.orderSent",
  "order.cancelled": "integrations.webhooks.events.orderCancelled",
  "bill.payment_registered":
    "integrations.webhooks.events.billPaymentRegistered",
  "bill.closed": "integrations.webhooks.events.billClosed",
  "table_session.opened": "integrations.webhooks.events.tableSessionOpened",
  "table_session.closed": "integrations.webhooks.events.tableSessionClosed",
};

function eventLabel(t: Translator, eventType: string) {
  const key = eventLabelKeys[eventType];
  return key ? t(key) : eventType;
}

export function WebhookDeliveryPortal({ token, experience = "legacy" }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const hubExperience = experience === "hub-v2";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deliveryStatus, setDeliveryStatus] = useState<
    WebhookDeliveryStatus | undefined
  >();
  const [deliveryWindow, setDeliveryWindow] = useState<CursorWindow>(() => ({
    ...INITIAL_CURSOR_WINDOW,
  }));
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oneTimeSecret, setOneTimeSecret] = useState<SecretContext | null>(
    null,
  );
  const [secretCopied, setSecretCopied] = useState(false);
  const [secretAcknowledged, setSecretAcknowledged] = useState(false);
  const [secretNotice, setSecretNotice] = useState<string | null>(null);
  const secretReturnFocus = useRef<HTMLElement | null>(null);

  const selectEndpoint = useCallback((endpointId: string | null) => {
    setDeliveryWindow({ ...INITIAL_CURSOR_WINDOW });
    setSelectedId(endpointId);
  }, []);

  const selectDeliveryStatus = useCallback(
    (status: WebhookDeliveryStatus | undefined) => {
      setDeliveryWindow({ ...INITIAL_CURSOR_WINDOW });
      setDeliveryStatus(status);
    },
    [],
  );

  const endpoints = useQuery({
    queryKey: ["webhooks", "endpoints"],
    queryFn: () => api.webhookEndpoints(token),
    staleTime: 20_000,
  });
  const applications = useQuery({
    queryKey: ["partner-applications"],
    queryFn: () => api.partnerApplications(token),
    staleTime: 60_000,
  });
  const selected = useMemo(
    () =>
      endpoints.data?.find((endpoint) => endpoint.id === selectedId) ?? null,
    [endpoints.data, selectedId],
  );
  const activeApplications = useMemo(
    () =>
      applications.data?.filter(
        (application) => application.status === "ACTIVE",
      ) ?? [],
    [applications.data],
  );
  const deliveryCursor = currentCursor(deliveryWindow);
  const deliveries = useQuery({
    queryKey: [
      "webhooks",
      selectedId,
      "deliveries",
      deliveryStatus ?? "ALL",
      experience,
      deliveryCursor ?? "first",
    ],
    queryFn: async () =>
      hubExperience
        ? api.webhookDeliveriesCursor(token, selectedId as string, {
            limit: 25,
            status: deliveryStatus,
            cursor: deliveryCursor ?? undefined,
          })
        : {
            items: await api.webhookDeliveries(
              token,
              selectedId as string,
              deliveryStatus,
            ),
            nextCursor: null,
            hasMore: false,
            asOf: new Date().toISOString(),
          },
    enabled: Boolean(selectedId),
    staleTime: 10_000,
  });

  useEffect(() => {
    const rows = endpoints.data ?? [];
    if (rows.length === 0) {
      if (selectedId !== null) selectEndpoint(null);
      return;
    }
    if (!selectedId || !rows.some((endpoint) => endpoint.id === selectedId)) {
      selectEndpoint(rows[0]?.id ?? null);
    }
  }, [endpoints.data, selectEndpoint, selectedId]);

  useEffect(() => {
    if (draft.applicationId || activeApplications.length === 0) return;
    setDraft((current) => ({
      ...current,
      applicationId: activeApplications[0]?.id ?? "",
    }));
  }, [activeApplications, draft.applicationId]);

  function rememberSecretTrigger() {
    secretReturnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }

  function showError(value: unknown, fallback: string) {
    setNotice(null);
    setError(value instanceof ApiError ? value.message : fallback);
  }

  function showPartnerCredentialSecret(
    credential: PartnerCredentialOneTimeSecret,
    subjectLabel: string,
  ) {
    rememberSecretTrigger();
    setOneTimeSecret({
      id: credential.id,
      secret: credential.key,
      displayedOnce: true,
      operation: "credential-created",
      subjectLabel,
      identifierKind: "keyPrefix",
      identifier: credential.prefix,
    });
    setSecretCopied(false);
    setSecretAcknowledged(false);
    setSecretNotice(null);
  }

  async function refreshEndpoints() {
    await queryClient.invalidateQueries({ queryKey: ["webhooks"] });
  }

  async function createEndpoint(event: FormEvent) {
    event.preventDefault();
    if (
      !activeApplications.some(
        (application) => application.id === draft.applicationId,
      )
    ) {
      setError(t("integrations.webhooks.errors.selectActiveApplication"));
      return;
    }
    const endpointPayload = buildWebhookEndpointPayload(draft);
    if (
      endpointPayload.eventTypes.length === 0 ||
      !isWebhookDestinationShapeAllowed(endpointPayload.url)
    ) {
      setError(t("integrations.webhooks.errors.invalidUrl"));
      return;
    }
    rememberSecretTrigger();
    setBusy("create");
    setError(null);
    try {
      const created = await api.createWebhookEndpoint(token, endpointPayload);
      setOneTimeSecret(
        webhookSecretContext(
          created,
          "webhook-created",
          safeWebhookUrlLabel(endpointPayload.url),
        ),
      );
      setSecretCopied(false);
      setSecretAcknowledged(false);
      setSecretNotice(null);
      setCreateOpen(false);
      setDraft({ ...emptyDraft, applicationId: draft.applicationId });
      setNotice(t("integrations.webhooks.notices.endpointCreated"));
      await refreshEndpoints();
      selectEndpoint(created.id);
    } catch (value) {
      showError(value, t("integrations.webhooks.errors.createFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function changeStatus(
    endpoint: WebhookEndpoint,
    status: WebhookEndpointStatus,
  ) {
    const destructive = status === "DISABLED";
    const prompt = destructive
      ? t("integrations.webhooks.confirms.disable", {
          url: safeWebhookUrlLabel(endpoint.url),
        })
      : status === "ACTIVE"
        ? t("integrations.webhooks.confirms.activate", {
            url: safeWebhookUrlLabel(endpoint.url),
          })
        : t("integrations.webhooks.confirms.pause", {
            url: safeWebhookUrlLabel(endpoint.url),
          });
    if (!window.confirm(prompt)) return;
    setBusy(`status:${endpoint.id}`);
    setError(null);
    try {
      await api.updateWebhookEndpoint(token, endpoint.id, { status });
      setNotice(
        t("integrations.webhooks.notices.statusChanged", {
          status: endpointStatusLabel(t, status).toLowerCase(),
        }),
      );
      await refreshEndpoints();
    } catch (value) {
      showError(value, t("integrations.webhooks.errors.statusFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function rotateSecret(endpoint: WebhookEndpoint) {
    if (
      !window.confirm(
        t("integrations.webhooks.confirms.rotate", {
          url: safeWebhookUrlLabel(endpoint.url),
        }),
      )
    )
      return;
    rememberSecretTrigger();
    setBusy(`rotate:${endpoint.id}`);
    setError(null);
    try {
      const rotated = await api.rotateWebhookSigningSecret(token, endpoint.id);
      setOneTimeSecret(
        webhookSecretContext(
          rotated,
          "webhook-rotated",
          safeWebhookUrlLabel(endpoint.url),
        ),
      );
      setSecretCopied(false);
      setSecretAcknowledged(false);
      setSecretNotice(null);
      setNotice(t("integrations.webhooks.notices.rotated"));
      await refreshEndpoints();
    } catch (value) {
      showError(value, t("integrations.webhooks.errors.rotateFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function replayDelivery(
    delivery: ReturnType<typeof toWebhookDeliveryView>,
  ) {
    if (!canReplayWebhookDelivery(delivery.status as WebhookDeliveryStatus))
      return;
    if (
      !window.confirm(
        t("integrations.webhooks.confirms.replay", {
          eventType: delivery.eventType,
          id: shortId(delivery.eventId),
        }),
      )
    )
      return;
    setBusy(`replay:${delivery.id}`);
    setError(null);
    try {
      await api.replayWebhookDelivery(token, delivery.id);
      setNotice(t("integrations.webhooks.notices.replayQueued"));
      await queryClient.invalidateQueries({
        queryKey: ["webhooks", selectedId, "deliveries"],
      });
    } catch (value) {
      showError(value, t("integrations.webhooks.errors.replayFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function copySecret() {
    if (!oneTimeSecret) return;
    try {
      await navigator.clipboard.writeText(oneTimeSecret.secret);
      setSecretCopied(true);
      setSecretNotice(t("integrations.webhooks.secret.copied"));
    } catch {
      setSecretNotice(t("integrations.webhooks.secret.copyBlocked"));
    }
  }

  function discardSecret() {
    if (!secretAcknowledged) return;
    setOneTimeSecret(null);
    setSecretCopied(false);
    setSecretAcknowledged(false);
    setSecretNotice(null);
    requestAnimationFrame(() => secretReturnFocus.current?.focus());
  }

  if (endpoints.isLoading) {
    return (
      <>
        <PartnerApplicationManager
          token={token}
          onCredentialSecret={showPartnerCredentialSecret}
        />
        <div className="webhook-state" role="status">
          {t("integrations.webhooks.loading")}
        </div>
        <DialogPresence>{oneTimeSecret && (
          <OneTimeSecretDialog
            oneTimeSecret={oneTimeSecret}
            copied={secretCopied}
            acknowledged={secretAcknowledged}
            notice={secretNotice}
            onCopy={() => void copySecret()}
            onAcknowledge={setSecretAcknowledged}
            onDone={discardSecret}
          />
        )}</DialogPresence>
      </>
    );
  }
  if (endpoints.isError) {
    return (
      <>
        <PartnerApplicationManager
          token={token}
          onCredentialSecret={showPartnerCredentialSecret}
        />
        <div className="webhook-state is-error" role="alert">
          <AlertTriangle size={20} />
          <strong>{t("integrations.webhooks.loadError")}</strong>
          <button
            className="cust-ghost"
            onClick={() => void endpoints.refetch()}
          >
            {t("integrations.webhooks.retry")}
          </button>
        </div>
        <DialogPresence>{oneTimeSecret && (
          <OneTimeSecretDialog
            oneTimeSecret={oneTimeSecret}
            copied={secretCopied}
            acknowledged={secretAcknowledged}
            notice={secretNotice}
            onCopy={() => void copySecret()}
            onAcknowledge={setSecretAcknowledged}
            onDone={discardSecret}
          />
        )}</DialogPresence>
      </>
    );
  }

  const deliveryViews = (deliveries.data?.items ?? []).map(
    toWebhookDeliveryView,
  );
  return (
    <>
      <PartnerApplicationManager
        token={token}
        onCredentialSecret={showPartnerCredentialSecret}
      />
      <section
        id="webhook-deliveries"
        className="webhook-portal"
        aria-labelledby="webhook-title"
      >
        <header className="webhook-head">
          <div>
            <span className="cc-kicker">
              <Webhook size={14} /> Partner Webhooks
            </span>
            <h2 id="webhook-title">{t("integrations.webhooks.title")}</h2>
            <p>{t("integrations.webhooks.subtitle")}</p>
          </div>
          <div>
            <button
              className="cust-ghost"
              onClick={() => void refreshEndpoints()}
              disabled={endpoints.isFetching}
            >
              <RefreshCcw size={14} />{" "}
              {endpoints.isFetching
                ? t("integrations.webhooks.refreshing")
                : t("integrations.webhooks.refresh")}
            </button>
            <button
              className="cust-primary"
              onClick={() => {
                setCreateOpen((open) => !open);
                setError(null);
              }}
              disabled={
                applications.isLoading ||
                applications.isError ||
                activeApplications.length === 0
              }
              aria-expanded={createOpen}
              aria-controls={createOpen ? "webhook-create-form" : undefined}
            >
              <Plus size={14} /> {t("integrations.webhooks.newEndpoint")}
            </button>
          </div>
        </header>

        {endpoints.isFetching && (
          <div className="commerce-stale" role="status">
            {t("integrations.webhooks.stale")}
          </div>
        )}
        {notice && (
          <div className="commerce-notice" role="status">
            <Check size={15} /> {notice}
          </div>
        )}
        {error && (
          <div className="cust-form-error" role="alert">
            {error}
          </div>
        )}
        {applications.isError && (
          <div className="webhook-inline-warning" role="alert">
            <AlertTriangle size={15} />{" "}
            {t("integrations.webhooks.partnersUnavailable")}
          </div>
        )}
        {!applications.isLoading &&
          !applications.isError &&
          activeApplications.length === 0 && (
            <div className="webhook-inline-warning" role="status">
              <ShieldCheck size={15} />{" "}
              {t("integrations.webhooks.createPartnerFirst")}
            </div>
          )}

        {createOpen && (
          <form
            id="webhook-create-form"
            className="webhook-create"
            onSubmit={(event) => void createEndpoint(event)}
          >
            <header>
              <strong>{t("integrations.webhooks.createForm.title")}</strong>
              <span>{t("integrations.webhooks.createForm.hint")}</span>
            </header>
            <label>
              {t("integrations.webhooks.createForm.partnerApplication")}
              <select
                value={draft.applicationId}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    applicationId: event.target.value,
                  }))
                }
                required
                autoFocus
              >
                <option value="">
                  {t("integrations.webhooks.createForm.select")}
                </option>
                {activeApplications.map((application) => (
                  <option key={application.id} value={application.id}>
                    {application.name}
                    {application.branchId
                      ? ` · ${t("integrations.webhooks.createForm.branchSuffix")}`
                      : ` · ${t("integrations.webhooks.createForm.tenantSuffix")}`}
                  </option>
                ))}
              </select>
            </label>
            <label className="is-wide">
              {t("integrations.webhooks.createForm.urlLabel")}
              <input
                type="url"
                inputMode="url"
                pattern="https://.*"
                maxLength={2_048}
                placeholder={t(
                  "integrations.webhooks.createForm.urlPlaceholder",
                )}
                value={draft.url}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    url: event.target.value,
                  }))
                }
                required
              />
            </label>
            <label className="is-wide">
              {t("integrations.webhooks.createForm.descriptionLabel")}
              <input
                maxLength={300}
                value={draft.description}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
              />
            </label>
            <fieldset className="webhook-events">
              <legend>
                {t("integrations.webhooks.createForm.eventsLegend")}
              </legend>
              {PUBLIC_WEBHOOK_EVENTS.map((eventType) => (
                <label key={eventType}>
                  <input
                    type="checkbox"
                    checked={draft.eventTypes.includes(eventType)}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        eventTypes: event.target.checked
                          ? [...current.eventTypes, eventType]
                          : current.eventTypes.filter(
                              (item) => item !== eventType,
                            ),
                      }))
                    }
                  />
                  <span>
                    <strong>{eventLabel(t, eventType)}</strong>
                    <code>{eventType}.v1</code>
                  </span>
                </label>
              ))}
            </fieldset>
            <footer>
              <button
                type="button"
                className="cust-ghost"
                onClick={() => {
                  setCreateOpen(false);
                  setDraft({
                    ...emptyDraft,
                    applicationId: draft.applicationId,
                  });
                }}
              >
                {t("integrations.webhooks.cancel")}
              </button>
              <button
                type="submit"
                className="cust-primary"
                disabled={
                  busy === "create" ||
                  !draft.applicationId ||
                  !draft.url ||
                  draft.eventTypes.length === 0
                }
              >
                <KeyRound size={14} />{" "}
                {busy === "create"
                  ? t("integrations.webhooks.createForm.creating")
                  : t("integrations.webhooks.createForm.createAndIssue")}
              </button>
            </footer>
          </form>
        )}

        {(endpoints.data?.length ?? 0) === 0 ? (
          <div className="webhook-empty">
            <Inbox size={27} />
            <strong>{t("integrations.webhooks.emptyTitle")}</strong>
            <span>{t("integrations.webhooks.emptyBody")}</span>
          </div>
        ) : (
          <div className="webhook-workspace">
            <nav
              className="webhook-endpoints"
              aria-label={t("integrations.webhooks.endpointsNavAria")}
            >
              {endpoints.data?.map((endpoint) => (
                <button
                  key={endpoint.id}
                  type="button"
                  className={endpoint.id === selectedId ? "is-active" : ""}
                  onClick={() => selectEndpoint(endpoint.id)}
                  aria-current={endpoint.id === selectedId ? "true" : undefined}
                >
                  <span
                    className={`webhook-dot is-${endpoint.status.toLowerCase()}`}
                  />
                  <span>
                    <strong>{safeWebhookUrlLabel(endpoint.url)}</strong>
                    <small>
                      {t("integrations.webhooks.endpointMeta", {
                        events: endpoint.subscriptions.length,
                        deliveries: endpoint._count.deliveries,
                      })}
                    </small>
                  </span>
                  <em>{endpointStatusLabel(t, endpoint.status)}</em>
                </button>
              ))}
            </nav>

            {selected && (
              <article
                className="webhook-detail"
                aria-labelledby="webhook-endpoint-title"
              >
                <header>
                  <div>
                    <span>
                      {t("integrations.webhooks.detail.keyLabel", {
                        id: selected.signingKeyId,
                      })}
                    </span>
                    <h3 id="webhook-endpoint-title">
                      {safeWebhookUrlLabel(selected.url)}
                    </h3>
                    <p>
                      {selected.description ||
                        t("integrations.webhooks.detail.noDescription")}
                    </p>
                  </div>
                  <span
                    className={`webhook-status is-${selected.status.toLowerCase()}`}
                  >
                    {endpointStatusLabel(t, selected.status)}
                  </span>
                </header>
                <div
                  className="webhook-actions"
                  aria-label={t("integrations.webhooks.detail.actionsAria")}
                >
                  {selected.status === "ACTIVE" ? (
                    <button
                      className="cust-ghost"
                      onClick={() => void changeStatus(selected, "PAUSED")}
                      disabled={busy !== null}
                    >
                      <Pause size={14} />{" "}
                      {t("integrations.webhooks.detail.pause")}
                    </button>
                  ) : (
                    <button
                      className="cust-ghost"
                      onClick={() => void changeStatus(selected, "ACTIVE")}
                      disabled={busy !== null}
                    >
                      <Play size={14} />{" "}
                      {t("integrations.webhooks.detail.activate")}
                    </button>
                  )}
                  {selected.status !== "DISABLED" && (
                    <button
                      className="cust-danger"
                      onClick={() => void changeStatus(selected, "DISABLED")}
                      disabled={busy !== null}
                    >
                      <Ban size={14} />{" "}
                      {t("integrations.webhooks.detail.disable")}
                    </button>
                  )}
                  <button
                    className="cust-ghost"
                    onClick={() => void rotateSecret(selected)}
                    disabled={busy !== null}
                  >
                    <KeyRound size={14} />{" "}
                    {t("integrations.webhooks.detail.rotateSecret")}
                  </button>
                </div>
                <dl className="webhook-facts">
                  <div>
                    <dt>
                      {t("integrations.webhooks.facts.consecutiveFailures")}
                    </dt>
                    <dd>{selected.consecutiveFailures}</dd>
                  </div>
                  <div>
                    <dt>{t("integrations.webhooks.facts.scope")}</dt>
                    <dd>
                      {selected.branchId
                        ? t("integrations.webhooks.facts.branch")
                        : t("integrations.webhooks.facts.tenant")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("integrations.webhooks.facts.updated")}</dt>
                    <dd>{formatDateTime(selected.updatedAt)}</dd>
                  </div>
                  <div>
                    <dt>{t("integrations.webhooks.facts.subscriptions")}</dt>
                    <dd>
                      {selected.subscriptions
                        .map((subscription) => subscription.eventType)
                        .join(", ")}
                    </dd>
                  </div>
                </dl>

                <section
                  className="webhook-deliveries"
                  aria-labelledby="webhook-deliveries-title"
                >
                  <header>
                    <div>
                      <span className="cc-kicker">
                        <Send size={13} /> Journal
                      </span>
                      <h4 id="webhook-deliveries-title">
                        {t("integrations.webhooks.journal.title")}
                      </h4>
                    </div>
                    <label>
                      {t("integrations.webhooks.journal.stateFilter")}
                      <select
                        value={deliveryStatus ?? ""}
                        onChange={(event) =>
                          selectDeliveryStatus(
                            (event.target.value || undefined) as
                              WebhookDeliveryStatus | undefined,
                          )
                        }
                      >
                        <option value="">
                          {t("integrations.webhooks.journal.all")}
                        </option>
                        <option value="PENDING">
                          {t("integrations.webhooks.deliveryStatus.pending")}
                        </option>
                        <option value="PROCESSING">
                          {t("integrations.webhooks.deliveryStatus.processing")}
                        </option>
                        <option value="DELIVERED">
                          {t("integrations.webhooks.deliveryStatus.delivered")}
                        </option>
                        <option value="FAILED">
                          {t("integrations.webhooks.deliveryStatus.failed")}
                        </option>
                        <option value="DEAD_LETTER">
                          {t("integrations.webhooks.deliveryStatus.deadLetter")}
                        </option>
                      </select>
                    </label>
                  </header>
                  {deliveries.isLoading ? (
                    <div className="webhook-journal-state" role="status">
                      {t("integrations.webhooks.journal.loading")}
                    </div>
                  ) : deliveries.isError ? (
                    <div
                      className="webhook-journal-state is-error"
                      role="alert"
                    >
                      <AlertTriangle size={16} />{" "}
                      {t("integrations.webhooks.journal.loadError")}
                      <button
                        className="cust-ghost"
                        onClick={() => void deliveries.refetch()}
                      >
                        {t("integrations.webhooks.retry")}
                      </button>
                    </div>
                  ) : deliveryViews.length === 0 ? (
                    <div className="webhook-journal-state">
                      <Inbox size={17} />{" "}
                      {t("integrations.webhooks.journal.empty")}
                    </div>
                  ) : (
                    <ol className="webhook-delivery-list">
                      {deliveryViews.map((delivery) => (
                        <li key={delivery.id}>
                          <span
                            className={`webhook-delivery-status is-${delivery.status.toLowerCase()}`}
                          >
                            {deliveryStatusLabel(t, delivery.status)}
                          </span>
                          <div>
                            <strong>{eventLabel(t, delivery.eventType)}</strong>
                            <small>
                              {shortId(delivery.eventId)} · v
                              {delivery.eventVersion} ·{" "}
                              {formatDateTime(delivery.createdAt)}
                            </small>
                          </div>
                          <dl>
                            <div>
                              <dt>
                                {t("integrations.webhooks.journal.attempts")}
                              </dt>
                              <dd>{delivery.attempts}</dd>
                            </div>
                            <div>
                              <dt>HTTP</dt>
                              <dd>{delivery.responseStatus ?? "—"}</dd>
                            </div>
                            <div>
                              <dt>
                                {t("integrations.webhooks.journal.errorLabel")}
                              </dt>
                              <dd>{delivery.lastErrorCode ?? "—"}</dd>
                            </div>
                          </dl>
                          {canReplayWebhookDelivery(
                            delivery.status as WebhookDeliveryStatus,
                          ) && (
                            <button
                              className="cust-ghost"
                              onClick={() => void replayDelivery(delivery)}
                              disabled={busy !== null}
                            >
                              <RotateCcw size={13} />{" "}
                              {busy === `replay:${delivery.id}`
                                ? t("integrations.webhooks.journal.replaying")
                                : t("integrations.webhooks.journal.replay")}
                            </button>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                  {hubExperience && (
                    <CursorPager
                      hasPrevious={deliveryWindow.index > 0}
                      hasMore={deliveries.data?.hasMore ?? false}
                      loading={deliveries.isFetching}
                      asOf={deliveries.data?.asOf ?? null}
                      onPrevious={() =>
                        setDeliveryWindow((current) => retreatCursor(current))
                      }
                      onNext={() =>
                        setDeliveryWindow((current) =>
                          advanceCursor(
                            current,
                            deliveries.data?.nextCursor ?? null,
                          ),
                        )
                      }
                    />
                  )}
                  <footer>
                    <ShieldCheck size={13} />{" "}
                    {t("integrations.webhooks.journal.footer")}
                  </footer>
                </section>
              </article>
            )}
          </div>
        )}

        <DialogPresence>{oneTimeSecret && (
          <OneTimeSecretDialog
            oneTimeSecret={oneTimeSecret}
            copied={secretCopied}
            acknowledged={secretAcknowledged}
            notice={secretNotice}
            onCopy={() => void copySecret()}
            onAcknowledge={setSecretAcknowledged}
            onDone={discardSecret}
          />
        )}</DialogPresence>
      </section>
    </>
  );
}

function OneTimeSecretDialog({
  oneTimeSecret,
  copied,
  acknowledged,
  notice,
  onCopy,
  onAcknowledge,
  onDone,
}: {
  oneTimeSecret: SecretContext;
  copied: boolean;
  acknowledged: boolean;
  notice: string | null;
  onCopy: () => void;
  onAcknowledge: (value: boolean) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  function trapFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [
      ...(dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:not([disabled]), input:not([disabled])",
      ) ?? []),
    ];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
  return (
    <div className="webhook-secret-backdrop">
      <DialogSurface as="div"
        ref={dialogRef}
        className="webhook-secret-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="webhook-secret-title"
        aria-describedby="webhook-secret-description"
        onKeyDown={trapFocus}
      >
        <span className="webhook-secret-icon">
          <KeyRound size={20} />
        </span>
        <span className="cc-kicker">
          {t("integrations.webhooks.secret.onceKicker")}
        </span>
        <h3 id="webhook-secret-title">
          {oneTimeSecret.operation === "credential-created"
            ? t("integrations.webhooks.secret.credentialCreatedTitle")
            : oneTimeSecret.operation === "webhook-rotated"
              ? t("integrations.webhooks.secret.rotatedTitle")
              : t("integrations.webhooks.secret.createdTitle")}
        </h3>
        <p id="webhook-secret-description">
          {t("integrations.webhooks.secret.keepPrefix")}{" "}
          <strong>{oneTimeSecret.subjectLabel}</strong>
          {t("integrations.webhooks.secret.keepSuffix")}
        </p>
        <div className="webhook-secret-value">
          <code>{oneTimeSecret.secret}</code>
          <button
            type="button"
            className="cust-primary"
            onClick={onCopy}
            autoFocus
          >
            <Copy size={14} />{" "}
            {copied
              ? t("integrations.webhooks.secret.copiedButton")
              : t("integrations.webhooks.secret.copyButton")}
          </button>
        </div>
        <dl>
          <div>
            <dt>
              {oneTimeSecret.identifierKind === "signingKey"
                ? t("integrations.webhooks.secret.signingKey")
                : t("integrations.webhooks.secret.keyPrefix")}
            </dt>
            <dd>{oneTimeSecret.identifier}</dd>
          </div>
          {oneTimeSecret.previousIdentifier && (
            <div>
              <dt>{t("integrations.webhooks.secret.previousKey")}</dt>
              <dd>{oneTimeSecret.previousIdentifier}</dd>
            </div>
          )}
          {oneTimeSecret.previousValidUntil && (
            <div>
              <dt>{t("integrations.webhooks.secret.previousGrace")}</dt>
              <dd>
                {t("integrations.webhooks.secret.graceUntil", {
                  date: formatDateTime(oneTimeSecret.previousValidUntil),
                })}
              </dd>
            </div>
          )}
        </dl>
        {notice && (
          <p className="webhook-secret-notice" role="status">
            {notice}
          </p>
        )}
        <label className="webhook-secret-confirm">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => onAcknowledge(event.target.checked)}
          />{" "}
          {t("integrations.webhooks.secret.acknowledge")}
        </label>
        <button
          type="button"
          className="cust-ghost"
          onClick={onDone}
          disabled={!acknowledged}
        >
          {t("integrations.webhooks.secret.finish")}
        </button>
      </DialogSurface>
    </div>
  );
}

function endpointStatusLabel(t: Translator, status: WebhookEndpointStatus) {
  return t(
    (
      {
        ACTIVE: "integrations.webhooks.endpointStatus.active",
        PAUSED: "integrations.webhooks.endpointStatus.paused",
        DISABLED: "integrations.webhooks.endpointStatus.disabled",
      } as const
    )[status],
  );
}
function deliveryStatusLabel(t: Translator, status: string) {
  const key = (
    {
      PENDING: "integrations.webhooks.deliveryStatus.pending",
      PROCESSING: "integrations.webhooks.deliveryStatus.processing",
      DELIVERED: "integrations.webhooks.deliveryStatus.delivered",
      FAILED: "integrations.webhooks.deliveryStatus.failed",
      DEAD_LETTER: "integrations.webhooks.deliveryStatus.deadLetter",
    } as Record<string, string>
  )[status];
  return key ? t(key) : status;
}
function webhookSecretContext(
  value: WebhookOneTimeSecret,
  operation: SecretContext["operation"],
  subjectLabel: string,
): SecretContext {
  return {
    id: value.id,
    secret: value.secret,
    displayedOnce: true,
    identifier: value.signingKeyId,
    identifierKind: "signingKey",
    ...(value.previousSigningKeyId
      ? { previousIdentifier: value.previousSigningKeyId }
      : {}),
    ...(value.previousKeyValidUntil
      ? { previousValidUntil: value.previousKeyValidUntil }
      : {}),
    operation,
    subjectLabel,
  };
}
function shortId(value: string) {
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}
function formatDateTime(value: string) {
  return formatBranchDateTime(value);
}
