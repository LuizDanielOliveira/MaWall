import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Cpu,
  Gauge,
  KeyRound,
  LogIn,
  Mail,
  Maximize2,
  Network,
  Radio,
  ShieldCheck,
  UsersRound,
  X,
  Zap,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/auth-context";
import { api, ApiError } from "../lib/api";
import { config } from "../lib/config";
import { Button, EmptyState, Input } from "../ui/components";
import type {
  PlatformUniverseNode,
  PlatformUniverseParticle,
  PlatformUniverseView,
} from "./PlatformUniverseScene";
import "./platform-accounts.css";

const PlatformUniverseScene = lazy(() =>
  import("./PlatformUniverseScene").then((module) => ({
    default: module.PlatformUniverseScene,
  })),
);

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

function statusTone(status: number): string {
  if (status >= 500) return "#e86a61";
  if (status >= 400) return "#d59a2f";
  if (status >= 300) return "#8a7dff";
  return "#5f75e5";
}

function statusClass(status: number): string {
  if (status >= 500) return "is-danger";
  if (status >= 400) return "is-warning";
  if (status >= 300) return "is-info";
  return "is-ok";
}

function methodClass(method: string): string {
  return `pa-method pa-method-${method.toLowerCase()}`;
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

function compactNumber(value?: number): string {
  return new Intl.NumberFormat("pt-BR").format(value ?? 0);
}

function initials(value: string): string {
  const pieces = value.trim().split(/\s+/).filter(Boolean);
  return (
    pieces
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "?"
  );
}

function shortPath(path: string): string {
  if (path.length <= 58) return path;
  return `${path.slice(0, 28)}...${path.slice(-24)}`;
}

function universePoint(index: number, total: number, immersive = false) {
  const angle = (index / Math.max(total, 1)) * Math.PI * 2 - Math.PI / 2;
  const radiusX = immersive ? 34 : 37;
  const radiusY = immersive ? 34 : 30;
  const x = 50 + Math.cos(angle) * radiusX;
  const y = 52 + Math.sin(angle) * radiusY * 0.76;
  const depth = 0.78 + (Math.sin(angle) + 1) * 0.22;

  return { x, y, depth };
}

function PlatformUniverseFallback({
  tenants,
  particles,
  immersive = false,
}: {
  tenants: PlatformUniverseNode[];
  particles: PlatformUniverseParticle[];
  immersive?: boolean;
}) {
  const center = { x: 50, y: 52 };
  const visibleTenants = tenants.slice(0, immersive ? 10 : 7);
  const points = visibleTenants.map((tenant, index) => ({
    tenant,
    ...universePoint(index, visibleTenants.length, immersive),
  }));
  const maxRequests = Math.max(1, ...visibleTenants.map((tenant) => tenant.requestCount));
  const activeParticles = particles
    .slice(-22)
    .map((particle) => {
      const point = points.find((entry) => entry.tenant.id === particle.tenantId);
      if (!point) return null;
      const progress = clamp(particle.t, 0, 1);
      const x = center.x + (point.x - center.x) * progress;
      const y = center.y + (point.y - center.y) * progress;
      return { ...particle, x, y };
    })
    .filter(Boolean) as Array<PlatformUniverseParticle & { x: number; y: number }>;

  return (
    <div
      className={`pa-universe-fallback${immersive ? " is-immersive" : ""}`}
      aria-hidden="true"
    >
      <svg className="pa-universe-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <filter id={immersive ? "pa-neon-immersive" : "pa-neon-card"} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="1.65" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g className="pa-universe-grid-lines">
          {Array.from({ length: 10 }).map((_, index) => (
            <line
              key={`h-${index}`}
              x1="0"
              x2="100"
              y1={16 + index * 7.2}
              y2={16 + index * 7.2}
            />
          ))}
          {Array.from({ length: 12 }).map((_, index) => (
            <line
              key={`v-${index}`}
              x1={6 + index * 8}
              x2={6 + index * 8}
              y1="0"
              y2="100"
            />
          ))}
        </g>
        <ellipse className="pa-universe-orbit is-wide" cx="50" cy="54" rx="42" ry="15" />
        <ellipse className="pa-universe-orbit" cx="50" cy="54" rx="24" ry="8" />
        {points.map(({ tenant, x, y }) => {
          const tone = statusTone(tenant.status ?? 200);
          return (
            <path
              className="pa-universe-link"
              d={`M ${center.x} ${center.y} C ${center.x + (x - center.x) * 0.3} ${center.y - 10}, ${center.x + (x - center.x) * 0.7} ${y + 8}, ${x} ${y}`}
              key={tenant.id}
              stroke={tone}
            />
          );
        })}
        {activeParticles.map((particle, index) => (
          <circle
            className="pa-universe-packet"
            cx={particle.x}
            cy={particle.y}
            fill={particle.color}
            key={`${particle.tenantId}-${index}`}
            r={immersive ? 0.54 : 0.42}
          />
        ))}
        <g className="pa-universe-core-svg" filter={`url(#${immersive ? "pa-neon-immersive" : "pa-neon-card"})`}>
          <circle cx="50" cy="52" r={immersive ? "4.3" : "3.6"} />
          <circle cx="50" cy="52" r={immersive ? "9.4" : "7.4"} />
          <circle cx="50" cy="52" r={immersive ? "15" : "12"} />
        </g>
      </svg>

      <div className="pa-universe-core-html">
        <span>API</span>
      </div>

      {points.map(({ tenant, x, y, depth }) => {
        const tone = statusTone(tenant.status ?? 200);
        const intensity = Math.max(0.18, tenant.requestCount / maxRequests);
        const style = {
          "--node-x": `${x}%`,
          "--node-y": `${y}%`,
          "--node-tone": tone,
          "--node-scale": (0.78 + intensity * 0.34) * depth,
          "--node-glow": 0.28 + tenant.glow * 0.72,
        } as CSSProperties;

        return (
          <div className="pa-universe-node" key={tenant.id} style={style}>
            <span className="pa-universe-node-beam" />
            <span className="pa-universe-node-orb">
              {initials(tenant.name)}
            </span>
            <strong>{tenant.name}</strong>
            <small>
              {tenant.userCount} usuarios - {tenant.branchCount} filiais -{" "}
              {tenant.requestCount} reqs
            </small>
          </div>
        );
      })}
    </div>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
  const [universeOpen, setUniverseOpen] = useState(false);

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

  const tenantById = useMemo(() => {
    return new Map(tenants.map((tenant) => [tenant.id, tenant]));
  }, [tenants]);

  const universeViewRef = useRef<PlatformUniverseView>({
    yaw: -0.18,
    pitch: 0,
    zoom: 1,
  });
  const universeDragRef = useRef({
    active: false,
    x: 0,
    y: 0,
    yaw: -0.18,
    pitch: 0,
  });
  const glowRef = useRef<Map<string, number>>(new Map());
  const countRef = useRef<Map<string, number>>(new Map());
  const particlesRef = useRef<PlatformUniverseParticle[]>([]);
  const recentRef = useRef<number[]>([]);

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
        err instanceof ApiError
          ? err.message
          : "Nao foi possivel criar a conta.",
      ),
  });

  const resetPw = useMutation({
    mutationFn: (vars: { userId: string; newPassword: string }) =>
      api.platformResetPassword(token ?? "", vars.userId, vars.newPassword),
    onSuccess: () => {
      setActionMsg("Senha redefinida. O usuario precisa entrar novamente.");
      setPwFor(null);
      setPwValue("");
    },
    onError: (err) =>
      setActionMsg(
        err instanceof ApiError ? err.message : "Falha ao redefinir senha.",
      ),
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
      setActionMsg(
        err instanceof ApiError ? err.message : "Falha ao trocar e-mail.",
      ),
  });

  const impersonate = useMutation({
    mutationFn: (userId: string) => api.impersonate(token ?? "", userId),
    onSuccess: () => {
      window.location.href = "/";
    },
    onError: (err) =>
      setActionMsg(
        err instanceof ApiError ? err.message : "Falha ao entrar como usuario.",
      ),
  });

  useEffect(() => {
    if (!isSuper) return;
    const socket: Socket = io(config.realtimeUrl, {
      withCredentials: true,
      transports: ["websocket"],
      upgrade: false,
      reconnection: true,
      reconnectionDelay: 400,
      reconnectionDelayMax: 3_000,
      timeout: 10_000,
    });

    socket.on("connect", () => setLive(true));
    socket.on("realtime.connected", () => setLive(true));
    socket.on("connect_error", () => setLive(false));
    socket.on("disconnect", () => setLive(false));
    socket.on("platform.activity", (envelope: { data?: ActivityEvent }) => {
      const event = envelope?.data;
      if (!event?.tenantId) return;

      glowRef.current.set(event.tenantId, 1);
      countRef.current.set(
        event.tenantId,
        (countRef.current.get(event.tenantId) ?? 0) + 1,
      );
      particlesRef.current.push({
        tenantId: event.tenantId,
        t: 0,
        speed: 0.011 + Math.random() * 0.012,
        color: statusTone(event.status),
        createdAt: performance.now(),
        duration: 960 + Math.random() * 620,
      });
      if (particlesRef.current.length > 180) {
        particlesRef.current.splice(0, particlesRef.current.length - 180);
      }
      recentRef.current.push(Date.now());
      setFeed((current) => [event, ...current].slice(0, 42));
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [isSuper]);

  useEffect(() => {
    if (!isSuper) return;
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - 5_000;
      recentRef.current = recentRef.current.filter((stamp) => stamp >= cutoff);
      setPulseRate(Math.round((recentRef.current.length / 5) * 10) / 10);
    }, 500);
    return () => window.clearInterval(timer);
  }, [isSuper]);

  useEffect(() => {
    if (!universeOpen) return;

    const moveView = (event: KeyboardEvent) => {
      const view = universeViewRef.current;
      const key = event.key.toLowerCase();
      let handled = true;

      if (key === "escape") {
        setUniverseOpen(false);
        return;
      }

      if (key === "w") {
        view.zoom = clamp(view.zoom + 0.08, 0.72, 1.85);
      } else if (key === "s") {
        view.zoom = clamp(view.zoom - 0.08, 0.72, 1.85);
      } else if (key === "a") {
        view.yaw -= 0.08;
      } else if (key === "d") {
        view.yaw += 0.08;
      } else if (key === " " || key === "spacebar") {
        view.pitch = clamp(view.pitch - 0.1, -1.4, 1.4);
      } else if (key === "c") {
        view.pitch = clamp(view.pitch + 0.1, -1.4, 1.4);
      } else {
        handled = false;
      }

      if (handled) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", moveView);
    return () => window.removeEventListener("keydown", moveView);
  }, [universeOpen]);

  const overview = overviewQuery.data;
  const avgLatency = useMemo(() => {
    if (feed.length === 0) return 0;
    const sum = feed.reduce((total, event) => total + event.durationMs, 0);
    return Math.round(sum / feed.length);
  }, [feed]);
  const errorCount = useMemo(
    () => feed.filter((event) => event.status >= 400).length,
    [feed],
  );

  const clientActivity = useMemo(() => {
    const latestByTenant = new Map<string, ActivityEvent>();
    const recentByTenant = new Map<string, number>();
    const errorsByTenant = new Map<string, number>();

    for (const event of feed) {
      if (!latestByTenant.has(event.tenantId)) {
        latestByTenant.set(event.tenantId, event);
      }
      recentByTenant.set(
        event.tenantId,
        (recentByTenant.get(event.tenantId) ?? 0) + 1,
      );
      if (event.status >= 400) {
        errorsByTenant.set(
          event.tenantId,
          (errorsByTenant.get(event.tenantId) ?? 0) + 1,
        );
      }
    }

    const rows = tenants.map((tenant) => {
      const total = countRef.current.get(tenant.id) ?? 0;
      const recent = recentByTenant.get(tenant.id) ?? 0;
      return {
        tenant,
        total,
        recent,
        score: Math.max(total, recent),
        latest: latestByTenant.get(tenant.id),
        errors: errorsByTenant.get(tenant.id) ?? 0,
      };
    });

    rows.sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return left.tenant.name.localeCompare(right.tenant.name);
    });

    const maxScore = Math.max(1, ...rows.map((row) => row.score));
    return rows.map((row) => ({
      ...row,
      percent: Math.max(6, Math.round((row.score / maxScore) * 100)),
    }));
  }, [feed, pulseRate, tenants]);

  const universeTenants = useMemo<PlatformUniverseNode[]>(() => {
    const latestByTenant = new Map<string, ActivityEvent>();

    for (const event of feed) {
      if (!latestByTenant.has(event.tenantId)) {
        latestByTenant.set(event.tenantId, event);
      }
    }

    return tenants.map((tenant) => {
      const latest = latestByTenant.get(tenant.id);
      const latestTime = latest ? new Date(latest.ts).getTime() : 0;
      const ageMs =
        latestTime > 0 && !Number.isNaN(latestTime)
          ? Date.now() - latestTime
          : Number.POSITIVE_INFINITY;
      const glow = ageMs < 6_000 ? 1 - ageMs / 6_000 : 0;

      return {
        id: tenant.id,
        name: tenant.name,
        requestCount: countRef.current.get(tenant.id) ?? 0,
        userCount: tenant._count.users,
        branchCount: tenant._count.branches,
        glow: clamp(glow, 0, 1),
        status: latest?.status,
      };
    });
  }, [feed, pulseRate, tenants]);

  if (!isSuper) {
    return (
      <div className="pa-denied">
        <ShieldCheck size={34} />
        <strong>Acesso restrito</strong>
        <p>Apenas super administradores podem controlar contas da plataforma.</p>
        <a href="/">Voltar para a operacao</a>
      </div>
    );
  }

  const metrics = [
    {
      label: "Clientes",
      value: compactNumber(overview?.tenants ?? tenants.length),
      sub: "contas isoladas",
      icon: <Building2 size={16} />,
    },
    {
      label: "Usuarios",
      value: compactNumber(overview?.users),
      sub: "em todas as contas",
      icon: <UsersRound size={16} />,
    },
    {
      label: "Filiais",
      value: compactNumber(overview?.branches),
      sub: "unidades provisionadas",
      icon: <Network size={16} />,
    },
    {
      label: "Sessoes abertas",
      value: compactNumber(overview?.openSessions),
      sub: "operando agora",
      icon: <Activity size={16} />,
    },
    {
      label: "Caixas abertos",
      value: compactNumber(overview?.openRegisters),
      sub: "com movimento",
      icon: <Cpu size={16} />,
    },
    {
      label: "Throughput",
      value: `${pulseRate.toFixed(1)}`,
      sub: "req/s nos ultimos 5s",
      icon: <Zap size={16} />,
      accent: true,
    },
  ];

  const selectedTenant =
    detailQuery.data ?? tenants.find((tenant) => tenant.id === openTenantId);

  return (
    <div className="pa-shell">
      <header className="pa-commandbar">
        <div className="pa-command-left">
          <a className="pa-back" href="/" aria-label="Voltar">
            <ArrowLeft size={17} />
          </a>
          <span className="pa-command-icon">
            <ShieldCheck size={18} />
          </span>
          <div className="pa-command-title">
            <span>Centro de comando - Plataforma</span>
            <strong>Operacao da plataforma</strong>
          </div>
        </div>
        <div className="pa-command-right">
          <span className="pa-env-pill">
            <i />
            Producao
          </span>
          <span className={live ? "pa-live is-on" : "pa-live"}>
            <Radio size={14} />
            {live ? "Tempo real ativo" : "Sem tempo real"}
          </span>
          <span className="pa-admin-avatar">SA</span>
        </div>
      </header>

      <main className="pa-main">
        <section className="pa-metric-grid" aria-label="Indicadores da plataforma">
          {metrics.map((metric) => (
            <article
              className={metric.accent ? "pa-metric is-accent" : "pa-metric"}
              key={metric.label}
            >
              <div className="pa-metric-head">
                <span>{metric.label}</span>
                <span className="pa-metric-icon">{metric.icon}</span>
              </div>
              <strong>{metric.value}</strong>
              <small>{metric.sub}</small>
            </article>
          ))}
        </section>

        <section className="pa-console-grid">
          <article className="pa-card pa-monitor-card">
            <div className="pa-card-head">
              <div>
                <span className="pa-kicker">
                  <span className="pa-pulse-dot" />
                  Atividade ao vivo
                </span>
                <h2>Rede operacional</h2>
                <p>
                  Requisicoes reais da API conectando o nucleo da plataforma aos
                  clientes.
                </p>
              </div>
              <div className="pa-monitor-actions">
                <div className="pa-live-score">
                  <strong>{pulseRate.toFixed(1)}</strong>
                  <span>req/s</span>
                  <small>{avgLatency}ms medio</small>
                </div>
                <button
                  className="pa-universe-trigger"
                  onClick={() => setUniverseOpen(true)}
                  type="button"
                >
                  <Maximize2 size={15} />
                  Universo
                </button>
              </div>
            </div>

            <div className="pa-network-wrap">
              <Suspense
                fallback={
                  <div className="pa-network-canvas pa-universe-loading">
                    Carregando universo operacional...
                  </div>
                }
              >
                <PlatformUniverseScene
                  className="pa-network-canvas"
                  tenants={universeTenants}
                  particles={particlesRef.current}
                  pulseRate={pulseRate}
                />
              </Suspense>
              <PlatformUniverseFallback
                tenants={universeTenants}
                particles={particlesRef.current}
              />
              <div className="pa-network-label">nucleo - plataforma</div>
              <div className="pa-network-legend">
                <span>
                  <i className="is-ok" />
                  2xx
                </span>
                <span>
                  <i className="is-warning" />
                  4xx
                </span>
                <span>
                  <i className="is-danger" />
                  5xx
                </span>
              </div>
            </div>

            <div className="pa-log-head">
              <span>Log de requisicoes</span>
              <small>
                {feed.length} eventos recentes - {errorCount} com alerta
              </small>
            </div>
            <div className="pa-request-log">
              {feed.length === 0 ? (
                <div className="pa-log-empty">
                  Aguardando eventos reais da plataforma.
                </div>
              ) : (
                feed.map((event, index) => {
                  const tenant = tenantById.get(event.tenantId);
                  return (
                    <div
                      className="pa-log-row"
                      key={`${event.ts}-${event.tenantId}-${event.path}-${index}`}
                    >
                      <span>{formatClock(event.ts)}</span>
                      <span className={methodClass(event.method)}>
                        {event.method}
                      </span>
                      <strong>{shortPath(event.path)}</strong>
                      <small>{tenant?.name ?? event.email ?? "Conta"}</small>
                      <em className={statusClass(event.status)}>
                        {event.status}
                      </em>
                      <span className="pa-latency">{event.durationMs}ms</span>
                    </div>
                  );
                })
              )}
            </div>
          </article>

          <article className="pa-card pa-clients-card">
            <div className="pa-card-head compact">
              <div>
                <h2>Clientes</h2>
                <p>Ordenado por atividade real recebida agora.</p>
              </div>
              <span>{compactNumber(tenants.length)} contas</span>
            </div>

            <div className="pa-client-list">
              {clientActivity.length === 0 ? (
                <EmptyState
                  title="Nenhum cliente criado"
                  description="Provisione uma conta para comecar a operar."
                />
              ) : (
                clientActivity.map((row) => (
                  <button
                    className="pa-client-row"
                    key={row.tenant.id}
                    onClick={() => {
                      setActionMsg(null);
                      setOpenTenantId(row.tenant.id);
                    }}
                    type="button"
                  >
                    <span className="pa-client-avatar">
                      {initials(row.tenant.name)}
                    </span>
                    <span className="pa-client-main">
                      <strong>{row.tenant.name}</strong>
                      <small>
                        {row.tenant.slug} - {row.tenant._count.users} usuarios -{" "}
                        {row.tenant._count.branches} filiais
                      </small>
                      <i>
                        <span style={{ width: `${row.percent}%` }} />
                      </i>
                    </span>
                    <span className="pa-client-count">
                      <strong>{compactNumber(row.score)}</strong>
                      <small>{row.errors ? `${row.errors} alerta(s)` : "ok"}</small>
                    </span>
                  </button>
                ))
              )}
            </div>
          </article>
        </section>

        <section className="pa-card pa-provision-card">
          <div className="pa-provision-main">
            <div className="pa-section-title">
              <span className="pa-command-icon is-light">
                <Building2 size={17} />
              </span>
              <div>
                <h2>Provisionar novo cliente</h2>
                <p>Cria tenant, filial inicial e usuario dono em uma operacao auditada.</p>
              </div>
            </div>

            <form
              className="pa-provision-form"
              onSubmit={(event) => {
                event.preventDefault();
                setCreated(null);
                setError(null);
                provision.mutate();
              }}
            >
              <div className="pa-form-grid">
                <Input
                  label="Nome da conta / restaurante"
                  placeholder="Ex.: Bar do Ze"
                  required
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                />
                <Input
                  label="Filial inicial"
                  placeholder="Matriz"
                  value={form.branchName}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      branchName: event.target.value,
                    }))
                  }
                />
                <Input
                  label="Nome do dono"
                  placeholder="Nome completo"
                  required
                  value={form.ownerName}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      ownerName: event.target.value,
                    }))
                  }
                />
                <Input
                  label="E-mail de acesso"
                  placeholder="dono@conta.com"
                  required
                  type="email"
                  value={form.ownerEmail}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      ownerEmail: event.target.value,
                    }))
                  }
                />
                <Input
                  label="Senha inicial"
                  placeholder="Minimo 8 caracteres"
                  required
                  type="password"
                  value={form.ownerPassword}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      ownerPassword: event.target.value,
                    }))
                  }
                />
              </div>

              {error && <div className="pa-error">{error}</div>}
              {created && <div className="pa-success">Conta criada: {created}</div>}

              <div className="pa-form-actions">
                <Button
                  disabled={
                    provision.isPending ||
                    !form.name.trim() ||
                    !form.ownerName.trim() ||
                    !form.ownerEmail.trim() ||
                    form.ownerPassword.length < 8
                  }
                  iconLeft={<Building2 size={16} />}
                  type="submit"
                  variant="primary"
                >
                  {provision.isPending ? "Criando..." : "Provisionar cliente"}
                </Button>
                <span>O dono recebe acesso total ao tenant criado.</span>
              </div>
            </form>
          </div>

          <aside className="pa-isolation-card">
            <span>Isolamento</span>
            <ul>
              <li>
                <CheckCircle2 size={15} />
                Dados, mesas, produtos e usuarios proprios.
              </li>
              <li>
                <CheckCircle2 size={15} />
                Queries escopadas por tenant e filial.
              </li>
              <li>
                <CheckCircle2 size={15} />
                Acoes de plataforma ficam auditaveis.
              </li>
            </ul>
          </aside>
        </section>

        <section className="pa-card pa-management-card">
          <div className="pa-card-head compact">
            <div>
              <h2>Controle de contas</h2>
              <p>Abra um cliente para gerenciar usuarios, acessos e filiais.</p>
            </div>
            <button
              className="pa-soft-action"
              disabled={tenantsQuery.isFetching}
              onClick={() => {
                void tenantsQuery.refetch();
                void overviewQuery.refetch();
              }}
              type="button"
            >
              <Gauge size={15} />
              Atualizar
            </button>
          </div>

          <div className="pa-tenant-table">
            {tenants.length === 0 ? (
              <EmptyState
                title="Nenhuma conta encontrada"
                description="Crie o primeiro cliente usando o formulario acima."
              />
            ) : (
              tenants.map((tenant) => (
                <button
                  className="pa-tenant-row"
                  key={tenant.id}
                  onClick={() => {
                    setActionMsg(null);
                    setOpenTenantId(tenant.id);
                  }}
                  type="button"
                >
                  <span className="pa-client-avatar">{initials(tenant.name)}</span>
                  <span>
                    <strong>{tenant.name}</strong>
                    <small>
                      {tenant.slug} - criado em {formatDate(tenant.createdAt)}
                    </small>
                  </span>
                  <em>{tenant._count.users} usuarios</em>
                  <em>{tenant._count.branches} filiais</em>
                  <ArrowUpRight size={16} />
                </button>
              ))
            )}
          </div>
        </section>
      </main>

      {universeOpen && (
        <div
          className="pa-universe-overlay"
          onPointerDown={(event) => {
            universeDragRef.current = {
              active: true,
              x: event.clientX,
              y: event.clientY,
              yaw: universeViewRef.current.yaw,
              pitch: universeViewRef.current.pitch,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = universeDragRef.current;
            if (!drag.active) return;
            const view = universeViewRef.current;
            view.yaw = drag.yaw + (event.clientX - drag.x) * 0.004;
            view.pitch = clamp(
              drag.pitch + (event.clientY - drag.y) * 0.004,
              -1.4,
              1.4,
            );
          }}
          onPointerUp={(event) => {
            universeDragRef.current.active = false;
            event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onWheel={(event) => {
            event.preventDefault();
            const view = universeViewRef.current;
            view.zoom = clamp(view.zoom - event.deltaY * 0.001, 0.72, 1.85);
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Universo de atividade ao vivo"
        >
          <Suspense
            fallback={
              <div className="pa-universe-canvas pa-universe-loading">
                Carregando universo operacional...
              </div>
            }
          >
            <PlatformUniverseScene
              className="pa-universe-canvas"
              tenants={universeTenants}
              particles={particlesRef.current}
              pulseRate={pulseRate}
              immersive
              view={universeViewRef.current}
            />
          </Suspense>
          <PlatformUniverseFallback
            tenants={universeTenants}
            particles={particlesRef.current}
            immersive
          />
          <div className="pa-universe-head">
            <span className="pa-universe-icon">
              <Network size={18} />
            </span>
            <div>
              <span>Universo - atividade ao vivo</span>
              <strong>Caminhe pelos dados do seu sistema</strong>
            </div>
          </div>
          <div className="pa-universe-status">
            <div>
              <strong>{pulseRate.toFixed(0)}</strong>
              <span>req/s</span>
              <small>{tenants.length} clientes em orbita</small>
            </div>
            <button
              className="pa-universe-close"
              onClick={() => setUniverseOpen(false)}
              type="button"
            >
              <X size={16} />
              Sair
              <kbd>Esc</kbd>
            </button>
          </div>
          <div className="pa-universe-controls" aria-hidden="true">
            <span>WASD caminhar</span>
            <span>Espaco / C subir - descer</span>
            <span>Arraste olhar</span>
            <span>Scroll aproximar</span>
          </div>
        </div>
      )}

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
                <span>Cliente selecionado</span>
                <strong>{selectedTenant?.name ?? "Carregando..."}</strong>
                <small>{selectedTenant?.slug ?? ""}</small>
              </div>
              <button
                aria-label="Fechar"
                className="pa-icon-action"
                onClick={() => setOpenTenantId(null)}
                type="button"
              >
                <X size={18} />
              </button>
            </header>

            {detailQuery.isLoading ? (
              <div className="pa-drawer-loading">Carregando dados do cliente...</div>
            ) : detailQuery.data ? (
              <div className="pa-drawer-body">
                {actionMsg && <div className="pa-action-msg">{actionMsg}</div>}

                <div className="pa-detail-stats">
                  <span>
                    <small>Usuarios</small>
                    <strong>{detailQuery.data.stats.users}</strong>
                  </span>
                  <span>
                    <small>Filiais</small>
                    <strong>{detailQuery.data.stats.branches}</strong>
                  </span>
                  <span>
                    <small>Sessoes</small>
                    <strong>{detailQuery.data.stats.openSessions}</strong>
                  </span>
                  <span>
                    <small>Caixas</small>
                    <strong>{detailQuery.data.stats.openRegisters}</strong>
                  </span>
                </div>

                <section className="pa-detail-section">
                  <h3>Filiais</h3>
                  <div className="pa-branch-list">
                    {detailQuery.data.branches.map((branch) => (
                      <span key={branch.id}>
                        <Building2 size={14} />
                        {branch.name}
                      </span>
                    ))}
                  </div>
                </section>

                <section className="pa-detail-section">
                  <h3>Usuarios e acesso</h3>
                  <div className="pa-user-list">
                    {detailQuery.data.users.map((tenantUser) => (
                      <article className="pa-user-row" key={tenantUser.id}>
                        <div className="pa-user-main">
                          <span className="pa-client-avatar">
                            {initials(tenantUser.name)}
                          </span>
                          <div>
                            <strong>{tenantUser.name}</strong>
                            <small>{tenantUser.email}</small>
                            <em>
                              {tenantUser.roles.join(", ") || "sem cargo"} -{" "}
                              {tenantUser.status}
                            </em>
                          </div>
                        </div>

                        <div className="pa-user-actions">
                          <button
                            disabled={impersonate.isPending}
                            onClick={() => impersonate.mutate(tenantUser.id)}
                            type="button"
                          >
                            <LogIn size={14} />
                            Entrar
                          </button>
                          <button
                            onClick={() => {
                              setActionMsg(null);
                              setEmailFor(tenantUser.id);
                              setEmailValue(tenantUser.email);
                              setPwFor(null);
                            }}
                            type="button"
                          >
                            <Mail size={14} />
                            E-mail
                          </button>
                          <button
                            onClick={() => {
                              setActionMsg(null);
                              setPwFor(tenantUser.id);
                              setPwValue("");
                              setEmailFor(null);
                            }}
                            type="button"
                          >
                            <KeyRound size={14} />
                            Senha
                          </button>
                        </div>

                        {emailFor === tenantUser.id && (
                          <form
                            className="pa-inline-form"
                            onSubmit={(event) => {
                              event.preventDefault();
                              updateEmail.mutate({
                                userId: tenantUser.id,
                                email: emailValue.trim(),
                              });
                            }}
                          >
                            <input
                              autoFocus
                              className="pa-inline-input"
                              onChange={(event) =>
                                setEmailValue(event.target.value)
                              }
                              type="email"
                              value={emailValue}
                            />
                            <button
                              disabled={!emailValue.trim() || updateEmail.isPending}
                              type="submit"
                            >
                              Salvar e-mail
                            </button>
                          </form>
                        )}

                        {pwFor === tenantUser.id && (
                          <form
                            className="pa-inline-form"
                            onSubmit={(event) => {
                              event.preventDefault();
                              resetPw.mutate({
                                userId: tenantUser.id,
                                newPassword: pwValue,
                              });
                            }}
                          >
                            <input
                              autoFocus
                              className="pa-inline-input"
                              minLength={8}
                              onChange={(event) => setPwValue(event.target.value)}
                              placeholder="Nova senha"
                              type="password"
                              value={pwValue}
                            />
                            <button
                              disabled={pwValue.length < 8 || resetPw.isPending}
                              type="submit"
                            >
                              Redefinir
                            </button>
                          </form>
                        )}
                      </article>
                    ))}
                  </div>
                </section>
              </div>
            ) : (
              <div className="pa-drawer-loading">
                Nao foi possivel carregar este cliente.
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
