import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  AppWindow,
  Check,
  ChevronDown,
  Clock3,
  Inbox,
  KeyRound,
  Plus,
  RefreshCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  api,
  type PartnerApplicationSummary,
  type PartnerCredentialOneTimeSecret,
  type PartnerScope,
} from "../../lib/api";
import {
  PARTNER_SCOPES,
  buildPartnerApplicationPayload,
  buildPartnerCredentialPayload,
} from "../../lib/webhook-ui";
import "./partner-applications.css";

type Props = {
  token: string;
  onCredentialSecret: (
    credential: PartnerCredentialOneTimeSecret,
    subjectLabel: string,
  ) => void;
};

type Environment = "live" | "test";

const initialApplicationDraft = {
  name: "",
  description: "",
  branchId: "",
  credentialName: "Chave inicial",
  scopes: ["branches:read"] as PartnerScope[],
  environment: "live" as Environment,
  expiresAt: "",
};

const initialCredentialDraft = {
  name: "",
  scopes: ["branches:read"] as PartnerScope[],
  environment: "live" as Environment,
  expiresAt: "",
};

const scopeLabels: Record<PartnerScope, string> = {
  "branches:read": "Filiais",
  "products:read": "Produtos",
  "orders:read": "Pedidos",
  "payments:read": "Pagamentos",
};

export function PartnerApplicationManager({ token, onCredentialSecret }: Props) {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [selectedApplicationId, setSelectedApplicationId] = useState("");
  const [applicationDraft, setApplicationDraft] = useState(initialApplicationDraft);
  const [credentialDraft, setCredentialDraft] = useState(initialCredentialDraft);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applications = useQuery({
    queryKey: ["partner-applications"],
    queryFn: () => api.partnerApplications(token),
    staleTime: 60_000,
  });
  const branches = useQuery({
    queryKey: ["branches"],
    queryFn: () => api.branches(token),
    staleTime: 60_000,
  });
  const activeApplications = useMemo(
    () => applications.data?.filter((application) => application.status === "ACTIVE") ?? [],
    [applications.data],
  );

  useEffect(() => {
    if (activeApplications.length === 0) {
      setSelectedApplicationId("");
      return;
    }
    if (!activeApplications.some((application) => application.id === selectedApplicationId)) {
      setSelectedApplicationId(activeApplications[0]?.id ?? "");
    }
  }, [activeApplications, selectedApplicationId]);

  function showError(value: unknown, fallback: string) {
    setNotice(null);
    setError(value instanceof ApiError ? value.message : fallback);
  }

  async function refreshApplications() {
    await queryClient.invalidateQueries({ queryKey: ["partner-applications"] });
  }

  async function createApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = buildPartnerApplicationPayload(applicationDraft);
    if (payload.name.length < 2 || payload.scopes.length === 0) {
      setError("Informe um nome e ao menos um escopo de leitura.");
      return;
    }
    setBusy("application:create");
    setError(null);
    try {
      const created = await api.createPartnerApplication(token, payload);
      onCredentialSecret(
        oneTimeCredential(created.credential),
        `${created.application.name} · ${created.credential.name}`,
      );
      setSelectedApplicationId(created.application.id);
      setApplicationDraft(initialApplicationDraft);
      setCreateOpen(false);
      setNotice("Aplicação criada e chave inicial emitida. Guarde a chave antes de fechar.");
      await refreshApplications();
    } catch (value) {
      showError(value, "A aplicação parceira não pôde ser criada.");
    } finally {
      setBusy(null);
    }
  }

  async function createCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const application = activeApplications.find((item) => item.id === selectedApplicationId);
    const payload = buildPartnerCredentialPayload(credentialDraft);
    if (!application || payload.name.length < 2 || payload.scopes.length === 0) {
      setError("Selecione uma aplicação, informe o nome e ao menos um escopo.");
      return;
    }
    setBusy("credential:create");
    setError(null);
    try {
      const credential = await api.createPartnerCredential(
        token,
        application.id,
        payload,
      );
      onCredentialSecret(
        oneTimeCredential(credential),
        `${application.name} · ${credential.name}`,
      );
      setCredentialDraft(initialCredentialDraft);
      setCredentialOpen(false);
      setNotice("Credencial adicional emitida. Guarde a chave antes de fechar.");
      await refreshApplications();
    } catch (value) {
      showError(value, "A credencial não pôde ser emitida.");
    } finally {
      setBusy(null);
    }
  }

  async function revokeCredential(
    application: PartnerApplicationSummary,
    credential: PartnerApplicationSummary["credentials"][number],
  ) {
    const activeCount = application.credentials.filter((item) => credentialState(item) === "active").length;
    const lastKeyWarning = activeCount === 1
      ? " Esta é a última chave ativa e a integração perderá o acesso imediatamente."
      : "";
    if (!window.confirm(
      `Revogar ${credential.name} (${credential.prefix}) de ${application.name}?${lastKeyWarning} Esta ação não pode ser desfeita.`,
    )) return;
    setBusy(`credential:revoke:${credential.id}`);
    setError(null);
    try {
      await api.revokePartnerCredential(token, application.id, credential.id);
      setNotice(`Credencial ${credential.name} revogada.`);
      await refreshApplications();
    } catch (value) {
      showError(value, "A credencial não pôde ser revogada.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="partner-manager" aria-labelledby="partner-manager-title">
      <header className="partner-manager-head">
        <div>
          <span className="cc-kicker"><AppWindow size={14} /> Partner API</span>
          <h2 id="partner-manager-title">Aplicações e credenciais</h2>
          <p>Controle explícito por tenant ou filial. Chaves são exibidas uma vez e nunca entram no cache da interface.</p>
        </div>
        <div>
          <button
            type="button"
            className="cust-ghost"
            onClick={() => void refreshApplications()}
            disabled={applications.isFetching}
          >
            <RefreshCcw size={14} /> {applications.isFetching ? "Atualizando…" : "Atualizar"}
          </button>
          <button
            type="button"
            className="cust-ghost"
            onClick={() => { setCredentialOpen((open) => !open); setCreateOpen(false); setError(null); }}
            disabled={activeApplications.length === 0 || applications.isLoading || applications.isError}
            aria-expanded={credentialOpen}
            aria-controls={credentialOpen ? "partner-credential-form" : undefined}
          >
            <KeyRound size={14} /> Nova credencial
          </button>
          <button
            type="button"
            className="cust-primary"
            onClick={() => { setCreateOpen((open) => !open); setCredentialOpen(false); setError(null); }}
            aria-expanded={createOpen}
            aria-controls={createOpen ? "partner-application-form" : undefined}
          >
            <Plus size={14} /> Nova aplicação
          </button>
        </div>
      </header>

      {applications.isFetching && !applications.isLoading && (
        <div className="commerce-stale" role="status">Atualizando aplicações; a última leitura permanece visível.</div>
      )}
      {notice && <div className="commerce-notice" role="status"><Check size={15} /> {notice}</div>}
      {error && <div className="cust-form-error" role="alert">{error}</div>}

      {createOpen && (
        <form id="partner-application-form" className="partner-form" onSubmit={(event) => void createApplication(event)}>
          <header>
            <div><strong>Nova aplicação parceira</strong><span>O Step-up de segurança será solicitado automaticamente.</span></div>
            <ShieldCheck size={18} />
          </header>
          <label>
            Nome da aplicação
            <input
              required
              minLength={2}
              maxLength={120}
              autoComplete="off"
              autoFocus
              value={applicationDraft.name}
              onChange={(event) => setApplicationDraft((current) => ({ ...current, name: event.target.value }))}
            />
          </label>
          <label>
            Nome da chave inicial
            <input
              minLength={2}
              maxLength={120}
              autoComplete="off"
              value={applicationDraft.credentialName}
              onChange={(event) => setApplicationDraft((current) => ({ ...current, credentialName: event.target.value }))}
            />
          </label>
          <label className="is-wide">
            Descrição opcional
            <textarea
              maxLength={500}
              rows={2}
              value={applicationDraft.description}
              onChange={(event) => setApplicationDraft((current) => ({ ...current, description: event.target.value }))}
            />
          </label>
          <label>
            Escopo organizacional
            <select
              value={applicationDraft.branchId}
              onChange={(event) => setApplicationDraft((current) => ({ ...current, branchId: event.target.value }))}
              disabled={branches.isLoading || branches.isError}
            >
              <option value="">Tenant inteiro</option>
              {branches.data?.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
            {branches.isError && <small role="alert">Filiais indisponíveis; somente tenant inteiro pode ser escolhido.</small>}
          </label>
          <EnvironmentAndExpiry
            environment={applicationDraft.environment}
            expiresAt={applicationDraft.expiresAt}
            onEnvironment={(environment) => setApplicationDraft((current) => ({ ...current, environment }))}
            onExpiry={(expiresAt) => setApplicationDraft((current) => ({ ...current, expiresAt }))}
          />
          <ScopePicker
            scopes={applicationDraft.scopes}
            onChange={(scopes) => setApplicationDraft((current) => ({ ...current, scopes }))}
          />
          <footer>
            <button type="button" className="cust-ghost" onClick={() => { setCreateOpen(false); setApplicationDraft(initialApplicationDraft); }}>Cancelar</button>
            <button type="submit" className="cust-primary" disabled={busy !== null || applicationDraft.name.trim().length < 2 || applicationDraft.scopes.length === 0}>
              <KeyRound size={14} /> {busy === "application:create" ? "Criando…" : "Criar e emitir chave"}
            </button>
          </footer>
        </form>
      )}

      {credentialOpen && (
        <form id="partner-credential-form" className="partner-form" onSubmit={(event) => void createCredential(event)}>
          <header>
            <div><strong>Credencial adicional</strong><span>Use chaves separadas por consumidor para permitir rotação e revogação seletivas.</span></div>
            <KeyRound size={18} />
          </header>
          <label>
            Aplicação
            <select required autoFocus value={selectedApplicationId} onChange={(event) => setSelectedApplicationId(event.target.value)}>
              <option value="">Selecione</option>
              {activeApplications.map((application) => (
                <option key={application.id} value={application.id}>{application.name}</option>
              ))}
            </select>
          </label>
          <label>
            Nome da credencial
            <input
              required
              minLength={2}
              maxLength={120}
              autoComplete="off"
              value={credentialDraft.name}
              onChange={(event) => setCredentialDraft((current) => ({ ...current, name: event.target.value }))}
            />
          </label>
          <EnvironmentAndExpiry
            environment={credentialDraft.environment}
            expiresAt={credentialDraft.expiresAt}
            onEnvironment={(environment) => setCredentialDraft((current) => ({ ...current, environment }))}
            onExpiry={(expiresAt) => setCredentialDraft((current) => ({ ...current, expiresAt }))}
          />
          <ScopePicker
            scopes={credentialDraft.scopes}
            onChange={(scopes) => setCredentialDraft((current) => ({ ...current, scopes }))}
          />
          <footer>
            <button type="button" className="cust-ghost" onClick={() => { setCredentialOpen(false); setCredentialDraft(initialCredentialDraft); }}>Cancelar</button>
            <button type="submit" className="cust-primary" disabled={busy !== null || !selectedApplicationId || credentialDraft.name.trim().length < 2 || credentialDraft.scopes.length === 0}>
              <KeyRound size={14} /> {busy === "credential:create" ? "Emitindo…" : "Emitir chave"}
            </button>
          </footer>
        </form>
      )}

      {applications.isLoading ? (
        <div className="partner-state" role="status">Carregando aplicações parceiras…</div>
      ) : applications.isError ? (
        <div className="partner-state is-error" role="alert">
          <AlertTriangle size={18} />
          <strong>Não foi possível carregar as aplicações.</strong>
          <button type="button" className="cust-ghost" onClick={() => void applications.refetch()}>Tentar novamente</button>
        </div>
      ) : (applications.data?.length ?? 0) === 0 ? (
        <div className="partner-state">
          <Inbox size={23} />
          <strong>Nenhuma aplicação parceira</strong>
          <span>Crie a primeira aplicação para emitir uma chave e liberar o cadastro de webhooks.</span>
        </div>
      ) : (
        <div className="partner-application-list">
          {applications.data?.map((application) => (
            <details key={application.id} className="partner-application-card">
              <summary>
                <span className="partner-app-icon"><AppWindow size={16} /></span>
                <span><strong>{application.name}</strong><small>{application.branchId ? branchName(branches.data, application.branchId) : "Tenant inteiro"} · {application.credentials.length} credencial(is)</small></span>
                <span className={`partner-app-status is-${application.status.toLowerCase()}`}>
                  {partnerApplicationStatusLabel(application.status)}
                </span>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <div className="partner-application-body">
                <p>{application.description || "Sem descrição."}</p>
                {application.credentials.length === 0 ? (
                  <div className="partner-credential-empty"><KeyRound size={15} /> Nenhuma credencial emitida.</div>
                ) : (
                  <ul className="partner-credential-list">
                    {application.credentials.map((credential) => {
                      const state = credentialState(credential);
                      return (
                        <li key={credential.id}>
                          <div>
                            <strong>{credential.name}</strong>
                            <code>{credential.prefix}</code>
                          </div>
                          <div className="partner-credential-scopes" aria-label="Escopos">
                            {credential.scopes.map((scope) => <span key={scope}>{scopeLabels[scope] ?? scope}</span>)}
                          </div>
                          <dl>
                            <div><dt>Expira</dt><dd>{credential.expiresAt ? formatDateTime(credential.expiresAt) : "Sem expiração"}</dd></div>
                            <div><dt>Último uso</dt><dd>{credential.lastUsedAt ? formatDateTime(credential.lastUsedAt) : "Nunca"}</dd></div>
                          </dl>
                          <span className={`partner-credential-status is-${state}`}>{credentialStateLabel(state)}</span>
                          {state === "active" && (
                            <button
                              type="button"
                              className="cust-danger"
                              onClick={() => void revokeCredential(application, credential)}
                              disabled={busy !== null}
                            >
                              <Trash2 size={13} /> {busy === `credential:revoke:${credential.id}` ? "Revogando…" : "Revogar"}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <footer><Clock3 size={13} /> Criada em {formatDateTime(application.createdAt)} · ID {shortId(application.id)}</footer>
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function ScopePicker({
  scopes,
  onChange,
}: {
  scopes: PartnerScope[];
  onChange: (scopes: PartnerScope[]) => void;
}) {
  return (
    <fieldset className="partner-scopes">
      <legend>Escopos mínimos de leitura</legend>
      {PARTNER_SCOPES.map((scope) => (
        <label key={scope}>
          <input
            type="checkbox"
            checked={scopes.includes(scope)}
            onChange={(event) => onChange(event.target.checked
              ? [...scopes, scope]
              : scopes.filter((item) => item !== scope))}
          />
          <span><strong>{scopeLabels[scope]}</strong><code>{scope}</code></span>
        </label>
      ))}
    </fieldset>
  );
}

function EnvironmentAndExpiry({
  environment,
  expiresAt,
  onEnvironment,
  onExpiry,
}: {
  environment: Environment;
  expiresAt: string;
  onEnvironment: (environment: Environment) => void;
  onExpiry: (expiresAt: string) => void;
}) {
  return (
    <>
      <label>
        Ambiente
        <select value={environment} onChange={(event) => onEnvironment(event.target.value as Environment)}>
          <option value="live">Live</option>
          {!import.meta.env.PROD && <option value="test">Teste</option>}
        </select>
        <small>{import.meta.env.PROD ? "Este ambiente emite somente chaves live." : "Teste fica isolado do ambiente live."}</small>
      </label>
      <label>
        Expiração opcional
        <input
          type="datetime-local"
          min={minimumLocalExpiry()}
          value={expiresAt}
          onChange={(event) => onExpiry(event.target.value)}
        />
      </label>
    </>
  );
}

function oneTimeCredential(value: PartnerCredentialOneTimeSecret): PartnerCredentialOneTimeSecret {
  return {
    id: value.id,
    name: value.name,
    prefix: value.prefix,
    scopes: [...value.scopes],
    ...(value.expiresAt !== undefined ? { expiresAt: value.expiresAt } : {}),
    ...(value.createdAt ? { createdAt: value.createdAt } : {}),
    key: value.key,
    displayedOnce: true,
  };
}

function credentialState(credential: PartnerApplicationSummary["credentials"][number]) {
  if (credential.revokedAt) return "revoked" as const;
  if (credential.expiresAt && new Date(credential.expiresAt).getTime() <= Date.now()) return "expired" as const;
  return "active" as const;
}

function credentialStateLabel(state: ReturnType<typeof credentialState>) {
  return ({ active: "Ativa", expired: "Expirada", revoked: "Revogada" } as const)[state];
}

function partnerApplicationStatusLabel(status: PartnerApplicationSummary["status"]) {
  return ({ ACTIVE: "Ativa", SUSPENDED: "Suspensa", REVOKED: "Revogada" } as const)[status];
}

function branchName(branches: Array<{ id: string; name: string }> | undefined, branchId: string) {
  return branches?.find((branch) => branch.id === branchId)?.name ?? "Filial específica";
}

function minimumLocalExpiry() {
  const date = new Date(Date.now() + 5 * 60_000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function shortId(value: string) {
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}
