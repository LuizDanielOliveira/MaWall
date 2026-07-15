import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  CircleDot,
  Database,
  Gauge,
  Link2,
  ListChecks,
  Plus,
  RefreshCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { UsageMeter } from "../commercial/SubscriptionPanel";
import {
  ApiError,
  api,
  type CommercialEntitlement,
  type IntegrationDataHealth,
  type OnboardingRun,
} from "../../lib/api";
import "./platform-tenant-panels.css";

type BaseProps = { token: string; tenantId: string };

export function PlatformTenantPlanPanel({ token, tenantId, tenantLabel = tenantId }: BaseProps & { tenantLabel?: string }) {
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<"assign" | "status" | "override" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState("");
  const [planVersion, setPlanVersion] = useState("");
  const [assignStatus, setAssignStatus] = useState<"TRIAL" | "ACTIVE">("ACTIVE");
  const [periodStart, setPeriodStart] = useState(todayInput());
  const [periodEnd, setPeriodEnd] = useState(daysFromNowInput(30));
  const [trialEnd, setTrialEnd] = useState(daysFromNowInput(14));
  const [nextStatus, setNextStatus] = useState<"TRIAL" | "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELLED">("ACTIVE");
  const [graceEnd, setGraceEnd] = useState(daysFromNowInput(7));
  const [capability, setCapability] = useState("");
  const [overrideEnabled, setOverrideEnabled] = useState<"unchanged" | "true" | "false">("unchanged");
  const [overrideLimit, setOverrideLimit] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideExpiry, setOverrideExpiry] = useState("");
  const [assignOperationKey, setAssignOperationKey] = useState(() => operationKey("subscription"));
  const [overrideOperationKey, setOverrideOperationKey] = useState(() => operationKey("override"));

  const subscription = useQuery({
    queryKey: ["platform-tenant", tenantId, "commercial", "subscription"],
    queryFn: () => api.platformTenantSubscription(token, tenantId),
    staleTime: 30_000,
  });
  const usage = useQuery({
    queryKey: ["platform-tenant", tenantId, "commercial", "usage"],
    queryFn: () => api.platformTenantUsage(token, tenantId),
    staleTime: 30_000,
  });
  const plans = useQuery({
    queryKey: ["platform", "commercial", "plans"],
    queryFn: () => api.platformCommercialPlans(token),
    staleTime: 5 * 60_000,
  });
  const invalidateCommercial = () => {
    void queryClient.invalidateQueries({ queryKey: ["platform-tenant", tenantId, "commercial"] });
  };
  const assign = useMutation({
    mutationFn: () => api.platformAssignTenantSubscription(token, tenantId, {
      planCode,
      planVersion: Number(planVersion),
      status: assignStatus,
      startsAt: inputDateIso(periodStart),
      currentPeriodStart: inputDateIso(periodStart),
      currentPeriodEnd: inputDateIso(periodEnd),
      ...(assignStatus === "TRIAL" ? { trialEndsAt: inputDateIso(trialEnd) } : {}),
      idempotencyKey: assignOperationKey,
    }),
    onSuccess: () => { setEditor(null); setActionError(null); invalidateCommercial(); },
    onError: showActionError,
  });
  const updateStatus = useMutation({
    mutationFn: () => api.platformUpdateTenantSubscription(token, tenantId, {
      status: nextStatus,
      ...(nextStatus === "PAST_DUE" ? { graceEndsAt: inputDateIso(graceEnd) } : {}),
    }),
    onSuccess: () => { setEditor(null); setActionError(null); invalidateCommercial(); },
    onError: showActionError,
  });
  const grantOverride = useMutation({
    mutationFn: () => api.platformGrantTenantOverride(token, tenantId, {
      operationKey: overrideOperationKey,
      capability: capability.trim(),
      ...(overrideEnabled === "unchanged" ? {} : { enabled: overrideEnabled === "true" }),
      ...(overrideLimit.trim() ? { limit: Number(overrideLimit) } : {}),
      reason: overrideReason.trim(),
      ...(overrideExpiry ? { expiresAt: inputDateIso(overrideExpiry) } : {}),
    }),
    onSuccess: () => { setEditor(null); setActionError(null); invalidateCommercial(); },
    onError: showActionError,
  });
  const revokeOverride = useMutation({
    mutationFn: (overrideId: string) => api.platformRevokeTenantOverride(token, tenantId, overrideId),
    onSuccess: () => { setActionError(null); invalidateCommercial(); },
    onError: showActionError,
  });
  const refresh = () => { void subscription.refetch(); void usage.refetch(); void plans.refetch(); };

  function showActionError(error: unknown) {
    setActionError(error instanceof ApiError ? error.message : "A alteração comercial não pôde ser concluída.");
  }
  function openAssign() {
    const plan = plans.data?.find((item) => item.isActive && item.versions.length > 0);
    setPlanCode(plan?.code ?? "");
    setPlanVersion(String(plan?.versions[0]?.version ?? ""));
    setAssignStatus("ACTIVE");
    setAssignOperationKey(operationKey("subscription"));
    setActionError(null);
    setEditor("assign");
  }
  function openOverride() {
    setCapability(subscription.data?.entitlements[0]?.capability ?? "");
    setOverrideEnabled("unchanged");
    setOverrideLimit("");
    setOverrideReason("");
    setOverrideExpiry("");
    setOverrideOperationKey(operationKey("override"));
    setActionError(null);
    setEditor("override");
  }

  if (subscription.isLoading || usage.isLoading) return <PanelState text="Carregando plano e consumo…" />;
  if (subscription.isError || usage.isError || !subscription.data || !usage.data) {
    return <PanelError text="O contrato comercial não pôde ser consultado." onRetry={refresh} />;
  }

  const current = subscription.data.subscription;
  return (
    <section className="pt-panel" aria-labelledby="pt-plan-title">
      <PanelHead kicker="Comercial" title="Plano e consumo do tenant" id="pt-plan-title" onRefresh={refresh} fetching={subscription.isFetching || usage.isFetching} />
      <div className="pt-admin-actions" aria-label="Administração comercial">
        <button type="button" onClick={openAssign} disabled={plans.isLoading || plans.isError}><Plus size={13} /> Atribuir plano</button>
        {current && <button type="button" onClick={() => { setNextStatus(current.status); setActionError(null); setEditor("status"); }}><ShieldCheck size={13} /> Alterar status</button>}
        <button type="button" onClick={openOverride}><ShieldAlert size={13} /> Novo override</button>
        <small>Alterações exigem step-up MFA e são auditadas no backend.</small>
      </div>
      {plans.isError && <div className="pt-inline-error" role="alert">Catálogo de planos indisponível; atribuição bloqueada.</div>}
      {actionError && <div className="pt-inline-error" role="alert">{actionError}</div>}

      {editor === "assign" && (
        <form className="pt-admin-form" onSubmit={(event) => {
          event.preventDefault();
          const chosen = plans.data?.find((item) => item.code === planCode);
          if (!chosen || !planVersion || periodEnd <= periodStart || (assignStatus === "TRIAL" && trialEnd <= periodStart)) return;
          if (window.confirm(`Atribuir ${chosen.name} (${planCode} v${planVersion}) como ${assignStatus} ao tenant ${tenantLabel}? A assinatura efetiva anterior será cancelada.`)) assign.mutate();
        }}>
          <AdminFormHead title="Atribuir plano" onClose={() => setEditor(null)} />
          <label>Plano<select value={planCode} onChange={(event) => { const code = event.target.value; setPlanCode(code); setPlanVersion(String(plans.data?.find((item) => item.code === code)?.versions[0]?.version ?? "")); }} required>
            <option value="">Selecione</option>
            {plans.data?.filter((plan) => plan.isActive).map((plan) => <option key={plan.id} value={plan.code}>{plan.name} · {plan.code}</option>)}
          </select></label>
          <label>Versão<select value={planVersion} onChange={(event) => setPlanVersion(event.target.value)} required>
            <option value="">Selecione</option>
            {plans.data?.find((plan) => plan.code === planCode)?.versions.map((version) => <option key={version.id} value={version.version}>v{version.version} · {formatMoney(version.monthlyPriceCents, version.currency)}</option>)}
          </select></label>
          <label>Status<select value={assignStatus} onChange={(event) => setAssignStatus(event.target.value as "TRIAL" | "ACTIVE")}><option value="ACTIVE">Ativo</option><option value="TRIAL">Trial</option></select></label>
          <label>Início<input type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} required /></label>
          <label>Fim do período<input type="date" value={periodEnd} min={periodStart} onChange={(event) => setPeriodEnd(event.target.value)} required /></label>
          {assignStatus === "TRIAL" && <label>Fim do trial<input type="date" value={trialEnd} min={periodStart} onChange={(event) => setTrialEnd(event.target.value)} required /></label>}
          <button className="pt-sensitive" type="submit" disabled={assign.isPending || !planCode || !planVersion}>{assign.isPending ? "Atribuindo…" : "Confirmar atribuição"}</button>
        </form>
      )}

      {editor === "status" && current && (
        <form className="pt-admin-form" onSubmit={(event) => {
          event.preventDefault();
          if (window.confirm(`Alterar o status do plano ${current.planCode} do tenant ${tenantLabel} de ${current.status} para ${nextStatus}?`)) updateStatus.mutate();
        }}>
          <AdminFormHead title="Alterar status" onClose={() => setEditor(null)} />
          <label>Novo status<select value={nextStatus} onChange={(event) => setNextStatus(event.target.value as typeof nextStatus)}>{allowedStatuses(current.status).map((status) => <option key={status} value={status}>{subscriptionStatus(status)}</option>)}</select></label>
          {nextStatus === "PAST_DUE" && <label>Fim da carência<input type="date" value={graceEnd} min={todayInput()} onChange={(event) => setGraceEnd(event.target.value)} required /></label>}
          <button className="pt-sensitive" type="submit" disabled={updateStatus.isPending || nextStatus === current.status}>{updateStatus.isPending ? "Atualizando…" : "Confirmar alteração"}</button>
        </form>
      )}

      {editor === "override" && (
        <form className="pt-admin-form" onSubmit={(event) => {
          event.preventDefault();
          if ((!overrideLimit.trim() && overrideEnabled === "unchanged") || overrideReason.trim().length < 3) return;
          const change = [overrideEnabled !== "unchanged" ? `enabled=${overrideEnabled}` : "", overrideLimit.trim() ? `limit=${overrideLimit}` : ""].filter(Boolean).join(", ");
          if (window.confirm(`Conceder override ${capability} (${change}) ao tenant ${tenantLabel}? Motivo: ${overrideReason.trim()}`)) grantOverride.mutate();
        }}>
          <AdminFormHead title="Novo override" onClose={() => setEditor(null)} />
          <label>Capability<input list="pt-capabilities" value={capability} onChange={(event) => setCapability(event.target.value)} pattern="[a-z][a-z0-9_.-]{2,120}" required /><datalist id="pt-capabilities">{subscription.data.entitlements.map((item) => <option key={item.capability} value={item.capability} />)}</datalist></label>
          <label>Disponibilidade<select value={overrideEnabled} onChange={(event) => setOverrideEnabled(event.target.value as typeof overrideEnabled)}><option value="unchanged">Não alterar</option><option value="true">Habilitar</option><option value="false">Desabilitar</option></select></label>
          <label>Limite opcional<input type="number" min="0" step="1" value={overrideLimit} onChange={(event) => setOverrideLimit(event.target.value)} /></label>
          <label>Expiração opcional<input type="date" min={daysFromNowInput(1)} value={overrideExpiry} onChange={(event) => setOverrideExpiry(event.target.value)} /></label>
          <label className="is-wide">Motivo auditável<textarea value={overrideReason} minLength={3} maxLength={500} onChange={(event) => setOverrideReason(event.target.value)} required /></label>
          <button className="pt-sensitive" type="submit" disabled={grantOverride.isPending || !capability.trim() || overrideReason.trim().length < 3 || (!overrideLimit.trim() && overrideEnabled === "unchanged")}>{grantOverride.isPending ? "Concedendo…" : "Confirmar override"}</button>
        </form>
      )}
      {current ? (
        <div className={`pt-plan-card is-${current.status.toLowerCase()}`}>
          <div><span>Plano efetivo</span><strong>{current.planCode}</strong></div>
          <span className="pt-chip">{subscriptionStatus(current.status)}</span>
          <small>{formatDate(current.periodStart)} — {formatDate(current.periodEnd)}</small>
        </div>
      ) : (
        <div className="pt-empty"><ShieldAlert size={20} /><span><strong>Sem assinatura efetiva</strong>Nenhum limite foi estimado pela interface.</span></div>
      )}

      <div className="pt-usage-grid">
        {subscription.data.entitlements.map((entitlement) => (
          <UsageMeter
            key={entitlement.capability}
            entitlement={entitlement}
            consumed={usageFor(entitlement, usage.data.metrics, "consumed")}
            reserved={usageFor(entitlement, usage.data.metrics, "activeReserved")}
          />
        ))}
        {subscription.data.entitlements.length === 0 && <div className="pt-empty">Nenhuma capacidade vinculada ao plano.</div>}
      </div>

      {subscription.data.overrides.length > 0 && (
        <section className="pt-overrides" aria-labelledby="pt-overrides-title">
          <h4 id="pt-overrides-title">Overrides ativos</h4>
          <ul>{subscription.data.overrides.map((override) => <li key={override.id}><span><strong>{override.capability}</strong>{override.reason} · {override.enabled === null ? "enabled herdado" : override.enabled ? "habilitado" : "desabilitado"}{override.limit === null ? "" : ` · limite ${override.limit}`}</span><button type="button" onClick={() => window.confirm(`Revogar override ${override.capability} do tenant ${tenantLabel}?`) && revokeOverride.mutate(override.id)} disabled={revokeOverride.isPending}><Trash2 size={12} /> Revogar</button></li>)}</ul>
        </section>
      )}

      <footer className="pt-foot"><Gauge size={13} /> Uso agregado no tenant, não por filial. Reservas ativas são exibidas separadamente.</footer>
    </section>
  );
}

export function PlatformTenantOnboardingPanel({ token, tenantId }: BaseProps) {
  const query = useQuery({
    queryKey: ["platform-tenant", tenantId, "onboarding"],
    queryFn: () => api.platformTenantOnboarding(token, tenantId),
    staleTime: 30_000,
  });
  if (query.isLoading) return <PanelState text="Carregando implantações…" />;
  if (query.isError || !query.data) return <PanelError text="As implantações não puderam ser consultadas." onRetry={() => void query.refetch()} />;
  return (
    <section className="pt-panel" aria-labelledby="pt-onboarding-title">
      <PanelHead kicker="Implantação" title="Onboarding por escopo" id="pt-onboarding-title" onRefresh={() => void query.refetch()} fetching={query.isFetching} />
      {query.data.length === 0 ? (
        <div className="pt-empty"><ListChecks size={20} /><span><strong>Nenhum onboarding iniciado</strong>O cliente ainda não criou uma jornada persistida.</span></div>
      ) : (
        <ol className="pt-run-list">
          {query.data.map((run) => <OnboardingRunCard key={run.id} run={run} />)}
        </ol>
      )}
    </section>
  );
}

export function PlatformTenantIntegrationPanel({ token, tenantId, detailed = false }: BaseProps & { detailed?: boolean }) {
  const query = useQuery({
    queryKey: ["platform-tenant", tenantId, "integrations", "data-health"],
    queryFn: () => api.platformTenantIntegrationDataHealth(token, tenantId),
    staleTime: 20_000,
  });
  if (query.isLoading) return <PanelState text="Carregando integrações…" />;
  if (query.isError || !query.data) return <PanelError text="A saúde das integrações não pôde ser consultada." onRetry={() => void query.refetch()} />;
  const data = query.data;
  return (
    <section className="pt-panel" aria-labelledby="pt-integrations-title">
      <PanelHead
        kicker={detailed ? "Qualidade de dados" : "Integration Gateway"}
        title={detailed ? "Saúde e reconciliação" : "Conexões por filial"}
        id="pt-integrations-title"
        onRefresh={() => void query.refetch()}
        fetching={query.isFetching}
      />
      <div className="pt-health-kpis" aria-label="Resumo das integrações">
        <Metric icon={Building2} label="Filiais integradas" value={data.totals.branches} />
        <Metric icon={Link2} label="Conexões" value={data.totals.connections} />
        <Metric icon={AlertTriangle} label="Pendências abertas" value={data.totals.openIssues} warning={data.totals.openIssues > 0} />
      </div>
      {data.branches.length === 0 ? (
        <div className="pt-empty"><Database size={20} /><span><strong>Nenhuma conexão configurada</strong>O endpoint retornou zero filiais com integração.</span></div>
      ) : (
        <div className="pt-branch-list">
          {data.branches.map((branch) => (
            <article key={branch.branchId}>
              <header><strong>Filial {branch.branchId}</strong><span>{branch.connections.length} conexão(ões)</span></header>
              <div>
                {branch.connections.map((connection) => <ConnectionHealth key={connection.publicId} connection={connection} detailed={detailed} />)}
              </div>
            </article>
          ))}
        </div>
      )}
      <footer className="pt-foot"><Database size={13} /> Somente leitura. Credenciais, configuração e ações permanecem no contexto autenticado do tenant.</footer>
    </section>
  );
}

export function PlatformTenantImpactPanel() {
  return (
    <section className="pt-panel" aria-labelledby="pt-impact-title">
      <div className="pt-impact-lock">
        <BarChart3 size={30} aria-hidden="true" />
        <span className="cc-kicker">Impacto</span>
        <h3 id="pt-impact-title">Métricas não são agregadas no superadmin</h3>
        <p>O cockpit exige contexto de tenant e filial para preservar isolamento e definição da janela. Use “Entrar como” no Resumo para abrir a leitura operacional correta.</p>
        <div><ShieldAlert size={15} /> Nenhum número foi inferido ou misturado entre filiais.</div>
      </div>
    </section>
  );
}

function PanelHead({ kicker, title, id, onRefresh, fetching }: { kicker: string; title: string; id: string; onRefresh: () => void; fetching: boolean }) {
  return (
    <header className="pt-panel-head">
      <div><span className="cc-kicker">{kicker}</span><h3 id={id}>{title}</h3></div>
      <button type="button" onClick={onRefresh} disabled={fetching}><RefreshCcw size={13} /> {fetching ? "Atualizando" : "Atualizar"}</button>
    </header>
  );
}

function PanelState({ text }: { text: string }) { return <div className="pt-state" role="status">{text}</div>; }
function PanelError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return <div className="pt-state is-error" role="alert"><AlertTriangle size={19} /><strong>{text}</strong><button type="button" onClick={onRetry}>Tentar novamente</button></div>;
}

function AdminFormHead({ title, onClose }: { title: string; onClose: () => void }) {
  return <header><strong>{title}</strong><button type="button" onClick={onClose} aria-label={`Fechar ${title}`}><X size={14} /></button></header>;
}

function Metric({ icon: Icon, label, value, warning = false }: { icon: typeof Link2; label: string; value: number; warning?: boolean }) {
  return <article className={warning ? "is-warning" : ""}><Icon size={17} /><span>{label}<strong>{value}</strong></span></article>;
}

function OnboardingRunCard({ run }: { run: OnboardingRun }) {
  const complete = run.steps.filter((step) => step.status === "COMPLETED").length;
  const percent = run.steps.length ? Math.round((complete / run.steps.length) * 100) : 0;
  return (
    <li>
      <div className="pt-run-icon">{run.status === "COMPLETED" ? <CheckCircle2 size={18} /> : <CircleDot size={18} />}</div>
      <div><strong>{run.branchId ? `Filial ${run.branchId}` : "Escopo do tenant"}</strong><span>{runStatus(run.status)} · {complete}/{run.steps.length} etapas</span></div>
      <div className="pt-mini-progress" role="progressbar" aria-label="Progresso do onboarding" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${percent}%` }} /></div>
      <time>{formatDate(run.updatedAt)}</time>
    </li>
  );
}

function ConnectionHealth({ connection, detailed }: { connection: IntegrationDataHealth; detailed: boolean }) {
  const stale = !connection.lastSuccessfulSyncAt || Date.now() - new Date(connection.lastSuccessfulSyncAt).getTime() > 86_400_000;
  return (
    <div className={`pt-connection is-${connection.status.toLowerCase()}`}>
      <span className="pt-connection-dot" />
      <div><strong>{connection.displayName}</strong><small>{connection.provider} · {connection.status}</small></div>
      <dl>
        <div><dt>Registros</dt><dd>{connection.records}</dd></div>
        <div><dt>Pendências</dt><dd>{connection.openIssues}</dd></div>
        {detailed && <div><dt>Último sync</dt><dd>{connection.lastSuccessfulSyncAt ? formatDateTime(connection.lastSuccessfulSyncAt) : "nunca"}</dd></div>}
        {detailed && <div><dt>Leitura</dt><dd>{stale ? "desatualizada" : "recente"}</dd></div>}
      </dl>
    </div>
  );
}

function usageFor(entitlement: CommercialEntitlement, metrics: Array<{ metric: string; consumed: number; activeReserved: number }>, field: "consumed" | "activeReserved") {
  const metric = metrics.find((item) => item.metric === entitlement.capability)
    ?? metrics.find((item) => item.metric === entitlement.capability.replace(/\.monthly$/, ""));
  return metric?.[field] ?? 0;
}
function subscriptionStatus(value: string) { return ({ TRIAL: "Trial", ACTIVE: "Ativo", PAST_DUE: "Em carência", SUSPENDED: "Suspenso", CANCELLED: "Cancelado" } as Record<string, string>)[value] ?? value; }
function allowedStatuses(value: string): Array<"TRIAL" | "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELLED"> {
  return ({
    TRIAL: ["TRIAL", "ACTIVE", "SUSPENDED", "CANCELLED"],
    ACTIVE: ["ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"],
    PAST_DUE: ["PAST_DUE", "ACTIVE", "SUSPENDED", "CANCELLED"],
    SUSPENDED: ["SUSPENDED", "ACTIVE", "CANCELLED"],
    CANCELLED: ["CANCELLED"],
  } as Record<string, Array<"TRIAL" | "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELLED">>)[value] ?? ["CANCELLED"];
}
function todayInput() { return new Date().toISOString().slice(0, 10); }
function daysFromNowInput(days: number) { const value = new Date(); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10); }
function inputDateIso(value: string) { return new Date(`${value}T00:00:00.000Z`).toISOString(); }
function operationKey(scope: string) { return `platform-ui:${scope}:${globalThis.crypto.randomUUID()}`; }
function formatMoney(cents: number, currency: string) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(cents / 100); }
function runStatus(value: OnboardingRun["status"]) { return ({ NOT_STARTED: "Não iniciada", IN_PROGRESS: "Em andamento", BLOCKED: "Bloqueada", READY: "Pronta", COMPLETED: "Concluída", CANCELLED: "Cancelada" } as const)[value]; }
function formatDate(value: string) { return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(new Date(value)); }
function formatDateTime(value: string) { return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value)); }
