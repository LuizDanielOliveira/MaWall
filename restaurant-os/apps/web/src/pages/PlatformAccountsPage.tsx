import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  Building2,
  Cpu,
  KeyRound,
  LogIn,
  Mail,
  Radio,
  ShieldCheck,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/auth-context";
import { api, ApiError } from "../lib/api";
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

// Tom do "fio" da rede neural pelo status HTTP.
function statusTone(status: number): string {
  if (status >= 500) return "#ff4d6d"; // erro do servidor — vermelho neon
  if (status >= 400) return "#ffc14d"; // erro do cliente — âmbar
  if (status >= 300) return "#8a7dff"; // redirecionar — violeta
  return "#22e3c3"; // ok — ciano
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

  // --- estado mutável da animação (refs p/ não re-renderizar a cada batida) ---
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowRef = useRef<Map<string, number>>(new Map());
  const countRef = useRef<Map<string, number>>(new Map());
  const particlesRef = useRef<
    Array<{ tenantId: string; t: number; speed: number; color: string }>
  >([]);
  const recentRef = useRef<number[]>([]); // timestamps p/ taxa de pulso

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

  // --- drill-down + poderes de admin por cliente ---
  const [openTenantId, setOpenTenantId] = useState<string | null>(null);
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [pwValue, setPwValue] = useState("");
  const [emailFor, setEmailFor] = useState<string | null>(null);
  const [emailValue, setEmailValue] = useState("");
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ["platform-tenant", openTenantId],
    queryFn: () => api.platformTenantDetail(token ?? "", openTenantId ?? ""),
    enabled: Boolean(token && isSuper && openTenantId),
  });

  const resetPw = useMutation({
    mutationFn: (vars: { userId: string; newPassword: string }) =>
      api.platformResetPassword(token ?? "", vars.userId, vars.newPassword),
    onSuccess: () => {
      setActionMsg("Senha redefinida — o usuário precisa entrar de novo.");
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
      // a sessão agora é do alvo — recarrega na raiz "como" o cliente
      window.location.href = "/";
    },
    onError: (err) =>
      setActionMsg(err instanceof ApiError ? err.message : "Falha ao impersonar."),
  });

  // --- socket dedicado: recebe `platform.activity` (sala platform, super-admin) ---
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
      const a = envelope?.data;
      if (!a?.tenantId) return;
      glowRef.current.set(a.tenantId, 1);
      countRef.current.set(
        a.tenantId,
        (countRef.current.get(a.tenantId) ?? 0) + 1,
      );
      particlesRef.current.push({
        tenantId: a.tenantId,
        t: 0,
        speed: 0.012 + Math.random() * 0.01,
        color: statusTone(a.status),
      });
      if (particlesRef.current.length > 220) {
        particlesRef.current.splice(0, particlesRef.current.length - 220);
      }
      recentRef.current.push(Date.now());
      setFeed((prev) => [a, ...prev].slice(0, 26));
    });
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [isSuper]);

  // --- loop de animação da rede neural ---
  useEffect(() => {
    if (!isSuper) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let running = true;

    const draw = () => {
      if (!running) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      // Sincroniza o backing store ao tamanho CSS a cada frame — robusto a
      // qualquer mudança de layout/responsividade (sem depender de observer).
      const needW = Math.max(1, Math.floor(w * dpr));
      const needH = Math.max(1, Math.floor(h * dpr));
      if (canvas.width !== needW || canvas.height !== needH) {
        canvas.width = needW;
        canvas.height = needH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cx = w / 2;
      const cy = h / 2;
      const radius = Math.min(w, h) * 0.36;
      const list = tenants;
      const n = Math.max(list.length, 1);

      ctx.clearRect(0, 0, w, h);

      // grade de fundo
      ctx.strokeStyle = "rgba(80, 220, 255, 0.04)";
      ctx.lineWidth = 1;
      const step = 28;
      for (let x = (cx % step); x < w; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = (cy % step); y < h; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const pos = (i: number) => {
        const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
        return { x: cx + Math.cos(ang) * radius, y: cy + Math.sin(ang) * radius };
      };

      // fios núcleo -> nós
      list.forEach((tenant, i) => {
        const p = pos(i);
        const glow = glowRef.current.get(tenant.id) ?? 0;
        ctx.strokeStyle = `rgba(120, 230, 255, ${0.06 + glow * 0.25})`;
        ctx.lineWidth = 1 + glow * 1.6;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      });

      // partículas viajando núcleo -> nó
      const next: typeof particlesRef.current = [];
      for (const part of particlesRef.current) {
        part.t += part.speed;
        const i = list.findIndex((t) => t.id === part.tenantId);
        if (i < 0 || part.t >= 1) continue;
        const p = pos(i);
        const x = cx + (p.x - cx) * part.t;
        const y = cy + (p.y - cy) * part.t;
        ctx.fillStyle = part.color;
        ctx.shadowColor = part.color;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(x, y, 2.4, 0, Math.PI * 2);
        ctx.fill();
        next.push(part);
      }
      ctx.shadowBlur = 0;
      particlesRef.current = next;

      // nós (clientes)
      list.forEach((tenant, i) => {
        const p = pos(i);
        let glow = glowRef.current.get(tenant.id) ?? 0;
        // anel de pulso
        if (glow > 0.02) {
          ctx.strokeStyle = `rgba(34, 227, 195, ${glow * 0.5})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 12 + (1 - glow) * 26, 0, Math.PI * 2);
          ctx.stroke();
        }
        const r = 7 + glow * 5;
        ctx.fillStyle = glow > 0.05 ? "#22e3c3" : "rgba(120, 200, 230, 0.55)";
        ctx.shadowColor = "#22e3c3";
        ctx.shadowBlur = 6 + glow * 22;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        // rótulo
        ctx.fillStyle = "rgba(190, 230, 245, 0.78)";
        ctx.font = "600 10px 'Plus Jakarta Sans', sans-serif";
        ctx.textAlign = "center";
        const label = tenant.name.length > 14 ? tenant.name.slice(0, 13) + "…" : tenant.name;
        ctx.fillText(label, p.x, p.y + r + 13);
        glowRef.current.set(tenant.id, glow * 0.94);
      });

      // núcleo (a plataforma)
      const corePulse = 0.5 + 0.5 * Math.sin(Date.now() / 500);
      ctx.fillStyle = "#7c5cff";
      ctx.shadowColor = "#7c5cff";
      ctx.shadowBlur = 18 + corePulse * 14;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#0a0e1a";
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();

      raf = requestAnimationFrame(draw);
    };
    // Primeiro frame síncrono (evita canvas em branco antes do 1º rAF e
    // garante o estado renderizado mesmo se a aba estiver oculta). draw()
    // agenda o próximo frame via rAF.
    draw();

    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, [isSuper, tenants]);

  // taxa de pulso (req/s aprox., janela de 5s) — atualiza 2x/s
  useEffect(() => {
    if (!isSuper) return;
    const id = window.setInterval(() => {
      const cutoff = Date.now() - 5000;
      recentRef.current = recentRef.current.filter((t) => t >= cutoff);
      setPulseRate(Math.round((recentRef.current.length / 5) * 10) / 10);
    }, 500);
    return () => clearInterval(id);
  }, [isSuper]);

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

  const ov = overviewQuery.data;

  return (
    <div className="pa-shell pa-cyber">
      <header className="pa-header">
        <a className="pa-back" href="/" title="Voltar ao sistema">
          <ArrowLeft size={18} />
        </a>
        <div>
          <span className="pa-kicker">
            <ShieldCheck size={13} /> Centro de comando · Plataforma
          </span>
          <strong>Rede neural operacional</strong>
        </div>
        <span className={live ? "pa-live is-on" : "pa-live"}>
          <Radio size={14} /> {live ? "Conectado ao stream" : "Offline"}
        </span>
      </header>

      {/* --- métricas globais --- */}
      <div className="pa-stats">
        <div className="pa-stat">
          <span>Clientes</span>
          <strong>{ov?.tenants ?? "—"}</strong>
        </div>
        <div className="pa-stat">
          <span>Usuários</span>
          <strong>{ov?.users ?? "—"}</strong>
        </div>
        <div className="pa-stat">
          <span>Filiais</span>
          <strong>{ov?.branches ?? "—"}</strong>
        </div>
        <div className="pa-stat">
          <span>Sessões abertas</span>
          <strong>{ov?.openSessions ?? "—"}</strong>
        </div>
        <div className="pa-stat">
          <span>Caixas abertos</span>
          <strong>{ov?.openRegisters ?? "—"}</strong>
        </div>
        <div className="pa-stat is-accent">
          <span>
            <Zap size={11} /> Pulso
          </span>
          <strong>{pulseRate}/s</strong>
        </div>
      </div>

      <div className="pa-neural-grid">
        {/* --- canvas da rede neural --- */}
        <section className="pa-neural">
          <div className="pa-neural-head">
            <span className="pa-kicker">
              <Cpu size={13} /> Sinapses ao vivo
            </span>
            <small>cada pulso = uma requisição de um cliente, em tempo real</small>
          </div>
          <canvas ref={canvasRef} className="pa-canvas" />
        </section>

        {/* --- feed ao vivo --- */}
        <aside className="pa-feed">
          <div className="pa-neural-head">
            <span className="pa-kicker">
              <Activity size={13} /> Stream de eventos
            </span>
          </div>
          <ul className="pa-feed-list">
            {feed.length === 0 ? (
              <li className="pa-feed-empty">
                Aguardando atividade dos clientes…
              </li>
            ) : (
              feed.map((e, i) => {
                const tenant = tenants.find((t) => t.id === e.tenantId);
                return (
                  <li key={`${e.ts}-${i}`} className="pa-feed-row">
                    <span
                      className="pa-feed-dot"
                      style={{ background: statusTone(e.status) }}
                    />
                    <code className="pa-feed-method">{e.method}</code>
                    <span className="pa-feed-path">{e.path}</span>
                    <span className="pa-feed-meta">
                      {tenant?.name ?? e.tenantId.slice(0, 6)} · {e.status} ·{" "}
                      {e.durationMs}ms
                    </span>
                  </li>
                );
              })
            )}
          </ul>
        </aside>
      </div>

      <div className="pa-grid">
        {/* --- criar conta --- */}
        <section className="pa-card">
          <h2>Provisionar novo cliente</h2>
          <p className="pa-hint">
            Cada conta é isolada: dados, mesas, produtos e usuários próprios. O
            dono já entra com acesso total à conta dele.
          </p>

          <form
            className="pa-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (valid) provision.mutate();
            }}
          >
            <Field label="Nome da conta / restaurante">
              <Input
                value={form.name}
                placeholder="Ex.: Bar do Zé"
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Nome da filial inicial">
              <Input
                value={form.branchName}
                placeholder="Matriz"
                onChange={(e) =>
                  setForm({ ...form, branchName: e.target.value })
                }
              />
            </Field>
            <Field label="Nome do dono">
              <Input
                value={form.ownerName}
                placeholder="Ex.: José Silva"
                onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
              />
            </Field>
            <Field label="E-mail do dono (login)">
              <Input
                type="email"
                value={form.ownerEmail}
                placeholder="dono@empresa.com"
                onChange={(e) =>
                  setForm({ ...form, ownerEmail: e.target.value })
                }
              />
            </Field>
            <Field label="Senha inicial do dono">
              <Input
                type="password"
                value={form.ownerPassword}
                placeholder="mín. 8 caracteres"
                onChange={(e) =>
                  setForm({ ...form, ownerPassword: e.target.value })
                }
              />
            </Field>

            {error && <div className="pa-error">{error}</div>}
            {created && <div className="pa-success">Conta criada: {created}</div>}

            <Button type="submit" disabled={!valid || provision.isPending}>
              {provision.isPending ? "Provisionando…" : "Provisionar cliente"}
            </Button>
          </form>
        </section>

        {/* --- lista de clientes (nós da rede) --- */}
        <section className="pa-card">
          <h2>Clientes ({tenants.length})</h2>
          {tenantsQuery.isLoading ? (
            <p className="pa-hint">Carregando…</p>
          ) : tenants.length === 0 ? (
            <EmptyState
              title="Nenhuma conta ainda"
              description="Provisione o primeiro cliente ao lado."
            />
          ) : (
            <ul className="pa-list">
              {tenants.map((tenant) => (
                <li key={tenant.id}>
                  <button
                    type="button"
                    className="pa-row"
                    onClick={() => {
                      setOpenTenantId(tenant.id);
                      setActionMsg(null);
                    }}
                  >
                    <span className="pa-row-icon">
                      <Building2 size={18} />
                    </span>
                    <div className="pa-row-main">
                      <strong>{tenant.name}</strong>
                      <span>{tenant.slug}</span>
                    </div>
                    <div className="pa-row-meta">
                      <span>{tenant._count.users} usuário(s)</span>
                      <span>{tenant._count.branches} filial(is)</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* --- drill-down + poderes de admin por cliente --- */}
      {openTenantId && (
        <div
          className="pa-drawer-backdrop"
          onClick={() => setOpenTenantId(null)}
        >
          <div className="pa-drawer" onClick={(e) => e.stopPropagation()}>
            <header className="pa-drawer-head">
              <div>
                <span className="pa-kicker">
                  <Building2 size={13} /> Cliente
                </span>
                <strong>{detailQuery.data?.name ?? "Carregando…"}</strong>
              </div>
              <button
                className="pa-back"
                onClick={() => setOpenTenantId(null)}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </header>

            {detailQuery.isLoading ? (
              <p className="pa-hint">Carregando detalhes…</p>
            ) : detailQuery.data ? (
              <>
                <div className="pa-drawer-stats">
                  <div className="pa-stat">
                    <span>Usuários</span>
                    <strong>{detailQuery.data.stats.users}</strong>
                  </div>
                  <div className="pa-stat">
                    <span>Filiais</span>
                    <strong>{detailQuery.data.stats.branches}</strong>
                  </div>
                  <div className="pa-stat">
                    <span>Sessões abertas</span>
                    <strong>{detailQuery.data.stats.openSessions}</strong>
                  </div>
                  <div className="pa-stat">
                    <span>Caixas abertos</span>
                    <strong>{detailQuery.data.stats.openRegisters}</strong>
                  </div>
                </div>

                {actionMsg && <div className="pa-success">{actionMsg}</div>}

                <h3 className="pa-drawer-sub">Usuários · poderes de admin</h3>
                <ul className="pa-user-list">
                  {detailQuery.data.users.map((u) => (
                    <li key={u.id} className="pa-user">
                      <div className="pa-user-top">
                        <div className="pa-user-id">
                          <strong>{u.name}</strong>
                          <span>
                            {u.email} · {u.roles.join(", ") || "sem cargo"} ·{" "}
                            {u.status}
                          </span>
                        </div>
                        <div className="pa-user-actions">
                          <button
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Entrar como ${u.name} (${u.email})? Sua sessão de super-admin será substituída.`,
                                )
                              ) {
                                impersonate.mutate(u.id);
                              }
                            }}
                            disabled={impersonate.isPending}
                          >
                            <LogIn size={13} /> Entrar como
                          </button>
                          <button
                            onClick={() => {
                              setPwFor(pwFor === u.id ? null : u.id);
                              setPwValue("");
                              setEmailFor(null);
                              setActionMsg(null);
                            }}
                          >
                            <KeyRound size={13} /> Senha
                          </button>
                          <button
                            onClick={() => {
                              setEmailFor(emailFor === u.id ? null : u.id);
                              setEmailValue(u.email);
                              setPwFor(null);
                              setActionMsg(null);
                            }}
                          >
                            <Mail size={13} /> E-mail
                          </button>
                        </div>
                      </div>

                      {pwFor === u.id && (
                        <form
                          className="pa-inline-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (pwValue.length >= 8)
                              resetPw.mutate({
                                userId: u.id,
                                newPassword: pwValue,
                              });
                          }}
                        >
                          <input
                            type="text"
                            placeholder="nova senha (mín. 8)"
                            value={pwValue}
                            onChange={(e) => setPwValue(e.target.value)}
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

                      {emailFor === u.id && (
                        <form
                          className="pa-inline-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            updateEmail.mutate({
                              userId: u.id,
                              email: emailValue,
                            });
                          }}
                        >
                          <input
                            type="email"
                            value={emailValue}
                            onChange={(e) => setEmailValue(e.target.value)}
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
              <p className="pa-error">Não foi possível carregar o cliente.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
