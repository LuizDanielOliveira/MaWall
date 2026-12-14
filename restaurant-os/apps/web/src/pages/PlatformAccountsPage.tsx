import { DialogPresence, DialogSurface } from "../ui/dialog-presence";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Building2,
  CreditCard,
  GitBranch,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  Orbit as OrbitIcon,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Undo2,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  formatDateTime as formatCanonicalDateTime,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/use-auth";
import { useEffectiveFeatureFlags } from "../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../lib/effective-feature-flags";
import { BackgroundJobsDeadLetterPanel } from "../components/platform/BackgroundJobsDeadLetterPanel";
import { StandaloneHelpEntry } from "../components/help/StandaloneHelpEntry";
import {
  PlatformTenantBillingPanel,
  PlatformTenantImpactPanel,
  PlatformTenantIntegrationPanel,
  PlatformTenantOnboardingPanel,
  PlatformTenantPlanPanel,
} from "../components/platform/PlatformTenantPanels";
import { PlatformTenantIfoodOrdersPanel } from "../components/platform/PlatformTenantIfoodOrdersPanel";
import {
  api,
  ApiError,
  type PlatformPasswordChange,
} from "../lib/api";
import { config } from "../lib/config";
import { emitAuthorizationInvalidated } from "../lib/authorization-session";
import {
  createRealtimeAuthRecovery,
  type RealtimeAuthError,
} from "../realtime/realtime-auth-recovery";
import { PLATFORM_KPI_UNKNOWN, platformKpiValue } from "../lib/platform-kpi";
import { platformReadPresentation } from "../lib/platform-read-presentation";
import { platformOverviewVerdict } from "../lib/platform-overview-verdict";
import { createThroughputSparklinePainter } from "../lib/platform-sparkline";
import { isPlatformConsoleAllowed } from "../lib/section-access";
import {
  clearProvisionRunKey,
  resolveProvisionRunKey,
} from "../lib/provision-run-key";
import {
  canRequestProvisionRollback,
  provisionRollbackOutcome,
  ROLLBACK_REASON_MAX,
} from "../lib/provision-rollback";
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
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  MetricCard,
  Modal,
  RealtimeStatus,
  Skeleton,
  Textarea,
  Toggle,
  useToast,
} from "../ui/components";
import { evaluatePassword } from "../lib/privileged-password-policy.js";
import {
  demandsAttention,
  summarizeTenantCommercial,
  type TenantCommercialSummary,
} from "../features/platform/tenant-commercial-status";
import {
  nodeBodyColor,
  observeThemeChanges,
  readCanvasPalette,
  solid,
  withAlpha,
  type CanvasPalette,
} from "../features/platform/canvas-palette";
import { useDialogLifecycle } from "../ui/dialog-lifecycle";
import "./platform-accounts.css";
import "../features/platform/platform-v2.css";

const PlatformUniverse = retryableLazyComponent(
  () => import("./PlatformUniverse"),
);
const OutboxNotificationDispositionPanel = retryableLazyComponent(
  () => import("../components/platform/OutboxNotificationDispositionPanel"),
);

const tenantTabKeys: Record<PlatformTenantTab, string> = {
  summary: "platformPage.accounts.tabs.summary",
  plan: "platformPage.accounts.tabs.plan",
  billing: "platformPage.accounts.tabs.billing",
  onboarding: "platformPage.accounts.tabs.onboarding",
  integrations: "platformPage.accounts.tabs.integrations",
  "data-health": "platformPage.accounts.tabs.dataHealth",
  "ifood-orders": "platformPage.accounts.tabs.ifoodOrders",
  impact: "platformPage.accounts.tabs.impact",
};

const empty = {
  name: "",
  ownerName: "",
  ownerEmail: "",
  branchName: "Matriz",
  /*
   * SENHA DO DONO, DEFINIDA NO ATO — vazia e o caminho de sempre.
   *
   * Ela mora no MESMO objeto do formulario e isso e seguro por um motivo
   * exato: `provisionFormFingerprint` le apenas os quatro campos declarados em
   * `ProvisionRunForm` (nome, dono, e-mail, filial). Digitar ou apagar a senha
   * NAO troca a chave do run — que e precisamente a regra que o servidor
   * escreveu do outro lado ao manter `ownerPassword` fora do fingerprint de
   * idempotencia. Se as duas normalizacoes divergissem, corrigir a senha viraria
   * uma conta duplicada.
   */
  ownerPassword: "",
  ownerPasswordRequireChange: true,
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

/**
 * Cor do "fio" da sinapse pelo status HTTP, vinda da FOLHA.
 *
 * A paleta chega por parametro em vez de ser lida aqui dentro: quem desenha ja
 * tem o objeto pronto em maos, e uma leitura por chamada seria uma leitura por
 * particula por quadro.
 */
function statusTone(palette: CanvasPalette, status: number): string {
  if (status >= 500) return solid(palette.status5xx);
  if (status >= 400) return solid(palette.status4xx);
  if (status >= 300) return solid(palette.status3xx);
  return solid(palette.status2xx);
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

/**
 * FAIXA DO STATUS HTTP como CLASSE, nao como `style` inline.
 *
 * A cor estava sendo escrita a mao em cada linha do log (`style={{ color: ...,
 * fontWeight: 700 }}`), o que tirava a decisao da folha de estilo e a
 * impedia de responder ao tema. Com a classe, o mesmo vocabulario serve para o
 * numero do log e para os pontos da legenda do canvas, e o tema escuro herda
 * os tons certos sem nenhuma linha nova aqui.
 */
function statusBandClass(status: number): string {
  if (status >= 500) return "is-5xx";
  if (status >= 400) return "is-4xx";
  if (status >= 300) return "is-3xx";
  return "is-2xx";
}

/**
 * ESTADO DO USUARIO COM PALAVRA, NAO SO COR.
 *
 * `UserStatus` do servidor tem tres valores e a tela estampava o enum cru. O
 * `default` cobre um valor novo do servidor sem inventar tom: neutro e o unico
 * tom honesto para "nao sei o que isto significa", e o texto cru continua a
 * vista em vez de virar uma frase inventada.
 */
function userStatusTone(status: string): "success" | "neutral" | "danger" {
  if (status === "ACTIVE") return "success";
  if (status === "BLOCKED") return "danger";
  if (status === "INACTIVE") return "neutral";
  return "neutral";
}

function userStatusLabel(
  translate: (key: string) => string,
  status: string,
): string {
  const key = (
    {
      ACTIVE: "platformPage.accounts.drawer.userStatus.active",
      INACTIVE: "platformPage.accounts.drawer.userStatus.inactive",
      BLOCKED: "platformPage.accounts.drawer.userStatus.blocked",
    } as Record<string, string>
  )[status];
  return key ? translate(key) : status;
}

/**
 * O CODIGO NOMEADO DO SERVIDOR — e ele mora no CORPO, nao em `ApiError.code`.
 *
 * `ApiError.code` traz `http_400` para tudo que o servidor recusa com 400:
 * motivo curto, e-mail de confirmacao errado e senha fraca chegam com o MESMO
 * `code`. O identificador que separa os tres (`PLATFORM_PASSWORD_*`,
 * `PRIVILEGED_PASSWORD_WEAK`) vem no payload, e e por ele que a tela decide o
 * que dizer. Ligar pelo texto seria pior: a frase muda de redacao ou de idioma
 * e a tela passa a mostrar o erro generico exatamente quando existe uma lista
 * de requisitos acionavel para mostrar.
 */
function serverErrorCode(error: unknown): string | null {
  const payload =
    error instanceof ApiError && error.payload && typeof error.payload === "object"
      ? (error.payload as { code?: unknown })
      : null;
  return typeof payload?.code === "string" ? payload.code : null;
}

/** Requisitos que o servidor devolve junto com `PRIVILEGED_PASSWORD_WEAK`. */
function serverErrorRequirements(error: unknown): string[] {
  const payload =
    error instanceof ApiError && error.payload && typeof error.payload === "object"
      ? (error.payload as { requirements?: unknown })
      : null;
  return Array.isArray(payload?.requirements)
    ? payload.requirements.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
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

/**
 * O VALOR DE UM KPI, COM O TERCEIRO ESTADO A VISTA.
 *
 * Sao TRES estados e nao dois: `0` e um fato lido, `—` e "li e nao veio", e o
 * esqueleto e "ainda estou lendo". Antes o terceiro nao existia — durante a
 * carga a tela ja estampava o travessao, ou seja, afirmava uma falha de leitura
 * que ainda nao tinha acontecido. Com `refetchInterval` de 15s isso aparecia em
 * todo ciclo de reconexao.
 */
function KpiValue({
  loading,
  children,
}: {
  loading: boolean;
  children: ReactNode;
}) {
  return loading ? <Skeleton width={64} height={28} /> : <>{children}</>;
}

export function PlatformAccountsPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const {
    token,
    user,
    sessionVersion,
    authorizationRevision,
    revalidateAuthorization,
  } = useAuth();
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
  // Grants can be prepared before enabling traffic for each module.
  const visibleTenantTabs = useMemo(
    () =>
      PLATFORM_TENANT_TABS.filter(
        (tab) =>
          !(
            integrationsPolicy === "unavailable" &&
            (tab === "integrations" || tab === "data-health")
          ),
      ),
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
    /**
     * Verdadeiro so quando ESTA chamada gravou a senha. Num replay o servidor
     * devolve o tenant original e IGNORA a senha enviada — dizer "senha
     * definida" ali seria a tela afirmando uma escrita que nao aconteceu, e o
     * operador entregaria de viva-voz uma credencial que nao existe.
     */
    passwordSet: boolean;
    /** A senha gravada nasceu provisoria (vence em 72h) ou permanente. */
    passwordProvisional: boolean;
  } | null>(null);
  const [provisionPending, setProvisionPending] = useState(false);
  /** Bloco opcional da senha do dono: nasce fechado, e fechar limpa o campo. */
  const [ownerPasswordOpen, setOwnerPasswordOpen] = useState(false);
  const [live, setLive] = useState(false);
  const authorizationVerifiedRef = useRef<(() => void) | null>(null);
  const [feed, setFeed] = useState<ActivityEvent[]>([]);
  const [pulse, setPulse] = useState(0);
  const [peak, setPeak] = useState(0);
  const [avg, setAvg] = useState(0);
  const [universe, setUniverse] = useState(false);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const [outboxLoaded, setOutboxLoaded] = useState(false);

  // Portao unico do console cross-tenant, extraido para `section-access.js`
  // (`isPlatformConsoleAllowed`) e testado la. Era `Boolean(user?.isSuperAdmin)`
  // — um coador que qualquer valor truthy atravessa, inclusive a string
  // `"false"`, num campo que chega opcional do servidor e passa por JSON.
  const isSuper = isPlatformConsoleAllowed(user);
  const socketAllowed = Boolean(token && isSuper && !user?.supportSession);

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

  /**
   * A FILA DE FALHAS VISTA PELO RESUMO, NAO PELA PAGINA.
   *
   * A lista administrativa devolve no MAXIMO 100 envelopes e nunca disse
   * quantos existem. Em 29/08/2026 mediu-se a fila de producao: **71.024**
   * envelopes que o painel exibia como "100 grupos". Nao era arredondamento —
   * era a pagina se apresentando como o total, e o dono decidindo em cima
   * disso.
   *
   * `/dead-letter/summary` conta a fila inteira (`total`) e classifica o que
   * ela contem. `awaitingHumanGroups` conta casos manuais na parte examinada;
   * com `scanExhausted=false`, zero nao descreve o acervo inteiro. A faixa
   * tambem precisa saber se a limpeza esta habilitada antes de afirmar calma.
   */
  const deadLetterQuery = useQuery({
    queryKey: ["platform-background-dead-letter-summary"],
    queryFn: () => api.platformBackgroundDeadLetterSummary(token ?? ""),
    enabled: Boolean(token && isSuper),
    refetchInterval: 30_000,
  });

  const tenantsRead = platformReadPresentation(tenantsQuery);
  const overviewRead = platformReadPresentation(overviewQuery);
  const deadLetterRead = platformReadPresentation(deadLetterQuery);

  const tenants = useMemo(() => tenantsQuery.data ?? [], [tenantsQuery.data]);

  /**
   * SITUACAO COMERCIAL POR CLIENTE, NA LISTA.
   *
   * `/platform/tenants` devolve nome, slug e contagens — nada sobre dinheiro.
   * A situacao (`TRIAL`, `PAST_DUE`, `SUSPENSION_SCHEDULED`...) so existia
   * dentro da gaveta, na aba Plano, um cliente por vez. Uma consulta por conta,
   * com `staleTime` de um minuto, traz a escada comercial para a lista sem
   * inventar rota nenhuma.
   *
   * O custo e proporcional a carteira. Enquanto ela cabe numa tela isto e
   * honesto; um campo agregado em `/platform/tenants` e a costura que faltaria
   * do lado do servidor, e ela nao e desta frente.
   */
  const commercialQueries = useQueries({
    queries: tenants.map((tenant) => ({
      queryKey: ["platform-tenant-commercial", tenant.id],
      queryFn: () => api.platformTenantSubscription(token ?? "", tenant.id),
      enabled: Boolean(token && isSuper),
      staleTime: 60_000,
      retry: 1,
    })),
  });

  /**
   * `commercial` mapeia id -> resumo, e `null` significa "ainda nao sei" (ou
   * "falhei ao ler"). A lista precisa dessa diferenca: desenhar "sem plano"
   * para uma leitura que nao voltou seria a plataforma negando a assinatura de
   * um cliente que paga — o mesmo defeito que a contagem de contas ja teve.
   */
  const commercial = ((): Map<string, TenantCommercialSummary | null> => {
    /*
     * Sem `useMemo` de proposito. `useQueries` devolve um array NOVO a cada
     * render, entao ele nunca seria estavel como dependencia — memoizar exigiria
     * fabricar uma chave derivada e silenciar o `exhaustive-deps`, trocando um
     * loop de N iteracoes por uma regra desligada. A carteira cabe numa tela; o
     * laco custa menos que a mentira.
     */
    const now = Date.now();
    const map = new Map<string, TenantCommercialSummary | null>();
    tenants.forEach((tenant, index) => {
      const query = commercialQueries[index];
      map.set(
        tenant.id,
        query && query.isSuccess
          ? summarizeTenantCommercial(query.data, now)
          : null,
      );
    });
    return map;
  })();

  /** Quantos clientes exigem uma decisao comercial agora. */
  const attentionCount = Array.from(commercial.values()).filter((summary) =>
    demandsAttention(summary?.status ?? null),
  ).length;
  /**
   * `?? []` apaga a diferenca entre "vazio" e "nao sei". Este booleano guarda a
   * diferenca para os consumidores que precisam AFIRMAR alguma coisa sobre a
   * carteira de clientes — hoje o contador do cabecalho, que sem ele estampa
   * "0 contas" para uma leitura que nunca chegou.
   */
  const tenantsUnknown = tenantsRead.failed || tenantsRead.loading;

  // --- estado mutavel da animacao (refs p/ nao re-renderizar a cada batida) ---
  /**
   * O elemento onde os `--pu-*` estao declarados. A paleta e lida DELE, e nao
   * de `document.documentElement`: as variaveis da cena moram no escopo do
   * console, e ler da raiz devolveria vazio e cairia nos valores de emergencia
   * para sempre — um defeito silencioso, do tipo que so aparece quando alguem
   * troca um tom na folha e nada muda na tela.
   */
  const shellRef = useRef<HTMLDivElement | null>(null);
  const paletteRef = useRef<CanvasPalette>(readCanvasPalette(null));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparkRef = useRef<HTMLCanvasElement | null>(null);
  const sparkPainterRef = useRef<ReturnType<typeof createThroughputSparklinePainter> | null>(null);
  if (sparkPainterRef.current === null) {
    sparkPainterRef.current = createThroughputSparklinePainter();
  }
  useEffect(() => {
    const painter = sparkPainterRef.current;
    return () => painter?.dispose();
  }, [isSuper]);
  const glowRef = useRef<Map<string, number>>(new Map());
  const countRef = useRef<Map<string, number>>(new Map()); // total acumulado
  const recentRef = useRef<Map<string, number>>(new Map()); // atividade recente (decai)
  const tickRef = useRef<Map<string, number>>(new Map()); // reqs no segundo atual
  const particlesRef = useRef<Packet[]>([]);
  const historyRef = useRef<number[]>([]); // req/s por segundo p/ o sparkline
  const secondRef = useRef(0); // contador do segundo atual
  const coreFlashRef = useRef(0);
  // Acorda o laco da rede (ver "o laco anda por evento", abaixo). Quem tem
  // noticia (evento do socket, tema novo) chama; sem laco montado, nada faz.
  const canvasKickRef = useRef<() => void>(() => {});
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
      const initialPassword = form.ownerPassword.trim();
      const result = await api.provisionTenant(token ?? "", {
        name: form.name.trim(),
        ownerName: form.ownerName.trim(),
        ownerEmail: form.ownerEmail.trim(),
        branchName: form.branchName.trim() || undefined,
        onboardingRunId: run.onboardingRunId,
        /*
         * `undefined` e nao `""`: o DTO valida `@MinLength(8)` quando o campo
         * existe, entao uma string vazia seria RECUSADA em vez de cair no
         * caminho do convite. Ausente e a unica forma de dizer "nao defini
         * senha".
         */
        ...(initialPassword
          ? {
              ownerPassword: initialPassword,
              ownerPasswordRequireChange: form.ownerPasswordRequireChange,
            }
          : {}),
      });
      setError(null);
      setPendingRunId(null);
      clearProvisionRunKey(runStorage());
      setCreated({
        label: `${result.name} (${result.ownerEmail})`,
        // O recibo precisa dizer QUAL dos dois caminhos aconteceu: com senha
        // definida, o convite deixa de ser o unico jeito de entrar.
        passwordSet: Boolean(initialPassword) && !result.replayed,
        passwordProvisional: form.ownerPasswordRequireChange,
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
  /**
   * A CONTA ORFA, DEPOIS DE ENCONTRADA.
   *
   * O verdito era so uma FRASE, e a tela parava nela: o operador descobria que
   * existe uma conta que ele acreditava nao existir e nao tinha o que fazer
   * com a descoberta — `POST .../rollback` existia na API sem botao. Guardar a
   * linha (e nao so o texto) e o que permite oferecer o desfazer, e so quando
   * ha de fato um run a desfazer. `status` importa: um run ja `ROLLED_BACK`
   * nao precisa de botao nenhum.
   */
  const [foundRun, setFoundRun] = useState<{
    onboardingRunId: string;
    tenantName: string;
    ownerEmail: string;
    status: string;
  } | null>(null);
  const [rollbackReason, setRollbackReason] = useState("");
  const [rollbackConfirming, setRollbackConfirming] = useState(false);
  const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);

  async function inspectPendingRun() {
    if (!pendingRunId) return;
    setRunLookupPending(true);
    setRunVerdict(null);
    setFoundRun(null);
    setRollbackNotice(null);
    try {
      const run = await api.platformProvisionRun(token ?? "", pendingRunId);
      setRunVerdict(
        t("platformPage.accounts.provision.runFound", {
          name: run.tenantName,
          email: run.ownerEmail,
        }),
      );
      setFoundRun({
        onboardingRunId: run.onboardingRunId,
        tenantName: run.tenantName,
        ownerEmail: run.ownerEmail,
        status: run.status,
      });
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

  /**
   * O BOTAO QUE FALTAVA: desfazer um provisionamento que ninguem ativou.
   *
   * O servidor e quem julga se pode — dono ja ativado, onboarding concluido ou
   * qualquer dado operacional derrubam a operacao com 409 e uma frase que
   * explica QUAL sinal de vida barrou. A tela repete essa frase em vez de
   * traduzi-la para um generico: o motivo e a informacao mais util do erro.
   */
  const rollbackRun = useMutation({
    mutationFn: () => {
      if (!foundRun) throw new Error("no-run");
      return api.platformRollbackProvisionRun(
        token ?? "",
        foundRun.onboardingRunId,
        rollbackReason.trim(),
      );
    },
    onSuccess: (result) => {
      const outcome = provisionRollbackOutcome(result);
      setRollbackNotice(
        t(outcome.messageKey, {
          name: foundRun?.tenantName ?? "",
          users: outcome.deleted?.users ?? 0,
          branches: outcome.deleted?.branches ?? 0,
        }),
      );
      setRollbackConfirming(false);
      setFoundRun(null);
      setRollbackReason("");
      // A conta saiu (ou ja tinha saido): a chave daquele run cumpriu o papel
      // e a lista precisa ser reconsultada, senao a tela segue mostrando o que
      // acabou de deixar de existir.
      setPendingRunId(null);
      clearProvisionRunKey(runStorage());
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-overview"] });
    },
    onError: (err) => {
      setRollbackConfirming(false);
      setRollbackNotice(
        err instanceof ApiError
          ? err.message
          : t("platformPage.accounts.errors.provision"),
      );
    },
  });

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

  /**
   * ENTRAR COMO: UM FORMULARIO, NAO QUATRO CAIXAS DO NAVEGADOR.
   *
   * O fluxo antigo era `window.confirm` seguido de tres `window.prompt` e mais
   * um `window.confirm` — as unicas ocorrencias de `prompt` no app inteiro. Elas
   * tem tres defeitos que nenhum CSS conserta: nao mostram os quatro campos ao
   * mesmo tempo (quem estava preenchendo o terceiro nao via o que respondeu no
   * primeiro), nao deixam corrigir o que ja passou, e a caixa do navegador
   * anuncia o dominio em vez do que a acao faz. Numa acao que ENTRA na conta de
   * um cliente pago, "corrigir o que ja passou" nao e conforto: e a diferenca
   * entre um numero de chamado certo e um errado no registro de auditoria.
   *
   * O alvo mora no estado junto com o rascunho porque as duas coisas so fazem
   * sentido juntas — fechar a folha descarta as duas.
   */
  const [supportTarget, setSupportTarget] = useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);
  const [supportDraft, setSupportDraft] = useState({
    ticketId: "",
    reason: "",
    consentReference: "",
    consentGranted: false,
  });
  /** Alvo do link de recuperacao, enquanto a confirmacao esta aberta. */
  const [resetTarget, setResetTarget] = useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);

  /**
   * TROCA DIRETA DE SENHA, SEM LINK — os tres caminhos convivendo.
   *
   * O dono passou a poder definir a senha de qualquer usuario de qualquer
   * cliente aqui na gaveta. Os outros dois caminhos continuam: o convite de
   * provisionamento e o link de recuperacao. Nenhum substitui os outros — o
   * link e a saida quando o e-mail nao chega, e o convite e o unico caminho
   * para quem nunca entrou.
   *
   * A regra que faz esta acao ser honesta esta no RECIBO, nao no formulario:
   * `hadOwnCredential` separa "entregar a primeira credencial" de "TOMAR a
   * conta de alguem que ja estava dentro", e `notice.status` decide se a tela
   * pode ou nao dizer que o titular foi avisado. Sao os dois campos que mudam
   * o que o operador faz DEPOIS de clicar.
   */
  const [passwordTarget, setPasswordTarget] = useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);
  const [passwordDraft, setPasswordDraft] = useState({
    value: "",
    reason: "",
    confirmation: "",
    mustChangeOnFirstLogin: true,
  });
  const passwordEvaluation = evaluatePassword(passwordDraft.value, {
    privileged: true,
  });
  /**
   * Requisitos que o SERVIDOR recusou, quando ele recusa. A tela nao duplica a
   * politica: o medidor local orienta enquanto se digita, e a lista abaixo so
   * existe depois de um `PRIVILEGED_PASSWORD_WEAK` — com as frases que o proprio
   * servidor mandou. Duas reguas escritas em lugares diferentes divergem na
   * primeira mudanca; uma regua e um eco nao.
   */
  const [passwordRequirements, setPasswordRequirements] = useState<string[]>(
    [],
  );
  const [passwordError, setPasswordError] = useState<string | null>(null);
  /**
   * Recibo da troca. Ele NAO e "deu certo": e o que o servidor declarou ter
   * acontecido — se havia credencial antes (ou seja, se uma sessao viva foi
   * derrubada) e se o aviso ao titular saiu mesmo.
   */
  const [passwordReceipt, setPasswordReceipt] =
    useState<PlatformPasswordChange | null>(null);

  const setPassword = useMutation({
    mutationFn: (vars: { userId: string }) =>
      api.platformSetUserPassword(token ?? "", vars.userId, {
        password: passwordDraft.value,
        reason: passwordDraft.reason.trim(),
        confirmation: passwordDraft.confirmation.trim(),
        requireChange: passwordDraft.mustChangeOnFirstLogin,
      }),
    onSuccess: (result) => {
      /*
       * CONFIRMA PELO CORPO, NUNCA POR TER CHAMADO. `success: false` chega com
       * HTTP 200 e comemorar aqui repetiria o defeito do "Marcar resolvida" dos
       * alertas, que dava toast verde sobre `{resolved:false}`.
       */
      if (!result.success) {
        setPasswordError(t("platformPage.accounts.password.errors.refused"));
        return;
      }
      setPasswordRequirements([]);
      setPasswordError(null);
      setPasswordReceipt(result);
      setPasswordDraft({
        value: "",
        reason: "",
        confirmation: "",
        mustChangeOnFirstLogin: true,
      });
      void detailQuery.refetch();
    },
    onError: (err) => {
      setPasswordReceipt(null);
      /*
       * Ligado pelo `code`, nunca pelo texto: a frase do servidor pode mudar de
       * idioma ou de redacao sem aviso, e um `includes("senha fraca")` quebraria
       * calado — mostrando o erro generico justamente quando existe uma lista
       * de requisitos acionavel para mostrar.
       */
      const code = serverErrorCode(err);
      const requirements = serverErrorRequirements(err);
      setPasswordRequirements(code === "PRIVILEGED_PASSWORD_WEAK" ? requirements : []);
      const key = code
        ? ({
            PLATFORM_PASSWORD_REASON_REQUIRED:
              "platformPage.accounts.password.errors.reasonRequired",
            PLATFORM_PASSWORD_CONFIRMATION_MISMATCH:
              "platformPage.accounts.password.errors.confirmationMismatch",
            PRIVILEGED_PASSWORD_WEAK:
              "platformPage.accounts.password.errors.weak",
            PLATFORM_PASSWORD_TARGET_IS_PLATFORM_ACCOUNT:
              "platformPage.accounts.password.errors.platformAccount",
            PLATFORM_PASSWORD_STATE_CHANGED:
              "platformPage.accounts.password.errors.stateChanged",
          } as Record<string, string>)[code]
        : undefined;
      setPasswordError(
        key
          ? t(key)
          : err instanceof ApiError
            ? err.message
            : t("platformPage.accounts.password.errors.refused"),
      );
      if (code === "PLATFORM_PASSWORD_STATE_CHANGED") {
        void detailQuery.refetch();
      }
    },
  });

  /**
   * O botao de gravar so libera com os quatro: senha dentro da regra dura,
   * motivo com o minimo do servidor (12) e o e-mail do alvo repetido a mao.
   */
  const passwordReady =
    passwordEvaluation.canSubmit &&
    passwordDraft.reason.trim().length >= 12 &&
    Boolean(passwordTarget) &&
    passwordDraft.confirmation.trim().toLowerCase() ===
      passwordTarget?.email.toLowerCase();

  function openSupportSheet(user: { id: string; name: string; email: string }) {
    setActionMsg(null);
    setActionLink(null);
    setSupportDraft({
      ticketId: "",
      reason: "",
      consentReference: "",
      consentGranted: false,
    });
    setSupportTarget(user);
  }

  /**
   * O servidor exige os quatro; o botao so libera com os quatro. `trim` porque
   * espaco em branco nao e numero de chamado nem justificativa.
   */
  const supportReady =
    supportDraft.ticketId.trim().length > 0 &&
    supportDraft.reason.trim().length > 0 &&
    supportDraft.consentReference.trim().length > 0 &&
    supportDraft.consentGranted;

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

  /**
   * CONFIRMACAO EFEMERA VAI PARA O TOAST; SEGREDO NAO.
   *
   * "E-mail atualizado" e uma confirmacao que se le uma vez e some — era um
   * paragrafo verde que ficava na gaveta ate a proxima acao apaga-lo, e que em
   * lista longa aparecia fora da vista de quem clicou. O toast do sistema (8
   * telas ja usam) resolve os dois.
   *
   * O que NAO vai para o toast e o link de uso unico: ele e o unico exemplar do
   * segredo e precisa de um lugar estavel, selecionavel e com botao de copiar.
   * Um aviso que se apaga sozinho perderia o segredo junto.
   */
  const updateEmail = useMutation({
    mutationFn: (vars: { userId: string; email: string }) =>
      api.platformUpdateEmail(token ?? "", vars.userId, vars.email),
    onSuccess: () => {
      toast.success(t("platformPage.accounts.emailUpdated"));
      setEmailFor(null);
      setEmailValue("");
      void detailQuery.refetch();
    },
    onError: (err) =>
      toast.danger(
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
      toast.danger(
        err instanceof ApiError
          ? err.message
          : t("platformPage.accounts.errors.impersonate"),
      ),
  });

  /**
   * A LEITURA DA PALETA ACONTECE AQUI — uma vez, e depois so quando o tema muda.
   *
   * `getComputedStyle` obriga o navegador a resolver estilo pendente; chamado
   * dentro do laco de animacao, isso vira custo por quadro numa tela que ja
   * desenha centenas de particulas. Aqui ele roda no efeito e nas trocas de
   * tema, que sao eventos raros.
   *
   * `observeThemeChanges` cobre os tres caminhos (atributo `dark`, atributo
   * `light` e a media query sem carimbo); a razao de cada um esta no modulo.
   */
  useEffect(() => {
    if (!isSuper) return;
    const refresh = () => {
      paletteRef.current = readCanvasPalette(shellRef.current);
      // A rede parada guarda o ultimo quadro: com tema novo ela repinta.
      canvasKickRef.current();
    };
    refresh();
    return observeThemeChanges(refresh);
  }, [isSuper]);

  // --- socket dedicado: recebe `platform.activity` (sala platform, super-admin) ---
  useEffect(() => {
    if (!socketAllowed) return;
    // Mesma costura do RealtimeProvider: este socket e independente daquele e
    // reconectaria sozinho durante a auditoria, mexendo no indicador `live`.
    if (isQualityAuditMode()) return;
    const socket: Socket = io(config.realtimeUrl, {
      withCredentials: true,
      transports: ["websocket"],
      upgrade: false,
      autoConnect: false,
      reconnection: true,
      reconnectionDelay: 400,
    });
    // Server-side expiry disconnects the socket without automatic recovery.
    // Revalidate its cookie through the same barrier as RealtimeProvider.
    const recovery = createRealtimeAuthRecovery({
      revalidate: revalidateAuthorization,
      isConnected: () => socket.connected,
      connect: () => socket.connect(),
    });
    authorizationVerifiedRef.current = () => recovery.onAuthorizationVerified();
    socket.on("connect", () => setLive(false));
    socket.on("realtime.connected", () => {
      recovery.onAcknowledged();
      setLive(true);
    });
    socket.on("disconnect", (reason: string) => {
      setLive(false);
      recovery.onDisconnect(reason);
    });
    socket.on("connect_error", () => setLive(false));
    socket.on("realtime.error", (payload?: RealtimeAuthError) => {
      recovery.onError(payload);
      if (
        payload?.code === "SESSION_REVOKED" ||
        /sess[a\u00e3]o revogada/i.test(payload?.message ?? "")
      ) {
        emitAuthorizationInvalidated();
      }
      setLive(false);
    });
    const handleWake = () => recovery.reconnect();
    const handleVisibilityWake = () => {
      if (document.visibilityState === "visible") handleWake();
    };
    window.addEventListener("online", handleWake);
    document.addEventListener("visibilitychange", handleVisibilityWake);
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
        color: statusTone(paletteRef.current, a.status),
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
      // O pacote novo precisa de quadros para viajar ate o cliente.
      canvasKickRef.current();
    });
    socket.connect();
    return () => {
      recovery.dispose();
      authorizationVerifiedRef.current = null;
      window.removeEventListener("online", handleWake);
      document.removeEventListener("visibilitychange", handleVisibilityWake);
      socket.removeAllListeners();
      socket.disconnect();
      setLive(false);
    };
  }, [revalidateAuthorization, sessionVersion, socketAllowed]);

  useEffect(() => {
    authorizationVerifiedRef.current?.();
  }, [authorizationRevision]);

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
    sparkPainterRef.current?.paint(
      cv,
      solid(paletteRef.current.grid),
      historyRef.current,
      secondRef.current,
      Math.min(window.devicePixelRatio || 1, 2),
    );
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
    /*
     * O LACO ANDA POR EVENTO, NAO PARA SEMPRE (04/10/2026). Ele pedia um
     * quadro a cada vsync enquanto a pagina existisse — com a rede parada,
     * com o canvas fora da tela e, no app de mesa, com a janela escondida.
     * No MacBook Intel do dono cada quadro tambem recompoe a tela inteira na
     * GPU integrada. Agora ele anda:
     *  - enquanto houver o que mostrar: pacote viajando, clarao de cliente
     *    ou do nucleo apagando, atividade decaindo;
     *  - e por `AMBIENT_MS` depois de cada noticia (montar, tamanho novo,
     *    tema, voltar a tela, evento do socket) — a respiracao do nucleo e
     *    dos nos continua ai;
     *  - so com o canvas na tela e a pagina visivel.
     * Fora disso o ultimo quadro fica pintado (o canvas guarda o desenho), e
     * o proximo evento acorda o laco onde ele estava.
     */
    const AMBIENT_MS = 6_000;
    let ambientUntil = 0;
    let onScreen = true;
    const canRun = () =>
      running && onScreen && document.visibilityState !== "hidden";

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
      /*
       * A paleta e lida do ref UMA vez por quadro — uma leitura de propriedade,
       * nao `getComputedStyle`. Ler o ref dentro dos lacos internos custaria o
       * mesmo, mas amarrar aqui deixa explicito que o quadro inteiro pinta com
       * a MESMA paleta: se o tema trocar no meio do desenho, a troca aparece no
       * quadro seguinte, e nao com metade da cena de cada cor.
       */
      const palette = paletteRef.current;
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
        ctx.strokeStyle = withAlpha(palette.link, 0.15);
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
          ctx.strokeStyle = withAlpha(palette.link, 0.11);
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
          ctx.strokeStyle = withAlpha(palette.nodeFlash, n.flash * 0.5);
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        const breath = 0.5 + 0.5 * Math.sin(tsec * 1.4 + n.seed);
        ctx.beginPath();
        ctx.arc(n.x, n.y, base + 5 + n.act * 4, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(palette.nodeAura, 0.05 + n.act * 0.1);
        ctx.fill();
        const lum = 60 + n.act * 16 + breath * 4;
        ctx.beginPath();
        ctx.arc(n.x, n.y, base, 0, Math.PI * 2);
        ctx.fillStyle = nodeBodyColor(palette.nodeBody, lum);
        ctx.fill();
        ctx.strokeStyle = withAlpha(palette.nodeRing, 0.25);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = "600 10px ui-sans-serif, system-ui";
        ctx.textAlign = "center";
        ctx.fillStyle = withAlpha(palette.nodeLabel, 0.45 + n.act * 0.45);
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
      g.addColorStop(0, withAlpha(palette.coreGlow, 0.3));
      g.addColorStop(1, withAlpha(palette.coreGlow, 0));
      ctx.beginPath();
      ctx.arc(core.x, core.y, cr + 34, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(core.x, core.y, cr, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(palette.coreRing, 0.55);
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
      cg.addColorStop(0, solid(palette.coreIn));
      cg.addColorStop(1, solid(palette.coreOut));
      ctx.beginPath();
      ctx.arc(core.x, core.y, cr - 6, 0, Math.PI * 2);
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.fillStyle = withAlpha(palette.coreMark, 0.92);
      ctx.font = "700 11px ui-sans-serif, system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("OS", core.x, core.y + 0.5);
      ctx.textBaseline = "alphabetic";

      // suaviza o glow dos nos usados pelo flash do feed
      glowRef.current.forEach((v, k) => glowRef.current.set(k, v * 0.94));

      // Ainda ha o que mostrar? (ver "o laco anda por evento", acima)
      let settling =
        particlesRef.current.length > 0 || coreFlashRef.current > 0.01;
      nodes.forEach((n) => {
        if (n.flash > 0.01 || n.act > 0.01) settling = true;
      });
      glowRef.current.forEach((v) => {
        if (v > 0.01) settling = true;
      });
      if (canRun() && (settling || performance.now() < ambientUntil)) {
        raf = requestAnimationFrame(draw);
      } else raf = 0;
    };
    const kick = () => {
      ambientUntil = performance.now() + AMBIENT_MS;
      if (raf !== 0 || !canRun()) return;
      // O tempo parado nao conta como quadro: sem isto o primeiro `dt`
      // apagaria de uma vez os claroes da noticia que acordou o laco.
      lastTs = performance.now();
      raf = requestAnimationFrame(draw);
    };
    canvasKickRef.current = kick;
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") kick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const resizeObserver =
      typeof ResizeObserver === "function" ? new ResizeObserver(kick) : null;
    resizeObserver?.observe(canvas);
    const screenObserver =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver((entries) => {
            onScreen = entries.some((entry) => entry.isIntersecting);
            if (onScreen) kick();
          })
        : null;
    screenObserver?.observe(canvas);
    kick();

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      canvasKickRef.current = () => {};
      document.removeEventListener("visibilitychange", onVisibility);
      resizeObserver?.disconnect();
      screenObserver?.disconnect();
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

  /**
   * A senha do dono e OPCIONAL, e a validacao respeita isso: vazia nao bloqueia
   * nada e cai no convite de sempre. Preenchida, ela precisa passar na mesma
   * regra dura da tela de ativacao (o dono E uma conta privilegiada) — deixar
   * o operador enviar uma senha que o servidor vai recusar so gastaria uma
   * viagem e uma tentativa do run.
   */
  const ownerPasswordEvaluation = evaluatePassword(form.ownerPassword, {
    privileged: true,
  });
  const ownerPasswordUsable =
    form.ownerPassword.trim().length === 0 || ownerPasswordEvaluation.canSubmit;

  const valid =
    form.name.trim().length >= 2 &&
    form.ownerName.trim().length >= 2 &&
    /.+@.+\..+/.test(form.ownerEmail) &&
    ownerPasswordUsable;

  const ov = overviewQuery.data;
  // Zero e um fato lido; travessao e "nao li". Ver `platform-kpi.ts` para o
  // defeito de precedencia que fazia os dois virarem a mesma coisa.
  //
  // Corrigir a precedencia nao bastava: `dash` so recebe o valor, entao
  // "carregando" e "falhou" chegavam nele como o MESMO `undefined` e viravam o
  // mesmo travessao mudo. Os tres estados agora se separam fora dela — o
  // travessao continua sendo "nao li", e o motivo aparece na faixa.
  const dash = platformKpiValue;

  /**
   * "ESTA TUDO BEM?" — A PRIMEIRA PERGUNTA, RESPONDIDA PRIMEIRO.
   *
   * A pagina abria com seis numeros de peso igual e, logo abaixo, uma pilha de
   * erros tecnicos. Nenhum dos dois responde a pergunta que o dono faz ao abrir
   * a tela; ele tinha que montar a resposta na cabeca, somando o que enxergava.
   *
   * A ordem de precedencia aqui e a ordem de gravidade REAL, e o primeiro degrau
   * e o mais importante: quando a leitura falha, a faixa NAO pode dizer "tudo
   * estavel". Silencio por ausencia de dado e a mentira mais facil de cometer
   * numa tela de monitoramento — e a mais cara, porque ela e consumida de
   * relance, sem conferencia.
   *
   * `pending` existe para separar "ainda chegando" de "nao ha nada": os dois
   * desenham a faixa quieta, mas so um deles pode afirmar que esta tudo bem.
   */
  // Count actionable groups separately from historical receipts. A partial
  // inventory or disabled cleanup cannot support a global "all clear".
  const dlq = deadLetterQuery.data;
  const deadLetterCount = dlq?.awaitingHumanGroups ?? 0;
  const readFailed = overviewRead.failed || tenantsRead.failed || deadLetterRead.failed;
  const readPending =
    overviewRead.loading ||
    tenantsRead.loading ||
    deadLetterRead.loading;
  const verdict = platformOverviewVerdict({
    commercialAttention: attentionCount,
    readFailed,
    readPending,
    deadLetter: dlq,
  });
  const verdictTone = verdict.tone;

  return (
    <div
      ref={shellRef}
      className="pc-shell"
      data-ui-version="2"
      data-density="comfortable"
    >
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
        {/*
          FAIXA DE VEREDITO. `role="status"` e nao `role="alert"`: ela e um
          resumo permanente que muda sozinho a cada 15s, e `alert` interromperia
          o leitor de tela a cada ciclo. O estado nunca viaja so na cor — a
          palavra e o icone dizem o mesmo, e e por isso que existe um `<strong>`
          em todos os degraus.
        */}
        <section
          className={`pc-verdict is-${verdictTone}`}
          role="status"
          aria-live="polite"
          aria-label={t("platformPage.accounts.verdict.aria")}
        >
          <span className="pc-verdict-mark" aria-hidden="true">
            {verdictTone === "danger" ? (
              <ShieldAlert size={20} />
            ) : verdictTone === "warning" ? (
              <AlertTriangle size={20} />
            ) : verdictTone === "success" ? (
              <ShieldCheck size={20} />
            ) : (
              <Activity size={20} />
            )}
          </span>
          <div className="pc-verdict-text">
            <strong>
              {t(`platformPage.accounts.verdict.${verdict.key}`)}
            </strong>
            <span>
              {t(`platformPage.accounts.verdict.${verdict.key}Sub`)}
            </span>
          </div>
          {/*
            Os fatos ficam FORA da frase para poderem ser lidos sozinhos, e cada
            um carrega o proprio numero. Sem numero eles seriam decoracao.
          */}
          <div className="pc-verdict-facts">
            {attentionCount > 0 && (
              <a className="pc-verdict-fact is-warning" href="#pc-wallet">
                <Wallet size={14} aria-hidden="true" />
                {t("platformPage.accounts.verdict.factCommercial", {
                  count: attentionCount,
                })}
              </a>
            )}
            {deadLetterCount > 0 && (
              <a className="pc-verdict-fact is-warning" href="#pc-action-zone">
                <ShieldAlert size={14} aria-hidden="true" />
                {t("platformPage.accounts.verdict.factQueue", {
                  count: deadLetterCount,
                })}
              </a>
            )}
            {!readFailed && dlq && dlq.total > 0 && deadLetterCount === 0 && (
              <a className="pc-verdict-fact is-warning" href="#pc-action-zone">
                <Activity size={14} aria-hidden="true" />
                {t("platformPage.accounts.verdict.factHistory", { count: dlq.total })}
              </a>
            )}
            {verdict.key === "calm" && (
              <span className="pc-verdict-fact is-success">
                <ShieldCheck size={14} aria-hidden="true" />
                {t("platformPage.accounts.verdict.factNothing")}
              </span>
            )}
          </div>
        </section>

        {/* KPI STRIP */}
        <section className="pc-kpis" aria-busy={overviewRead.loading}>
          {/*
            `MetricCard` do Design System no lugar da copia manual do markup
            `ds-metric`: era a mesma estrutura reescrita seis vezes, e qualquer
            melhoria do cartao canonico passava longe desta tela.

            `Skeleton` enquanto a leitura nao chegou. O travessao continua
            significando "nao li" DEPOIS que a carga terminou; durante a carga
            ele nao dizia nada e ocupava o lugar da resposta.
          */}
          <MetricCard
            label={t("platformPage.accounts.kpis.clients")}
            icon={<Building2 size={15} />}
            value={
              <KpiValue loading={overviewRead.loading}>
                {dash(ov?.tenants)}
              </KpiValue>
            }
            sub={t("platformPage.accounts.kpis.clientsSub")}
          />
          <MetricCard
            label={t("platformPage.accounts.kpis.users")}
            icon={<Users size={15} />}
            value={
              <KpiValue loading={overviewRead.loading}>
                {dash(ov?.users)}
              </KpiValue>
            }
            sub={t("platformPage.accounts.kpis.usersSub")}
          />
          <MetricCard
            label={t("platformPage.accounts.kpis.branches")}
            icon={<GitBranch size={15} />}
            value={
              <KpiValue loading={overviewRead.loading}>
                {dash(ov?.branches)}
              </KpiValue>
            }
            sub={t("platformPage.accounts.kpis.branchesSub")}
          />
          <MetricCard
            label={t("platformPage.accounts.kpis.openSessions")}
            icon={<Activity size={15} />}
            value={
              <KpiValue loading={overviewRead.loading}>
                {dash(ov?.openSessions)}
              </KpiValue>
            }
            sub={t("platformPage.accounts.kpis.openSessionsSub")}
          />
          <MetricCard
            label={t("platformPage.accounts.kpis.openRegisters")}
            icon={<CreditCard size={15} />}
            value={
              <KpiValue loading={overviewRead.loading}>
                {dash(ov?.openRegisters)}
              </KpiValue>
            }
            sub={t("platformPage.accounts.kpis.openRegistersSub")}
          />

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
        {overviewRead.failed && (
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

        {/*
          A CARTEIRA VEM ANTES DA REDE NEURAL.

          Ate aqui o lugar mais nobre da pagina — logo abaixo dos numeros — era
          da fila de mortos, com erro tecnico cru repetido dezenas de vezes; e a
          lista de clientes vivia espremida na coluna estreita ao lado do
          canvas, ordenada por requisicoes por segundo. Ou seja: a tela abria
          respondendo "quais jobs falharam" quando a pergunta do dono e "quem
          sao meus clientes e como eles estao".

          A carteira sobe para ca, em largura inteira, e traz a escada comercial
          junto. A rede neural continua na pagina, inteira, uma secao abaixo:
          ela e boa e o dono gosta dela — so nao e a primeira pergunta.
        */}
        <section
          id="pc-wallet"
          className="pc-wallet"
          aria-labelledby="pc-wallet-title"
        >
          <div className="ds-card pc-clients">
            <div className="pc-clients-head">
              <div className="pc-clients-title">
                <span id="pc-wallet-title">
                  {t("platformPage.accounts.clients.title")}
                </span>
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
              {tenantsRead.loading ? (
                /*
                  Tres linhas de esqueleto no lugar da palavra "Carregando".
                  A palavra nao dizia quantos clientes viriam nem onde eles
                  cairiam; o esqueleto reserva o espaco e a lista nao pula
                  quando a leitura chega.
                */
                <div className="pc-clients-skeleton" aria-hidden="true">
                  <Skeleton height={64} radius={14} />
                  <Skeleton height={64} radius={14} />
                  <Skeleton height={64} radius={14} />
                </div>
              ) : tenantsRead.failed ? (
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
                  icon={<Building2 size={26} />}
                  title={t("platformPage.accounts.clients.emptyTitle")}
                  description={t("platformPage.accounts.clients.emptyBody")}
                />
              ) : (
                ranking.map((c) => {
                  const money = commercial.get(c.id) ?? null;
                  return (
                    <button
                      type="button"
                      className="pc-client"
                      key={c.id}
                      onClick={() => openTenant(c.id)}
                    >
                      <span className="pc-avatar" aria-hidden="true">
                        {initials(c.name)}
                      </span>
                      <div className="pc-client-main">
                        <div className="pc-client-name">
                          <span>{c.name}</span>
                          {/*
                            O ponto verde sozinho era estado SO por cor — e nem
                            cor era, para quem nao distingue vermelho de verde:
                            era um caractere `●` sem nome. O selo tem palavra.
                          */}
                          {c.live && (
                            <Badge tone="success" dot className="pc-client-live">
                              {t("platformPage.accounts.clients.liveNow")}
                            </Badge>
                          )}
                          {/*
                            A ESCADA COMERCIAL NA LISTA. `money === null` e
                            "ainda nao sei" e desenha um esqueleto: afirmar
                            "sem plano" para uma leitura que nao voltou seria a
                            plataforma negando a assinatura de quem paga.
                          */}
                          {money ? (
                            <Badge tone={money.tone} className="pc-client-plan">
                              {t(money.labelKey)}
                            </Badge>
                          ) : (
                            <Skeleton width={72} height={18} radius={999} />
                          )}
                        </div>
                        <div className="pc-client-meta">
                          {t("platformPage.accounts.clients.meta", {
                            slug: c.slug,
                            users: c.users,
                            branches: c.branches,
                          })}
                          {/*
                            Dias ate o corte: um numero que muda a ordem do dia
                            do dono. Negativo = a data ja passou, e isso e dito
                            com outra frase em vez de um sinal de menos.
                          */}
                          {money?.daysToCut !== null &&
                            money?.daysToCut !== undefined && (
                              <span
                                className={
                                  money.daysToCut <= 0
                                    ? "pc-client-cut is-overdue"
                                    : money.daysToCut <= 7
                                      ? "pc-client-cut is-soon"
                                      : "pc-client-cut"
                                }
                              >
                                {money.daysToCut <= 0
                                  ? t(
                                      "platformPage.accounts.clients.cutOverdue",
                                      { count: Math.abs(money.daysToCut) },
                                    )
                                  : t("platformPage.accounts.clients.cutIn", {
                                      count: money.daysToCut,
                                    })}
                              </span>
                            )}
                        </div>
                        <div
                          className="pc-client-bar"
                          role="img"
                          aria-label={t(
                            "platformPage.accounts.clients.barAria",
                            { count: c.count },
                          )}
                        >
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
                  );
                })
              )}
            </div>
          </div>
        </section>

        {/*
          ZONA DE ACAO. O SILENCIO E O NORMAL.

          A fila de mortos passa a viver aqui, depois da carteira. O painel ja
          desenha bem o estado vazio; o que estava errado era a POSICAO — um
          bloco que na maior parte do tempo nao tem nada a dizer ocupava o
          segundo lugar da pagina e, quando tinha, empilhava cem grupos iguais
          entre o dono e o que ele veio ver.
        */}
        {/*
          ZONA DE ACAO. O SILENCIO E O NORMAL — E ELE E BONITO.

          Regra de exibicao, na ordem: se nada exige uma pessoa E a varredura
          terminou, o bloco NAO aparece; sobra uma linha discreta dizendo que a
          fila esta em dia. Esse e o estado permanente depois da faxina, e um
          painel cinza vazio ocupando o quarto lugar da pagina para dizer "nada
          aqui" e pior do que nao dizer nada.

          Quando sobra algo, aparece SO o que sobrou, com o motivo em portugues.
          E o painel de resolucao manual — que hoje responde 403 porque
          `BACKGROUND_JOBS_DISCARD_ENABLED=false` nos quatro servicos — so entra
          quando `automatic.enabled` disser que o descarte esta habilitado.
          Botao que existe e recusa e pior que botao ausente: ele gasta a
          confianca de quem clicou e nao entrega nada.
        */}
        <section
          id="pc-action-zone"
          className="pc-action-zone"
          aria-labelledby="pc-action-zone-title"
        >
          <h2 className="ros-sr-only" id="pc-action-zone-title">
            {t("platformPage.accounts.queue.sectionTitle")}
          </h2>
          {deadLetterRead.failed ? (
            <div className="pc-clients-error" role="alert">
              <strong>{t("platformPage.accounts.queue.readFailed")}</strong>
              {deadLetterQuery.error instanceof Error && (
                <span>{deadLetterQuery.error.message}</span>
              )}
              <button
                type="button"
                onClick={() => void deadLetterQuery.refetch()}
              >
                {t("common.retry")}
              </button>
            </div>
          ) : deadLetterRead.loading ? (
            <Skeleton height={44} radius={14} />
          ) : dlq && dlq.awaitingHumanGroups === 0 && dlq.scanExhausted ? (
            /*
              O ESTADO NORMAL. Uma linha, com o numero da fila real ao lado —
              porque "em dia" com 71 mil envelopes ainda na fila e uma frase que
              precisa do numero para nao soar como desconhecimento.
            */
            <p className="pc-queue-calm" role="status">
              <ShieldCheck size={15} aria-hidden="true" />
              {t("platformPage.accounts.queue.calm", { count: dlq.total })}
              <StandaloneHelpEntry
                audience="platform"
                pageId="platform.accounts"
                compact
              />
            </p>
          ) : (
            <div className="ds-card pc-queue-card">
              <div className="pc-queue-head">
                <div>
                  <span className="pc-kicker">
                    {t("platformPage.accounts.queue.kicker")}
                  </span>
                  <strong>
                    {t("platformPage.accounts.queue.awaiting", {
                      count: dlq?.awaitingHumanGroups ?? 0,
                    })}
                  </strong>
                </div>
                <StandaloneHelpEntry
                  audience="platform"
                  pageId="platform.accounts"
                  compact
                />
              </div>

              {/*
                O PISO, DITO COMO PISO. `scanExhausted: false` significa que a
                varredura parou no orcamento: o numero acima e "pelo menos
                isso", nunca o total. Fingir precisao aqui faria o dono
                encerrar o assunto com trabalho ainda escondido atras do
                limite da varredura.
              */}
              {dlq && !dlq.scanExhausted && (
                <p className="pc-queue-floor" role="status">
                  {t("platformPage.accounts.queue.floorOnly", {
                    scanned: dlq.scannedEnvelopes,
                    total: dlq.total,
                  })}
                </p>
              )}

              {dlq && !dlq.automatic.enabled && (
                <p className="pc-queue-manual" role="status">
                  <AlertTriangle size={14} aria-hidden="true" />
                  {t("platformPage.accounts.queue.automaticOff")}
                </p>
              )}

              <ul className="pc-queue-reasons">
                {Object.entries(dlq?.awaitingHumanReasons ?? {})
                  .filter(([, count]) => count > 0)
                  .map(([reason, count]) => (
                    <li
                      key={reason}
                      className={
                        reason === "MONEY"
                          ? "pc-queue-reason is-money"
                          : "pc-queue-reason"
                      }
                    >
                      {/*
                        DINHEIRO E O UNICO QUE PEDE ACAO IMEDIATA, e por isso e
                        o unico com destaque proprio. Dar o mesmo peso a todos
                        os motivos e o que faz o operador parar de olhar.
                      */}
                      <Badge
                        tone={reason === "MONEY" ? "danger" : "warning"}
                        dot
                      >
                        {t(`platformPage.accounts.queue.reasons.${reason}`, {
                          defaultValue: reason,
                        })}
                      </Badge>
                      <span>
                        {t("platformPage.accounts.queue.reasonCount", { count })}
                      </span>
                    </li>
                  ))}
              </ul>

              {dlq && Object.keys(dlq.byJob).length > 0 && (
                <ul className="pc-queue-jobs">
                  {Object.entries(dlq.byJob)
                    .slice(0, 6)
                    .map(([job, totals]) => (
                      <li key={job}>
                        <code>{job}</code>
                        <span>
                          {t("platformPage.accounts.queue.jobTotals", {
                            envelopes: totals.envelopes,
                            groups: totals.groups,
                          })}
                        </span>
                      </li>
                    ))}
                </ul>
              )}

              {/*
                O painel de resolucao manual so existe quando o servidor diz que
                o descarte esta habilitado. Ate 29/08/2026 ele aparecia sempre e
                o botao "Resolver grupo" respondia 403 — nunca funcionou para o
                dono uma unica vez.
              */}
              {dlq?.automatic.enabled ? (
                <BackgroundJobsDeadLetterPanel token={token ?? ""} />
              ) : (
                <p className="pc-queue-locked" role="status">
                  {t("platformPage.accounts.queue.resolveLocked")}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="ds-card" aria-label={t("platformPage.outbox.title")}>
          <Button
            aria-expanded={outboxOpen}
            aria-controls="pc-outbox-disposition"
            onClick={() => {
              setOutboxLoaded(true);
              setOutboxOpen((open) => !open);
            }}
          >
            {t("platformPage.outbox.title")}
          </Button>
          {/* Keep a sent intent alive when collapsed; initial opening only loads code. */}
          <div id="pc-outbox-disposition" hidden={!outboxOpen}>
            {outboxLoaded && (
              <Suspense fallback={<p role="status">{t("platformPage.outbox.loading")}</p>}>
                <OutboxNotificationDispositionPanel />
              </Suspense>
            )}
          </div>
        </section>

        {/* ATIVIDADE AO VIVO — rebaixada, inteira */}
        <section className="pc-grid">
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
                {/*
                  Era um `<button className="pc-universe-btn">` com geometria
                  propria: outro raio, outra altura, outro foco. O botao
                  canonico traz o alvo de toque e o anel de foco do sistema de
                  graca — e some da folha uma copia a mais para manter.
                */}
                <Button
                  size="sm"
                  icon={<OrbitIcon size={15} />}
                  onClick={() => setUniverse(true)}
                  title={t("platformPage.accounts.monitor.exploreTitle")}
                >
                  {t("platformPage.accounts.monitor.explore")}
                </Button>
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
              {/*
                As tres cores da legenda estavam escritas a mao no `style` de
                cada ponto — `hsl(...)` cravado no TSX, fora do sistema e igual
                nos dois temas. Agora sao classes, e a folha resolve pelos
                tokens semanticos.
              */}
              <div className="pc-legend">
                <span>
                  <span className="pc-legend-dot is-2xx" aria-hidden="true" />
                  2xx
                </span>
                <span>
                  <span className="pc-legend-dot is-4xx" aria-hidden="true" />
                  4xx
                </span>
                <span>
                  <span className="pc-legend-dot is-5xx" aria-hidden="true" />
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
                          className={`pc-log-status ${statusBandClass(e.status)}`}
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

              {/*
                A SEGUNDA METADE DA DOR: "eu crio uma conta, nao crio com
                senha".

                Este bloco e opcional e nasce FECHADO, e as duas coisas
                importam. Fechado porque o caminho de sempre — convite de uso
                unico por e-mail — continua sendo o certo na maioria das vezes;
                opcional porque a alternativa (campo de senha sempre a vista)
                convidaria a definir credencial de cliente por habito, e isso
                faria dois humanos conhecerem o mesmo segredo sem necessidade.

                Aberto, ele resolve o caso real: o operador esta ao telefone com
                o dono do restaurante e entrega a senha de viva-voz na mesma
                conversa em que abriu a conta.
              */}
              <div className="pc-owner-password">
                <Toggle
                  checked={ownerPasswordOpen}
                  onChange={(open) => {
                    setOwnerPasswordOpen(open);
                    // Fechar LIMPA o campo. Um segredo digitado e escondido
                    // continuaria sendo enviado, e o operador acharia que
                    // desistiu dele.
                    if (!open) setForm({ ...form, ownerPassword: "" });
                  }}
                  label={t("platformPage.accounts.provision.setPasswordNow")}
                  description={t(
                    "platformPage.accounts.provision.setPasswordNowHint",
                  )}
                />

                {ownerPasswordOpen && (
                  <div className="pc-owner-password-body">
                    <Field
                      label={t("platformPage.accounts.provision.passwordLabel")}
                      htmlFor="platform-owner-password"
                      hint={t(
                        `platformPage.accounts.password.strength.${ownerPasswordEvaluation.level}`,
                      )}
                    >
                      <Input
                        id="platform-owner-password"
                        type="password"
                        autoComplete="new-password"
                        value={form.ownerPassword}
                        onChange={(e) =>
                          setForm({ ...form, ownerPassword: e.target.value })
                        }
                      />
                    </Field>
                    {/* Mesmo medidor da troca de senha e da tela de ativacao:
                        uma regua so para a mesma politica. */}
                    <progress
                      className="pc-password-meter"
                      max={ownerPasswordEvaluation.totalSteps}
                      value={ownerPasswordEvaluation.filledSteps}
                      aria-label={t(
                        "platformPage.accounts.password.meterAria",
                      )}
                    />
                    <Toggle
                      checked={form.ownerPasswordRequireChange}
                      onChange={(checked) =>
                        setForm({
                          ...form,
                          ownerPasswordRequireChange: checked,
                        })
                      }
                      label={t(
                        "platformPage.accounts.password.mustChangeLabel",
                      )}
                      description={t(
                        "platformPage.accounts.provision.requireChangeHint",
                      )}
                    />
                    <p className="pc-owner-password-note">
                      {t("platformPage.accounts.provision.passwordCoexists")}
                    </p>
                  </div>
                )}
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
                      {/*
                        A DESCOBERTA GANHOU SAIDA. Ate aqui a tela dizia "esta
                        conta existe" e terminava a frase; desfazer exigia
                        acesso ao banco. O bloco so aparece com um run VIVO em
                        maos — `ROLLED_BACK` nao precisa de botao — e o motivo
                        e obrigatorio porque ele vai para o journal do run.
                      */}
                      {foundRun && foundRun.status !== "ROLLED_BACK" && (
                        <span className="pc-run-rollback">
                          <label htmlFor="pc-rollback-reason">
                            {t(
                              "platformPage.accounts.provision.rollbackReasonLabel",
                            )}
                          </label>
                          <input
                            id="pc-rollback-reason"
                            type="text"
                            value={rollbackReason}
                            maxLength={ROLLBACK_REASON_MAX}
                            disabled={rollbackRun.isPending}
                            placeholder={t(
                              "platformPage.accounts.provision.rollbackReasonPlaceholder",
                            )}
                            onChange={(event) =>
                              setRollbackReason(event.target.value)
                            }
                          />
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            icon={<Undo2 size={14} />}
                            disabled={
                              rollbackRun.isPending ||
                              !canRequestProvisionRollback(rollbackReason)
                            }
                            onClick={() => setRollbackConfirming(true)}
                          >
                            {t("platformPage.accounts.provision.rollbackCta")}
                          </Button>
                          <span className="pc-run-rollback-hint">
                            {t("platformPage.accounts.provision.rollbackHint")}
                          </span>
                        </span>
                      )}
                      {rollbackNotice && (
                        <span className="pc-run-verdict" role="status">
                          {rollbackNotice}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              )}

              <DialogPresence>{rollbackConfirming && foundRun && (
                <ConfirmDialog
                  tone="danger"
                  icon={<Undo2 size={20} />}
                  title={t(
                    "platformPage.accounts.provision.rollbackConfirmTitle",
                  )}
                  description={t(
                    "platformPage.accounts.provision.rollbackConfirmBody",
                    { name: foundRun.tenantName, email: foundRun.ownerEmail },
                  )}
                  consequences={[
                    t("platformPage.accounts.provision.rollbackWipesAccount"),
                    t("platformPage.accounts.provision.rollbackInviteDies"),
                    t("platformPage.accounts.provision.rollbackRefusesLife"),
                  ]}
                  footnote={t(
                    "platformPage.accounts.provision.rollbackFootnote",
                  )}
                  confirmLabel={t(
                    "platformPage.accounts.provision.rollbackConfirmAction",
                  )}
                  busy={rollbackRun.isPending}
                  onClose={() => setRollbackConfirming(false)}
                  onConfirm={() => rollbackRun.mutate()}
                />
              )}</DialogPresence>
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
                  {/*
                    A senha so e anunciada quando ESTA chamada a gravou. Num
                    replay o servidor devolve a conta original e ignora a senha
                    enviada — anunciar ali mandaria o operador ditar de
                    viva-voz uma credencial que nao existe.
                  */}
                  {created.passwordSet && (
                    <span className="pc-provision-password-set">
                      {t(
                        created.passwordProvisional
                          ? "platformPage.accounts.provision.passwordSetProvisional"
                          : "platformPage.accounts.provision.passwordSetPermanent",
                      )}
                    </span>
                  )}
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
      <DialogPresence>{openTenantId &&
        createPortal(
          <div
            className="pc-drawer-backdrop"
            data-ui-version="2"
            data-ui-scope="portal"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) closeTenant();
            }}
          >
            <DialogSurface as="div"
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
                                    t("platformPage.accounts.drawer.noRole")}
                                </span>
                                {/*
                                  `{u.status}` cru estampava ACTIVE / INVITED /
                                  DISABLED em caixa alta e em ingles, na tela de
                                  quem fala portugues. O selo traduz e da FORMA
                                  ao estado — nao so cor, que e o que o contrato
                                  de acessibilidade cobra.
                                */}
                                <Badge
                                  tone={userStatusTone(u.status)}
                                  dot
                                  className="pc-user-status"
                                >
                                  {userStatusLabel(t, u.status)}
                                </Badge>
                              </div>
                              <div className="pc-user-actions">
                                {/*
                                  O BOTAO NAO SOME MAIS QUANDO A CAPABILITY
                                  ESTA OFF.

                                  A aba Impacto manda usar "Entrar como" no
                                  Resumo. Com `IMPERSONATION_ENABLED=false` —
                                  que e o estado de producao — o botao
                                  simplesmente nao existia, e a tela ficava
                                  mandando apertar algo que ela mesma escondia.
                                  Sumir tambem apaga a informacao: quem nao
                                  conhece SUP-01 conclui que a plataforma nao
                                  tem o poder, quando ela tem e ele esta
                                  deliberadamente fechado neste release.

                                  Desabilitado COM o motivo a vista diz as duas
                                  coisas de uma vez: existe, e esta fechado por
                                  decisao de release. `title` carrega o motivo
                                  para o ponteiro e para o leitor de tela.
                                */}
                                <Button
                                  size="sm"
                                  icon={<LogIn size={14} />}
                                  disabled={
                                    !releaseCapabilities.IMPERSONATION_ENABLED ||
                                    impersonate.isPending
                                  }
                                  title={
                                    releaseCapabilities.IMPERSONATION_ENABLED
                                      ? undefined
                                      : t(
                                          "platformPage.accounts.drawer.impersonateOff",
                                        )
                                  }
                                  onClick={() =>
                                    openSupportSheet({
                                      id: u.id,
                                      name: u.name,
                                      email: u.email,
                                    })
                                  }
                                >
                                  {t("platformPage.accounts.drawer.impersonate")}
                                </Button>
                                <Button
                                  size="sm"
                                  icon={<Lock size={14} />}
                                  onClick={() => {
                                    setEmailFor(null);
                                    setActionMsg(null);
                                    setActionLink(null);
                                    setPasswordDraft({
                                      value: "",
                                      reason: "",
                                      confirmation: "",
                                      mustChangeOnFirstLogin: true,
                                    });
                                    setPasswordRequirements([]);
                                    setPasswordError(null);
                                    setPasswordReceipt(null);
                                    setPasswordTarget({
                                      id: u.id,
                                      name: u.name,
                                      email: u.email,
                                    });
                                  }}
                                >
                                  {t("platformPage.accounts.drawer.setPassword")}
                                </Button>
                                <Button
                                  size="sm"
                                  icon={<KeyRound size={14} />}
                                  disabled={resetPending}
                                  onClick={() => {
                                    setEmailFor(null);
                                    setActionMsg(null);
                                    setActionLink(null);
                                    setResetTarget({
                                      id: u.id,
                                      name: u.name,
                                      email: u.email,
                                    });
                                  }}
                                >
                                  {t("platformPage.accounts.drawer.password")}
                                </Button>
                                <Button
                                  size="sm"
                                  icon={<Mail size={14} />}
                                  aria-expanded={emailFor === u.id}
                                  onClick={() => {
                                    setEmailFor(
                                      emailFor === u.id ? null : u.id,
                                    );
                                    setEmailValue(u.email);
                                    setActionMsg(null);
                                    setActionLink(null);
                                  }}
                                >
                                  {t("platformPage.accounts.drawer.email")}
                                </Button>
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
                                {/*
                                  O campo era um `<input>` pelado, sem rotulo:
                                  o leitor de tela anunciava "editar texto" e
                                  mais nada. `Field` + `Input` do Design System
                                  amarram rotulo, id e descricao de uma vez.
                                */}
                                <Field
                                  label={t(
                                    "platformPage.accounts.drawer.emailLabel",
                                  )}
                                  htmlFor={`pc-email-${u.id}`}
                                  className="pc-inline-field"
                                >
                                  <Input
                                    id={`pc-email-${u.id}`}
                                    type="email"
                                    value={emailValue}
                                    onChange={(e) =>
                                      setEmailValue(e.target.value)
                                    }
                                    autoFocus
                                  />
                                </Field>
                                <Button
                                  type="submit"
                                  variant="primary"
                                  size="sm"
                                  disabled={updateEmail.isPending}
                                >
                                  {t("platformPage.accounts.drawer.save")}
                                </Button>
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
                    {/* O EXTRATO DA MENSALIDADE — a outra metade da pergunta
                        comercial. "Plano" diz o que o cliente contratou; esta
                        aba diz se ele pagou, e ate 30/08/2026 o unico jeito de
                        saber era abrir o provedor de cobranca. */}
                    {tenantTab === "billing" && (
                      <PlatformTenantBillingPanel
                        token={token ?? ""}
                        tenantId={openTenantId}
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
                    {tenantTab === "ifood-orders" && (
                      <PlatformTenantIfoodOrdersPanel
                        token={token ?? ""}
                        tenantId={openTenantId}
                      />
                    )}
                    {tenantTab === "impact" && (
                      <PlatformTenantImpactPanel
                        supportAccessEnabled={
                          releaseCapabilities.IMPERSONATION_ENABLED
                        }
                      />
                    )}
                  </div>
                )}
              </div>
            </DialogSurface>
          </div>,
          document.body,
        )}</DialogPresence>

      {/*
        ACESSO DE SUPORTE — os quatro campos de uma vez, e a consequencia junto.

        Substitui a corrente de `window.confirm` + tres `window.prompt`. O que a
        troca ganha nao e estetica: os quatro valores ficam visiveis e
        corrigiveis ate o ultimo instante, e o bloco de consequencias diz o que
        vai acontecer com a SESSAO de quem clica — ela e trocada, e voltar exige
        encerrar o acesso. A caixa do navegador nunca teve onde escrever isso.
      */}
      <DialogPresence>{supportTarget && (
        <Modal
          size="sm"
          icon={<LogIn size={18} />}
          title={t("platformPage.accounts.support.title")}
          subtitle={t("platformPage.accounts.support.subtitle", {
            name: supportTarget.name,
            email: supportTarget.email,
          })}
          onClose={() => setSupportTarget(null)}
          bodyClassName="pc-support-body"
          footer={
            <>
              <Button onClick={() => setSupportTarget(null)}>
                {t("platformPage.common.cancel")}
              </Button>
              <Button
                variant="primary"
                icon={<LogIn size={15} />}
                disabled={!supportReady || impersonate.isPending}
                onClick={() => {
                  const target = supportTarget;
                  if (!target || !supportReady) return;
                  setSupportTarget(null);
                  impersonate.mutate({
                    userId: target.id,
                    reason: supportDraft.reason.trim(),
                    ticketId: supportDraft.ticketId.trim(),
                    consentGranted: true,
                    consentReference: supportDraft.consentReference.trim(),
                  });
                }}
              >
                {impersonate.isPending
                  ? t("platformPage.accounts.support.starting")
                  : t("platformPage.accounts.support.start")}
              </Button>
            </>
          }
        >
          <ul className="pc-support-consequences">
            <li>{t("platformPage.accounts.support.consequenceSession")}</li>
            <li>{t("platformPage.accounts.support.consequenceReadOnly")}</li>
            <li>{t("platformPage.accounts.support.consequenceAudited")}</li>
          </ul>
          <Field
            label={t("platformPage.accounts.support.ticketLabel")}
            htmlFor="pc-support-ticket"
            hint={t("platformPage.accounts.support.ticketHint")}
            required
          >
            <Input
              id="pc-support-ticket"
              value={supportDraft.ticketId}
              autoFocus
              onChange={(event) =>
                setSupportDraft({
                  ...supportDraft,
                  ticketId: event.target.value,
                })
              }
            />
          </Field>
          <Field
            label={t("platformPage.accounts.support.reasonLabel")}
            htmlFor="pc-support-reason"
            required
          >
            <Textarea
              id="pc-support-reason"
              rows={3}
              value={supportDraft.reason}
              onChange={(event) =>
                setSupportDraft({
                  ...supportDraft,
                  reason: event.target.value,
                })
              }
            />
          </Field>
          <Field
            label={t("platformPage.accounts.support.consentRefLabel")}
            htmlFor="pc-support-consent-ref"
            hint={t("platformPage.accounts.support.consentRefHint")}
            required
          >
            <Input
              id="pc-support-consent-ref"
              value={supportDraft.consentReference}
              onChange={(event) =>
                setSupportDraft({
                  ...supportDraft,
                  consentReference: event.target.value,
                })
              }
            />
          </Field>
          <Toggle
            checked={supportDraft.consentGranted}
            onChange={(checked) =>
              setSupportDraft({ ...supportDraft, consentGranted: checked })
            }
            label={t("platformPage.accounts.support.consentLabel")}
            description={t("platformPage.accounts.support.consentDescription")}
          />
        </Modal>
      )}</DialogPresence>

      {/* TROCA DIRETA DE SENHA — folha pronta, escrita esperando a rota. */}
      <DialogPresence>{passwordTarget && (
        <Modal
          size="sm"
          icon={<Lock size={18} />}
          title={t("platformPage.accounts.password.title")}
          subtitle={t("platformPage.accounts.password.subtitle", {
            name: passwordTarget.name,
            email: passwordTarget.email,
          })}
          onClose={() => setPasswordTarget(null)}
          bodyClassName="pc-password-body"
          footer={
            <>
              <Button onClick={() => setPasswordTarget(null)}>
                {passwordReceipt
                  ? t("platformPage.common.close")
                  : t("platformPage.common.cancel")}
              </Button>
              {!passwordReceipt && (
                <Button
                  variant="danger"
                  icon={<Lock size={15} />}
                  disabled={!passwordReady || setPassword.isPending}
                  onClick={() =>
                    setPassword.mutate({ userId: passwordTarget.id })
                  }
                >
                  {setPassword.isPending
                    ? t("platformPage.accounts.password.saving")
                    : t("platformPage.accounts.password.submit")}
                </Button>
              )}
            </>
          }
        >
          {/*
            O RECIBO SUBSTITUI O FORMULARIO. Deixar os campos a vista depois de
            gravar convidaria a gravar de novo sem ler o que aconteceu — e o que
            aconteceu e a parte que muda a conduta de quem clicou.
          */}
          {passwordReceipt ? (
            <>
              {passwordReceipt.hadOwnCredential ? (
                <div className="pc-password-taken" role="alert">
                  <ShieldAlert size={16} aria-hidden="true" />
                  <span>
                    {t("platformPage.accounts.password.hadOwnCredential")}
                  </span>
                </div>
              ) : (
                <div className="pc-password-pending" role="status">
                  <strong>
                    {t("platformPage.accounts.password.firstCredential")}
                  </strong>
                </div>
              )}
              <ul className="pc-support-consequences">
                {/*
                  "Avisado" so quando o servidor disse SENT. Os outros seis
                  estados sao a mesma familia do `{resolved:false}` comemorado:
                  a acao foi chamada, o e-mail nao saiu, e afirmar que saiu
                  faria o operador NAO ligar para o cliente.
                */}
                <li>
                  {passwordReceipt.notice.status === "SENT"
                    ? t("platformPage.accounts.password.noticeSent", {
                        recipient: passwordReceipt.notice.recipient,
                      })
                    : t("platformPage.accounts.password.noticeNotSent", {
                        status: passwordReceipt.notice.status,
                      })}
                </li>
                {passwordReceipt.requireChange && (
                  <li>{t("platformPage.accounts.password.expiresIn72h")}</li>
                )}
              </ul>
              {passwordReceipt.notice.status !== "SENT" && (
                <Button
                  icon={<KeyRound size={15} />}
                  disabled={resetPending}
                  onClick={() => {
                    const target = passwordTarget;
                    setPasswordTarget(null);
                    setResetTarget(target);
                  }}
                >
                  {t("platformPage.accounts.password.offerResetLink")}
                </Button>
              )}
            </>
          ) : (
            <>
          {passwordError && (
            <div className="pc-error" role="alert">
              <span>{passwordError}</span>
              {passwordRequirements.length > 0 && (
                <ul className="pc-password-requirements">
                  {passwordRequirements.map((requirement) => (
                    <li key={requirement}>{requirement}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <Field
            label={t("platformPage.accounts.password.valueLabel")}
            htmlFor="pc-password-value"
            hint={t(
              `platformPage.accounts.password.strength.${passwordEvaluation.level}`,
            )}
            required
          >
            <Input
              id="pc-password-value"
              type="password"
              autoComplete="new-password"
              value={passwordDraft.value}
              onChange={(event) =>
                setPasswordDraft({
                  ...passwordDraft,
                  value: event.target.value,
                })
              }
            />
          </Field>
          {/*
            O medidor e o MESMO `evaluatePassword` da tela de ativacao, com
            `privileged: true`. Escrever um medidor novo aqui criaria duas
            reguas para a mesma politica, e elas divergiriam na primeira
            mudanca do servidor.
          */}
          <progress
            className="pc-password-meter"
            max={passwordEvaluation.totalSteps}
            value={passwordEvaluation.filledSteps}
            aria-label={t("platformPage.accounts.password.meterAria")}
          />
          <Field
            label={t("platformPage.accounts.password.reasonLabel")}
            htmlFor="pc-password-reason"
            hint={t("platformPage.accounts.password.reasonHint")}
            required
          >
            <Textarea
              id="pc-password-reason"
              rows={3}
              value={passwordDraft.reason}
              onChange={(event) =>
                setPasswordDraft({
                  ...passwordDraft,
                  reason: event.target.value,
                })
              }
            />
          </Field>
          {/*
            CONFIRMACAO DERIVADA: repetir o e-mail do alvo. Um "sim" generico
            so exige olhar para o botao; digitar o e-mail exige olhar para QUEM
            vai perder a senha. O erro imperdoavel desta rota e a conta errada.
          */}
          <Field
            label={t("platformPage.accounts.password.confirmationLabel")}
            htmlFor="pc-password-confirmation"
            hint={t("platformPage.accounts.password.confirmationHint", {
              email: passwordTarget.email,
            })}
            required
          >
            <Input
              id="pc-password-confirmation"
              autoComplete="off"
              value={passwordDraft.confirmation}
              onChange={(event) =>
                setPasswordDraft({
                  ...passwordDraft,
                  confirmation: event.target.value,
                })
              }
            />
          </Field>
          <Toggle
            checked={passwordDraft.mustChangeOnFirstLogin}
            onChange={(checked) =>
              setPasswordDraft({
                ...passwordDraft,
                mustChangeOnFirstLogin: checked,
              })
            }
            label={t("platformPage.accounts.password.mustChangeLabel")}
            description={t(
              "platformPage.accounts.password.mustChangeDescription",
            )}
          />
            </>
          )}
        </Modal>
      )}</DialogPresence>

      {/*
        O LINK DE RECUPERACAO MATA O ANTERIOR — e isso precisa estar escrito
        antes do clique, nao depois. `window.confirm` so cabia "Tem certeza?".
      */}
      <DialogPresence>{resetTarget && (
        <ConfirmDialog
          tone="danger"
          icon={<KeyRound size={20} />}
          title={t("platformPage.accounts.drawer.resetConfirmTitle")}
          description={t("platformPage.accounts.drawer.resetConfirmBody", {
            name: resetTarget.name,
            email: resetTarget.email,
          })}
          consequences={[
            t("platformPage.accounts.drawer.resetRevokesPrevious"),
            t("platformPage.accounts.drawer.resetSingleUse"),
            t("platformPage.accounts.drawer.resetOnlyCopy"),
          ]}
          confirmLabel={t("platformPage.accounts.drawer.resetConfirmAction")}
          busy={resetPending}
          onClose={() => setResetTarget(null)}
          onConfirm={() => {
            const target = resetTarget;
            setResetTarget(null);
            if (target) void issuePasswordResetLink(target.id);
          }}
        />
      )}</DialogPresence>
    </div>
  );
}
