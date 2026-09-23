import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Pencil,
  Plus,
  RefreshCcw,
  Store,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type IntegrationConnection,
  type IntegrationProvider,
} from "../../lib/api";
import {
  buildIntegrationConnectionPayload,
  commissionBpsToPercentText,
  integrationRequiresSealedSecret,
  type IntegrationWizardDraft,
} from "../../lib/integration-ui";
import { operatorErrorMessage } from "../../lib/operator-error";
import { IntegrationReadinessPanel } from "./IntegrationReadinessPanel";

export type SetupWizardProps = {
  providers: IntegrationProvider[];
  step: number;
  draft: IntegrationWizardDraft;
  pending: boolean;
  editing?: boolean;
  configurationOnly?: boolean;
  storedSecret?: boolean;
  onDraft: (draft: IntegrationWizardDraft) => void;
  onStep: (step: number) => void;
  onClose: () => void;
  onCreate: () => void;
};

const emptyDraft: IntegrationWizardDraft = {
  provider: "",
  displayName: "",
  externalAccountRef: "",
  secret: "",
  sourceRef: "",
  clientId: "",
  documentIds: "",
  merchantId: "",
  commissionPercent: "",
};

// This surface prepares configuration only. It never mounts polling, replay,
// catalog, finance, merchant-write or webhook hooks from the operational hub.
export function IntegrationSetupCenter({
  token,
  renderWizard,
}: {
  token: string;
  renderWizard: (props: SetupWizardProps) => ReactNode;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [draft, setDraft] = useState(emptyDraft);
  const [step, setStep] = useState(1);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<IntegrationConnection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const providers = useQuery({
    queryKey: ["integrations", "providers"],
    queryFn: () => api.integrationProviders(token),
    staleTime: 300_000,
  });
  const connections = useQuery({
    queryKey: ["integrations", "connections"],
    queryFn: () => api.integrationConnections(token),
    staleTime: 30_000,
  });
  // Other integrations keep their existing, independently gated flow.
  const setupProviders = (providers.data ?? []).filter(
    (provider) => provider.provider === "ifood",
  );
  const setupConnections = (connections.data ?? []).filter(
    (connection) => connection.provider === "ifood",
  );
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({
        queryKey: ["integrations", "connections"],
        exact: true,
      }),
      client.invalidateQueries({ queryKey: ["integrations", "readiness"] }),
    ]);
  const showError = (value: unknown) => {
    setNotice(null);
    setError(
      operatorErrorMessage(value, t, t("integrations.center.setup.failed")),
    );
  };
  const save = useMutation({
    mutationFn: async () => {
      try {
        const sealed =
          integrationRequiresSealedSecret(draft.provider) && draft.secret.trim()
            ? await api.registerIntegrationSecret(
                token,
                draft.provider,
                draft.secret,
              )
            : null;
        const payload = buildIntegrationConnectionPayload(
          draft,
          sealed?.secretRef,
          setupProviders,
        );
        if (editing) {
          // Send only edited fields so an unchanged cached identity cannot
          // overwrite a newer configuration saved by another operator.
          const config = Object.fromEntries(
            Object.entries(payload.config ?? {}).filter(
              ([key, value]) =>
                value !== editing.config?.[key as keyof typeof editing.config],
            ),
          );
          const externalAccountRef = payload.externalAccountRef ?? null;
          const patch = {
            ...(payload.displayName !== editing.displayName
              ? { displayName: payload.displayName }
              : {}),
            ...(externalAccountRef !== (editing.externalAccountRef ?? null)
              ? { externalAccountRef }
              : {}),
            ...(sealed ? { secretRef: sealed.secretRef } : {}),
            ...(Object.keys(config).length ? { config } : {}),
          };
          if (!Object.keys(patch).length) return editing;
          return await api.updateIntegrationConnection(
            token,
            editing.publicId,
            patch,
          );
        }
        return await api.createIntegrationConnection(token, payload);
      } finally {
        setDraft((current) => ({ ...current, secret: "" }));
      }
    },
    onSuccess: () => {
      setOpen(false);
      setEditing(null);
      setDraft(emptyDraft);
      setNotice(t("integrations.center.setup.saved"));
      setError(null);
      void refresh();
    },
    onError: (value) => {
      showError(value);
      setStep(2);
    },
  });
  const check = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.testIntegrationConnection(token, connection.publicId),
    onSuccess: (result) => {
      setError(null);
      setNotice(
        t(
          result.ok
            ? "integrations.center.setup.checked"
            : "integrations.center.setup.checkFailed",
          { code: result.code },
        ),
      );
      void refresh();
    },
    onError: showError,
  });
  const pause = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.updateIntegrationConnection(token, connection.publicId, {
        status: "PAUSED",
      }),
    onSuccess: () => {
      setNotice(t("integrations.center.notices.paused"));
      setError(null);
      void refresh();
    },
    onError: showError,
  });
  const reopen = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.updateIntegrationConnection(token, connection.publicId, {
        status: "DRAFT",
      }),
    onSuccess: () => {
      setNotice(t("integrations.center.setup.reopened"));
      setError(null);
      void refresh();
    },
    onError: showError,
  });
  const busy =
    save.isPending || check.isPending || pause.isPending || reopen.isPending;
  const start = (connection?: IntegrationConnection) => {
    setError(null);
    setNotice(null);
    setEditing(connection ?? null);
    const config = connection?.config ?? {};
    const string = (key: "merchantId" | "clientId") =>
      typeof config[key] === "string" ? config[key] : "";
    setDraft(
      connection
        ? {
            ...emptyDraft,
            provider: connection.provider,
            displayName: connection.displayName,
            externalAccountRef: connection.externalAccountRef ?? "",
            merchantId: string("merchantId"),
            clientId: string("clientId"),
            commissionPercent: commissionBpsToPercentText(
              typeof config.commissionBps === "number"
                ? config.commissionBps
                : null,
            ),
          }
        : { ...emptyDraft, provider: "ifood", displayName: "iFood" },
    );
    setStep(2);
    setOpen(true);
  };
  const unavailable =
    providers.isLoading ||
    connections.isLoading ||
    providers.isError ||
    connections.isError;

  return (
    <section
      className="integration-page integration-setup"
      aria-labelledby="integrations-title"
    >
      <header className="integration-setup-header">
        <div>
          <span className="cc-kicker">iFood</span>
          <h2 id="integrations-title">
            {t("integrations.center.setup.title")}
          </h2>
          <p>{t("integrations.center.setup.subtitle")}</p>
        </div>
        <button
          className="cust-primary"
          disabled={unavailable || busy || setupProviders.length === 0}
          onClick={() => start()}
        >
          <Plus size={17} aria-hidden="true" />
          {t("integrations.center.newConnection")}
        </button>
      </header>

      {unavailable && (
        <div
          className="commerce-state"
          role={providers.isError || connections.isError ? "alert" : "status"}
        >
          {t(
            providers.isError || connections.isError
              ? "integrations.center.loadError"
              : "integrations.center.loading",
          )}
          {(providers.isError || connections.isError) && (
            <button
              className="cust-ghost"
              onClick={() => {
                void providers.refetch();
                void connections.refetch();
              }}
            >
              {t("integrations.center.retry")}
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="commerce-notice" role="status">
          <Check size={16} aria-hidden="true" />
          {notice}
        </div>
      )}
      {error && (
        <div className="cust-form-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          {error}
        </div>
      )}

      {open &&
        renderWizard({
          providers: setupProviders,
          step,
          draft,
          pending: save.isPending,
          editing: Boolean(editing),
          configurationOnly: true,
          storedSecret: Boolean(editing?.hasSecret),
          onDraft: (value) => {
            if (!busy) setDraft(value);
          },
          onStep: (value) => {
            if (!busy) setStep(value);
          },
          onClose: () => {
            if (!save.isPending) {
              setOpen(false);
              setEditing(null);
              setDraft(emptyDraft);
            }
          },
          onCreate: () => {
            if (!busy) save.mutate();
          },
        })}

      {!unavailable && !open && setupConnections.length === 0 && (
        <section className="integration-setup-empty">
          <Store size={28} aria-hidden="true" />
          <h3>{t("integrations.center.setup.emptyTitle")}</h3>
          <p>{t("integrations.center.setup.emptyBody")}</p>
        </section>
      )}

      {!unavailable && setupConnections.length > 0 && (
        <ul
          className="integration-setup-list"
          aria-label={t("integrations.center.connectionsNavAria")}
        >
          {setupConnections.map((connection) => (
            <li key={connection.publicId}>
              <div className="integration-setup-store">
                <Store size={22} aria-hidden="true" />
                <div>
                  <h3>{connection.displayName}</h3>
                  <span>
                    {t(
                      `integrations.center.status.${connection.status.toLowerCase()}`,
                    )}
                  </span>
                </div>
              </div>
              <dl>
                <div>
                  <dt>{t("integrations.center.wizard.ifoodMerchantId")}</dt>
                  <dd>
                    {typeof connection.config?.merchantId === "string"
                      ? connection.config.merchantId
                      : t("integrations.center.setup.notInformed")}
                  </dd>
                </div>
                <div>
                  <dt>{t("integrations.center.setup.credentials")}</dt>
                  <dd>
                    {t(
                      connection.hasSecret
                        ? "integrations.center.setup.credentialsSaved"
                        : "integrations.center.setup.credentialsMissing",
                    )}
                  </dd>
                </div>
              </dl>
              <div className="integration-setup-actions">
                <button
                  className="cust-ghost"
                  disabled={busy || connection.status === "DISCONNECTED"}
                  onClick={() => start(connection)}
                >
                  <Pencil size={15} aria-hidden="true" />
                  {t("integrations.center.setup.edit")}
                </button>
                <button
                  className="cust-ghost"
                  disabled={
                    busy ||
                    !connection.hasSecret ||
                    connection.status === "PAUSED" ||
                    connection.status === "DISCONNECTED"
                  }
                  onClick={() => check.mutate(connection)}
                >
                  <RefreshCcw size={15} aria-hidden="true" />
                  {t("integrations.center.setup.verify")}
                </button>
                {(connection.status === "ACTIVE" ||
                  connection.status === "DEGRADED") && (
                  <button
                    className="cust-ghost"
                    disabled={busy}
                    onClick={() => pause.mutate(connection)}
                  >
                    {t("integrations.center.setup.pause")}
                  </button>
                )}
                {connection.status === "PAUSED" && (
                  <button
                    className="cust-ghost"
                    disabled={busy}
                    onClick={() => reopen.mutate(connection)}
                  >
                    {t("integrations.center.setup.reopen")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="integration-setup-boundary">
        {t("integrations.center.setup.boundary")}
      </p>
      <IntegrationReadinessPanel token={token} readOnly />
    </section>
  );
}
