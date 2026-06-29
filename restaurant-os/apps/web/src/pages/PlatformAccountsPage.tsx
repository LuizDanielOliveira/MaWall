import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  Building2,
  ChevronRight,
  Cpu,
  Gauge,
  KeyRound,
  LockKeyhole,
  LogIn,
  Mail,
  Network,
  Radio,
  ServerCog,
  ShieldCheck,
  Sparkles,
  UsersRound,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/auth-context";
import { api, ApiError, type PlatformTenant } from "../lib/api";
import { config } from "../lib/config";
import { Button, EmptyState, Field, Input } from "../ui/components";
import "./platform-accounts.css";

const empty = {
  name: "",
  ownerName: "",
  ownerEmail: "",
  ownerPassword: "",
  branchName: "Matriz",
};

type ActivityEvent = {
  tenantId: string;
  userId?: string;
  email?: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  ts: string;
};

type PlatformNode = {
  tenant: PlatformTenant;
  x: number;
  y: number;
  depth: number;
  total: number;
  recent: number;
  glow: number;
  status?: number;
  latest?: ActivityEvent;
};

function statusTone(status?: number): string {
  if ((status ?? 200) >= 500) return "#ef6a63";
  if ((status ?? 200) >= 400) return "#d8a13d";
  if ((status ?? 200) >= 300) return "#8d84ff";
  return "#6d7df0";
}

function statusLabel(status?: number): string {
  if (!status) return "ok";
  if (status >= 500) return "5xx";
  if (status >= 400) return "4xx";
  if (status >= 300) return "3xx";
  return "2xx";
}

function statusClass(status?: number): string {
  if ((status ?? 200) >= 500) return "is-danger";
  if ((status ?? 200) >= 400) return "is-warning";
  if ((status ?? 200) >= 300) return "is-info";
  return "is-ok";
}

function compactNumber(value?: number): string {
  return new Intl.NumberFormat("pt-BR").format(value ?? 0);
}

function formatClock(value?: string): string {
  if (!value) return "--:--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--:--";
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function formatDate(value?: string): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function initials(value: string): string {
  const pieces = value.trim().split(/\s+/).filter(Boolean);
  return (
    pieces
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "NX"
  );
}

function shortPath(path: string): string {
  if (path.length <= 54) return path;
  return `${path.slice(0, 25)}...${path.slice(-22)}`;
}

function nodePosition(index: number, total: number) {
  if (total === 1) return { x: 50, y: 24, depth: 1 };
  const angle = (index / Math.max(total, 1)) * Math.PI * 2 - Math.PI / 2;
  const radiusX = total <= 4 ? 35 : 39;
  const radiusY = total <= 4 ? 25 : 31;
  return {
    x: 50 + Math.cos(angle) * radiusX,
    y: 53 + Math.sin(angle) * radiusY * 0.8,
    depth: 0.84 + (Math.sin(angle) + 1) * 0.16,
  };
}

function curvePath(node: PlatformNode) {
  const cx = 50;
  const cy = 53;
  const controlX = cx + (node.x - cx) * 0.34;
  const controlY = Math.min(cy, node.y) - 13;
  const control2X = cx + (node.x - cx) * 0.74;
  const control2Y = node.y + 10;
  return `M ${cx} ${cy} C ${controlX} ${controlY}, ${control2X} ${control2Y}, ${node.x} ${node.y}`;
}

function PlatformOrbit({
  nodes,
  feed,
  pulseRate,
  onOpen,
}: {
  nodes: PlatformNode[];
  feed: ActivityEvent[];
  pulseRate: number;
  onOpen: (id: string) => void;
}) {
  const packets = feed.slice(0, 18);

  return (
    <div className="pa-orbit">
      <svg className="pa-orbit-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
        <g className="pa-grid-lines">
          {Array.from({ length: 11 }).map((_, index) => (
            <line
              key={`h-${index}`}
              x1="0"
              x2="100"
              y1={12 + index * 7.6}
              y2={12 + index * 7.6}
            />
          ))}
          {Array.from({ length: 13 }).map((_, index) => (
            <line
              key={`v-${index}`}
              x1={4 + index * 8}
              x2={4 + index * 8}
              y1="0"
              y2="100"
            />
          ))}
        </g>
        <ellipse className="pa-orbit-ring is-wide" cx="50" cy="54" rx="43" ry="16" />
        <ellipse className="pa-orbit-ring" cx="50" cy="54" rx="26" ry="9" />
        <ellipse className="pa-orbit-ring is-vertical" cx="50" cy="53" rx="6" ry="32" />
        {nodes.map((node) => (
          <path
            className="pa-orbit-link"
            d={curvePath(node)}
            key={node.tenant.id}
            stroke={statusTone(node.status)}
          />
        ))}
        {packets.map((event, index) => {
          const node = nodes.find((entry) => entry.tenant.id === event.tenantId);
          if (!node) return null;
          const delay = `${-(index % 6) * 0.55}s`;
          return (
            <circle
              className="pa-orbit-packet"
              key={`${event.ts}-${event.tenantId}-${index}`}
              r="0.48"
              fill={statusTone(event.status)}
              style={{ offsetPath: `path("${curvePath(node)}")`, animationDelay: delay }}
            />
          );
        })}
      </svg>

      <div className="pa-core" aria-label="Núcleo da API">
        <span>API</span>
        <small>{pulseRate.toFixed(1)} req/s</small>
      </div>

      {nodes.map((node) => {
        const style = {
          left: `${node.x}%`,
          top: `${node.y}%`,
          "--node-tone": statusTone(node.status),
          "--node-glow": String(0.22 + node.glow * 0.78),
          "--node-scale": String(node.depth),
        } as CSSProperties;

        return (
          <button
            className={`pa-node ${statusClass(node.status)}`}
            key={node.tenant.id}
            onClick={() => onOpen(node.tenant.id)}
            style={style}
            type="button"
          >
            <span className="pa-node-orb">{initials(node.tenant.name)}</span>
            <span className="pa-node-copy">
              <strong>{node.tenant.name}</strong>
              <small>
                {node.tenant._count.users} usuários · {node.tenant._count.branches} filiais ·{" "}
                {node.total} reqs
              </small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function PlatformAccountsPage() {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [feed, setFeed] = useState<ActivityEvent[]>([]);
  const [pulseRate, setPulseRate] = useState(0);
  const [openTenantId, setOpenTenantId] = useState<string | null>(null);
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [pwValue, setPwValue] = useState("");
  const [emailFor, setEmailFor] = useState<string | null>(null);
  const [emailValue, setEmailValue] = useState("");
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const countRef = useRef<Map<string, number>>(new Map());
  const recentRef = useRef<number[]>([]);
  const isSuper = Boolean(user?.isSuperAdmin);

  const tenantsQuery = useQuery({
    queryKey: ["platform-tenants"],
    queryFn: () => api.platformTenants(token ?? ""),
    enabled: Boolean(token && isSuper),
  });

  const overviewQuery = useQuery({
    queryKey: ["platform-overview"],
    queryFn: () => api.platformOverview(token ?? ""),
    enabled: Boolean(token && isSuper),
    refetchInterval: 15_000,
  });

  const tenants = useMemo(() => tenantsQuery.data ?? [], [tenantsQuery.data]);
  const tenantById = useMemo(
    () => new Map(tenants.map((tenant) => [tenant.id, tenant])),
    [tenants],
  );

  const detailQuery = useQuery({
    queryKey: ["platform-tenant", openTenantId],
    queryFn: () => api.platformTenantDetail(token ?? "", openTenantId ?? ""),
    enabled: Boolean(token && isSuper && openTenantId),
  });

  const provision = useMutation({
    mutationFn: () =>
      api.provisionTenant(token ?? "", {
        name: form.name.trim(),
        ownerName: form.ownerName.trim(),
        ownerEmail: form.ownerEmail.trim(),
        ownerPassword: form.ownerPassword,
        branchName: form.branchName.trim() || undefined,
      }),
    onSuccess: (result) => {
      setError(null);
      setCreated(`${result.name} (${result.ownerEmail})`);
      setForm(empty);
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-overview"] });
    },
    onError: (err) =>
      setError(
        err instanceof ApiError ? err.message : "Não foi possível criar a conta.",
      ),
  });

  const resetPw = useMutation({
    mutationFn: (vars: { userId: string; newPassword: string }) =>
      api.platformResetPassword(token ?? "", vars.userId, vars.newPassword),
    onSuccess: () => {
      setActionMsg("Senha redefinida. O usuário precisa entrar novamente.");
      setPwFor(null);
      setPwValue("");
    },
    onError: (err) =>
      setActionMsg(err instanceof ApiError ? err.message : "Falha ao redefinir senha."),
  });

  const updateEmail = useMutation({
    mutationFn: (vars: { userId: string; email: string }) =>
      api.platformUpdateEmail(token ?? "", vars.userId, vars.email),
    onSuccess: () => {
      setActionMsg("E-mail atualizado.");
      setEmailFor(null);
      setEmailValue("");
      void detailQuery.refetch();
    },
    onError: (err) =>
      setActionMsg(err instanceof ApiError ? err.message : "Falha ao trocar e-mail."),
  });

  const impersonate = useMutation({
    mutationFn: (userId: string) => api.impersonate(token ?? "", userId),
    onSuccess: () => {
      window.location.href = "/";
    },
    onError: (err) =>
      setActionMsg(err instanceof ApiError ? err.message : "Falha ao impersonar."),
  });

  useEffect(() => {
    if (!isSuper) return;
    const socket: Socket = io(config.realtimeUrl, {
      withCredentials: true,
      transports: ["websocket"],
      upgrade: false,
      reconnection: true,
      reconnectionDelay: 400,
    });
    socket.on("connect", () => setLive(true));
    socket.on("realtime.connected", () => setLive(true));
    socket.on("disconnect", () => setLive(false));
    socket.on("platform.activity", (envelope: { data?: ActivityEvent }) => {
      const activity = envelope?.data;
      if (!activity?.tenantId) return;
      countRef.current.set(
        activity.tenantId,
        (countRef.current.get(activity.tenantId) ?? 0) + 1,
      );
      recentRef.current.push(Date.now());
      setFeed((prev) => [activity, ...prev].slice(0, 36));
    });
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [isSuper]);

  useEffect(() => {
    if (!isSuper) return;
    const id = window.setInterval(() => {
      const cutoff = Date.now() - 5000;
      recentRef.current = recentRef.current.filter((timestamp) => timestamp >= cutoff);
      setPulseRate(Math.round((recentRef.current.length / 5) * 10) / 10);
    }, 500);
    return () => clearInterval(id);
  }, [isSuper]);

  const nodes = useMemo<PlatformNode[]>(() => {
    const recentByTenant = new Map<string, number>();
    const latestByTenant = new Map<string, ActivityEvent>();

    for (const event of feed) {
      recentByTenant.set(event.tenantId, (recentByTenant.get(event.tenantId) ?? 0) + 1);
      if (!latestByTenant.has(event.tenantId)) {
        latestByTenant.set(event.tenantId, event);
      }
    }

    return tenants.map((tenant, index) => {
      const latest = latestByTenant.get(tenant.id);
      const latestMs = latest ? new Date(latest.ts).getTime() : 0;
      const age = latestMs > 0 && !Number.isNaN(latestMs) ? Date.now() - latestMs : Infinity;
      const position = nodePosition(index, tenants.length);
      return {
        tenant,
        ...position,
        total: countRef.current.get(tenant.id) ?? 0,
        recent: recentByTenant.get(tenant.id) ?? 0,
        glow: age < 7_000 ? 1 - age / 7_000 : 0,
        status: latest?.status,
        latest,
      };
    });
  }, [feed, pulseRate, tenants]);

  const clientActivity = useMemo(() => {
    const max = Math.max(1, ...nodes.map((node) => node.total + node.recent));
    return [...nodes]
      .sort((left, right) => {
        const scoreLeft = left.total + left.recent;
        const scoreRight = right.total + right.recent;
        if (scoreRight !== scoreLeft) return scoreRight - scoreLeft;
        return left.tenant.name.localeCompare(right.tenant.name);
      })
      .map((node) => ({
        ...node,
        percent: Math.max(8, Math.round(((node.total + node.recent) / max) * 100)),
      }));
  }, [nodes]);

  if (!isSuper) {
    return (
      <div className="pa-denied">
        <ShieldCheck size={28} />
        <strong>Área restrita</strong>
        <p>Somente o super-admin da plataforma acessa o centro de comando.</p>
        <a className="ds-btn ds-btn-primary" href="/">
          Voltar ao sistema
        </a>
      </div>
    );
  }

  const valid =
    form.name.trim().length >= 2 &&
    form.ownerName.trim().length >= 2 &&
    /.+@.+\..+/.test(form.ownerEmail) &&
    form.ownerPassword.length >= 8;
  const overview = overviewQuery.data;
  const errorCount = feed.filter((event) => event.status >= 400).length;
  const avgLatency =
    feed.length === 0
      ? 0
      : Math.round(feed.reduce((sum, event) => sum + event.durationMs, 0) / feed.length);

  const metrics = [
    {
      label: "Clientes",
      value: compactNumber(overview?.tenants ?? tenants.length),
      sub: "contas isoladas",
      icon: <Building2 size={17} />,
    },
    {
      label: "Usuários",
      value: compactNumber(overview?.users),
      sub: "em todas as contas",
      icon: <UsersRound size={17} />,
    },
    {
      label: "Filiais",
      value: compactNumber(overview?.branches),
      sub: "unidades provisionadas",
      icon: <Network size={17} />,
    },
    {
      label: "Sessões",
      value: compactNumber(overview?.openSessions),
      sub: "abertas agora",
      icon: <Activity size={17} />,
    },
    {
      label: "Caixas",
      value: compactNumber(overview?.openRegisters),
      sub: "com movimento",
      icon: <ServerCog size={17} />,
    },
    {
      label: "Pulso",
      value: pulseRate.toFixed(1),
      sub: "req/s nos últimos 5s",
      icon: <Zap size={17} />,
      highlight: true,
    },
  ];

  return (
    <div className="pa-shell pa-platform">
      <header className="pa-commandbar">
        <div className="pa-command-left">
          <a className="pa-back" href="/" title="Voltar ao sistema">
            <ArrowLeft size={18} />
          </a>
          <span className="pa-brand-mark">
            <ShieldCheck size={18} />
          </span>
          <div>
            <span className="pa-kicker">Centro de comando · Plataforma</span>
            <strong>Operação da plataforma</strong>
          </div>
        </div>
        <div className="pa-command-right">
          <span className="pa-env-pill">Produção</span>
          <span className={live ? "pa-live is-on" : "pa-live"}>
            <Radio size={14} /> {live ? "Tempo real ativo" : "Stream offline"}
          </span>
          <span className="pa-admin-avatar">{initials(user?.name ?? "Super Admin")}</span>
        </div>
      </header>

      <main className="pa-main">
        <section className="pa-hero">
          <div className="pa-hero-copy">
            <span className="pa-kicker">
              <Sparkles size={14} /> Universo operacional
            </span>
            <h1>Controle vivo dos clientes, acessos e tráfego da API.</h1>
            <p>
              Um painel único para provisionar contas, acompanhar atividade real e agir em
              usuários sem perder isolamento entre clientes.
            </p>
          </div>
          <div className="pa-hero-status">
            <span>
              <Gauge size={15} /> {avgLatency}ms médio
            </span>
            <span className={errorCount > 0 ? "is-warning" : "is-ok"}>
              {errorCount} alerta(s)
            </span>
          </div>
        </section>

        <section className="pa-metric-grid">
          {metrics.map((metric) => (
            <article
              className={`pa-metric${metric.highlight ? " is-highlight" : ""}`}
              key={metric.label}
            >
              <span className="pa-metric-icon">{metric.icon}</span>
              <span>{metric.label}</span>
              <strong>{metric.value}</strong>
              <small>{metric.sub}</small>
            </article>
          ))}
        </section>

        <section className="pa-console-grid">
          <article className="pa-card pa-orbit-card">
            <div className="pa-card-head">
              <div>
                <span className="pa-kicker">
                  <Cpu size={14} /> Núcleo - API
                </span>
                <h2>Mapa de tráfego</h2>
                <p>Requisições reais conectando o núcleo da plataforma aos clientes.</p>
              </div>
              <div className="pa-live-score">
                <strong>{pulseRate.toFixed(1)}</strong>
                <span>req/s</span>
                <small>{avgLatency}ms médio</small>
              </div>
            </div>

            <PlatformOrbit
              feed={feed}
              nodes={nodes}
              onOpen={(id) => {
                setOpenTenantId(id);
                setActionMsg(null);
              }}
              pulseRate={pulseRate}
            />
          </article>

          <aside className="pa-card pa-feed-card">
            <div className="pa-card-head compact">
              <div>
                <span className="pa-kicker">
                  <Activity size={14} /> Stream
                </span>
                <h2>Eventos agora</h2>
              </div>
              <span>{feed.length} eventos</span>
            </div>

            <div className="pa-request-list">
              {feed.length === 0 ? (
                <div className="pa-empty-mini">Aguardando atividade real dos clientes.</div>
              ) : (
                feed.slice(0, 14).map((event, index) => {
                  const tenant = tenantById.get(event.tenantId);
                  return (
                    <article
                      className={`pa-request-row ${statusClass(event.status)}`}
                      key={`${event.ts}-${event.path}-${index}`}
                    >
                      <span className="pa-request-dot" />
                      <div>
                        <strong>
                          {event.method} {shortPath(event.path)}
                        </strong>
                        <small>
                          {tenant?.name ?? event.email ?? "Cliente"} · {formatClock(event.ts)}
                        </small>
                      </div>
                      <em>{event.status}</em>
                      <span>{event.durationMs}ms</span>
                    </article>
                  );
                })
              )}
            </div>
          </aside>
        </section>

        <section className="pa-work-grid">
          <article className="pa-card pa-provision-card">
            <div className="pa-card-head">
              <div>
                <span className="pa-kicker">
                  <LockKeyhole size={14} /> Nova conta
                </span>
                <h2>Provisionar cliente</h2>
                <p>Cria tenant, filial inicial e dono com acesso total em um fluxo auditável.</p>
              </div>
            </div>

            <form
              className="pa-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (valid) provision.mutate();
              }}
            >
              <div className="pa-form-grid">
                <Field label="Nome da conta / restaurante">
                  <Input
                    value={form.name}
                    placeholder="Ex.: Bar do Zé"
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                  />
                </Field>
                <Field label="Filial inicial">
                  <Input
                    value={form.branchName}
                    placeholder="Matriz"
                    onChange={(event) =>
                      setForm({ ...form, branchName: event.target.value })
                    }
                  />
                </Field>
                <Field label="Nome do dono">
                  <Input
                    value={form.ownerName}
                    placeholder="Ex.: José Silva"
                    onChange={(event) =>
                      setForm({ ...form, ownerName: event.target.value })
                    }
                  />
                </Field>
                <Field label="E-mail do dono">
                  <Input
                    type="email"
                    value={form.ownerEmail}
                    placeholder="dono@empresa.com"
                    onChange={(event) =>
                      setForm({ ...form, ownerEmail: event.target.value })
                    }
                  />
                </Field>
              </div>
              <Field label="Senha inicial do dono">
                <Input
                  type="password"
                  value={form.ownerPassword}
                  placeholder="mín. 8 caracteres"
                  onChange={(event) =>
                    setForm({ ...form, ownerPassword: event.target.value })
                  }
                />
              </Field>

              {error && <div className="pa-error">{error}</div>}
              {created && <div className="pa-success">Conta criada: {created}</div>}

              <Button type="submit" disabled={!valid || provision.isPending}>
                {provision.isPending ? "Provisionando..." : "Provisionar cliente"}
              </Button>
            </form>
          </article>

          <article className="pa-card pa-clients-card">
            <div className="pa-card-head compact">
              <div>
                <span className="pa-kicker">
                  <Building2 size={14} /> Clientes
                </span>
                <h2>Contas da plataforma</h2>
              </div>
              <span>{tenants.length} contas</span>
            </div>

            <div className="pa-client-list">
              {tenantsQuery.isLoading ? (
                <div className="pa-empty-mini">Carregando clientes...</div>
              ) : clientActivity.length === 0 ? (
                <EmptyState
                  title="Nenhuma conta ainda"
                  description="Provisione o primeiro cliente no formulário ao lado."
                />
              ) : (
                clientActivity.map((node) => (
                  <button
                    className="pa-client-row"
                    key={node.tenant.id}
                    onClick={() => {
                      setOpenTenantId(node.tenant.id);
                      setActionMsg(null);
                    }}
                    type="button"
                  >
                    <span className="pa-client-avatar">{initials(node.tenant.name)}</span>
                    <span className="pa-client-main">
                      <strong>{node.tenant.name}</strong>
                      <small>
                        {node.tenant.slug} · {node.tenant._count.users} usuários ·{" "}
                        {node.tenant._count.branches} filiais
                      </small>
                      <i style={{ width: `${node.percent}%` }} />
                    </span>
                    <span className={`pa-status-pill ${statusClass(node.status)}`}>
                      {statusLabel(node.status)}
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))
              )}
            </div>
          </article>
        </section>
      </main>

      {openTenantId && (
        <div
          className="pa-drawer-backdrop"
          onClick={() => setOpenTenantId(null)}
          role="presentation"
        >
          <aside
            className="pa-drawer"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Detalhes do cliente"
          >
            <header className="pa-drawer-head">
              <div>
                <span className="pa-kicker">
                  <Building2 size={14} /> Cliente
                </span>
                <strong>{detailQuery.data?.name ?? "Carregando..."}</strong>
                {detailQuery.data && <small>{detailQuery.data.slug}</small>}
              </div>
              <button
                className="pa-icon-button"
                onClick={() => setOpenTenantId(null)}
                type="button"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </header>

            {detailQuery.isLoading ? (
              <div className="pa-empty-mini">Carregando detalhes...</div>
            ) : detailQuery.data ? (
              <>
                <div className="pa-drawer-stats">
                  <div className="pa-stat-box">
                    <span>Usuários</span>
                    <strong>{detailQuery.data.stats.users}</strong>
                  </div>
                  <div className="pa-stat-box">
                    <span>Filiais</span>
                    <strong>{detailQuery.data.stats.branches}</strong>
                  </div>
                  <div className="pa-stat-box">
                    <span>Sessões</span>
                    <strong>{detailQuery.data.stats.openSessions}</strong>
                  </div>
                  <div className="pa-stat-box">
                    <span>Caixas</span>
                    <strong>{detailQuery.data.stats.openRegisters}</strong>
                  </div>
                </div>

                {actionMsg && <div className="pa-success">{actionMsg}</div>}

                <div className="pa-section-title">
                  <span>Usuários e acesso</span>
                  <small>Criado em {formatDate(detailQuery.data.createdAt)}</small>
                </div>
                <ul className="pa-user-list">
                  {detailQuery.data.users.map((tenantUser) => (
                    <li key={tenantUser.id} className="pa-user">
                      <div className="pa-user-top">
                        <span className="pa-client-avatar">{initials(tenantUser.name)}</span>
                        <div className="pa-user-id">
                          <strong>{tenantUser.name}</strong>
                          <span>
                            {tenantUser.email} ·{" "}
                            {tenantUser.roles.join(", ") || "sem cargo"} ·{" "}
                            {tenantUser.status}
                          </span>
                        </div>
                        <div className="pa-user-actions">
                          <button
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Entrar como ${tenantUser.name} (${tenantUser.email})? Sua sessão de super-admin será substituída.`,
                                )
                              ) {
                                impersonate.mutate(tenantUser.id);
                              }
                            }}
                            disabled={impersonate.isPending}
                            type="button"
                          >
                            <LogIn size={13} /> Entrar
                          </button>
                          <button
                            onClick={() => {
                              setPwFor(pwFor === tenantUser.id ? null : tenantUser.id);
                              setPwValue("");
                              setEmailFor(null);
                              setActionMsg(null);
                            }}
                            type="button"
                          >
                            <KeyRound size={13} /> Senha
                          </button>
                          <button
                            onClick={() => {
                              setEmailFor(
                                emailFor === tenantUser.id ? null : tenantUser.id,
                              );
                              setEmailValue(tenantUser.email);
                              setPwFor(null);
                              setActionMsg(null);
                            }}
                            type="button"
                          >
                            <Mail size={13} /> E-mail
                          </button>
                        </div>
                      </div>

                      {pwFor === tenantUser.id && (
                        <form
                          className="pa-inline-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (pwValue.length >= 8) {
                              resetPw.mutate({
                                userId: tenantUser.id,
                                newPassword: pwValue,
                              });
                            }
                          }}
                        >
                          <input
                            type="text"
                            placeholder="nova senha (mín. 8)"
                            value={pwValue}
                            onChange={(event) => setPwValue(event.target.value)}
                            autoFocus
                          />
                          <button
                            type="submit"
                            disabled={pwValue.length < 8 || resetPw.isPending}
                          >
                            Redefinir
                          </button>
                        </form>
                      )}

                      {emailFor === tenantUser.id && (
                        <form
                          className="pa-inline-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            updateEmail.mutate({
                              userId: tenantUser.id,
                              email: emailValue,
                            });
                          }}
                        >
                          <input
                            type="email"
                            value={emailValue}
                            onChange={(event) => setEmailValue(event.target.value)}
                            autoFocus
                          />
                          <button type="submit" disabled={updateEmail.isPending}>
                            Salvar
                          </button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <div className="pa-error">Não foi possível carregar o cliente.</div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
