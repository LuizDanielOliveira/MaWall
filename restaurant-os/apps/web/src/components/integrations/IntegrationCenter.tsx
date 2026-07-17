import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CircleDot,
  CloudCog,
  Database,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  Link2,
  Pause,
  PlugZap,
  Plus,
  RefreshCcw,
  RotateCw,
  ShieldCheck,
  Unplug,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type IntegrationConnection,
  type IntegrationDataHealth,
  type IntegrationProvider,
} from "../../lib/api";
import {
  buildIntegrationConnectionPayload,
  canRunIntegrationOperations,
  isIntegrationDataStale,
} from "../../lib/integration-ui";
import { WebhookDeliveryPortal } from "./WebhookDeliveryPortal";
import "../commercial/commercial.css";
import "./integrations.css";

type Props = { token: string | null; canManage: boolean };
type WizardDraft = {
  provider: string;
  displayName: string;
  externalAccountRef: string;
  secret: string;
  sourceRef: string;
  clientId: string;
  documentIds: string;
};

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

const emptyDraft: WizardDraft = {
  provider: "",
  displayName: "",
  externalAccountRef: "",
  secret: "",
  sourceRef: "",
  clientId: "",
  documentIds: "",
};

const providerPresentationKeys: Record<
  string,
  {
    titleKey: string;
    badgeKey: string;
    descriptionKey: string;
    readinessKey: string;
    icon: typeof FlaskConical;
  }
> = {
  "fixture-br-pos": {
    titleKey: "integrations.center.providers.fixture.title",
    badgeKey: "integrations.center.providers.fixture.badge",
    descriptionKey: "integrations.center.providers.fixture.description",
    readinessKey: "integrations.center.providers.fixture.readiness",
    icon: FlaskConical,
  },
  "csv-br-pos": {
    titleKey: "integrations.center.providers.csv.title",
    badgeKey: "integrations.center.providers.csv.badge",
    descriptionKey: "integrations.center.providers.csv.description",
    readinessKey: "integrations.center.providers.csv.readiness",
    icon: FileSpreadsheet,
  },
  "nuvem-fiscal": {
    titleKey: "integrations.center.providers.nuvemFiscal.title",
    badgeKey: "integrations.center.providers.nuvemFiscal.badge",
    descriptionKey: "integrations.center.providers.nuvemFiscal.description",
    readinessKey: "integrations.center.providers.nuvemFiscal.readiness",
    icon: CloudCog,
  },
};

export function IntegrationCenter({ token, canManage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [draft, setDraft] = useState<WizardDraft>(emptyDraft);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replayDraft, setReplayDraft] = useState<{
    connectionId: string;
    reason: string;
  } | null>(null);

  const providers = useQuery({
    queryKey: ["integrations", "providers"],
    queryFn: () => api.integrationProviders(token as string),
    enabled: Boolean(token && canManage),
    staleTime: 5 * 60_000,
  });
  const connections = useQuery({
    queryKey: ["integrations", "connections"],
    queryFn: () => api.integrationConnections(token as string),
    enabled: Boolean(token && canManage),
    staleTime: 30_000,
  });
  const health = useQuery({
    queryKey: ["integrations", "data-health"],
    queryFn: () => api.integrationDataHealth(token as string),
    enabled: Boolean(token && canManage),
    staleTime: 30_000,
  });

  const selected = useMemo(
    () =>
      connections.data?.find((item) => item.publicId === selectedId) ?? null,
    [connections.data, selectedId],
  );
  const selectedHealth =
    health.data?.find((item) => item.publicId === selectedId) ?? null;

  useEffect(() => {
    if (!connections.data?.length) {
      setSelectedId(null);
      return;
    }
    if (
      !selectedId ||
      !connections.data.some((item) => item.publicId === selectedId)
    ) {
      setSelectedId(connections.data[0]?.publicId ?? null);
    }
  }, [connections.data, selectedId]);

  const runs = useQuery({
    queryKey: ["integrations", selectedId, "runs"],
    queryFn: () => api.integrationRuns(token as string, selectedId as string),
    enabled: Boolean(token && canManage && selectedId),
    staleTime: 15_000,
  });
  const issues = useQuery({
    queryKey: ["integrations", selectedId, "issues"],
    queryFn: () =>
      api.integrationReconciliationIssues(
        token as string,
        selectedId as string,
      ),
    enabled: Boolean(token && canManage && selectedId),
    staleTime: 15_000,
  });

  const create = useMutation({
    mutationFn: async () => {
      try {
        const scopedSecret =
          draft.provider === "nuvem-fiscal"
            ? await api.registerIntegrationSecret(
                token as string,
                draft.provider,
                draft.secret,
              )
            : null;
        return await api.createIntegrationConnection(
          token as string,
          buildIntegrationConnectionPayload(draft, scopedSecret?.secretRef),
        );
      } finally {
        setDraft((current) => ({ ...current, secret: "" }));
      }
    },
    onSuccess: (created) => {
      setNotice(
        t("integrations.center.notices.created", {
          name: created.displayName,
        }),
      );
      setError(null);
      setWizardOpen(false);
      setWizardStep(1);
      setDraft(emptyDraft);
      setSelectedId(created.publicId);
      invalidate();
    },
    onError: showError,
  });
  const testConnection = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.testIntegrationConnection(token as string, connection.publicId),
    onSuccess: (result) => {
      setNotice(
        t("integrations.center.notices.testDone", { code: result.code }),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const sync = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.syncIntegrationConnection(
        token as string,
        connection.publicId,
        streamFor(connection.provider, providers.data),
      ),
    onSuccess: (run) => {
      setNotice(
        run.status === "PENDING"
          ? t("integrations.center.notices.syncQueued")
          : t("integrations.center.notices.syncResult", {
              status: run.status.toLowerCase(),
              persisted: run.persisted,
              discarded: run.discarded,
              deduplicated: run.deduplicated,
            }),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const reconcile = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.reconcileIntegrationConnection(token as string, connection.publicId),
    onSuccess: (result) => {
      const coverage = (result.coverage * 100).toLocaleString("pt-BR", {
        maximumFractionDigits: 1,
      });
      setNotice(
        result.gatePassed
          ? t("integrations.center.notices.reconcilePassed", {
              coverage,
              reconciled: result.reconciled,
              total: result.totalExternalIdentities,
            })
          : t("integrations.center.notices.reconcileBlocked", {
              coverage,
              missing: result.missing,
              drifted: result.drifted,
            }),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const replay = useMutation({
    mutationFn: ({
      connection,
      reason,
    }: {
      connection: IntegrationConnection;
      reason: string;
    }) =>
      api.replayIntegrationConnection(
        token as string,
        connection.publicId,
        streamFor(connection.provider, providers.data),
        reason,
      ),
    onSuccess: (run) => {
      setNotice(
        t("integrations.center.notices.replayQueued", {
          id: run.id.slice(0, 8),
          version: run.adapterVersion,
        }),
      );
      setReplayDraft(null);
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const updateStatus = useMutation({
    mutationFn: ({
      connection,
      status,
    }: {
      connection: IntegrationConnection;
      status: "DRAFT" | "PAUSED" | "DISCONNECTED";
    }) =>
      api.updateIntegrationConnection(token as string, connection.publicId, {
        status,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData<IntegrationConnection[]>(
        ["integrations", "connections"],
        (current) =>
          current?.map((connection) =>
            connection.publicId === updated.publicId
              ? { ...connection, ...updated }
              : connection,
          ),
      );
      setNotice(
        updated.status === "DISCONNECTED"
          ? t("integrations.center.notices.disconnected")
          : updated.status === "DRAFT"
            ? t("integrations.center.notices.resumePrepared")
            : t("integrations.center.notices.paused"),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["integrations"] });
  }
  function showError(value: unknown) {
    setNotice(null);
    setError(
      value instanceof ApiError
        ? value.message
        : t("integrations.center.errors.operationFailed"),
    );
  }
  function openWizard() {
    setDraft(emptyDraft);
    setWizardStep(1);
    setError(null);
    setWizardOpen(true);
  }

  if (!canManage) {
    return (
      <div className="commerce-state">
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("integrations.center.requiresPermission")}</span>
      </div>
    );
  }
  if (providers.isLoading || connections.isLoading || health.isLoading) {
    return (
      <div className="commerce-state" role="status">
        {t("integrations.center.loading")}
      </div>
    );
  }
  if (providers.isError || connections.isError || health.isError) {
    return (
      <div className="commerce-state is-error" role="alert">
        <AlertTriangle size={20} />
        <strong>{t("integrations.center.loadError")}</strong>
        <button className="cust-ghost" onClick={invalidate}>
          {t("integrations.center.retry")}
        </button>
      </div>
    );
  }

  const dataHealth = health.data ?? [];
  const totalRecords = dataHealth.reduce(
    (total, item) => total + item.records,
    0,
  );
  const totalIssues = dataHealth.reduce(
    (total, item) => total + item.openIssues,
    0,
  );
  const healthy = dataHealth.filter(
    (item) =>
      item.status === "ACTIVE" &&
      item.openIssues === 0 &&
      item.reconciliation.status === "PASSED",
  ).length;

  return (
    <section className="integration-page" aria-labelledby="integrations-title">
      <h2 id="integrations-title" className="ros-sr-only">
        {t("integrations.center.title")}
      </h2>
      <div
        className="integration-head"
        role="group"
        aria-label={t("integrations.center.headActionsAria")}
      >
        <span className="cc-kicker">
          <PlugZap size={13} /> {t("integrations.center.shadowMode")}
        </span>
        <div className="integration-head-actions">
          <button
            className="cust-ghost"
            onClick={invalidate}
            disabled={connections.isFetching || health.isFetching}
          >
            <RefreshCcw size={14} /> {t("integrations.center.refresh")}
          </button>
          <button className="cust-primary" onClick={openWizard}>
            <Plus size={15} /> {t("integrations.center.newConnection")}
          </button>
        </div>
      </div>

      {(connections.isFetching || health.isFetching) && (
        <div className="commerce-stale" role="status">
          {t("integrations.center.backgroundRefresh")}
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

      <section
        className="integration-kpis"
        aria-label={t("integrations.center.kpis.aria")}
      >
        <HealthFact
          icon={Link2}
          label={t("integrations.center.kpis.connections")}
          value={String(dataHealth.length)}
        />
        <HealthFact
          icon={Database}
          label={t("integrations.center.kpis.mirroredRecords")}
          value={totalRecords.toLocaleString("pt-BR")}
        />
        <HealthFact
          icon={ShieldCheck}
          label={t("integrations.center.kpis.noPending")}
          value={`${healthy}/${dataHealth.length}`}
        />
        <HealthFact
          icon={AlertTriangle}
          label={t("integrations.center.kpis.openIssues")}
          value={String(totalIssues)}
          tone={totalIssues > 0 ? "warning" : "good"}
        />
      </section>

      {wizardOpen && (
        <ConnectionWizard
          providers={providers.data ?? []}
          step={wizardStep}
          draft={draft}
          pending={create.isPending}
          onDraft={setDraft}
          onStep={setWizardStep}
          onClose={() => {
            setDraft(emptyDraft);
            setWizardOpen(false);
          }}
          onCreate={() => create.mutate()}
        />
      )}

      {(connections.data?.length ?? 0) === 0 ? (
        <section className="integration-empty">
          <PlugZap size={32} aria-hidden="true" />
          <h2>{t("integrations.center.empty.title")}</h2>
          <p>{t("integrations.center.empty.body")}</p>
          <button className="cust-primary" onClick={openWizard}>
            <Plus size={15} /> {t("integrations.center.empty.cta")}
          </button>
        </section>
      ) : (
        <div className="integration-shell">
          <nav
            className="integration-list"
            aria-label={t("integrations.center.connectionsNavAria")}
          >
            {connections.data?.map((connection) => (
              <button
                key={connection.publicId}
                className={
                  selectedId === connection.publicId ? "is-active" : ""
                }
                aria-current={
                  selectedId === connection.publicId ? "true" : undefined
                }
                onClick={() => setSelectedId(connection.publicId)}
              >
                <span
                  className={`integration-dot is-${connection.status.toLowerCase()}`}
                />
                <span>
                  <strong>{connection.displayName}</strong>
                  <small>{providerTitle(t, connection.provider)}</small>
                </span>
                <em>{connectionStatus(t, connection.status)}</em>
              </button>
            ))}
          </nav>

          {selected && (
            <section
              className="integration-detail"
              aria-labelledby="integration-detail-title"
            >
              <header>
                <div>
                  <span>
                    {providerTitle(t, selected.provider)} · adapter v
                    {selected.adapterVersion} ·{" "}
                    {selected.mode === "SHADOW_READ_ONLY"
                      ? t("integrations.center.detail.shadowReadOnly")
                      : t("integrations.center.detail.readOnly")}
                  </span>
                  <h2 id="integration-detail-title">{selected.displayName}</h2>
                  <p>
                    {providerPresentationKeys[selected.provider]
                      ? t(
                          providerPresentationKeys[selected.provider]!
                            .readinessKey,
                        )
                      : t("integrations.center.detail.defaultReadiness")}
                  </p>
                </div>
                <span
                  className={`integration-status is-${selected.status.toLowerCase()}`}
                >
                  {connectionStatus(t, selected.status)}
                </span>
              </header>

              <div className="integration-actions">
                {selected.status === "DRAFT" ? (
                  <>
                    <button
                      className="cust-primary"
                      onClick={() => testConnection.mutate(selected)}
                      disabled={testConnection.isPending}
                    >
                      <Gauge size={14} />{" "}
                      {testConnection.isPending
                        ? t("integrations.center.actions.testing")
                        : t("integrations.center.actions.testBeforeActivate")}
                    </button>
                    <div className="integration-operation-lock" role="status">
                      <AlertTriangle size={14} />
                      <span>
                        <strong>
                          {t(
                            "integrations.center.actions.validationRequired",
                          )}
                        </strong>
                        {t(
                          "integrations.center.actions.validationRequiredBody",
                        )}
                      </span>
                    </div>
                  </>
                ) : canRunIntegrationOperations(selected.status) ? (
                  <>
                    <button
                      className="cust-ghost"
                      onClick={() => testConnection.mutate(selected)}
                      disabled={testConnection.isPending}
                    >
                      <Gauge size={14} />{" "}
                      {testConnection.isPending
                        ? t("integrations.center.actions.testing")
                        : t("integrations.center.actions.testConnection")}
                    </button>
                    <button
                      className="cust-primary"
                      onClick={() => sync.mutate(selected)}
                      disabled={sync.isPending}
                    >
                      <RotateCw size={14} />{" "}
                      {sync.isPending
                        ? t("integrations.center.actions.syncing")
                        : t("integrations.center.actions.sync", {
                            stream: streamLabel(t, selected.provider),
                          })}
                    </button>
                    <button
                      className="cust-ghost"
                      onClick={() =>
                        setReplayDraft({
                          connectionId: selected.publicId,
                          reason: "",
                        })
                      }
                      disabled={replay.isPending}
                    >
                      <RefreshCcw size={14} />{" "}
                      {t("integrations.center.actions.fullReplay")}
                    </button>
                  </>
                ) : (
                  <div className="integration-operation-lock" role="status">
                    <AlertTriangle size={14} />
                    <span>
                      <strong>
                        {selected.status === "PAUSED"
                          ? t("integrations.center.actions.pausedLock")
                          : t("integrations.center.actions.disconnectedLock")}
                      </strong>
                      {t("integrations.center.actions.lockBody")}
                    </span>
                  </div>
                )}
                {selected.status === "PAUSED" && (
                  <button
                    className="cust-primary"
                    onClick={() =>
                      updateStatus.mutate({
                        connection: selected,
                        status: "DRAFT",
                      })
                    }
                    disabled={updateStatus.isPending}
                  >
                    <RotateCw size={14} />{" "}
                    {t("integrations.center.actions.prepareResume")}
                  </button>
                )}
                <button
                  className="cust-ghost"
                  onClick={() => reconcile.mutate(selected)}
                  disabled={reconcile.isPending}
                >
                  <ShieldCheck size={14} />{" "}
                  {t("integrations.center.actions.reconcile")}
                </button>
                {selected.status !== "PAUSED" &&
                  selected.status !== "DISCONNECTED" && (
                    <button
                      className="cust-ghost"
                      onClick={() =>
                        updateStatus.mutate({
                          connection: selected,
                          status: "PAUSED",
                        })
                      }
                      disabled={updateStatus.isPending}
                    >
                      <Pause size={14} />{" "}
                      {t("integrations.center.actions.pause")}
                    </button>
                  )}
                {selected.status !== "DISCONNECTED" && (
                  <button
                    className="cust-danger"
                    onClick={() =>
                      window.confirm(
                        t("integrations.center.actions.disconnectConfirm"),
                      ) &&
                      updateStatus.mutate({
                        connection: selected,
                        status: "DISCONNECTED",
                      })
                    }
                    disabled={updateStatus.isPending}
                  >
                    <Unplug size={14} />{" "}
                    {t("integrations.center.actions.disconnect")}
                  </button>
                )}
              </div>

              {replayDraft?.connectionId === selected.publicId && (
                <section
                  className="integration-replay-confirm"
                  aria-labelledby="integration-replay-title"
                >
                  <div>
                    <strong id="integration-replay-title">
                      {t("integrations.center.replay.title")}
                    </strong>
                    <p>{t("integrations.center.replay.body")}</p>
                  </div>
                  <label htmlFor="integration-replay-reason">
                    {t("integrations.center.auditReason")}
                  </label>
                  <textarea
                    id="integration-replay-reason"
                    value={replayDraft.reason}
                    minLength={12}
                    maxLength={500}
                    rows={3}
                    onChange={(event) =>
                      setReplayDraft({
                        connectionId: selected.publicId,
                        reason: event.target.value,
                      })
                    }
                  />
                  <div className="integration-replay-buttons">
                    <button
                      type="button"
                      className="cust-ghost"
                      onClick={() => setReplayDraft(null)}
                      disabled={replay.isPending}
                    >
                      {t("integrations.center.cancel")}
                    </button>
                    <button
                      type="button"
                      className="cust-danger"
                      onClick={() =>
                        replay.mutate({
                          connection: selected,
                          reason: replayDraft.reason,
                        })
                      }
                      disabled={
                        replay.isPending ||
                        replayDraft.reason.trim().length < 12
                      }
                    >
                      <RefreshCcw size={14} />
                      {replay.isPending
                        ? t("integrations.center.replay.preparing")
                        : t("integrations.center.replay.confirm")}
                    </button>
                  </div>
                </section>
              )}

              <DataHealthCard health={selectedHealth} connection={selected} />

              <div className="integration-columns">
                <SyncTimeline
                  loading={runs.isLoading}
                  error={runs.isError}
                  runs={runs.data ?? []}
                  onRetry={() => runs.refetch()}
                />
                <IssueList
                  token={token as string}
                  publicId={selected.publicId}
                  loading={issues.isLoading}
                  error={issues.isError}
                  issues={issues.data ?? []}
                  onRetry={() => issues.refetch()}
                  onMapped={(coverage) => {
                    setNotice(
                      t("integrations.center.notices.mappingSaved", {
                        coverage: Math.round(coverage * 100),
                      }),
                    );
                    setError(null);
                    invalidate();
                  }}
                />
              </div>
            </section>
          )}
        </div>
      )}
      <WebhookDeliveryPortal token={token as string} />
    </section>
  );
}

function ConnectionWizard({
  providers,
  step,
  draft,
  pending,
  onDraft,
  onStep,
  onClose,
  onCreate,
}: {
  providers: IntegrationProvider[];
  step: number;
  draft: WizardDraft;
  pending: boolean;
  onDraft: (draft: WizardDraft) => void;
  onStep: (step: number) => void;
  onClose: () => void;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  const presentation = providerPresentationKeys[draft.provider];
  const configReady =
    draft.provider === "fixture-br-pos" ||
    (draft.provider === "csv-br-pos" && Boolean(draft.sourceRef.trim())) ||
    (draft.provider === "nuvem-fiscal" &&
      Boolean(draft.secret) &&
      draft.secret.length <= 65_536 &&
      Boolean(draft.clientId.trim()));
  const canContinue =
    step === 1
      ? Boolean(draft.provider)
      : step === 2
        ? Boolean(draft.displayName.trim() && configReady)
        : true;

  return (
    <section
      className="integration-wizard"
      aria-labelledby="integration-wizard-title"
    >
      <header>
        <div>
          <span>{t("integrations.center.wizard.step", { step })}</span>
          <h2 id="integration-wizard-title">
            {t("integrations.center.wizard.title")}
          </h2>
        </div>
        <button
          className="cust-ghost"
          onClick={onClose}
          aria-label={t("integrations.center.wizard.closeAria")}
        >
          <X size={17} />
        </button>
      </header>
      <div
        className="wizard-progress"
        aria-label={t("integrations.center.wizard.step", { step })}
      >
        <span style={{ width: `${step * 33.333}%` }} />
      </div>

      {step === 1 && (
        <div className="provider-grid">
          {providers.map((provider) => {
            const meta = providerPresentationKeys[provider.provider];
            const Icon = meta?.icon ?? PlugZap;
            return (
              <button
                key={provider.provider}
                className={
                  draft.provider === provider.provider ? "is-selected" : ""
                }
                onClick={() =>
                  onDraft({
                    ...draft,
                    provider: provider.provider,
                    displayName: meta ? t(meta.titleKey) : provider.provider,
                  })
                }
              >
                <Icon size={22} />
                <span>
                  <strong>
                    {meta ? t(meta.titleKey) : provider.provider}
                  </strong>
                  <em>{meta ? t(meta.badgeKey) : provider.mode}</em>
                </span>
                <p>
                  {meta
                    ? t(meta.descriptionKey)
                    : t("integrations.center.wizard.defaultDescription")}
                </p>
                <small>{meta ? t(meta.readinessKey) : null}</small>
              </button>
            );
          })}
          {providers.length === 0 && (
            <div className="commerce-empty">
              {t("integrations.center.wizard.noAdapters")}
            </div>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="wizard-fields">
          <div className="wizard-provider-note">
            <CircleDot size={16} />
            <span>
              <strong>
                {presentation ? t(presentation.titleKey) : draft.provider}
              </strong>
              {presentation ? t(presentation.readinessKey) : null}
            </span>
          </div>
          <label>
            {t("integrations.center.wizard.connectionName")}
            <input
              value={draft.displayName}
              maxLength={120}
              onChange={(event) =>
                onDraft({ ...draft, displayName: event.target.value })
              }
            />
          </label>
          <label>
            {t("integrations.center.wizard.externalRef")}
            <input
              value={draft.externalAccountRef}
              onChange={(event) =>
                onDraft({ ...draft, externalAccountRef: event.target.value })
              }
              placeholder={t(
                "integrations.center.wizard.externalRefPlaceholder",
              )}
            />
          </label>
          {draft.provider === "csv-br-pos" && (
            <label>
              {t("integrations.center.wizard.sourceRefLabel")}
              <input
                value={draft.sourceRef}
                onChange={(event) =>
                  onDraft({ ...draft, sourceRef: event.target.value })
                }
                placeholder="storage://imports/catalogo.csv"
              />
              <small>{t("integrations.center.wizard.sourceRefHint")}</small>
            </label>
          )}
          {draft.provider === "nuvem-fiscal" && (
            <>
              <label>
                {t("integrations.center.wizard.sandboxSecret")}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={draft.secret}
                  maxLength={65_536}
                  onChange={(event) =>
                    onDraft({ ...draft, secret: event.target.value })
                  }
                />
                <small>{t("integrations.center.wizard.secretHint")}</small>
              </label>
              <label>
                {t("integrations.center.wizard.clientId")}
                <input
                  value={draft.clientId}
                  onChange={(event) =>
                    onDraft({ ...draft, clientId: event.target.value })
                  }
                />
              </label>
              <label>
                {t("integrations.center.wizard.documentIds")}
                <textarea
                  value={draft.documentIds}
                  onChange={(event) =>
                    onDraft({ ...draft, documentIds: event.target.value })
                  }
                  placeholder={t(
                    "integrations.center.wizard.documentIdsPlaceholder",
                  )}
                />
              </label>
            </>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="wizard-review">
          <ShieldCheck size={28} />
          <div>
            <strong>{draft.displayName}</strong>
            <p>{presentation ? t(presentation.descriptionKey) : null}</p>
          </div>
          <dl>
            <div>
              <dt>{t("integrations.center.wizard.review.provider")}</dt>
              <dd>{draft.provider}</dd>
            </div>
            <div>
              <dt>{t("integrations.center.wizard.review.mode")}</dt>
              <dd>SHADOW_READ_ONLY</dd>
            </div>
            <div>
              <dt>{t("integrations.center.wizard.review.environment")}</dt>
              <dd>
                {draft.provider === "nuvem-fiscal"
                  ? "sandbox"
                  : draft.provider === "fixture-br-pos"
                    ? "fixture"
                    : "csv"}
              </dd>
            </div>
            <div>
              <dt>{t("integrations.center.wizard.review.credential")}</dt>
              <dd>
                {draft.secret
                  ? t("integrations.center.wizard.review.sealed")
                  : t("integrations.center.wizard.review.notRequired")}
              </dd>
            </div>
          </dl>
          <aside>
            <AlertTriangle size={16} />{" "}
            {t("integrations.center.wizard.review.aside")}
          </aside>
        </div>
      )}

      <footer>
        {step > 1 && (
          <button className="cust-ghost" onClick={() => onStep(step - 1)}>
            <ArrowLeft size={14} /> {t("integrations.center.wizard.back")}
          </button>
        )}
        <span />
        {step < 3 ? (
          <button
            className="cust-primary"
            onClick={() => onStep(step + 1)}
            disabled={!canContinue}
          >
            {t("integrations.center.wizard.continue")} <ArrowRight size={14} />
          </button>
        ) : (
          <button
            className="cust-primary"
            onClick={onCreate}
            disabled={pending}
          >
            {pending
              ? t("integrations.center.wizard.creating")
              : t("integrations.center.wizard.create")}{" "}
            <Check size={14} />
          </button>
        )}
      </footer>
    </section>
  );
}

function DataHealthCard({
  health,
  connection,
}: {
  health: IntegrationDataHealth | null;
  connection: IntegrationConnection;
}) {
  const { t } = useTranslation();
  const stale = isIntegrationDataStale(
    health?.lastSuccessfulSyncAt ?? connection.lastSuccessfulSyncAt,
  );
  const reconciliationStatus = health?.reconciliation.status ?? "NOT_EVALUATED";
  const reconciliationTone =
    reconciliationStatus === "PASSED"
      ? "is-good"
      : reconciliationStatus === "BLOCKED"
        ? "is-warning"
        : "is-stale";
  const reconciliationLabel = t(
    {
      PASSED: "integrations.center.health.reconciliationStatus.passed",
      BLOCKED: "integrations.center.health.reconciliationStatus.blocked",
      STALE: "integrations.center.health.reconciliationStatus.stale",
      NOT_EVALUATED:
        "integrations.center.health.reconciliationStatus.notEvaluated",
    }[reconciliationStatus],
  );
  return (
    <section
      className={`data-health-card ${reconciliationTone}`}
    >
      <header>
        <Gauge size={18} />
        <strong>{t("integrations.center.health.title")}</strong>
        <span>
          {health
            ? t("integrations.center.health.canonical")
            : t("integrations.center.health.noSample")}
        </span>
      </header>
      <div>
        <span>
          <strong>{health?.records ?? 0}</strong>{" "}
          {t("integrations.center.health.records")}
        </span>
        <span>
          <strong>{health?.openIssues ?? 0}</strong>{" "}
          {t("integrations.center.health.issues")}
        </span>
        <span>
          <strong>{health?.lastRun?.status ?? "—"}</strong>{" "}
          {t("integrations.center.health.lastSync")}
        </span>
        <span>
          <strong>
            {stale
              ? t("integrations.center.health.yes")
              : t("integrations.center.health.no")}
          </strong>{" "}
          {t("integrations.center.health.staleReading")}
        </span>
        <span>
          <strong>{reconciliationLabel}</strong>{" "}
          {t("integrations.center.health.reconciliation")}
        </span>
      </div>
      {health && health.reconciliation.status !== "NOT_EVALUATED" && (
        <p>
          {t("integrations.center.health.overallCoverage", {
            coverage: Math.round(health.reconciliation.coverage * 100),
          })}
          {health.reconciliation.fiscalSampleSufficient
            ? t("integrations.center.health.fiscalCoverage", {
                coverage: Math.round(
                  health.reconciliation.fiscalCoverage * 100,
                ),
              })
            : t("integrations.center.health.noFiscalSample")}
          {health.reconciliation.baselineComplete
            ? t("integrations.center.health.baselineComplete")
            : t("integrations.center.health.baselineIncomplete")}
        </p>
      )}
      {connection.lastErrorCode && (
        <p>
          <AlertTriangle size={14} /> {connection.lastErrorCode}
        </p>
      )}
      {!health?.lastSuccessfulSyncAt && (
        <p>{t("integrations.center.health.noSuccessfulSync")}</p>
      )}
    </section>
  );
}

function SyncTimeline({
  loading,
  error,
  runs,
  onRetry,
}: {
  loading: boolean;
  error: boolean;
  runs: Awaited<ReturnType<typeof api.integrationRuns>>;
  onRetry: () => unknown;
}) {
  const { t } = useTranslation();
  return (
    <section className="integration-subpanel">
      <header>
        <RotateCw size={16} />
        <div>
          <strong>{t("integrations.center.timeline.title")}</strong>
          <span>{t("integrations.center.timeline.subtitle")}</span>
        </div>
      </header>
      {loading ? (
        <p role="status">{t("integrations.center.timeline.loading")}</p>
      ) : error ? (
        <button className="cust-ghost" onClick={onRetry}>
          {t("integrations.center.timeline.reload")}
        </button>
      ) : runs.length === 0 ? (
        <p>{t("integrations.center.timeline.empty")}</p>
      ) : (
        <ol className="sync-timeline">
          {runs.map((run) => (
            <li key={run.id} className={`is-${run.status.toLowerCase()}`}>
              <span />
              <div>
                <strong>{run.stream}</strong>
                <small>{formatDateTime(run.startedAt ?? run.createdAt)}</small>
              </div>
              <em>{run.status}</em>
              <p>
                {t("integrations.center.timeline.counters", {
                  persisted: run.persisted,
                  discarded: run.discarded,
                  deduplicated: run.deduplicated,
                  tombstoned: run.tombstoned,
                  rejected: run.rejected,
                })}
              </p>
              {run.errorCode && <code>{run.errorCode}</code>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function IssueList({
  token,
  publicId,
  loading,
  error,
  issues,
  onRetry,
  onMapped,
}: {
  token: string;
  publicId: string;
  loading: boolean;
  error: boolean;
  issues: Awaited<ReturnType<typeof api.integrationReconciliationIssues>>;
  onRetry: () => unknown;
  onMapped: (coverage: number) => void;
}) {
  const { t } = useTranslation();
  const [mapping, setMapping] = useState<{
    issueId: string;
    entityType: string;
    externalId: string;
    search: string;
    targetId: string;
    confirm: string;
    reason: string;
  } | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState("");
  const [bulkReason, setBulkReason] = useState("");
  const suggestions = useQuery({
    queryKey: ["integrations", publicId, "mapping-suggestions"],
    queryFn: () => api.integrationMappingSuggestions(token, publicId),
    staleTime: 15_000,
  });
  const targets = useQuery({
    queryKey: [
      "integrations",
      publicId,
      "mapping-targets",
      mapping?.entityType,
      mapping?.search,
    ],
    queryFn: () =>
      api.integrationMappingTargets(
        token,
        mapping?.entityType ?? "",
        mapping?.search ?? "",
      ),
    enabled: Boolean(mapping?.entityType),
    staleTime: 15_000,
  });
  const mapIssue = useMutation({
    mutationFn: () => {
      if (!mapping) throw new Error("Mapeamento ausente");
      return api.mapIntegrationIssue(token, publicId, mapping.issueId, {
        localEntityId: mapping.targetId,
        confirm: mapping.confirm,
        reason: mapping.reason,
      });
    },
    onSuccess: ({ assessment }) => {
      setMapping(null);
      onMapped(assessment.coverage);
    },
  });
  const applySuggestions = useMutation({
    mutationFn: () =>
      api.applyIntegrationMappingSuggestions(token, publicId, {
        suggestionIds: (suggestions.data ?? []).map(({ id }) => id),
        confirm: bulkConfirm,
        reason: bulkReason,
      }),
    onSuccess: ({ assessment }) => {
      setBulkConfirm("");
      setBulkReason("");
      onMapped(assessment.coverage);
    },
  });
  const open = issues.filter(
    (issue) => issue.status === "OPEN" || issue.status === "ACKNOWLEDGED",
  );
  return (
    <section className="integration-subpanel">
      <header>
        <ShieldCheck size={16} />
        <div>
          <strong>{t("integrations.center.issues.title")}</strong>
          <span>{t("integrations.center.issues.subtitle")}</span>
        </div>
      </header>
      {(suggestions.data?.length ?? 0) > 0 && (
        <div className="integration-suggestion-batch">
          <div>
            <strong>
              {t("integrations.center.issues.exactMatches", {
                count: suggestions.data?.length ?? 0,
              })}
            </strong>
            <span>{t("integrations.center.issues.batchHint")}</span>
          </div>
          <ul>
            {(suggestions.data ?? []).slice(0, 5).map((suggestion) => (
              <li key={suggestion.id}>
                {suggestion.externalId} → {suggestion.label}
              </li>
            ))}
          </ul>
          <label>
            {t("integrations.center.issues.confirmPublicId")}
            <input
              value={bulkConfirm}
              onChange={(event) => setBulkConfirm(event.target.value)}
              placeholder={publicId}
            />
          </label>
          <label>
            {t("integrations.center.auditReason")}
            <textarea
              value={bulkReason}
              onChange={(event) => setBulkReason(event.target.value)}
              rows={2}
            />
          </label>
          {applySuggestions.isError && (
            <p role="alert">{t("integrations.center.issues.batchError")}</p>
          )}
          <button
            className="cust-primary"
            onClick={() => applySuggestions.mutate()}
            disabled={
              applySuggestions.isPending ||
              bulkConfirm !== publicId ||
              bulkReason.trim().length < 12
            }
          >
            {applySuggestions.isPending
              ? t("integrations.center.issues.applying")
              : t("integrations.center.issues.applyMatches", {
                  count: suggestions.data?.length ?? 0,
                })}
          </button>
        </div>
      )}
      {loading ? (
        <p role="status">{t("integrations.center.issues.loading")}</p>
      ) : error ? (
        <button className="cust-ghost" onClick={onRetry}>
          {t("integrations.center.issues.reload")}
        </button>
      ) : open.length === 0 ? (
        <div className="integration-all-clear">
          <ShieldCheck size={21} />
          <span>
            <strong>{t("integrations.center.issues.allClearTitle")}</strong>
            {t("integrations.center.issues.allClearBody")}
          </span>
        </div>
      ) : (
        <ul className="issue-list">
          {open.map((issue) => (
            <li key={issue.id}>
              <AlertTriangle size={15} />
              <span>
                <strong>{issue.issueType}</strong>
                {issue.entityType ??
                  t("integrations.center.issues.entityFallback")}{" "}
                · {issue.externalId ?? t("integrations.center.issues.noExternalId")}
                <small>
                  {t("integrations.center.issues.seenAt", {
                    date: formatDateTime(issue.lastSeenAt),
                  })}
                </small>
              </span>
              <em>{issue.severity}</em>
              {(issue.issueType === "MAPPING_MISSING" ||
                issue.issueType === "LOCAL_TARGET_MISSING") &&
                issue.entityType &&
                issue.externalId && (
                  <button
                    className="cust-ghost"
                    onClick={() =>
                      setMapping({
                        issueId: issue.id,
                        entityType: issue.entityType as string,
                        externalId: issue.externalId as string,
                        search: "",
                        targetId: "",
                        confirm: "",
                        reason: "",
                      })
                    }
                  >
                    {t("integrations.center.issues.map")}
                  </button>
                )}
              {mapping?.issueId === issue.id && (
                <div className="integration-mapping-form">
                  <label>
                    {t("integrations.center.issues.searchTarget")}
                    <input
                      value={mapping.search}
                      onChange={(event) =>
                        setMapping({ ...mapping, search: event.target.value })
                      }
                      placeholder={t(
                        "integrations.center.issues.searchPlaceholder",
                      )}
                    />
                  </label>
                  <label>
                    {t("integrations.center.issues.localTarget")}
                    <select
                      value={mapping.targetId}
                      onChange={(event) =>
                        setMapping({ ...mapping, targetId: event.target.value })
                      }
                      disabled={targets.isLoading}
                    >
                      <option value="">
                        {targets.isLoading
                          ? t("integrations.center.issues.loadingOption")
                          : t("integrations.center.issues.selectTarget")}
                      </option>
                      {(targets.data ?? []).map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.label} — {target.description}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t("integrations.center.issues.confirmExternalId")}
                    <input
                      value={mapping.confirm}
                      onChange={(event) =>
                        setMapping({ ...mapping, confirm: event.target.value })
                      }
                      placeholder={mapping.externalId}
                    />
                  </label>
                  <label>
                    {t("integrations.center.auditReason")}
                    <textarea
                      value={mapping.reason}
                      onChange={(event) =>
                        setMapping({ ...mapping, reason: event.target.value })
                      }
                      rows={3}
                    />
                  </label>
                  {targets.isError && (
                    <p role="alert">
                      {t("integrations.center.issues.targetsError")}
                    </p>
                  )}
                  {mapIssue.isError && (
                    <p role="alert">
                      {mapIssue.error instanceof ApiError
                        ? mapIssue.error.message
                        : t("integrations.center.issues.mapError")}
                    </p>
                  )}
                  <div>
                    <button
                      className="cust-ghost"
                      onClick={() => setMapping(null)}
                    >
                      {t("integrations.center.cancel")}
                    </button>
                    <button
                      className="cust-primary"
                      onClick={() => mapIssue.mutate()}
                      disabled={
                        mapIssue.isPending ||
                        !mapping.targetId ||
                        mapping.confirm !== mapping.externalId ||
                        mapping.reason.trim().length < 12
                      }
                    >
                      {mapIssue.isPending
                        ? t("integrations.center.issues.mappingProgress")
                        : t("integrations.center.issues.confirmMapping")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HealthFact({
  icon: Icon,
  label,
  value,
  tone = "neutral",
}: {
  icon: typeof Link2;
  label: string;
  value: string;
  tone?: "neutral" | "warning" | "good";
}) {
  return (
    <article className={`health-fact is-${tone}`}>
      <Icon size={17} />
      <span>
        {label}
        <strong>{value}</strong>
      </span>
    </article>
  );
}

function streamFor(
  provider: string,
  providers: IntegrationProvider[] | undefined,
) {
  return (
    providers?.find((candidate) => candidate.provider === provider)
      ?.baselineStreams[0] ??
    (provider === "nuvem-fiscal" ? "fiscal-documents" : "products")
  );
}

function streamLabel(t: Translator, provider: string) {
  return provider === "nuvem-fiscal"
    ? t("integrations.center.streams.fiscalDocuments")
    : t("integrations.center.streams.products");
}

function providerTitle(t: Translator, provider: string) {
  const meta = providerPresentationKeys[provider];
  return meta ? t(meta.titleKey) : provider;
}

function connectionStatus(
  t: Translator,
  status: IntegrationConnection["status"],
) {
  return t(
    (
      {
        DRAFT: "integrations.center.status.draft",
        ACTIVE: "integrations.center.status.active",
        DEGRADED: "integrations.center.status.degraded",
        PAUSED: "integrations.center.status.paused",
        DISCONNECTED: "integrations.center.status.disconnected",
      } as const
    )[status],
  );
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}
import "../../customers.css";
