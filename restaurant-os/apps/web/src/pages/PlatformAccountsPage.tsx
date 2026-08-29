import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  Building2,
  CreditCard,
  GitBranch,
  KeyRound,
  LogIn,
  Mail,
  Orbit as OrbitIcon,
  Plus,
  ShieldCheck,
  Users,
  X,
  Zap,
} from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  formatDateTime as formatCanonicalDateTime,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/auth-context";
import { useEffectiveFeatureFlags } from "../app/feature-flags-context";
import { releaseCapabilityQueryPolicy } from "../lib/effective-feature-flags";
import { BackgroundJobsDeadLetterPanel } from "../components/platform/BackgroundJobsDeadLetterPanel";
import { StandaloneHelpEntry } from "../components/help/StandaloneHelpEntry";
import {
  PlatformTenantImpactPanel,
  PlatformTenantIntegrationPanel,
  PlatformTenantOnboardingPanel,
  PlatformTenantPlanPanel,
} from "../components/platform/PlatformTenantPanels";
import { api, ApiError } from "../lib/api";
import { config } from "../lib/config";
import { PLATFORM_KPI_UNKNOWN, platformKpiValue } from "../lib/platform-kpi";
import { isPlatformConsoleAllowed } from "../lib/section-access";
import {
  clearProvisionRunKey,
  resolveProvisionRunKey,
} from "../lib/provision-run-key";
import { isQualityAuditMode } from "../realtime/quality-audit-mode";
import { clearSessionQueryCache } from "../lib/session-query-isolation";
import { retryableLazyComponent } from "../lib/retryable-lazy";
import {
  PLATFORM_TENANT_TABS,
  parsePlatformTenantRoute,
  platformTenantTabPath,
  type PlatformTenantTab,
} from "../lib/platform-tenant-route";
import {
  Button,
  EmptyState,
  Field,
  Input,
  RealtimeStatus,
} from "../ui/components";
import { useDialogLifecycle } from "../ui/dialog-lifecycle";
import "./platform-accounts.css";
import "../features/platform/platform-v2.css";

const PlatformUniverse = retryableLazyComponent(
  () => import("./PlatformUniverse"),
);

const tenantTabKeys: Record<PlatformTenantTab, string> = {
  summary: "platformPage.accounts.tabs.summary",
  plan: "platformPage.accounts.tabs.plan",
  onboarding: "platformPage.accounts.tabs.onboarding",
  integrations: "platformPage.accounts.tabs.integrations",
  "data-health": "platformPage.accounts.tabs.dataHealth",
  impact: "platformPage.accounts.tabs.impact",
};

const empty = {
  name: "",
  ownerName: "",
  ownerEmail: "",
  branchName: "Matriz",
};

/**
 * `sessionStorage` pode estourar (modo privado, storage bloqueado por
 * politica). Ler a propriedade ja lanca em alguns navegadores, entao o acesso
 * fica atras do try — sem persistencia o provisionamento continua funcionando.
 */
function runStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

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

type Packet = {
  tenantId: string;
  t: number;
  speed: number;
  color: string;
};

// Cor do "fio" da sinapse pelo status HTTP — vocabulario do design system.
function statusTone(status: number): string {
  if (status >= 500) return "hsl(2 78% 62%)"; // 5xx — vermelho
  if (status >= 400) return "hsl(38 92% 60%)"; // 4xx — ambar
  if (status >= 300) return "hsl(202 70% 52%)"; // 3xx — info
  return "hsl(151 58% 48%)"; // 2xx — brand success
}

// Tom do pill do metodo HTTP no log — reusa os tons do ds-badge (tokens).
function methodToneClass(method: string): string {
  switch (method) {
    case "POST":
      return "ds-badge-success";
    case "PATCH":
    case "PUT":
      return "ds-badge-warning";
    case "DELETE":
      return "ds-badge-danger";
    default:
      return "ds-badge-info";
  }
}

// Cor do texto do status no log.
function statusTextColor(status: number): string {
  if (status >= 500) return "var(--ros-danger)";
  if (status >= 400) return "var(--ros-warning)";
  if (status >= 300) return "var(--ros-info)";
  return "var(--ros-success)";
}

function initials(name: string): string {
  const parts = name
    .replace(/[^\p{L}\s]/gu, "")
    .trim()
    .split(/\s+/);
  const a = (parts[0] || "?")[0] ?? "?";
  const b = parts[1] ? parts[1][0] : ((parts[0] || "?")[1] ?? "");
  return (a + b).toUpperCase();
}

function fmtTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(
    d.getMilliseconds(),
    3,
  )}`;
}

/**
 * O LINK COPIADO E O UNICO EXEMPLAR DO SEGREDO.
 *
 * O convite e o link de recuperacao sao de uso unico e so o hash fica no banco
 * (`AccountActionToken`). O botao antigo fazia `void navigator.clipboard
 * .writeText(url)`: em contexto inseguro `navigator.clipboard` nem existe e o
 * `void` engolia o TypeError; com permissao negada, engolia a rejeicao. Nos
 * dois casos nada mudava na tela, o operador concluia que copiara, fechava a
 * aba e o segredo sumia.
 *
 * Por isso a escrita fica DENTRO do try de uma funcao async: o `await` cobre o
 * lanco sincrono e a rejeicao. Optional chaining (`clipboard?.writeText`) NAO
 * resolve — trocaria o erro por `undefined` silencioso, a mesma mentira.
 *
 * Cada botao carrega o proprio estado: convite e recuperacao sao segredos
 * diferentes e "copiado" num nao pode aparecer no outro.
 */
function CopyLinkButton({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setState("idle"), 4_000);
  }

  return (
    <>
      <button type="button" onClick={() => void copy()}>
        {state === "copied" ? t("platformPage.accounts.copied") : label}
      </button>
      {state === "failed" && (
        <span className="pc-copy-failed" role="alert">
          {t("platformPage.accounts.copyFailed")}
        </span>
      )}
    </>
  );
}

export function PlatformAccountsPage() {
  const { t, i18n } = useTranslation();
  const { token, user } = useAuth();
  const effectiveFlags = useEffectiveFeatureFlags();
  const { releaseCapabilities } = effectiveFlags;
  /**
   * "Integracoes" e "Saude de dados" consomem UM endpoint, e ele mora atras da
   * parede de release INT-01. Enquanto o servidor DIZ que a capability esta
   * off, as duas abas nao aparecem na nav. Nao lemos o mapa cru: `hold` (mapa
   * chegando) e `mount` (servidor calado / erro do proprio mapa) mantem as abas
   * — esconder por falha de leitura seria inventar uma decisao de produto.
   */
  const integrationsPolicy = releaseCapabilityQueryPolicy(
    effectiveFlags,
    "INTEGRATION_WRITES_ENABLED",
  );
  const visibleTenantTabs = useMemo(
    () =>
      integrationsPolicy === "unavailable"
        ? PLATFORM_TENANT_TABS.filter(
            (tab) => tab !== "integrations" && tab !== "data-health",
          )
        : PLATFORM_TENANT_TABS,
    [integrationsPolicy],
  );
  const queryClient = useQueryClient();
  const [form, setForm] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  // A tentativa que ficou sem resposta continua enderecavel: guardamos a chave
  // do run para que o operador saiba que existe algo a reconsultar, e nao so
  // uma frase de erro. `null` = nenhuma tentativa pendente.
  const [pendingRunId, setPendingRunId] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    label: string;
    // Nulo quando o replay encontrou uma conta cujo dono ja definiu a senha:
    // nao ha convite novo a emitir, e fingir que ha seria inventar segredo.
    actionUrl: string | null;
    expiresAt: string | null;
    replayed: boolean;
  } | null>(null);
  const [provisionPending, setProvisionPending] = useState(false);
  const [live, setLive] = useState(false);
  const [feed, setFeed] = useState<ActivityEvent[]>([]);
  const [pulse, setPulse] = useState(0);
  const [peak, setPeak] = useState(0);
  const [avg, setAvg] = useState(0);
  const [universe, setUniverse] = useState(false);

  // Portao unico do console cross-tenant, extraido para `section-access.js`
  // (`isPlatformConsoleAllowed`) e testado la. Era `Boolean(user?.isSuperAdmin)`
  // — um coador que qualquer valor truthy atravessa, inclusive a string
  // `"false"`, num campo que chega opcional do servidor e passa por JSON.
  const isSuper = isPlatformConsoleAllowed(user);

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
  /**
   * `?? []` apaga a diferenca entre "vazio" e "nao sei". Este booleano guarda a
   * diferenca para os consumidores que precisam AFIRMAR alguma coisa sobre a
   * carteira de clientes — hoje o contador do cabecalho, que sem ele estampa
   * "0 contas" para uma leitura que nunca chegou.
   */
  const tenantsUnknown = tenantsQuery.isError || tenantsQuery.isLoading;

  // --- estado mutavel da animacao (refs p/ nao re-renderizar a cada batida) ---
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparkRef = useRef<HTMLCanvasElement | null>(null);
  const glowRef = useRef<Map<string, number>>(new Map());
  const countRef = useRef<Map<string, number>>(new Map()); // total acumulado
  const recentRef = useRef<Map<string, number>>(new Map()); // atividade recente (decai)
  const tickRef = useRef<Map<string, number>>(new Map()); // reqs no segundo atual
  const particlesRef = useRef<Packet[]>([]);
  const historyRef = useRef<number[]>([]); // req/s por segundo p/ o sparkline
  const secondRef = useRef(0); // contador do segundo atual
  const coreFlashRef = useRef(0);
  // buffer de eventos por tenant p/ o Universo 3D (nucleo → ilha correta)
  const pulseSeqRef = useRef(0);
  const pulseBufRef = useRef<
    Array<{ seq: number; tenantId: string; status: number }>
  >([]);

  // ranking de clientes por atividade recente (re-render so a cada tick)
  const [ranking, setRanking] = useState<
    Array<{
      id: string;
      name: string;
      slug: string;
      users: number;
      branches: number;
      count: number;
      barPct: number;
      live: boolean;
    }>
  >([]);

  async function provisionTenant() {
    setProvisionPending(true);
    setCreated(null);
    // A chave nasce ANTES do POST e sobrevive a retentativas do mesmo
    // formulario: e ela que transforma "tentar de novo" em replay do mesmo run
    // em vez de uma segunda conta (ou um 409 sem saida). Ver provision-run-key.
    const run = resolveProvisionRunKey(runStorage(), form);
    try {
      const result = await api.provisionTenant(token ?? "", {
        name: form.name.trim(),
        ownerName: form.ownerName.trim(),
        ownerEmail: form.ownerEmail.trim(),
        branchName: form.branchName.trim() || undefined,
        onboardingRunId: run.onboardingRunId,
      });
      setError(null);
      setPendingRunId(null);
      clearProvisionRunKey(runStorage());
      setCreated({
        label: `${result.name} (${result.ownerEmail})`,
        actionUrl: result.activation?.actionUrl ?? null,
        expiresAt: result.activation?.expiresAt ?? null,
        replayed: result.replayed,
      });
      setForm(empty);
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-overview"] });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : t("platformPage.accounts.errors.provision"),
      );
      // A falha pode ser um commit sem resposta: o servidor tem orcamento maior
      // que a paciencia do cliente. A lista precisa ser reconsultada AQUI —
      // senao a conta recem-criada nao aparece e a tela sustenta a mentira.
      setPendingRunId(run.onboardingRunId);
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-overview"] });
    } finally {
      setProvisionPending(false);
    }
  }

  /**
   * A saida do estado "nao sei se criou": pergunta ao servidor o que aquele run
   * fez. Ele responde 404 quando nada foi commitado (a tentativa realmente
   * falhou) e devolve a conta quando o commit aconteceu depois do cliente
   * desistir — que e exatamente o caso da conta orfa.
   */
  const [runLookupPending, setRunLookupPending] = useState(false);
  const [runVerdict, setRunVerdict] = useState<string | null>(null);

  async function inspectPendingRun() {
    if (!pendingRunId) return;
    setRunLookupPending(true);
    setRunVerdict(null);
    try {
      const run = await api.platformProvisionRun(token ?? "", pendingRunId);
      setRunVerdict(
        t("platformPage.accounts.provision.runFound", {
          name: run.tenantName,
          email: run.ownerEmail,
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
    } catch (err) {
      // 404 aqui e uma boa noticia e precisa ser dita como tal: nada foi
      // criado, entao repetir o formulario e seguro.
      setRunVerdict(
        err instanceof ApiError && err.status === 404
          ? t("platformPage.accounts.provision.runMissing")
          : err instanceof ApiError
            ? err.message
            : t("platformPage.accounts.errors.provision"),
      );
    } finally {
      setRunLookupPending(false);
    }
  }

  // --- drill-down + poderes de admin por cliente ---
  const initialTenantRoute = parsePlatformTenantRoute(window.location.pathname);
  const [openTenantId, setOpenTenantId] = useState<string | null>(
    initialTenantRoute?.tenantId ?? null,
  );
  const [tenantTab, setTenantTab] = useState<PlatformTenantTab>(
    initialTenantRoute?.tab ?? "summary",
  );
  const [emailFor, setEmailFor] = useState<string | null>(null);
  const [emailValue, setEmailValue] = useState("");
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionLink, setActionLink] = useState<string | null>(null);
  const tenantDrawerRef = useRef<HTMLDivElement | null>(null);

  const detailQuery = useQuery({
    queryKey: ["platform-tenant", openTenantId],
    queryFn: () => api.platformTenantDetail(token ?? "", openTenantId ?? ""),
    enabled: Boolean(token && isSuper && openTenantId),
  });

  useEffect(() => {
    const syncRoute = () => {
      const route = parsePlatformTenantRoute(window.location.pathname);
      setOpenTenantId(route?.tenantId ?? null);
      setTenantTab(route?.tab ?? "summary");
      setActionMsg(null);
      setActionLink(null);
    };
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, []);

  function openTenant(tenantId: string, tab: PlatformTenantTab = "summary") {
    setOpenTenantId(tenantId);
    setTenantTab(tab);
    setActionMsg(null);
    setActionLink(null);
    window.history.pushState({}, "", platformTenantTabPath(tenantId, tab));
  }

  function closeTenant() {
    setOpenTenantId(null);
    setTenantTab("summary");
    setActionMsg(null);
    setActionLink(null);
    window.history.pushState({}, "", "/platform");
  }

  useDialogLifecycle(tenantDrawerRef, closeTenant, Boolean(openTenantId));

  const [resetPending, setResetPending] = useState(false);

  async function issuePasswordResetLink(userId: string) {
    setResetPending(true);
    setActionLink(null);
    try {
      const result = await api.platformPasswordResetLink(token ?? "", userId);
      setActionMsg(t("platformPage.accounts.passwordReset"));
      setActionLink(result.actionUrl);
    } catch (err) {
      setActionMsg(
        err instanceof ApiError
          ? err.message
          : t("platformPage.accounts.errors.resetPassword"),
      );
    } finally {
      setResetPending(false);
    }
  }

  const updateEmail = useMutation({
    mutationFn: (vars: { userId: string; email: string }) =>
      api.platformUpdateEmail(token ?? "", vars.userId, vars.email),
    onSuccess: () => {
      setActionMsg(t("platformPage.accounts.emailUpdated"));
      setEmailFor(null);
      setEmailValue("");
      void detailQuery.refetch();
    },
    onError: (err) =>
      setActionMsg(
        err instanceof ApiError
          ? err.message
          : t("platformPage.accounts.errors.updateEmail"),
      ),
  });

  const impersonate = useMutation({
    mutationFn: (grant: {
      userId: string;
      reason: string;
      ticketId: string;
      consentGranted: true;
      consentReference: string;
    }) => api.impersonate(token ?? "", grant),
    onSuccess: () => {
      // a sessao agora e do alvo — recarrega na raiz "como" o cliente
      void clearSessionQueryCache(queryClient);
      window.location.href = "/";
    },
    onError: (err) =>
      setActionMsg(
        err instanceof ApiError
          ? err.message
          : t("platformPage.accounts.errors.impersonate"),
      ),
  });

  // --- socket dedicado: recebe `platform.activity` (sala platform, super-admin) ---
  useEffect(() => {
    if (!isSuper) return;
    // Mesma costura do RealtimeProvider: este socket e independente daquele e
    // reconectaria sozinho durante a auditoria, mexendo no indicador `live`.
    if (isQualityAuditMode()) return;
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
      tickRef.current.set(
        a.tenantId,
        (tickRef.current.get(a.tenantId) ?? 0) + 1,
      );
      secondRef.current += 1;
      coreFlashRef.current = 1;
      particlesRef.current.push({
        tenantId: a.tenantId,
        t: 0,
        speed: 0.9 + Math.random() * 0.5,
        color: statusTone(a.status),
      });
      if (particlesRef.current.length > 220) {
        particlesRef.current.splice(0, particlesRef.current.length - 220);
      }
      // alimenta o Universo 3D com o evento exato (status → cor, tenant → ilha)
      pulseSeqRef.current += 1;
      pulseBufRef.current.push({
        seq: pulseSeqRef.current,
        tenantId: a.tenantId,
        status: a.status,
      });
      if (pulseBufRef.current.length > 240) {
        pulseBufRef.current.splice(0, pulseBufRef.current.length - 240);
      }
      setFeed((prev) => [a, ...prev].slice(0, 40));
    });
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [isSuper]);

  // --- tique de 1s: historico do sparkline, pulso, pico/media e ranking ---
  useEffect(() => {
    if (!isSuper) return;
    const id = window.setInterval(() => {
      const sec = secondRef.current;
      secondRef.current = 0;
      const hist = historyRef.current;
      hist.push(sec);
      if (hist.length > 60) hist.shift();
      setPulse(sec);
      setPeak(Math.max(0, ...hist));
      setAvg(
        Math.round(hist.reduce((a, b) => a + b, 0) / Math.max(1, hist.length)),
      );

      // atividade recente por cliente (decaimento exponencial)
      tenants.forEach((t) => {
        const decayed =
          (recentRef.current.get(t.id) ?? 0) * 0.5 +
          (tickRef.current.get(t.id) ?? 0);
        recentRef.current.set(t.id, decayed);
      });
      tickRef.current.clear();

      const max = Math.max(
        0.5,
        ...tenants.map((t) => recentRef.current.get(t.id) ?? 0),
      );
      setRanking(
        tenants
          .map((t) => {
            const rec = recentRef.current.get(t.id) ?? 0;
            return {
              id: t.id,
              name: t.name,
              slug: t.slug,
              users: t._count.users,
              branches: t._count.branches,
              count: countRef.current.get(t.id) ?? 0,
              barPct: Math.round((rec / max) * 100),
              live: rec > 0.4,
            };
          })
          .sort((a, b) => b.barPct - a.barPct || b.count - a.count),
      );

      drawSpark();
    }, 1000);
    return () => clearInterval(id);
  }, [isSuper, tenants]);

  // --- sparkline do throughput ---
  function drawSpark() {
    const cv = sparkRef.current;
    if (!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth || 160;
    const h = cv.clientHeight || 22;
    const needW = Math.max(1, Math.round(w * dpr));
    const needH = Math.max(1, Math.round(h * dpr));
    if (cv.width !== needW || cv.height !== needH) {
      cv.width = needW;
      cv.height = needH;
    }
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const data = historyRef.current.slice(-28).concat([secondRef.current]);
    const n = data.length;
    if (n < 2) return;
    const max = Math.max(6, ...data) * 1.2;
    const X = (i: number) => (i / (n - 1)) * w;
    const Y = (v: number) => h - 2 - (v / max) * (h - 4);
    ctx.beginPath();
    ctx.moveTo(X(0), Y(data[0]));
    for (let i = 1; i < n; i++) ctx.lineTo(X(i), Y(data[i]));
    ctx.strokeStyle = "hsl(151 64% 38%)";
    ctx.lineWidth = 1.6;
    ctx.lineJoin = "round";
    ctx.stroke();
  }

  // --- loop de animacao da rede neural (sinapses do nucleo aos clientes) ---
  useEffect(() => {
    if (!isSuper) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let running = true;
    let lastTs = performance.now();

    type Node = {
      x: number;
      y: number;
      ang: number;
      cxp: number;
      cyp: number;
      flash: number;
      act: number;
      seed: number;
      name: string;
    };
    const nodes = new Map<string, Node>();
    let core = { x: 0, y: 0 };
    let layoutKey = "";

    const layout = (w: number, h: number) => {
      const key = `${Math.round(w)}x${Math.round(h)}:${tenants.map((t) => t.id).join(",")}`;
      if (key === layoutKey) return;
      layoutKey = key;
      const cx = w * 0.5;
      const cy = h * 0.5;
      const rx = Math.min(w * 0.4, 320);
      const ry = Math.min(h * 0.36, 130);
      core = { x: cx, y: cy };
      const N = Math.max(tenants.length, 1);
      const keep = new Set<string>();
      tenants.forEach((t, i) => {
        keep.add(t.id);
        const ang = -Math.PI / 2 + (i / N) * Math.PI * 2;
        const jitter = Math.sin(i * 12.9898) * 0.5 * 0.1;
        const a = ang + jitter;
        const x = cx + Math.cos(a) * rx;
        const y = cy + Math.sin(a) * ry * (1 + (i % 2 ? 0.12 : -0.06));
        const prev = nodes.get(t.id);
        nodes.set(t.id, {
          x,
          y,
          ang: a,
          cxp: cx + Math.cos(a) * rx * 0.5 + Math.cos(a + Math.PI / 2) * 26,
          cyp: cy + Math.sin(a) * ry * 0.5 + Math.sin(a + Math.PI / 2) * 26,
          flash: prev?.flash ?? 0,
          act: prev?.act ?? 0,
          seed: (i * 97) % 360,
          name: t.name,
        });
      });
      for (const id of [...nodes.keys()]) if (!keep.has(id)) nodes.delete(id);
    };

    const bez = (n: Node, t: number): [number, number] => {
      const mt = 1 - t;
      return [
        mt * mt * core.x + 2 * mt * t * n.cxp + t * t * n.x,
        mt * mt * core.y + 2 * mt * t * n.cyp + t * t * n.y,
      ];
    };

    const draw = (ts: number) => {
      if (!running) return;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = rect.width || 700;
      const h = rect.height || 320;
      const needW = Math.max(1, Math.round(w * dpr));
      const needH = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== needW || canvas.height !== needH) {
        canvas.width = needW;
        canvas.height = needH;
        layoutKey = "";
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      layout(w, h);
      const tsec = ts / 1000;

      // decai atividade + flashes
      nodes.forEach((n) => {
        n.flash = Math.max(0, n.flash - dt * 2.2);
        n.act = Math.max(0, n.act - dt * 0.45);
      });
      coreFlashRef.current = Math.max(0, coreFlashRef.current - dt * 2.4);

      // 1) sinapses base + dendritos
      nodes.forEach((n) => {
        ctx.beginPath();
        ctx.moveTo(core.x, core.y);
        ctx.quadraticCurveTo(n.cxp, n.cyp, n.x, n.y);
        ctx.strokeStyle = "rgba(129,195,158,0.15)";
        ctx.lineWidth = 1;
        ctx.stroke();
        for (let b = 0; b < 3; b++) {
          const ba =
            n.ang + (b - 1) * 0.5 + Math.sin(tsec * 0.6 + n.seed + b) * 0.08;
          const len = 13 + (b % 2) * 8;
          ctx.beginPath();
          ctx.moveTo(n.x, n.y);
          ctx.quadraticCurveTo(
            n.x + Math.cos(ba) * len * 0.6,
            n.y + Math.sin(ba) * len * 0.6,
            n.x + Math.cos(ba) * len,
            n.y + Math.sin(ba) * len,
          );
          ctx.strokeStyle = "rgba(129,195,158,0.11)";
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      });

      // 2) pacotes viajando pelas sinapses
      const alive: Packet[] = [];
      for (const pk of particlesRef.current) {
        pk.t += dt * pk.speed;
        const n = nodes.get(pk.tenantId);
        if (pk.t >= 1) {
          if (n) {
            n.flash = 1;
            n.act = Math.min(1.6, n.act + 0.5);
          }
          continue;
        }
        alive.push(pk);
        if (!n) continue;
        const segs = 10;
        ctx.beginPath();
        for (let s = 0; s <= segs; s++) {
          const [x, y] = bez(n, pk.t * (s / segs));
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = pk.color
          .replace("hsl(", "hsla(")
          .replace(")", " / 0.32)");
        ctx.lineWidth = 1.6;
        ctx.stroke();
        for (let s = 0; s < 5; s++) {
          const [x, y] = bez(n, Math.max(0, pk.t - s * 0.045));
          const a = (1 - s / 5) * 0.5;
          ctx.beginPath();
          ctx.arc(x, y, 2.2 - s * 0.25, 0, Math.PI * 2);
          ctx.fillStyle = pk.color
            .replace("hsl(", "hsla(")
            .replace(")", ` / ${a.toFixed(2)})`);
          ctx.fill();
        }
        const [hx, hy] = bez(n, pk.t);
        ctx.beginPath();
        ctx.arc(hx, hy, 5.2, 0, Math.PI * 2);
        ctx.fillStyle = pk.color
          .replace("hsl(", "hsla(")
          .replace(")", " / 0.18)");
        ctx.fill();
        ctx.beginPath();
        ctx.arc(hx, hy, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = pk.color;
        ctx.fill();
      }
      particlesRef.current = alive;

      // 3) nos (clientes)
      nodes.forEach((n) => {
        const base = 6.5 + n.act * 3.2;
        if (n.flash > 0.01) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, base + (1 - n.flash) * 18, 0, Math.PI * 2);
          ctx.strokeStyle = `hsla(151,70%,64%,${(n.flash * 0.5).toFixed(2)})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        const breath = 0.5 + 0.5 * Math.sin(tsec * 1.4 + n.seed);
        ctx.beginPath();
        ctx.arc(n.x, n.y, base + 5 + n.act * 4, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(151,48%,65%,${(0.05 + n.act * 0.1).toFixed(3)})`;
        ctx.fill();
        const lum = 60 + n.act * 16 + breath * 4;
        ctx.beginPath();
        ctx.arc(n.x, n.y, base, 0, Math.PI * 2);
        ctx.fillStyle = `hsl(151 38% ${lum.toFixed(0)}%)`;
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = "600 10px ui-sans-serif, system-ui";
        ctx.textAlign = "center";
        ctx.fillStyle = `rgba(226,232,245,${(0.45 + n.act * 0.45).toFixed(2)})`;
        ctx.fillText(
          n.name.length > 16 ? n.name.slice(0, 15) + "…" : n.name,
          n.x,
          n.y + base + 13,
        );
      });

      // 4) nucleo (o cerebro da plataforma)
      const cb = 0.5 + 0.5 * Math.sin(tsec * 1.1);
      const cr = 22 + cb * 2 + coreFlashRef.current * 6;
      const g = ctx.createRadialGradient(
        core.x,
        core.y,
        4,
        core.x,
        core.y,
        cr + 34,
      );
      g.addColorStop(0, "hsla(151,70%,58%,0.30)");
      g.addColorStop(1, "hsla(151,70%,58%,0)");
      ctx.beginPath();
      ctx.arc(core.x, core.y, cr + 34, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(core.x, core.y, cr, 0, Math.PI * 2);
      ctx.strokeStyle = "hsla(151,72%,72%,0.55)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const cg = ctx.createRadialGradient(
        core.x - 6,
        core.y - 6,
        2,
        core.x,
        core.y,
        cr,
      );
      cg.addColorStop(0, "hsl(151 74% 72%)");
      cg.addColorStop(1, "hsl(151 62% 46%)");
      ctx.beginPath();
      ctx.arc(core.x, core.y, cr - 6, 0, Math.PI * 2);
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.font = "700 11px ui-sans-serif, system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("OS", core.x, core.y + 0.5);
      ctx.textBaseline = "alphabetic";

      // suaviza o glow dos nos usados pelo flash do feed
      glowRef.current.forEach((v, k) => glowRef.current.set(k, v * 0.94));

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, [isSuper, tenants]);

  if (!isSuper) {
    return (
      <div className="pc-denied">
        <ShieldCheck size={28} />
        <strong>{t("platformPage.accounts.denied.title")}</strong>
        <p>{t("platformPage.accounts.denied.body")}</p>
        <a className="ds-btn ds-btn-primary ds-btn-md" href="/">
          {t("platformPage.accounts.denied.back")}
        </a>
      </div>
    );
  }

  const valid =
    form.name.trim().length >= 2 &&
    form.ownerName.trim().length >= 2 &&
    /.+@.+\..+/.test(form.ownerEmail);

  const ov = overviewQuery.data;
  // Zero e um fato lido; travessao e "nao li". Ver `platform-kpi.ts` para o
  // defeito de precedencia que fazia os dois virarem a mesma coisa.
  //
  // Corrigir a precedencia nao bastava: `dash` so recebe o valor, entao
  // "carregando" e "falhou" chegavam nele como o MESMO `undefined` e viravam o
  // mesmo travessao mudo. Os tres estados agora se separam fora dela — o
  // travessao continua sendo "nao li", e o motivo aparece na faixa.
  const dash = platformKpiValue;

  return (
    <div className="pc-shell" data-ui-version="2" data-density="comfortable">
      {/* COMMAND BAR (contexto privilegiado) */}
      <header className="pc-cmdbar">
        <div className="pc-cmdbar-left">
          <a
            className="pc-icon-btn"
            href="/"
            title={t("platformPage.accounts.backToSystem")}
          >
            <ArrowLeft size={17} />
          </a>
          <span className="pc-shield">
            <ShieldCheck size={18} />
          </span>
          <div className="pc-titles">
            <div className="pc-kicker">{t("platformPage.accounts.kicker")}</div>
            <h1 className="pc-title">{t("platformPage.accounts.title")}</h1>
          </div>
        </div>
        <div className="pc-cmdbar-right">
          <StandaloneHelpEntry
            audience="platform"
            pageId="platform.accounts"
            compact
          />
          <span className="pc-region">
            <span className="pc-region-dot" />
            {t("platformPage.accounts.region")}
          </span>
          <RealtimeStatus
            state={live ? "connected" : "disconnected"}
            label={
              live
                ? t("platformPage.accounts.streamConnected")
                : t("platformPage.accounts.offline")
            }
          />
          <span className="pc-sa">
            {initials(
              user?.name ?? t("platformPage.accounts.superAdminFallback"),
            )}
          </span>
        </div>
      </header>

      <main className="pc-main">
        {/* KPI STRIP */}
        <section className="pc-kpis" aria-busy={overviewQuery.isLoading}>
          <div className="ds-metric">
            <div className="ds-metric-head">
              <span className="ds-metric-label">
                {t("platformPage.accounts.kpis.clients")}
              </span>
              <span className="ds-metric-icon">
                <Building2 size={15} />
              </span>
            </div>
            <span className="ds-metric-value">{dash(ov?.tenants)}</span>
            <span className="ds-metric-sub">
              {t("platformPage.accounts.kpis.clientsSub")}
            </span>
          </div>

          <div className="ds-metric">
            <div className="ds-metric-head">
              <span className="ds-metric-label">
                {t("platformPage.accounts.kpis.users")}
              </span>
              <span className="ds-metric-icon">
                <Users size={15} />
              </span>
            </div>
            <span className="ds-metric-value">{dash(ov?.users)}</span>
            <span className="ds-metric-sub">
              {t("platformPage.accounts.kpis.usersSub")}
            </span>
          </div>

          <div className="ds-metric">
            <div className="ds-metric-head">
              <span className="ds-metric-label">
                {t("platformPage.accounts.kpis.branches")}
              </span>
              <span className="ds-metric-icon">
                <GitBranch size={15} />
              </span>
            </div>
            <span className="ds-metric-value">{dash(ov?.branches)}</span>
            <span className="ds-metric-sub">
              {t("platformPage.accounts.kpis.branchesSub")}
            </span>
          </div>

          <div className="ds-metric">
            <div className="ds-metric-head">
              <span className="ds-metric-label">
                {t("platformPage.accounts.kpis.openSessions")}
              </span>
              <span className="ds-metric-icon">
                <Activity size={15} />
              </span>
            </div>
            <span className="ds-metric-value">{dash(ov?.openSessions)}</span>
            <span className="ds-metric-sub is-up">
              {t("platformPage.accounts.kpis.openSessionsSub")}
            </span>
          </div>

          <div className="ds-metric">
            <div className="ds-metric-head">
              <span className="ds-metric-label">
                {t("platformPage.accounts.kpis.openRegisters")}
              </span>
              <span className="ds-metric-icon">
                <CreditCard size={15} />
              </span>
            </div>
            <span className="ds-metric-value">{dash(ov?.openRegisters)}</span>
            <span className="ds-metric-sub">
              {t("platformPage.accounts.kpis.openRegistersSub")}
            </span>
          </div>

          <div className="ds-metric pc-metric-accent">
            <div className="ds-metric-head">
              <span className="ds-metric-label pc-accent-label">
                {t("platformPage.accounts.kpis.throughput")}
              </span>
              <span className="ds-metric-icon">
                <Zap size={15} />
              </span>
            </div>
            <span className="ds-metric-value pc-accent-value">
              {pulse}{" "}
              <span className="pc-unit">
                {t("platformPage.common.reqsPerSec")}
              </span>
            </span>
            <canvas ref={sparkRef} className="pc-spark" />
          </div>
        </section>

        {/*
          Sem esta faixa, os cinco travessoes de uma falha de leitura eram
          indistinguiveis dos cinco travessoes de "ainda chegando" — e como
          `refetchInterval` re-tenta sozinho a cada 15s, uma janela inteira de
          indisponibilidade sumia sem deixar rastro na tela. Carregando =
          `aria-busy` na faixa e nenhuma faixa de erro; falhou = esta faixa,
          com o motivo do servidor e uma saida.
        */}
        {overviewQuery.isError && (
          <div className="pc-kpis-error" role="alert">
            <strong>{t("platformPage.accounts.errors.overviewLoad")}</strong>
            {overviewQuery.error instanceof Error && (
              <span>{overviewQuery.error.message}</span>
            )}
            <button type="button" onClick={() => void overviewQuery.refetch()}>
              {t("common.retry")}
            </button>
          </div>
        )}

        <BackgroundJobsDeadLetterPanel token={token ?? ""} />

        {/* GRID PRINCIPAL */}
        <section className="pc-grid">
          {/* ESQUERDA: monitor ao vivo + log de requisicoes */}
          <div className="ds-card pc-monitor">
            <div className="pc-monitor-head">
              <div>
                <div className="pc-live-label">
                  <span className="pc-live-dot" />
                  {t("platformPage.accounts.monitor.liveActivity")}
                </div>
                <div className="pc-monitor-sub">
                  {t("platformPage.accounts.monitor.sub")}
                </div>
              </div>
              <div className="pc-monitor-head-right">
                <button
                  type="button"
                  className="pc-universe-btn"
                  onClick={() => setUniverse(true)}
                  title={t("platformPage.accounts.monitor.exploreTitle")}
                >
                  <OrbitIcon size={15} />{" "}
                  {t("platformPage.accounts.monitor.explore")}
                </button>
                <div className="pc-monitor-rate">
                  <div className="pc-rate-value">
                    {pulse}
                    <span className="pc-rate-unit">
                      {" "}
                      {t("platformPage.common.reqsPerSec")}
                    </span>
                  </div>
                  <div className="pc-rate-meta">
                    {t("platformPage.accounts.monitor.peakAvg", { peak, avg })}
                  </div>
                </div>
              </div>
            </div>

            <div className="pc-canvas-wrap">
              <canvas ref={canvasRef} className="pc-canvas" />
              <div className="pc-legend">
                <span>
                  <span
                    className="pc-legend-dot"
                    style={{ background: "hsl(151 58% 48%)" }}
                  />
                  2xx
                </span>
                <span>
                  <span
                    className="pc-legend-dot"
                    style={{ background: "hsl(38 92% 60%)" }}
                  />
                  4xx
                </span>
                <span>
                  <span
                    className="pc-legend-dot"
                    style={{ background: "hsl(2 78% 62%)" }}
                  />
                  5xx
                </span>
              </div>
              <div className="pc-canvas-tag">
                {t("platformPage.accounts.monitor.coreTag")}
              </div>
            </div>

            <div className="pc-log-head">
              <span className="pc-log-title">
                {t("platformPage.accounts.monitor.logTitle")}
              </span>
              <span className="pc-log-count">
                {t("platformPage.accounts.monitor.logCount", {
                  count: feed.length,
                })}
              </span>
            </div>
            <div className="pc-log">
              {feed.length === 0 ? (
                <div className="pc-log-empty">
                  {t("platformPage.accounts.monitor.logEmpty")}
                </div>
              ) : (
                feed.map((e, i) => {
                  const tenant = tenants.find((t) => t.id === e.tenantId);
                  return (
                    <div className="pc-log-row" key={`${e.ts}-${i}`}>
                      <span className="pc-log-time">{fmtTime(e.ts)}</span>
                      <span
                        className={`pc-log-method ${methodToneClass(e.method)}`}
                      >
                        {e.method}
                      </span>
                      <span className="pc-log-route">{e.path}</span>
                      <span className="pc-log-client">
                        {tenant?.name ?? e.tenantId.slice(0, 6)}
                      </span>
                      <span className="pc-log-end">
                        <span
                          style={{
                            color: statusTextColor(e.status),
                            fontWeight: 700,
                          }}
                        >
                          {e.status}
                        </span>
                        <span className="pc-log-ms">{e.durationMs}ms</span>
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* DIREITA: ranking de clientes ao vivo */}
          <div className="ds-card pc-clients">
            <div className="pc-clients-head">
              <div className="pc-clients-title">
                <span>{t("platformPage.accounts.clients.title")}</span>
                <span className="pc-clients-count">
                  {/* Sem leitura confirmada nao existe contagem: "0 contas"
                      seria a plataforma negando a propria carteira de
                      clientes enquanto eles pagam. */}
                  {tenantsUnknown
                    ? PLATFORM_KPI_UNKNOWN
                    : t("platformPage.accounts.clients.accounts", {
                        count: tenants.length,
                      })}
                </span>
              </div>
              <span className="pc-clients-by">
                {t("platformPage.accounts.clients.byActivity")}
              </span>
            </div>
            <div className="pc-clients-list">
              {tenantsQuery.isLoading ? (
                <div className="pc-log-empty">{t("common.loading")}</div>
              ) : tenantsQuery.isError ? (
                // Antes esta falha caia direto no EmptyState: a plataforma
                // afirmava "nenhuma conta ainda" com clientes reais em
                // producao. Falha de leitura nunca e ausencia de dado.
                <div className="pc-clients-error" role="alert">
                  <strong>
                    {t("platformPage.accounts.errors.tenantsLoad")}
                  </strong>
                  {tenantsQuery.error instanceof Error && (
                    <span>{tenantsQuery.error.message}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => void tenantsQuery.refetch()}
                  >
                    {t("common.retry")}
                  </button>
                </div>
              ) : tenants.length === 0 ? (
                <EmptyState
                  title={t("platformPage.accounts.clients.emptyTitle")}
                  description={t("platformPage.accounts.clients.emptyBody")}
                />
              ) : (
                ranking.map((c) => (
                  <button
                    type="button"
                    className="pc-client"
                    key={c.id}
                    onClick={() => openTenant(c.id)}
                  >
                    <span className="pc-avatar">{initials(c.name)}</span>
                    <div className="pc-client-main">
                      <div className="pc-client-name">
                        <span>{c.name}</span>
                        {c.live && <span className="pc-client-live">●</span>}
                      </div>
                      <div className="pc-client-meta">
                        {t("platformPage.accounts.clients.meta", {
                          slug: c.slug,
                          users: c.users,
                          branches: c.branches,
                        })}
                      </div>
                      <div className="pc-client-bar">
                        <div
                          className="pc-client-bar-fill"
                          style={{ width: `${c.barPct}%` }}
                        />
                      </div>
                    </div>
                    <div className="pc-client-count">
                      <div className="pc-client-count-value">{c.count}</div>
                      <div className="pc-client-count-label">
                        {t("platformPage.accounts.clients.reqs")}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </section>

        {/* PROVISIONAMENTO */}
        <section className="ds-card pc-provision">
          <div className="pc-provision-form">
            <div className="pc-provision-head">
              <span className="pc-provision-icon">
                <Plus size={16} />
              </span>
              <div>
                <div className="pc-provision-title">
                  {t("platformPage.accounts.provision.title")}
                </div>
                <div className="pc-provision-sub">
                  {t("platformPage.accounts.provision.sub")}
                </div>
              </div>
            </div>

            <form
              className="pc-fields"
              onSubmit={(event) => {
                event.preventDefault();
                if (valid && !provisionPending) void provisionTenant();
              }}
            >
              <div className="pc-fields-grid">
                <Field
                  label={t("platformPage.accounts.provision.nameLabel")}
                  htmlFor="platform-tenant-name"
                  required
                >
                  <Input
                    id="platform-tenant-name"
                    value={form.name}
                    placeholder={t(
                      "platformPage.accounts.provision.namePlaceholder",
                    )}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </Field>
                <Field
                  label={t("platformPage.accounts.provision.branchLabel")}
                  htmlFor="platform-branch-name"
                >
                  <Input
                    id="platform-branch-name"
                    value={form.branchName}
                    placeholder={t(
                      "platformPage.accounts.provision.branchPlaceholder",
                    )}
                    onChange={(e) =>
                      setForm({ ...form, branchName: e.target.value })
                    }
                  />
                </Field>
                <Field
                  label={t("platformPage.accounts.provision.ownerNameLabel")}
                  htmlFor="platform-owner-name"
                  required
                >
                  <Input
                    id="platform-owner-name"
                    value={form.ownerName}
                    placeholder={t(
                      "platformPage.accounts.provision.ownerNamePlaceholder",
                    )}
                    onChange={(e) =>
                      setForm({ ...form, ownerName: e.target.value })
                    }
                  />
                </Field>
                <Field
                  label={t("platformPage.accounts.provision.emailLabel")}
                  htmlFor="platform-owner-email"
                  required
                >
                  <Input
                    id="platform-owner-email"
                    type="email"
                    value={form.ownerEmail}
                    placeholder={t(
                      "platformPage.accounts.provision.emailPlaceholder",
                    )}
                    onChange={(e) =>
                      setForm({ ...form, ownerEmail: e.target.value })
                    }
                  />
                </Field>
              </div>

              {error && (
                <div className="pc-error" role="alert">
                  <span>{error}</span>
                  {pendingRunId && (
                    <span className="pc-run-recovery">
                      {/* Erro de provisionamento nao prova que nada foi criado:
                          o servidor commita ate depois de o cliente desistir.
                          Perguntar pelo run e a unica leitura honesta. */}
                      <span>
                        {t("platformPage.accounts.provision.runPending", {
                          id: pendingRunId,
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() => void inspectPendingRun()}
                        disabled={runLookupPending}
                      >
                        {runLookupPending
                          ? t("platformPage.accounts.provision.runChecking")
                          : t("platformPage.accounts.provision.runCheck")}
                      </button>
                      {runVerdict && (
                        <span className="pc-run-verdict" role="status">
                          {runVerdict}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              )}
              {created && (
                <div className="pc-success pc-action-link" role="status">
                  <strong>
                    {t(
                      created.replayed
                        ? "platformPage.accounts.provision.recovered"
                        : "platformPage.accounts.provision.created",
                      { name: created.label },
                    )}
                  </strong>
                  {created.actionUrl && created.expiresAt ? (
                    <>
                      <span>
                        {t("platformPage.accounts.provision.inviteReady", {
                          date: formatCanonicalDateTime(
                            parseExplicitInstant(created.expiresAt),
                            {
                              locale: i18n.resolvedLanguage ?? i18n.language,
                              timeZone: "UTC",
                            },
                            {
                              dateStyle: "short",
                              timeStyle: "short",
                              timeZoneName: "short",
                            },
                          ),
                        })}
                      </span>
                      <code>{created.actionUrl}</code>
                      <CopyLinkButton
                        value={created.actionUrl}
                        label={t("platformPage.accounts.provision.copyInvite")}
                      />
                    </>
                  ) : (
                    // Replay de conta cujo dono ja definiu a senha: nao existe
                    // convite novo. Dizer isso e melhor do que uma caixa vazia
                    // onde antes havia um link.
                    <span>
                      {t("platformPage.accounts.provision.noInviteNeeded")}
                    </span>
                  )}
                </div>
              )}

              <div className="pc-provision-actions">
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  icon={<Plus size={15} />}
                  disabled={!valid || provisionPending}
                >
                  {provisionPending
                    ? t("platformPage.accounts.provision.provisioning")
                    : t("platformPage.accounts.provision.cta")}
                </Button>
                <span className="pc-provision-note">
                  {t("platformPage.accounts.provision.note")}
                </span>
              </div>
            </form>
          </div>

          <aside className="pc-isolation">
            <div className="pc-isolation-title">
              {t("platformPage.accounts.isolation.title")}
            </div>
            <ul className="pc-isolation-list">
              <li>
                <span className="pc-check">✓</span>
                {t("platformPage.accounts.isolation.ownData")}
              </li>
              <li>
                <span className="pc-check">✓</span>
                {t("platformPage.accounts.isolation.noCrossing")}
              </li>
              <li>
                <span className="pc-check">✓</span>
                {t("platformPage.accounts.isolation.audited")}
              </li>
            </ul>
          </aside>
        </section>
      </main>

      {/* MODO UNIVERSO — visao 3D navegavel dos clientes em orbita */}
      {universe && (
        <Suspense
          fallback={
            <div className="pu-overlay pu-loading">
              {t("platformPage.accounts.universeLoading")}
            </div>
          }
        >
          <PlatformUniverse
            tenants={tenants}
            activityRef={recentRef}
            countRef={countRef}
            pulseBufRef={pulseBufRef}
            pulse={pulse}
            live={live}
            onExit={() => setUniverse(false)}
          />
        </Suspense>
      )}

      {/* DRILL-DOWN + poderes de admin por cliente */}
      {openTenantId &&
        createPortal(
          <div
            className="pc-drawer-backdrop"
            data-ui-version="2"
            data-ui-scope="portal"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) closeTenant();
            }}
          >
            <div
              ref={tenantDrawerRef}
              className="pc-drawer"
              role="dialog"
              aria-modal="true"
              aria-labelledby="platform-tenant-title"
              tabIndex={-1}
            >
              <header className="pc-drawer-head">
                <div>
                  <span className="pc-kicker pc-kicker-accent">
                    <Building2 size={13} />{" "}
                    {t("platformPage.accounts.drawer.kicker")}
                  </span>
                  <strong id="platform-tenant-title">
                    {detailQuery.data?.name ?? t("common.loading")}
                  </strong>
                </div>
                <button
                  className="pc-icon-btn pc-icon-btn-light"
                  onClick={closeTenant}
                  aria-label={t("platformPage.common.close")}
                  data-autofocus
                >
                  <X size={18} />
                </button>
              </header>

              <nav
                className="pc-drawer-tabs"
                aria-label={t("platformPage.accounts.drawer.tabsAria")}
              >
                {/* A lista congelada continua intacta: `parsePlatformTenantRoute`
                    depende dela e um deep link removido de la cairia em
                    "/platform" sem explicacao. O filtro e de RENDER, e o painel
                    cobre quem chegou por URL com o proprio estado. */}
                {visibleTenantTabs.map((tab) => (
                  <a
                    key={tab}
                    href={platformTenantTabPath(openTenantId, tab)}
                    className={tenantTab === tab ? "is-active" : ""}
                    aria-current={tenantTab === tab ? "page" : undefined}
                    onClick={(event) => {
                      event.preventDefault();
                      openTenant(openTenantId, tab);
                    }}
                  >
                    {t(tenantTabKeys[tab])}
                  </a>
                ))}
              </nav>

              <div className="pc-drawer-scroll">
                {tenantTab === "summary" ? (
                  detailQuery.isLoading ? (
                    <p className="pc-hint">
                      {t("platformPage.accounts.drawer.loadingDetails")}
                    </p>
                  ) : detailQuery.data ? (
                    <>
                      <div className="pc-drawer-stats">
                        <div className="pc-drawer-stat">
                          <span>
                            {t("platformPage.accounts.drawer.statUsers")}
                          </span>
                          <strong>{detailQuery.data.stats.users}</strong>
                        </div>
                        <div className="pc-drawer-stat">
                          <span>
                            {t("platformPage.accounts.drawer.statBranches")}
                          </span>
                          <strong>{detailQuery.data.stats.branches}</strong>
                        </div>
                        <div className="pc-drawer-stat">
                          <span>
                            {t("platformPage.accounts.drawer.statOpenSessions")}
                          </span>
                          <strong>{detailQuery.data.stats.openSessions}</strong>
                        </div>
                        <div className="pc-drawer-stat">
                          <span>
                            {t(
                              "platformPage.accounts.drawer.statOpenRegisters",
                            )}
                          </span>
                          <strong>
                            {detailQuery.data.stats.openRegisters}
                          </strong>
                        </div>
                      </div>

                      {actionMsg && (
                        <div className="pc-success">{actionMsg}</div>
                      )}
                      {actionLink && (
                        <div
                          className="pc-success pc-action-link"
                          role="status"
                        >
                          <code>{actionLink}</code>
                          <CopyLinkButton
                            value={actionLink}
                            label={t(
                              "platformPage.accounts.drawer.copyResetLink",
                            )}
                          />
                        </div>
                      )}

                      <h3 className="pc-drawer-sub">
                        {t("platformPage.accounts.drawer.usersTitle")}
                      </h3>
                      <ul className="pc-user-list">
                        {detailQuery.data.users.map((u) => (
                          <li key={u.id} className="pc-user">
                            <div className="pc-user-top">
                              <div className="pc-user-id">
                                <strong>{u.name}</strong>
                                <span>
                                  {u.email} ·{" "}
                                  {u.roles.join(", ") ||
                                    t(
                                      "platformPage.accounts.drawer.noRole",
                                    )}{" "}
                                  · {u.status}
                                </span>
                              </div>
                              <div className="pc-user-actions">
                                {releaseCapabilities.IMPERSONATION_ENABLED ? (
                                  <button
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          t(
                                            "platformPage.accounts.drawer.impersonateConfirm",
                                            { name: u.name, email: u.email },
                                          ),
                                        )
                                      ) {
                                        const ticketId = window
                                          .prompt(
                                            t(
                                              "platformPage.accounts.drawer.supportTicketPrompt",
                                            ),
                                          )
                                          ?.trim();
                                        const reason = window
                                          .prompt(
                                            t(
                                              "platformPage.accounts.drawer.supportReasonPrompt",
                                            ),
                                          )
                                          ?.trim();
                                        const consentReference = window
                                          .prompt(
                                            t(
                                              "platformPage.accounts.drawer.supportConsentReferencePrompt",
                                            ),
                                          )
                                          ?.trim();
                                        const consentGranted = window.confirm(
                                          t(
                                            "platformPage.accounts.drawer.supportConsentConfirm",
                                          ),
                                        );
                                        if (
                                          !ticketId ||
                                          !reason ||
                                          !consentReference ||
                                          !consentGranted
                                        ) {
                                          setActionMsg(
                                            t(
                                              "platformPage.accounts.errors.supportAuthorization",
                                            ),
                                          );
                                          return;
                                        }
                                        impersonate.mutate({
                                          userId: u.id,
                                          reason,
                                          ticketId,
                                          consentGranted: true,
                                          consentReference,
                                        });
                                      }
                                    }}
                                    disabled={impersonate.isPending}
                                  >
                                    <LogIn size={13} />{" "}
                                    {t(
                                      "platformPage.accounts.drawer.impersonate",
                                    )}
                                  </button>
                                ) : null}
                                <button
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        t(
                                          "platformPage.accounts.drawer.resetLinkConfirm",
                                          { email: u.email },
                                        ),
                                      )
                                    ) {
                                      setActionMsg(null);
                                      setActionLink(null);
                                      void issuePasswordResetLink(u.id);
                                    }
                                    setEmailFor(null);
                                  }}
                                  disabled={resetPending}
                                >
                                  <KeyRound size={13} />{" "}
                                  {t("platformPage.accounts.drawer.password")}
                                </button>
                                <button
                                  onClick={() => {
                                    setEmailFor(
                                      emailFor === u.id ? null : u.id,
                                    );
                                    setEmailValue(u.email);
                                    setActionMsg(null);
                                    setActionLink(null);
                                  }}
                                >
                                  <Mail size={13} />{" "}
                                  {t("platformPage.accounts.drawer.email")}
                                </button>
                              </div>
                            </div>

                            {emailFor === u.id && (
                              <form
                                className="pc-inline-form"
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
                                  onChange={(e) =>
                                    setEmailValue(e.target.value)
                                  }
                                  autoFocus
                                />
                                <button
                                  type="submit"
                                  disabled={updateEmail.isPending}
                                >
                                  {t("platformPage.accounts.drawer.save")}
                                </button>
                              </form>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p className="pc-error">
                      {t("platformPage.accounts.errors.tenantLoad")}
                    </p>
                  )
                ) : (
                  <div className="pc-drawer-tab-body">
                    {tenantTab === "plan" && (
                      <PlatformTenantPlanPanel
                        token={token ?? ""}
                        tenantId={openTenantId}
                        tenantLabel={detailQuery.data?.name ?? openTenantId}
                      />
                    )}
                    {tenantTab === "onboarding" && (
                      <PlatformTenantOnboardingPanel
                        token={token ?? ""}
                        tenantId={openTenantId}
                      />
                    )}
                    {tenantTab === "integrations" && (
                      <PlatformTenantIntegrationPanel
                        token={token ?? ""}
                        tenantId={openTenantId}
                      />
                    )}
                    {tenantTab === "data-health" && (
                      <PlatformTenantIntegrationPanel
                        token={token ?? ""}
                        tenantId={openTenantId}
                        detailed
                      />
                    )}
                    {tenantTab === "impact" && <PlatformTenantImpactPanel />}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
