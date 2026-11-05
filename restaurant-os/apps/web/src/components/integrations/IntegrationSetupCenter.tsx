import {
  MAIN_STORE_ID,
  realBrandId,
  useBrandLens,
} from "../../lib/brand-lens";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Clock3,
  ExternalLink,
  HelpCircle,
  LockKeyhole,
  Pencil,
  Plus,
  RefreshCcw,
  ShieldCheck,
  Store,
} from "lucide-react";
import { Suspense, useState, type ComponentType, type ReactNode } from "react";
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
import { accessCheckRefusalCode } from "../../lib/integration-access-check";
import { operatorErrorMessage } from "../../lib/operator-error";
import { storefrontAdminApi } from "../../lib/storefront-admin-api";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { IfoodPilotJourney } from "./IfoodPilotJourney";
import { IntegrationReadinessPanel } from "./IntegrationReadinessPanel";
import {
  IfoodOrdersPreparation,
  type AuthoritySlotProps,
} from "./IfoodOrdersPreparation";

export type SetupWizardProps = {
  /** As marcas da filial: cada loja do iFood pertence a uma. */
  brands?: Array<{ id: string; name: string }>;
  /** Com a loja ligada, a marca nao muda: e de quem sao os pedidos que chegam. */
  brandLocked?: boolean;
  providers: IntegrationProvider[];
  step: number;
  draft: IntegrationWizardDraft;
  pending: boolean;
  editing?: boolean;
  configurationOnly?: boolean;
  storedSecret?: boolean;
  managed?: boolean;
  platformConfigured?: boolean;
  onManagedMode?: (managed: boolean) => void;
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
  brandId: "",
  commissionPercent: "",
};

/**
 * A central por loja (um cartao por loja do parceiro) so entra quando existe
 * conexao, por import(): a rota de Integracoes esta no teto de bytes.
 */
const StoresOverview = retryableLazyComponent(() =>
  import("./StoresOverview").then(({ StoresOverview }) => ({
    default: StoresOverview,
  })),
);

// This surface prepares configuration only. It never mounts polling, replay,
// catalog, finance, merchant-write or webhook hooks from the operational hub.
export function IntegrationSetupCenter({
  token,
  renderWizard,
  onOpenOperation,
  canManageBrands = false,
  canViewChannelOrders = false,
  canPrepareOrders = false,
  ordersPilot = false,
  authorityPanel,
}: {
  token: string;
  renderWizard: (props: SetupWizardProps) => ReactNode;
  onOpenOperation?: (publicId: string) => void;
  canManageBrands?: boolean;
  canViewChannelOrders?: boolean;
  /**
   * Piloto de pedidos do iFood: autoridade e vinculo de itens, sem a central
   * operacional. Vem da acao `integration-orders-prepare` (settings.manage +
   * IFOOD_ORDERS_ENABLED), o mesmo gate das rotas no servidor.
   */
  canPrepareOrders?: boolean;
  /**
   * O piloto de pedidos do iFood esta ligado neste ambiente
   * (`IFOOD_ORDERS_ENABLED`), independente do perfil. O passo a passo usa
   * isto so para dizer onde se faz o que este perfil nao le.
   */
  ordersPilot?: boolean;
  /** A matriz de autoridade da central, sem importar a central daqui. */
  authorityPanel?: ComponentType<AuthoritySlotProps>;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [draft, setDraft] = useState(emptyDraft);
  const [step, setStep] = useState(1);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<IntegrationConnection | null>(null);
  const [managed, setManaged] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accessChecks, setAccessChecks] = useState<
    Record<string, { ok: boolean; revision: number; code?: string | null }>
  >({});
  // Sem permissao de gerir a filial a consulta nao roda e o campo nem aparece.
  const brands = useQuery({
    queryKey: ["storefront-brands"],
    queryFn: () => storefrontAdminApi.brands(token),
    enabled: canManageBrands,
    retry: false,
  });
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
  const onboarding = useQuery({
    queryKey: ["integrations", "ifood-onboarding"],
    queryFn: () => api.ifoodOnboarding(token),
    staleTime: 30_000,
  });
  // Other integrations keep their existing, independently gated flow.
  const setupProviders = (providers.data ?? []).filter(
    (provider) => provider.provider === "ifood",
  );
  const { activeBrand, activeBrandId } = useBrandLens();
  const lensConnections = (connection: IntegrationConnection) =>
    !activeBrandId || (connection.brandId ?? MAIN_STORE_ID) === activeBrandId;
  const setupConnections = (connections.data ?? []).filter(
    (connection) => connection.provider === "ifood",
  );
  const visibleConnections = setupConnections.filter(lensConnections);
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
        if (managed && !editing) {
          return await api.createManagedIfoodConnection(token, {
            displayName: draft.displayName.trim(),
            merchantId: draft.merchantId.trim(),
            ...(draft.brandId ? { brandId: draft.brandId } : {}),
          });
        }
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
          const editableConfig = managed
            ? { merchantId: draft.merchantId.trim() }
            : payload.config;
          const config = Object.fromEntries(
            Object.entries(editableConfig ?? {}).filter(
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
            ...((draft.brandId || null) !== (editing.brandId ?? null)
              ? { brandId: draft.brandId || null }
              : {}),
          };
          if (!Object.keys(patch).length) return editing;
          return await api.updateIntegrationConnection(
            token,
            editing.publicId,
            patch,
          );
        }
        return await api.createIntegrationConnection(token, {
          ...payload,
          brandId: draft.brandId || null,
        });
      } finally {
        setDraft((current) => ({ ...current, secret: "" }));
      }
    },
    onSuccess: (saved) => {
      setAccessChecks((current) => {
        const next = { ...current };
        delete next[saved.publicId];
        return next;
      });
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
    onSuccess: (result, connection) => {
      setAccessChecks((current) => ({
        ...current,
        [connection.publicId]: {
          ok: result.ok,
          revision:
            typeof result.details?.executionRevision === "number"
              ? result.details.executionRevision
              : connection.executionRevision,
          code: result.ok ? null : (result.code ?? null),
        },
      }));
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
    onError: (value, connection) => {
      // Recusa do parceiro (502 com code): o mesmo desfecho do `ok: false`
      // acima — o passo a passo e o aviso dizem QUAL foi a recusa, agora,
      // sem esperar a releitura trazer `lastErrorCode`.
      const code = accessCheckRefusalCode(value);
      setAccessChecks((current) => {
        const next = { ...current };
        if (code) {
          next[connection.publicId] = {
            ok: false,
            revision: connection.executionRevision,
            code,
          };
        } else {
          delete next[connection.publicId];
        }
        return next;
      });
      if (code) {
        setNotice(null);
        setError(t("integrations.center.setup.checkFailed", { code }));
      } else {
        showError(value);
      }
      void refresh();
    },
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
    setManaged(!connection || connection.config?.onboardingMode === "MAWALL");
    const config = connection?.config ?? {};
    const string = (key: "merchantId" | "clientId") =>
      typeof config[key] === "string" ? config[key] : "";
    setDraft(
      connection
        ? {
            ...emptyDraft,
            brandId: connection.brandId ?? "",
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
        : {
            ...emptyDraft,
            provider: "ifood",
            displayName: "iFood",
            brandId: realBrandId(activeBrandId) ?? "",
          },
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
          <span className="ifood-eyebrow">
            {t("integrations.center.onboarding.eyebrow")}
          </span>
          <h2 id="integrations-title">
            {t("integrations.center.onboarding.title")}
          </h2>
          <p>{t("integrations.center.onboarding.subtitle")}</p>
        </div>
        <div
          className="ifood-setup-compass"
          aria-label={t("integrations.center.workspace.setupPath")}
        >
          {["connect", "authorize", "operate"].map((step, index) => (
            <div key={step}>
              <span aria-hidden="true">0{index + 1}</span>
              <div>
                <strong>
                  {t(`integrations.center.workspace.setup.${step}.title`)}
                </strong>
                <p>{t(`integrations.center.workspace.setup.${step}.body`)}</p>
              </div>
            </div>
          ))}
        </div>
      </header>

      {!open && (
        <div className="ifood-setup-toolbar">
          <div>
            <h3>{t("integrations.center.onboarding.connectionsTitle")}</h3>
            <p>{t("integrations.center.onboarding.connectionsHint")}</p>
          </div>
          <button
            className="cust-primary"
            disabled={unavailable || busy || setupProviders.length === 0}
            onClick={() => start()}
          >
            <Plus size={17} aria-hidden="true" />
            {t("integrations.center.newConnection")}
          </button>
        </div>
      )}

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
            brands: brands.data,
            brandLocked: Boolean(editing) && editing?.status !== "DRAFT",
          providers: setupProviders,
          step,
          draft,
          pending: save.isPending,
          editing: Boolean(editing),
          configurationOnly: true,
          storedSecret: Boolean(editing?.hasSecret),
          managed,
          platformConfigured:
            onboarding.data?.managedCredentialsAvailable === true,
          onManagedMode: editing
            ? undefined
            : (value) => {
                if (!busy) {
                  setManaged(value);
                  setDraft((current) => ({ ...current, secret: "" }));
                }
              },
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
          <span className="ifood-store-icon">
            <Store size={28} aria-hidden="true" />
          </span>
          <h3>{t("integrations.center.setup.emptyTitle")}</h3>
          <p>{t("integrations.center.setup.emptyBody")}</p>
          <div className="ifood-empty-benefits">
            <span>
              <Check size={16} aria-hidden="true" />
              {t("integrations.center.onboarding.benefitOrders")}
            </span>
            <span>
              <Check size={16} aria-hidden="true" />
              {t("integrations.center.onboarding.benefitFlow")}
            </span>
          </div>
        </section>
      )}

      {!unavailable && !open && visibleConnections.length > 0 && (
        <Suspense fallback={null}>
          <StoresOverview
            token={token}
            canManage={canManageBrands}
            brands={brands.data ?? []}
            onOpenOperation={onOpenOperation}
          />
        </Suspense>
      )}
      {!unavailable && !open && setupConnections.length > 0 && (
        <ul
          className="integration-setup-list"
          aria-label={t("integrations.center.connectionsNavAria")}
        >
          {visibleConnections
            .map((connection) => {
            const checked =
              accessChecks[connection.publicId]?.ok === true &&
              accessChecks[connection.publicId]?.revision ===
                connection.executionRevision;
            const terminal = connection.status === "DISCONNECTED";
            const paused = connection.status === "PAUSED";
            const operational = Boolean(
              (onOpenOperation || canViewChannelOrders) &&
              (connection.status === "ACTIVE" ||
                connection.status === "DEGRADED"),
            );
            const brandName = connection.brandId
              ? brands.data?.find((brand) => brand.id === connection.brandId)
                  ?.name
              : null;
            return (
              <li key={connection.publicId}>
                <div className="integration-setup-store">
                  <span className="ifood-store-icon">
                    <Store size={22} aria-hidden="true" />
                  </span>
                  <div>
                    <h3>{connection.displayName}</h3>
                    <span>
                      {brandName ? `${brandName} · ` : ""}
                      {t(
                        `integrations.center.status.${connection.status.toLowerCase()}`,
                      )}
                    </span>
                  </div>
                </div>
                {!terminal && (
                  <IfoodPilotJourney
                    token={token}
                    connection={connection}
                    check={accessChecks[connection.publicId] ?? null}
                    canReadPilot={canPrepareOrders}
                    ordersPilot={ordersPilot}
                  />
                )}
                <div className="ifood-next-step">
                  <span className="ifood-next-icon">
                    {terminal || paused ? (
                      <Clock3 size={21} aria-hidden="true" />
                    ) : operational ? (
                      <Store size={21} aria-hidden="true" />
                    ) : checked ? (
                      <ShieldCheck size={21} aria-hidden="true" />
                    ) : (
                      <LockKeyhole size={21} aria-hidden="true" />
                    )}
                  </span>
                  <div>
                    <span className="ifood-eyebrow">
                      {t("integrations.center.onboarding.nextStep")}
                    </span>
                    <h4>
                      {t(
                        `integrations.center.onboarding.${terminal ? "disconnectedTitle" : paused ? "pausedTitle" : operational ? "operationTitle" : !connection.hasSecret ? "credentialsPendingTitle" : checked ? "waitingTitle" : "verifyTitle"}`,
                      )}
                    </h4>
                    <p>
                      {t(
                        `integrations.center.onboarding.${terminal ? "disconnectedHint" : paused ? "pausedHint" : operational ? "operationHint" : !connection.hasSecret ? "credentialsPendingHint" : checked ? "waitingHint" : "verifyHint"}`,
                      )}
                    </p>
                  </div>
                </div>
                {canPrepareOrders && !terminal && (
                  <IfoodOrdersPreparation
                    token={token}
                    connection={connection}
                    authorityPanel={authorityPanel}
                  />
                )}
                <details className="ifood-connection-details">
                  <summary>
                    {t("integrations.center.onboarding.connectionDetails")}
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <dl>
                    {connection.brandId ? (
                      <div>
                        <dt>{t("integrations.center.wizard.brand")}</dt>
                        <dd>
                          {brandName ??
                            t("integrations.center.setup.notInformed")}
                        </dd>
                      </div>
                    ) : null}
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
                </details>
                <div className="integration-setup-actions">
                  {operational && canViewChannelOrders && (
                    <a className="cust-ghost" href="/app/orders">
                      <ExternalLink size={15} aria-hidden="true" />
                      {t("integrations.center.setup.viewOrders")}
                    </a>
                  )}
                  {onOpenOperation && !terminal && (
                    <button
                      className="cust-ghost"
                      disabled={busy}
                      onClick={() => onOpenOperation(connection.publicId)}
                    >
                      <ExternalLink size={15} aria-hidden="true" />
                      {t("integrations.center.setup.openOperation")}
                    </button>
                  )}
                  <button
                    className="cust-ghost"
                    disabled={busy || connection.status === "DISCONNECTED"}
                    onClick={() => start(connection)}
                  >
                    <Pencil size={15} aria-hidden="true" />
                    {t("integrations.center.setup.edit")}
                  </button>
                  <button
                    className="cust-primary"
                    disabled={
                      busy ||
                      !connection.hasSecret ||
                      connection.status === "PAUSED" ||
                      connection.status === "DISCONNECTED"
                    }
                    onClick={() => check.mutate(connection)}
                  >
                    <RefreshCcw size={15} aria-hidden="true" />
                    {t(
                      check.isPending &&
                        check.variables?.publicId === connection.publicId
                        ? "integrations.center.onboarding.verifying"
                        : "integrations.center.setup.verify",
                    )}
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
            );
          })}
        </ul>
      )}
      {!unavailable &&
      !open &&
      activeBrand &&
      setupConnections.length > 0 &&
      visibleConnections.length === 0 ? (
        <section className="integration-setup-empty">
          <p>{t("shell.brand.noIfood", { name: activeBrand.name })}</p>
          <button type="button" className="cust-primary" onClick={() => start()}>
            {t("shell.brand.connectIfood")}
          </button>
        </section>
      ) : null}
      {!open && (
        <details className="ifood-guide">
          <summary>{t("integrations.center.onboarding.guideTitle")}</summary>
          <section aria-labelledby="ifood-guide-title">
            <div className="ifood-guide-heading">
              <HelpCircle size={20} aria-hidden="true" />
              <div>
                <h3 id="ifood-guide-title">
                  {t("integrations.center.onboarding.guideTitle")}
                </h3>
                <p>{t("integrations.center.onboarding.guideHint")}</p>
              </div>
            </div>
            <div className="ifood-guide-grid">
              {["application", "permission", "operation"].map((key, index) => (
                <article key={key}>
                  <span className="ifood-guide-number">0{index + 1}</span>
                  <h4>
                    {t(`integrations.center.onboarding.guide.${key}.title`)}
                  </h4>
                  <p>{t(`integrations.center.onboarding.guide.${key}.body`)}</p>
                  <span className="ifood-guide-owner">
                    {t(`integrations.center.onboarding.guide.${key}.owner`)}
                  </span>
                </article>
              ))}
            </div>
            <a
              href="https://portal.ifood.com.br/"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("integrations.center.onboarding.openPartner")}
              <ExternalLink size={15} aria-hidden="true" />
            </a>
          </section>
        </details>
      )}
      {!open && (
        <details className="ifood-technical">
          <summary>
            <span>
              <ShieldCheck size={18} aria-hidden="true" />
              {t("integrations.center.onboarding.diagnostics")}
            </span>
            <ChevronDown size={17} aria-hidden="true" />
          </summary>
          <p className="integration-setup-boundary">
            {t("integrations.center.setup.boundary")}
          </p>
          <IntegrationReadinessPanel token={token} readOnly />
        </details>
      )}
    </section>
  );
}
