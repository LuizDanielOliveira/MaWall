import {
  Suspense,
  useCallback,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { useAuth } from "../auth/auth-context";
import { LoginPage } from "../auth/LoginPage";
import { RecoveryCodesPage } from "../auth/RecoveryCodesPage";
import { SetPasswordPage } from "../auth/SetPasswordPage";
import { MustChangePasswordGate } from "../auth/MustChangePasswordGate";
import { RestaurantBootScreen } from "../components/boot/RestaurantBootScreen";
import { SafeErrorBoundary } from "../components/errors/SafeErrorBoundary";
import { SmallScreenGate } from "../components/layout/SmallScreenGate";
import { withLocalePart } from "../i18n";
import { useViewportAccess } from "../lib/use-viewport-access";
import { useEffectiveFeatureFlags } from "./feature-flags-context";
import { parseDashboardRoute } from "../lib/dashboard-route";
import {
  authorizedMobileSections,
  sectionAccessDecision,
  sectionPermissionSnapshot,
  sectionRequiresCapability,
} from "../lib/section-access";
import { SectionAccessDenied } from "../components/errors/SectionAccessDenied";
import { shouldWarmModules } from "../lib/should-warm-modules";
import {
  createRetryableLazyState,
  retryLazyState,
  type LazyLoader,
} from "../lib/retryable-lazy";

const loadOperationalDashboard = () =>
  import("../pages/OperationalDashboard").then((module) => ({
    default: module.OperationalDashboard,
  }));
// O catalogo de traducao e nucleo + partes: `withLocalePart` faz a parte da
// rota chegar junto com o chunk da rota, entao a tela nunca monta com chave
// crua e ninguem baixa o texto de uma tela que nunca abriu.
const loadPlatformAccountsPage = withLocalePart("platform", () =>
  import("../pages/PlatformAccountsPage").then((module) => ({
    default: module.PlatformAccountsPage,
  })),
);
const loadWaiterApp = withLocalePart("waiter", () =>
  import("../waiter/WaiterApp").then((module) => ({
    default: module.WaiterApp,
  })),
);
const loadKdsKioskPage = () =>
  import("../kds/KdsKioskPage").then((module) => ({
    default: module.KdsKioskPage,
  }));
const loadHelpCenter = () =>
  import("../components/help/HelpCenter").then((module) => ({
    default: module.HelpCenter,
  }));
/**
 * Cadastro publico. LAZY nos DOIS eixos — codigo e texto — e nao importado no
 * topo como `LoginPage` e `SetPasswordPage`.
 *
 * O codigo, porque quem abre `/login` nao pode pagar no orcamento de
 * transferencia daquela rota por uma tela que ele nunca vai ver. O texto pelo
 * mesmo motivo, so que pior: o catalogo NUCLEO e o chunk mais perto do teto de
 * 70 KiB, e o que couber nele decide se a proxima tela do produto passa no
 * gate. As duas promessas resolvem em paralelo e o React so monta depois das
 * duas, entao a tela nunca renderiza um frame com chave crua.
 */
const loadSignupPage = withLocalePart("signup", () =>
  import("../auth/SignupPage").then((module) => ({
    default: module.SignupPage,
  })),
);

function LazyScreen<Props extends object>({
  loader,
  render,
  routePath,
}: {
  loader: LazyLoader<Props>;
  render: (Component: ComponentType<Props>) => ReactNode;
  routePath: string;
}) {
  const [screen, setScreen] = useState(() => createRetryableLazyState(loader));
  const retry = useCallback(
    () => setScreen((current) => retryLazyState(current, loader)),
    [loader],
  );
  const Component = screen.Component;

  return (
    <SafeErrorBoundary
      surface="lazy-route"
      resetKey={`${routePath}:${screen.generation}`}
      onRetry={retry}
    >
      <Suspense fallback={<RestaurantBootScreen routePath={routePath} />}>
        {render(Component)}
      </Suspense>
    </SafeErrorBoundary>
  );
}

export function App() {
  const { token, user, initializing, recoveryCodes } = useAuth();
  const effectiveFeatureFlags = useEffectiveFeatureFlags();
  const path = typeof window !== "undefined" ? window.location.pathname : "/";
  const dashboardRoute = parseDashboardRoute(path);
  const sectionAccessContext = {
    permissions: user?.permissions ?? [],
    featureFlags: effectiveFeatureFlags.flags,
    releaseCapabilities: effectiveFeatureFlags.releaseCapabilities,
  };
  const mobileSections = authorizedMobileSections(sectionAccessContext);
  // A trava de viewport e avaliada em todo render autenticado, mas a decisao e
  // pura e vive em lib/viewport-gate — aqui so escolhemos o que montar.
  const { access, width } = useViewportAccess({
    pathname: path,
    user,
    allowedSections: mobileSections,
  });

  // Aquecimento pre-login: enquanto a pessoa digita a senha a rede esta ociosa
  // e o destino pos-login ja e conhecido pela URL — o MESMO fork do render
  // autenticado abaixo. Aqui so se BAIXA o chunk (void loader(), que tambem
  // traz a parte de locale via withLocalePart); montar componente continua
  // sendo decisao exclusiva do render autorizado, entao o ramo negado do deep
  // link segue sem montar nada — o warm nao passa de cache de rede quente.
  //
  // O gatilho e a PRIMEIRA interacao real (pointerdown ou input), nao idle:
  // o orcamento de transfer do gate de navegador amostra os bytes segundos
  // depois do load, entao um requestIdleCallback de ~1s caia DENTRO da janela
  // e cobrava ~68 kB do teto de /login (medido: 742804 > 716800). Keydown
  // tambem nao serve de gatilho — a auditoria de foco do gate dispara Tab
  // antes da amostra. Quem digita a senha gera pointerdown (toque/clique no
  // campo) ou input (primeiro caractere), e o download acontece durante a
  // digitacao, como antes.
  useEffect(() => {
    if (initializing || token || !shouldWarmModules()) return;

    const warmDestinationRoute = () => {
      removeWarmTriggers();
      const loader = path.startsWith("/waiter")
        ? loadWaiterApp
        : path.startsWith("/kds")
          ? loadKdsKioskPage
          : path.startsWith("/platform")
            ? loadPlatformAccountsPage
            : loadOperationalDashboard;
      void loader().catch(() => {
        // Falha aqui e invisivel de proposito: o carregamento real da rota
        // (pos-login) tem o proprio retry via LazyScreen.
      });
    };
    const removeWarmTriggers = () => {
      window.removeEventListener("pointerdown", warmDestinationRoute, true);
      window.removeEventListener("input", warmDestinationRoute, true);
    };

    window.addEventListener("pointerdown", warmDestinationRoute, true);
    window.addEventListener("input", warmDestinationRoute, true);
    return removeWarmTriggers;
  }, [initializing, token, path]);

  if (recoveryCodes) {
    return <RecoveryCodesPage />;
  }

  if (path === "/auth/set-password") {
    return <SetPasswordPage />;
  }

  /*
   * `/signup` fica AQUI: antes de `initializing` e antes do desvio para o
   * login. Quem chega para criar conta nao tem sessao para inicializar, e
   * fazer a tela esperar o resultado do refresh entregaria uma tela de boot a
   * quem so quer preencher tres campos. Depois de `/auth/set-password` porque
   * as duas sao a mesma familia — superficie publica de identidade — e ler as
   * duas juntas deixa obvio que nenhuma delas depende de token.
   */
  if (path === "/signup") {
    return (
      <LazyScreen
        key="signup"
        routePath={path}
        loader={loadSignupPage}
        render={(Component) => <Component />}
      />
    );
  }

  if (initializing) {
    return <RestaurantBootScreen routePath={path} phase="session" />;
  }

  if (!token || !user) {
    return <LoginPage />;
  }

  /*
   * TROCA PENDENTE — AQUI, e nao mais para baixo.
   *
   * A credencial provisoria que a plataforma entrega vence em 72 horas, e o
   * servidor a recusa depois disso com a mesma resposta de senha errada. Sem
   * esta parada o titular descobriria o prazo perdendo o acesso. Ela fica logo
   * depois de autenticar, ANTES da trava de viewport e de qualquer superficie,
   * porque a pendencia nao depende de largura de tela nem de rota: em toda
   * porta por onde ele entrar, o caminho e o mesmo.
   *
   * `=== true` e nao truthy: o campo e opcional e um backend anterior a ele
   * manda `undefined`. Este e um sinal de PRODUTO, nao de autoridade — quem
   * fecha a janela de verdade e o prazo, do lado do servidor —, entao a
   * ausencia dele cai no comportamento de sempre em vez de trancar a operacao.
   *
   * Sessao de suporte fica de FORA: o sujeito da sessao e o cliente, e o
   * operador da plataforma nao pode ser levado a trocar a senha de quem ele
   * esta lendo. O servidor ja recusa a rota nesse estado.
   */
  if (user.mustChangePassword === true && !user.supportSession) {
    return <MustChangePasswordGate />;
  }

  // Preserve the dedicated URL until the server-authoritative decision lands.
  // Integration routes also wait so the legacy center cannot fan out for one
  // frame before the Hub decision. Error proceeds with closed flags/fallbacks.
  if (
    dashboardRoute &&
    sectionRequiresCapability(dashboardRoute.section) &&
    effectiveFeatureFlags.status === "pending"
  ) {
    return <RestaurantBootScreen routePath={path} phase="route" />;
  }

  // Autoridade vem antes de responsividade. Uma deep link negada preserva o
  // contexto 403 e nao chega ao gate de viewport, ao lazy loader ou a queries.
  if (dashboardRoute) {
    const decision = sectionAccessDecision(
      dashboardRoute.section,
      sectionAccessContext,
    );
    if (!decision.allowed) {
      return (
        <SectionAccessDenied
          section={dashboardRoute.section}
          reason={decision.reason}
          fullScreen
        />
      );
    }
  }

  // Help is the one authenticated consultation route rendered directly on a
  // phone. Keeping it outside OperationalDashboard is deliberate: enabling
  // Help must not mount the operational shell, its polling, or a fallback
  // section. A false/error flag remains fail-closed and reaches the viewport
  // gate below; desktop keeps the regular dashboard experience.
  const helpEnabled =
    effectiveFeatureFlags.status === "ready" &&
    effectiveFeatureFlags.isEnabled("HELP_CENTER_ENABLED");
  const mobileHelpConsultation =
    path === "/app/help" &&
    access.scope === "consultation" &&
    access.section === "help";
  if (mobileHelpConsultation && helpEnabled) {
    return (
      <LazyScreen
        key="help"
        routePath={path}
        loader={loadHelpCenter}
        render={(HelpCenter) => (
          <main
            id="main-content"
            className="help-mobile-route"
            data-ui-version="2"
          >
            <HelpCenter
              permissions={sectionPermissionSnapshot(
                "help",
                sectionAccessContext,
              )}
              headingLevel="h1"
            />
          </main>
        )}
      />
    );
  }

  // Celular e territorio do modo garcom. Abaixo do limiar o shell operacional
  // NAO monta — nada de 12 queries pollando atras de uma tela espremida.
  if (!access.allowed) {
    return <SmallScreenGate access={access} width={width} />;
  }

  // Area da plataforma (super-admin): criacao/gestao de contas de clientes.
  if (path.startsWith("/platform")) {
    return (
      <LazyScreen
        key="platform"
        routePath={path}
        loader={loadPlatformAccountsPage}
        render={(Component) => <Component />}
      />
    );
  }

  // Modo aplicativo do garcom (mobile-first, instalavel). Subtree isolado —
  // o dashboard administrativo nao e montado aqui.
  if (path.startsWith("/waiter")) {
    return (
      <LazyScreen
        key="waiter"
        routePath={path}
        loader={loadWaiterApp}
        render={(Component) => <Component />}
      />
    );
  }

  // Modo cozinha dedicado (KDS em monitor/touchscreen). Sem shell global —
  // cada monitor pode fixar uma praça via /kds?station=...
  if (path.startsWith("/kds")) {
    return (
      <LazyScreen
        key="kds"
        routePath={path}
        loader={loadKdsKioskPage}
        render={(Component) => <Component />}
      />
    );
  }

  return (
    <LazyScreen
      key="dashboard"
      routePath={path}
      loader={loadOperationalDashboard}
      render={(Component) => <Component />}
    />
  );
}
