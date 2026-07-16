import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Ban,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  CircleDot,
  Clock3,
  Flag,
  ListChecks,
  RefreshCcw,
  Rocket,
  SkipForward,
} from "lucide-react";
import { useState } from "react";
import {
  ApiError,
  api,
  type OnboardingRun,
  type OnboardingStepStatus,
} from "../../lib/api";
import "../../customers.css";
import "../commercial/commercial.css";
import "./onboarding.css";

type Props = { token: string | null; canManage: boolean };

export function OnboardingChecklist({ token, canManage }: Props) {
  const queryClient = useQueryClient();
  const [targetAt, setTargetAt] = useState("");
  const [blockingStep, setBlockingStep] = useState<string | null>(null);
  const [blockedReason, setBlockedReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["onboarding", "current"],
    queryFn: () => api.onboardingCurrent(token as string),
    enabled: Boolean(token && canManage),
    staleTime: 30_000,
  });

  const start = useMutation({
    mutationFn: () => api.startOnboarding(token as string, targetAt ? new Date(`${targetAt}T12:00:00`).toISOString() : undefined),
    onSuccess: applyRun,
    onError: showError,
  });
  const step = useMutation({
    mutationFn: (input: { key: string; status: OnboardingStepStatus; blockedReason?: string }) =>
      api.updateOnboardingStep(token as string, query.data?.id ?? "", input.key, {
        status: input.status,
        blockedReason: input.blockedReason,
        evidence: {
          source: "operator_ui",
          recordedAt: new Date().toISOString(),
        },
      }),
    onSuccess: (run) => {
      applyRun(run);
      setBlockingStep(null);
      setBlockedReason("");
    },
    onError: showError,
  });
  const complete = useMutation({
    mutationFn: () => api.completeOnboarding(token as string, query.data?.id ?? ""),
    onSuccess: applyRun,
    onError: showError,
  });

  function applyRun(run: OnboardingRun) {
    queryClient.setQueryData(["onboarding", "current"], run);
    setActionError(null);
  }

  function showError(error: unknown) {
    setActionError(error instanceof ApiError ? error.message : "A ação não pôde ser concluída.");
  }

  if (!canManage) {
    return <div className="commerce-state"><strong>Acesso restrito</strong><span>A implantação exige settings.manage.</span></div>;
  }
  if (query.isLoading) {
    return <div className="commerce-state" role="status">Carregando checklist de implantação…</div>;
  }
  if (query.isError) {
    return (
      <div className="commerce-state is-error" role="alert">
        <AlertTriangle size={20} />
        <strong>Não foi possível carregar a implantação.</strong>
        <button className="cust-ghost" onClick={() => query.refetch()}>Tentar novamente</button>
      </div>
    );
  }

  const run = query.data;
  if (!run) {
    return (
      <section className="onboarding-page" aria-labelledby="onboarding-empty-title">
        <header className="onboarding-intro">
          <span className="cc-kicker"><Rocket size={13} /> Implantação guiada</span>
          <h2 id="onboarding-empty-title">Da configuração ao go-live</h2>
          <p>Um checklist persistido para preparar operação, equipe, dados e baseline antes do piloto.</p>
        </header>
        <section className="onboarding-start" aria-labelledby="onboarding-start-title">
          <ListChecks size={34} aria-hidden="true" />
          <div>
            <h2 id="onboarding-start-title">Nenhuma implantação iniciada</h2>
            <p>Ao iniciar, o backend cria sete etapas auditáveis. Nada será marcado como concluído automaticamente.</p>
          </div>
          <label>
            Data-alvo opcional
            <input type="date" value={targetAt} onChange={(event) => setTargetAt(event.target.value)} />
          </label>
          <button className="cust-primary" onClick={() => start.mutate()} disabled={start.isPending}>
            <Rocket size={15} /> {start.isPending ? "Iniciando…" : "Iniciar implantação"}
          </button>
          {actionError && <div className="cust-form-error" role="alert">{actionError}</div>}
        </section>
      </section>
    );
  }

  const completed = run.steps.filter((item) => item.status === "COMPLETED").length;
  const required = run.steps.filter((item) => item.required);
  const requiredCompleted = required.filter((item) => item.status === "COMPLETED").length;
  const percent = run.steps.length > 0 ? Math.round((completed / run.steps.length) * 100) : 0;
  const closed = run.status === "COMPLETED" || run.status === "CANCELLED";

  return (
    <section className="onboarding-page" aria-labelledby="onboarding-title">
      <header className="onboarding-head">
        <div>
          <span className="cc-kicker"><ListChecks size={13} /> Implantação</span>
          <h2 id="onboarding-title">Checklist de go-live</h2>
          <p>Etapas persistidas e evidências registradas pelo operador.</p>
        </div>
        <button className="cust-ghost" onClick={() => query.refetch()} disabled={query.isFetching}>
          <RefreshCcw size={14} /> {query.isFetching ? "Atualizando" : "Atualizar"}
        </button>
      </header>

      <section className="onboarding-progress" aria-label="Progresso da implantação">
        <div
          className="onboarding-progress-ring"
          role="progressbar"
          aria-label="Progresso do checklist de go-live"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <svg viewBox="0 0 44 44" aria-hidden="true">
            <circle className="onboarding-progress-track" cx="22" cy="22" r="18" />
            <circle
              className="onboarding-progress-value"
              cx="22"
              cy="22"
              r="18"
              pathLength="100"
              style={{ strokeDashoffset: 100 - percent }}
            />
          </svg>
          <strong>{percent}%</strong>
        </div>
        <div>
          <span className={`onboarding-status is-${run.status.toLowerCase()}`}>{runStatus(run.status)}</span>
          <h2>{completed} de {run.steps.length} etapas concluídas</h2>
          <p>{requiredCompleted} de {required.length} obrigatórias prontas.</p>
        </div>
        <div className="onboarding-dates">
          <span><Clock3 size={14} /> iniciada {formatDate(run.startedAt ?? run.createdAt)}</span>
          <span><CalendarDays size={14} /> alvo {run.targetAt ? formatDate(run.targetAt) : "não definido"}</span>
        </div>
      </section>

      {query.isFetching && <div className="commerce-stale" role="status">Atualizando dados sem ocultar a última leitura…</div>}
      {actionError && <div className="cust-form-error" role="alert">{actionError}</div>}

      <ol className="onboarding-steps">
        {run.steps.map((item, index) => {
          const Icon = stepIcon(item.status);
          const busy = step.isPending && step.variables?.key === item.key;
          return (
            <li key={item.id} className={`onboarding-step is-${item.status.toLowerCase()}`}>
              <span className="onboarding-step-index">{index + 1}</span>
              <Icon size={20} aria-hidden="true" />
              <div className="onboarding-step-main">
                <header>
                  <strong>{item.label}</strong>
                  <span>{item.required ? "Obrigatória" : "Opcional"}</span>
                </header>
                <p>{stepDescription(item.key)}</p>
                {item.blockedReason && <div className="onboarding-blocked"><Ban size={14} /> {item.blockedReason}</div>}
                {item.completedAt && <small>Concluída em {formatDateTime(item.completedAt)}</small>}

                {blockingStep === item.key && !closed && (
                  <form
                    className="onboarding-block-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (blockedReason.trim()) step.mutate({ key: item.key, status: "BLOCKED", blockedReason: blockedReason.trim() });
                    }}
                  >
                    <label htmlFor={`blocked-${item.id}`}>Motivo do bloqueio</label>
                    <input id={`blocked-${item.id}`} value={blockedReason} onChange={(event) => setBlockedReason(event.target.value)} maxLength={240} autoFocus />
                    <button type="submit" className="cust-danger" disabled={!blockedReason.trim() || busy}>Registrar bloqueio</button>
                    <button type="button" className="cust-ghost" onClick={() => setBlockingStep(null)}>Cancelar</button>
                  </form>
                )}
              </div>
              {!closed && blockingStep !== item.key && (
                <div className="onboarding-step-actions">
                  {item.status === "PENDING" && (
                    <button className="cust-ghost" onClick={() => step.mutate({ key: item.key, status: "IN_PROGRESS" })} disabled={busy}>
                      <CircleDot size={14} /> Iniciar
                    </button>
                  )}
                  {item.status !== "COMPLETED" && (
                    <button className="cust-primary" onClick={() => step.mutate({ key: item.key, status: "COMPLETED" })} disabled={busy}>
                      <Check size={14} /> Concluir
                    </button>
                  )}
                  {item.status !== "COMPLETED" && (
                    <button className="cust-ghost" onClick={() => { setBlockingStep(item.key); setBlockedReason(item.blockedReason ?? ""); }} disabled={busy}>
                      <Ban size={14} /> Bloquear
                    </button>
                  )}
                  {!item.required && item.status !== "COMPLETED" && (
                    <button className="cust-ghost" onClick={() => step.mutate({ key: item.key, status: "SKIPPED" })} disabled={busy}>
                      <SkipForward size={14} /> Ignorar
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {run.status === "READY" && (
        <section className="onboarding-ready">
          <Flag size={24} aria-hidden="true" />
          <div><strong>Pronto para encerrar</strong><p>Todas as etapas obrigatórias têm evidência de conclusão.</p></div>
          <button className="cust-primary" onClick={() => complete.mutate()} disabled={complete.isPending}>
            <CheckCircle2 size={15} /> {complete.isPending ? "Encerrando…" : "Concluir implantação"}
          </button>
        </section>
      )}
    </section>
  );
}

function stepIcon(status: OnboardingStepStatus) {
  if (status === "COMPLETED") return CheckCircle2;
  if (status === "BLOCKED") return AlertTriangle;
  if (status === "IN_PROGRESS") return CircleDot;
  if (status === "SKIPPED") return SkipForward;
  return Circle;
}

function runStatus(value: OnboardingRun["status"]) {
  return ({ NOT_STARTED: "Não iniciada", IN_PROGRESS: "Em andamento", BLOCKED: "Bloqueada", READY: "Pronta", COMPLETED: "Concluída", CANCELLED: "Cancelada" } as const)[value];
}

function stepDescription(key: string) {
  return ({
    business_profile: "Identidade, responsáveis e contexto operacional do restaurante.",
    branch_operations: "Horários, mesas, fluxo de caixa e parâmetros da filial.",
    catalog: "Cardápio, fichas e saldos mínimos prontos para operar.",
    team_access: "Equipe cadastrada com menor privilégio necessário.",
    pos_integration: "PDV em leitura sombra, sem substituir o sistema fiscal atual.",
    impact_baseline: "Janela inicial dos KPIs registrada antes das recomendações.",
    go_live_review: "Revisão final de riscos, suporte e critério de rollback.",
  } as Record<string, string>)[key] ?? "Etapa operacional registrada pelo backend.";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(new Date(value));
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
