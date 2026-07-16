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

const emptyDraft: WizardDraft = {
  provider: "",
  displayName: "",
  externalAccountRef: "",
  secret: "",
  sourceRef: "",
  clientId: "",
  documentIds: "",
};

const providerPresentation: Record<
  string,
  {
    title: string;
    badge: string;
    description: string;
    readiness: string;
    icon: typeof FlaskConical;
  }
> = {
  "fixture-br-pos": {
    title: "Fixture BR-POS",
    badge: "Validação",
    description:
      "Dataset determinístico para provar o pipeline sem conectar um PDV real.",
    readiness: "Disponível para ambiente de teste; nunca representa produção.",
    icon: FlaskConical,
  },
  "csv-br-pos": {
    title: "CSV BR-POS",
    badge: "Contrato pronto",
    description:
      "Importação sombra a partir de uma referência de arquivo gerenciada pelo servidor.",
    readiness:
      "O carregador seguro de CSV precisa estar configurado no backend.",
    icon: FileSpreadsheet,
  },
  "nuvem-fiscal": {
    title: "Nuvem Fiscal",
    badge: "Sandbox-ready",
    description:
      "Espelho somente leitura de documentos NFC-e no sandbox da Nuvem Fiscal.",
    readiness:
      "Exige credencial lacrada e escopada no servidor; não substitui emissão ou obrigação fiscal.",
    icon: CloudCog,
  },
};

export function IntegrationCenter({ token, canManage }: Props) {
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
      setNotice(`${created.displayName} criada em modo sombra.`);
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
      setNotice(`Teste concluído pelo backend: ${result.code}.`);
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
          ? "Sincronização enfileirada com segurança. Acompanhe a execução na timeline."
          : `Sincronização ${run.status.toLowerCase()}: ${run.persisted} registro(s) confirmado(s), ${run.discarded} descartado(s), ${run.deduplicated} deduplicado(s).`,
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
          ? `Reconciliação aprovada: ${coverage}% (${result.reconciled}/${result.totalExternalIdentities}), acima da meta de 95%.`
          : `Reconciliação bloqueada: ${coverage}% de cobertura; ${result.missing} ausência(s) e ${result.drifted} divergência(s).`,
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
        `Replay completo ${run.id.slice(0, 8)} enfileirado no adapter v${run.adapterVersion}; cursor reiniciado com auditoria.`,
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
          ? "Conexão desconectada."
          : updated.status === "DRAFT"
            ? "Retomada preparada. Teste a conexão antes de sincronizar."
            : "Conexão pausada.",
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
        : "A operação não pôde ser concluída.",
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
        <strong>Acesso restrito</strong>
        <span>Integrações exigem settings.manage.</span>
      </div>
    );
  }
  if (providers.isLoading || connections.isLoading || health.isLoading) {
    return (
      <div className="commerce-state" role="status">
        Carregando integrações e qualidade de dados…
      </div>
    );
  }
  if (providers.isError || connections.isError || health.isError) {
    return (
      <div className="commerce-state is-error" role="alert">
        <AlertTriangle size={20} />
        <strong>Não foi possível carregar o gateway de integrações.</strong>
        <button className="cust-ghost" onClick={invalidate}>
          Tentar novamente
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
      <header className="integration-head">
        <div>
          <span className="cc-kicker">
            <PlugZap size={13} /> Integration Gateway
          </span>
          <h2 id="integrations-title">Integrações em modo sombra</h2>
          <p>
            Conectores somente leitura, saúde mensurável e reconciliação antes
            de qualquer go-live.
          </p>
        </div>
        <div className="integration-head-actions">
          <button
            className="cust-ghost"
            onClick={invalidate}
            disabled={connections.isFetching || health.isFetching}
          >
            <RefreshCcw size={14} /> Atualizar
          </button>
          <button className="cust-primary" onClick={openWizard}>
            <Plus size={15} /> Nova conexão
          </button>
        </div>
      </header>

      {(connections.isFetching || health.isFetching) && (
        <div className="commerce-stale" role="status">
          Atualizando em segundo plano; a última leitura permanece visível.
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
        aria-label="Resumo de saúde dos dados"
      >
        <HealthFact
          icon={Link2}
          label="Conexões"
          value={String(dataHealth.length)}
        />
        <HealthFact
          icon={Database}
          label="Registros espelhados"
          value={totalRecords.toLocaleString("pt-BR")}
        />
        <HealthFact
          icon={ShieldCheck}
          label="Sem pendências"
          value={`${healthy}/${dataHealth.length}`}
        />
        <HealthFact
          icon={AlertTriangle}
          label="Pendências abertas"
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
          <h2>Nenhuma conexão configurada</h2>
          <p>
            Comece pela fixture para validar o fluxo sem atribuir capacidade
            produtiva.
          </p>
          <button className="cust-primary" onClick={openWizard}>
            <Plus size={15} /> Configurar primeira conexão
          </button>
        </section>
      ) : (
        <div className="integration-shell">
          <nav className="integration-list" aria-label="Conexões configuradas">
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
                  <small>{providerTitle(connection.provider)}</small>
                </span>
                <em>{connectionStatus(connection.status)}</em>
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
                    {providerTitle(selected.provider)} · adapter v
                    {selected.adapterVersion} ·{" "}
                    {selected.mode === "SHADOW_READ_ONLY"
                      ? "sombra, somente leitura"
                      : "somente leitura"}
                  </span>
                  <h2 id="integration-detail-title">{selected.displayName}</h2>
                  <p>
                    {providerPresentation[selected.provider]?.readiness ??
                      "Capacidade declarada pelo adapter."}
                  </p>
                </div>
                <span
                  className={`integration-status is-${selected.status.toLowerCase()}`}
                >
                  {connectionStatus(selected.status)}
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
                        ? "Testando…"
                        : "Testar antes de ativar"}
                    </button>
                    <div className="integration-operation-lock" role="status">
                      <AlertTriangle size={14} />
                      <span>
                        <strong>Validação obrigatória</strong>
                        Sincronização e replay serão liberados após um teste bem-sucedido.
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
                        ? "Testando…"
                        : "Testar conexão"}
                    </button>
                    <button
                      className="cust-primary"
                      onClick={() => sync.mutate(selected)}
                      disabled={sync.isPending}
                    >
                      <RotateCw size={14} />{" "}
                      {sync.isPending
                        ? "Sincronizando…"
                        : `Sincronizar ${streamLabel(selected.provider)}`}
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
                      <RefreshCcw size={14} /> Replay completo
                    </button>
                  </>
                ) : (
                  <div className="integration-operation-lock" role="status">
                    <AlertTriangle size={14} />
                    <span>
                      <strong>
                        {selected.status === "PAUSED"
                          ? "Conexão pausada"
                          : "Conexão desconectada"}
                      </strong>
                      Teste e sincronização estão bloqueados. A retomada exige
                      uma nova configuração.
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
                    <RotateCw size={14} /> Preparar retomada
                  </button>
                )}
                <button
                  className="cust-ghost"
                  onClick={() => reconcile.mutate(selected)}
                  disabled={reconcile.isPending}
                >
                  <ShieldCheck size={14} /> Reconciliar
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
                      <Pause size={14} /> Pausar
                    </button>
                  )}
                {selected.status !== "DISCONNECTED" && (
                  <button
                    className="cust-danger"
                    onClick={() =>
                      window.confirm(
                        "Desconectar esta integração? A retomada exige nova configuração.",
                      ) &&
                      updateStatus.mutate({
                        connection: selected,
                        status: "DISCONNECTED",
                      })
                    }
                    disabled={updateStatus.isPending}
                  >
                    <Unplug size={14} /> Desconectar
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
                      Reiniciar o cursor e reler a fonte
                    </strong>
                    <p>
                      O replay é idempotente, preserva o histórico e exige
                      step-up MFA. Informe por que esta releitura é necessária.
                    </p>
                  </div>
                  <label htmlFor="integration-replay-reason">
                    Justificativa auditável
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
                      Cancelar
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
                        ? "Preparando replay…"
                        : "Confirmar replay"}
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
                      `Mapeamento salvo e reconciliado: ${Math.round(coverage * 100)}% de cobertura.`,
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
  const presentation = providerPresentation[draft.provider];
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
          <span>Etapa {step} de 3</span>
          <h2 id="integration-wizard-title">Nova conexão em modo sombra</h2>
        </div>
        <button
          className="cust-ghost"
          onClick={onClose}
          aria-label="Fechar configuração"
        >
          <X size={17} />
        </button>
      </header>
      <div className="wizard-progress" aria-label={`Etapa ${step} de 3`}>
        <span style={{ width: `${step * 33.333}%` }} />
      </div>

      {step === 1 && (
        <div className="provider-grid">
          {providers.map((provider) => {
            const meta = providerPresentation[provider.provider];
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
                    displayName: meta?.title ?? provider.provider,
                  })
                }
              >
                <Icon size={22} />
                <span>
                  <strong>{meta?.title ?? provider.provider}</strong>
                  <em>{meta?.badge ?? provider.mode}</em>
                </span>
                <p>{meta?.description ?? "Adapter registrado pelo backend."}</p>
                <small>{meta?.readiness}</small>
              </button>
            );
          })}
          {providers.length === 0 && (
            <div className="commerce-empty">
              Nenhum adapter registrado pelo backend.
            </div>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="wizard-fields">
          <div className="wizard-provider-note">
            <CircleDot size={16} />
            <span>
              <strong>{presentation?.title ?? draft.provider}</strong>
              {presentation?.readiness}
            </span>
          </div>
          <label>
            Nome da conexão
            <input
              value={draft.displayName}
              maxLength={120}
              onChange={(event) =>
                onDraft({ ...draft, displayName: event.target.value })
              }
            />
          </label>
          <label>
            Referência externa opcional
            <input
              value={draft.externalAccountRef}
              onChange={(event) =>
                onDraft({ ...draft, externalAccountRef: event.target.value })
              }
              placeholder="Conta/estabelecimento no provedor"
            />
          </label>
          {draft.provider === "csv-br-pos" && (
            <label>
              sourceRef gerenciado pelo servidor
              <input
                value={draft.sourceRef}
                onChange={(event) =>
                  onDraft({ ...draft, sourceRef: event.target.value })
                }
                placeholder="storage://imports/catalogo.csv"
              />
              <small>
                Não há upload no navegador. Sem CSV_SOURCE_LOADER no backend, o
                teste falhará fechado.
              </small>
            </label>
          )}
          {draft.provider === "nuvem-fiscal" && (
            <>
              <label>
                Credencial do sandbox
                <input
                  type="password"
                  autoComplete="new-password"
                  value={draft.secret}
                  maxLength={65_536}
                  onChange={(event) =>
                    onDraft({ ...draft, secret: event.target.value })
                  }
                />
                <small>
                  Enviada uma vez por TLS para gerar um handle scoped:v*. O
                  texto é limpo da memória do wizard após a tentativa e nunca
                  entra no config.
                </small>
              </label>
              <label>
                Client ID do sandbox
                <input
                  value={draft.clientId}
                  onChange={(event) =>
                    onDraft({ ...draft, clientId: event.target.value })
                  }
                />
              </label>
              <label>
                IDs da NFC-e opcionais
                <textarea
                  value={draft.documentIds}
                  onChange={(event) =>
                    onDraft({ ...draft, documentIds: event.target.value })
                  }
                  placeholder="Um ID gerado pela Nuvem Fiscal por linha"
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
            <p>{presentation?.description}</p>
          </div>
          <dl>
            <div>
              <dt>Provider</dt>
              <dd>{draft.provider}</dd>
            </div>
            <div>
              <dt>Modo</dt>
              <dd>SHADOW_READ_ONLY</dd>
            </div>
            <div>
              <dt>Ambiente</dt>
              <dd>
                {draft.provider === "nuvem-fiscal"
                  ? "sandbox"
                  : draft.provider === "fixture-br-pos"
                    ? "fixture"
                    : "csv"}
              </dd>
            </div>
            <div>
              <dt>Credencial</dt>
              <dd>
                {draft.secret ? "será lacrada no servidor" : "não requerida"}
              </dd>
            </div>
          </dl>
          <aside>
            <AlertTriangle size={16} /> O servidor registra a credencial com
            step-up MFA, devolve um handle scoped ao tenant, filial e provider,
            e só esse handle segue para a conexão.
          </aside>
        </div>
      )}

      <footer>
        {step > 1 && (
          <button className="cust-ghost" onClick={() => onStep(step - 1)}>
            <ArrowLeft size={14} /> Voltar
          </button>
        )}
        <span />
        {step < 3 ? (
          <button
            className="cust-primary"
            onClick={() => onStep(step + 1)}
            disabled={!canContinue}
          >
            Continuar <ArrowRight size={14} />
          </button>
        ) : (
          <button
            className="cust-primary"
            onClick={onCreate}
            disabled={pending}
          >
            {pending ? "Criando…" : "Criar conexão"} <Check size={14} />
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
  const reconciliationLabel = {
    PASSED: "Aprovada",
    BLOCKED: "Bloqueada",
    STALE: "Desatualizada",
    NOT_EVALUATED: "Não avaliada",
  }[reconciliationStatus];
  return (
    <section
      className={`data-health-card ${reconciliationTone}`}
    >
      <header>
        <Gauge size={18} />
        <strong>Saúde dos dados</strong>
        <span>{health ? "leitura canônica" : "sem amostra"}</span>
      </header>
      <div>
        <span>
          <strong>{health?.records ?? 0}</strong> registros
        </span>
        <span>
          <strong>{health?.openIssues ?? 0}</strong> pendências
        </span>
        <span>
          <strong>{health?.lastRun?.status ?? "—"}</strong> último sync
        </span>
        <span>
          <strong>{stale ? "Sim" : "Não"}</strong> leitura antiga
        </span>
        <span>
          <strong>{reconciliationLabel}</strong> reconciliação
        </span>
      </div>
      {health && health.reconciliation.status !== "NOT_EVALUATED" && (
        <p>
          Cobertura geral {Math.round(health.reconciliation.coverage * 100)}%
          {health.reconciliation.fiscalSampleSufficient
            ? ` · fiscal ${Math.round(health.reconciliation.fiscalCoverage * 100)}%`
            : " · sem amostra fiscal"}
          {health.reconciliation.baselineComplete
            ? " · baseline completo"
            : " · baseline incompleto"}
        </p>
      )}
      {connection.lastErrorCode && (
        <p>
          <AlertTriangle size={14} /> {connection.lastErrorCode}
        </p>
      )}
      {!health?.lastSuccessfulSyncAt && (
        <p>Nenhuma sincronização bem-sucedida foi registrada.</p>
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
  return (
    <section className="integration-subpanel">
      <header>
        <RotateCw size={16} />
        <div>
          <strong>Timeline de sincronização</strong>
          <span>Últimas 50 execuções persistidas</span>
        </div>
      </header>
      {loading ? (
        <p role="status">Carregando execuções…</p>
      ) : error ? (
        <button className="cust-ghost" onClick={onRetry}>
          Recarregar timeline
        </button>
      ) : runs.length === 0 ? (
        <p>Nenhuma execução registrada.</p>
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
                {run.persisted} confirmados · {run.discarded} descartados · {run.deduplicated} deduplicados ·{" "}
                {run.tombstoned} tombstones · {run.rejected} rejeitados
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
          <strong>Reconciliação</strong>
          <span>Pendências reais de mapeamento</span>
        </div>
      </header>
      {(suggestions.data?.length ?? 0) > 0 && (
        <div className="integration-suggestion-batch">
          <div>
            <strong>
              {suggestions.data?.length} correspondência(s) exata(s)
            </strong>
            <span>
              SKU e código de pedido únicos; o lote é recalculado no servidor
              antes do commit.
            </span>
          </div>
          <ul>
            {(suggestions.data ?? []).slice(0, 5).map((suggestion) => (
              <li key={suggestion.id}>
                {suggestion.externalId} → {suggestion.label}
              </li>
            ))}
          </ul>
          <label>
            Confirme o ID público
            <input
              value={bulkConfirm}
              onChange={(event) => setBulkConfirm(event.target.value)}
              placeholder={publicId}
            />
          </label>
          <label>
            Justificativa auditável
            <textarea
              value={bulkReason}
              onChange={(event) => setBulkReason(event.target.value)}
              rows={2}
            />
          </label>
          {applySuggestions.isError && (
            <p role="alert">
              O lote mudou ou um destino foi ocupado. Atualize e revise.
            </p>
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
              ? "Aplicando…"
              : `Aplicar ${suggestions.data?.length} correspondência(s)`}
          </button>
        </div>
      )}
      {loading ? (
        <p role="status">Carregando pendências…</p>
      ) : error ? (
        <button className="cust-ghost" onClick={onRetry}>
          Recarregar pendências
        </button>
      ) : open.length === 0 ? (
        <div className="integration-all-clear">
          <ShieldCheck size={21} />
          <span>
            <strong>Sem pendências abertas</strong>Execute reconciliar após cada
            sync relevante.
          </span>
        </div>
      ) : (
        <ul className="issue-list">
          {open.map((issue) => (
            <li key={issue.id}>
              <AlertTriangle size={15} />
              <span>
                <strong>{issue.issueType}</strong>
                {issue.entityType ?? "entidade"} ·{" "}
                {issue.externalId ?? "sem ID"}
                <small>visto {formatDateTime(issue.lastSeenAt)}</small>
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
                    Mapear
                  </button>
                )}
              {mapping?.issueId === issue.id && (
                <div className="integration-mapping-form">
                  <label>
                    Buscar destino nesta filial
                    <input
                      value={mapping.search}
                      onChange={(event) =>
                        setMapping({ ...mapping, search: event.target.value })
                      }
                      placeholder="Nome, código ou ID"
                    />
                  </label>
                  <label>
                    Destino local
                    <select
                      value={mapping.targetId}
                      onChange={(event) =>
                        setMapping({ ...mapping, targetId: event.target.value })
                      }
                      disabled={targets.isLoading}
                    >
                      <option value="">
                        {targets.isLoading
                          ? "Carregando…"
                          : "Selecione um destino"}
                      </option>
                      {(targets.data ?? []).map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.label} — {target.description}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Confirme o ID externo
                    <input
                      value={mapping.confirm}
                      onChange={(event) =>
                        setMapping({ ...mapping, confirm: event.target.value })
                      }
                      placeholder={mapping.externalId}
                    />
                  </label>
                  <label>
                    Justificativa auditável
                    <textarea
                      value={mapping.reason}
                      onChange={(event) =>
                        setMapping({ ...mapping, reason: event.target.value })
                      }
                      rows={3}
                    />
                  </label>
                  {targets.isError && (
                    <p role="alert">Não foi possível listar destinos.</p>
                  )}
                  {mapIssue.isError && (
                    <p role="alert">
                      {mapIssue.error instanceof ApiError
                        ? mapIssue.error.message
                        : "Não foi possível salvar o mapeamento."}
                    </p>
                  )}
                  <div>
                    <button
                      className="cust-ghost"
                      onClick={() => setMapping(null)}
                    >
                      Cancelar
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
                        ? "Mapeando e reconciliando…"
                        : "Confirmar mapeamento"}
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

function streamLabel(provider: string) {
  return provider === "nuvem-fiscal" ? "documentos fiscais" : "produtos";
}

function providerTitle(provider: string) {
  return providerPresentation[provider]?.title ?? provider;
}

function connectionStatus(status: IntegrationConnection["status"]) {
  return (
    {
      DRAFT: "Rascunho",
      ACTIVE: "Ativa",
      DEGRADED: "Degradada",
      PAUSED: "Pausada",
      DISCONNECTED: "Desconectada",
    } as const
  )[status];
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}
import "../../customers.css";
