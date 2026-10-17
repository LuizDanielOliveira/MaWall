import { DialogPresence } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import "../../admin.css";
import "../../settings.css";
import "../../customers.css";
import {
  AlertTriangle,
  Banknote,
  BellRing,
  CalendarClock,
  ChefHat,
  CreditCard,
  FileText,
  Landmark,
  Link2,
  Lock,
  Map as MapIcon,
  Package,
  Palette,
  Printer,
  ReceiptText,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Table2,
} from "lucide-react";
import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { api, type BranchSettings } from "../../lib/api";
import {
  acknowledgeSettingsDraftSave,
  type SettingsEditSession as EditSession,
} from "../../lib/settings-draft-session";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import {
  dashboardSectionPath,
  dashboardSettingsPath,
  parseDashboardRoute,
} from "../../lib/dashboard-route";
import {
  changedSettingKeys,
  numberFieldProblem,
  settingKeysChangedElsewhere,
  settingsRuleViolations,
  type NumberFieldProblem,
} from "../../lib/settings-cross-rules";
import { AdminCenter } from "../admin/AdminCenter";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { ConfirmDialog } from "../../ui/components/ConfirmDialog";
import { AlertDeliveryPanel } from "./AlertDeliveryPanel";
import { SubscriptionPanel } from "../commercial/SubscriptionPanel";
import { DeliveryLocationCard } from "../delivery/DeliveryLocationCard";
import { MfaSecurityPanel } from "./MfaSecurityPanel";
import { PaymentAccountPanel } from "./PaymentAccountPanel";
import { PointTerminalPanel } from "./PointTerminalPanel";
import { PrinterRoutesPanel } from "./PrinterRoutesPanel";
import { SettingsSectionNavigation } from "./SettingsSectionNavigation";

import { PersonalizationPanel } from "./PersonalizationPanel";
import { PowerModePanel } from "./PowerModePanel";
import { settingGroups, type SettingField } from "./settings.config";
import { withLocalePart } from "../../i18n";
import { withFiscalLocale } from "./fiscal/fiscal-locale";
import { retryableLazyComponent } from "../../lib/retryable-lazy";

/*
 * A CONCILIACAO D+1 ENTRA POR import() PROPRIO, e nao por import estatico.
 *
 * A rota de Configuracoes e medida contra 400 KiB de script (fecho estatico
 * do chunk da secao + a parte "settings" do catalogo), e em 26/09/2026 ela
 * estava a 395,25 KiB. Um painel com tabela, upload e SHA-256 no navegador
 * importado estaticamente entraria nesse fecho e reprovaria o gate; atras de
 * import() ele so e baixado quando a aba Recebimento abre, como o navegador
 * de fato faz. `retryableLazyComponent` e o mesmo mecanismo das outras
 * fronteiras lazy do app (BrainChat, IntegrationManagementCenter).
 */
const StorefrontPanel = retryableLazyComponent(
  withLocalePart("storefrontV5", () => import("./StorefrontPanel")),
);

const SettlementReconciliationPanel = retryableLazyComponent(() =>
  import("./SettlementReconciliationPanel").then((module) => ({
    default: module.SettlementReconciliationPanel,
  })),
);

/*
 * A SINAPSE CHEGADA DA FILIAL (Entregas V3 8.3): painel buscado por
 * `import()` so quando a aba abre, com o texto na parte `sinapseConfig`. A
 * rota de Configuracoes esta a ~10 KiB do teto de script; a abertura dela so
 * ganha o botao da aba e o nome dele.
 */
const SinapseArrivalPanel = retryableLazyComponent(
  withLocalePart("sinapseConfig", () =>
    import("./SinapseArrivalPanel").then((module) => ({
      default: module.SinapseArrivalPanel,
    })),
  ),
);

/*
 * A NOTA FISCAL DA FILIAL (passo F1): o cadastro fiscal inteiro (estado da
 * nota, emitente com CEP, codigos por categoria, planilha do contador) chega
 * por `import()` so quando a aba abre, com o texto dele junto
 * (`withFiscalLocale`, fora do registro de partes: a entrada do painel esta
 * no teto). A rota de Configuracoes encosta no teto de script: a abertura
 * dela so ganha o botao da aba, o nome dele e os dois carregadores do texto.
 */
const FiscalPanel = retryableLazyComponent(
  withFiscalLocale(() =>
    import("./fiscal/FiscalPanel").then((module) => ({
      default: module.FiscalPanel,
    })),
  ),
);

type Props = {
  token: string | null;
  editSession: EditSession | null;
  onEditSessionChange: Dispatch<SetStateAction<EditSession | null>>;
  canView: boolean;
  canManage: boolean;
  /** `branch.manage`: publicar o link e uma acao mais privilegiada que ajustar
   * uma preferencia, e o backend exige essa permissao. Sem esta prop a aba
   * apareceria para quem levaria 403 ao salvar. */
  canManageStorefront: boolean;
  canViewUsers: boolean;
  canManageUsers: boolean;
  canViewRoles: boolean;
  canManageRoles: boolean;
  canViewDelivery: boolean;
  canManageDelivery: boolean;
  canViewAlerts: boolean;
  /** `tenant.manage`: ligar e desligar recurso da conta inteira. */
  canManageTenant: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
};

/**
 * O rascunho de edicao. `baseline` e o retrato do servidor no instante em que
 * o dono tocou no PRIMEIRO campo; `draft` e o que ele mudou desde entao.
 *
 * Ele mora na casca, e nao no painel do grupo, porque o painel desmonta ao
 * trocar de aba: ate 03/09/2026 clicar em outra aba com a barra "Alteracoes
 * nao salvas" na tela apagava tudo, em silencio. E o `dirty` compara contra
 * o BASELINE, nao contra o retrato mais recente — a consulta refaz a cada
 * 150 s, e se outro gerente gravasse o mesmo valor a barra de salvar sumia
 * sozinha com a alteracao ainda na tela.
 */

const groupIcons: Record<string, ReactNode> = {
  general: <Settings2 size={16} />,
  financial: <Banknote size={16} />,
  cash: <Landmark size={16} />,
  stock: <Package size={16} />,
  orders: <ReceiptText size={16} />,
  production: <ChefHat size={16} />,
  reservations: <CalendarClock size={16} />,
  tables: <Table2 size={16} />,
  map: <MapIcon size={16} />,
  print: <Printer size={16} />,
  security: <Shield size={16} />,
};

const fieldByKey = new Map<keyof BranchSettings, SettingField>();
const groupByKey = new Map<keyof BranchSettings, string>();
for (const group of settingGroups) {
  for (const field of group.rows) {
    fieldByKey.set(field.key, field);
    groupByKey.set(field.key, group.id);
  }
}

/** Quanto tempo "Configuracao aplicada" fica na tela antes de sumir sozinha. */
const APPLIED_NOTICE_MS = 6_000;

export function SettingsCenter({
  token,
  editSession: session,
  onEditSessionChange: setSession,
  canView,
  canManage,
  canManageStorefront,
  canViewUsers,
  canManageUsers,
  canViewRoles,
  canManageRoles,
  canViewDelivery,
  canManageDelivery,
  canViewAlerts,
  canManageTenant,
  onRemoteStateChange,
}: Props) {
  const { t } = useTranslation();
  const showAdmin = canViewUsers || canViewRoles;
  /*
   * `delivery.config.manage` abre a secao (section-access.js) mas, sem
   * `delivery.view`, o cartao de entregas nunca montava: o cargo entrava em
   * Configuracoes e so encontrava "Minha seguranca". O cartao agora monta
   * para quem GERE a localizacao tambem; se a leitura for recusada, ele
   * mesmo diz por que — o que e melhor do que uma tela sem nada.
   */
  const canReachDelivery = canViewDelivery || canManageDelivery;
  const defaultPanel = canView
    ? "general"
    : canViewAlerts
      ? "alert-delivery"
      : showAdmin
        ? "users"
        : canManageStorefront
          ? "storefront"
          : canReachDelivery
            ? "general"
            : "personal-security";
  const panelAllowed = useCallback(
    (panel: string) => {
      if (panel === "personal-security") return true;
      if (panel === "personalization") return canView;
      if (panel === "alert-delivery") return canViewAlerts;
      if (panel === "storefront") return canManageStorefront;
      /*
       * `canView` (settings.view) e nao `canManage`, porque a rota de LEITURA
       * pede settings.view. Quem so enxerga configuracoes precisa poder ver se
       * a filial recebe — a pergunta aparece antes de qualquer venda —, e o
       * botao de vincular fica escondido por `canManage` dentro do painel.
       */
      if (panel === "payment-account") return canView;
      // A nota e lida com `settings.view` e gravada com `settings.manage`, as
      // mesmas rotas do servidor (`fiscal.controller.ts`); o painel esconde a
      // gravacao de quem so ve.
      if (panel === "fiscal") return canView;
      if (panel === "subscription") return canManage;
      if (panel === "users") return showAdmin;
      // Modo e regras da Sinapse: `delivery.config.manage`, a mesma permissao
      // que a rota PUT exige (a leitura sozinha nao justifica a aba).
      if (panel === "sinapse-arrival") return canManageDelivery;
      /*
       * "general" e o unico grupo que hospeda algo ALEM de `BranchSettings`: o
       * cartao de localizacao de entregas. Sem esta linha, quem tem so a
       * permissao de delivery entrava na secao e ficava trancado em "Minha
       * seguranca" — o painel que a permissao dele autoriza nunca abria,
       * porque a regra generica dos grupos exige `settings.view`.
       */
      if (panel === "general") return canView || canReachDelivery;
      return canView && settingGroups.some((group) => group.id === panel);
    },
    [
      canManage,
      canManageDelivery,
      canManageStorefront,
      canReachDelivery,
      canView,
      canViewAlerts,
      showAdmin,
    ],
  );
  const [active, setActive] = useState<string>(() =>
    initialSettingsPanel(canView, defaultPanel),
  );
  const changedKeys = session
    ? changedSettingKeys(session.draft, session.baseline)
    : [];
  const dirty = changedKeys.length > 0;
  const dirtyGroups = new Set(changedKeys.map((key) => groupByKey.get(key)));

  useEffect(() => {
    const sync = () => setActive(initialSettingsPanel(canView, defaultPanel));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [canView, defaultPanel]);

  // Uma permissao pode mudar com a tela aberta. O painel protegido desmonta
  // no mesmo render (guards abaixo) e a navegacao volta para uma opcao ainda
  // autorizada; assim nenhum cache/query do painel anterior reaparece.
  useEffect(() => {
    if (!panelAllowed(active)) {
      setActive(defaultPanel);
    }
  }, [active, defaultPanel, panelAllowed]);

  function selectPanel(panel: string) {
    if (!panelAllowed(panel)) return;
    // Toda aba vai para a URL: recarregar volta para a mesma aba, e o botao
    // voltar percorre as abas em vez de sair da tela. "Geral" continua no
    // caminho canonico da secao.
    const nextPath =
      panel === "general"
        ? dashboardSectionPath("settings")
        : dashboardSettingsPath(panel);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    setActive(panel);
  }

  /*
   * O PORTAO CONFERE AS MESMAS PERMISSOES QUE A RENDERIZACAO LE.
   *
   * Ele barrava por `canManageDelivery` (delivery.config.manage) enquanto o
   * cartao de entregas la embaixo renderiza por `canViewDelivery`
   * (delivery.view): quem so ENXERGA delivery caia em "Acesso restrito" na
   * frente de um painel que a propria tela renderizaria para ele. Portao e
   * renderizacao agora olham o par completo — manage continua aqui porque
   * manage sem view e um papel possivel, e barra-lo seria o mesmo furo.
   */
  if (
    !canView &&
    !canViewAlerts &&
    !showAdmin &&
    !canReachDelivery &&
    !canManageStorefront
  ) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("settings.noPermission")}</span>
      </div>
    );
  }

  function navButton(panel: string, icon: ReactNode, label: string) {
    return (
      <button
        type="button"
        key={panel}
        className={active === panel ? "is-active" : ""}
        aria-current={active === panel ? "page" : undefined}
        onClick={() => selectPanel(panel)}
      >
        {icon}
        {label}
        {dirtyGroups.has(panel) && (
          <span className="set-nav-dot">
            <span className="sr-only">{t("settings.unsavedInTab")}</span>
          </span>
        )}
      </button>
    );
  }

  const activeLabelKey = ({
    "personal-security": "settings.personalSecurityTab",
    "alert-delivery": "settings.tabs.alertDelivery",
    "payment-account": "settings.tabs.paymentAccount",
    "sinapse-arrival": "settings.tabs.sinapseArrival",
    users: "settings.usersTab",
    subscription: "settings.subscriptionTab",
  } as Record<string, string>)[active] ?? `settings.tabs.${active}`;

  const storefrontOpen = active === "storefront" && canManageStorefront;
  /*
   * OS BOTOES DAS SECOES, UMA LISTA SO. Na aba Loja publica a navegacao de
   * Configuracoes nao ocupa uma coluna: ela vira a migalha "Configuracoes ›
   * Loja publica" do trilho da aba (SPEC §12.4), que abre ESTES mesmos botoes
   * — com o ponto de rascunho de cada secao e a mesma troca de URL.
   *
   * Nenhum canto guardado para a Sinapse: o botao flutuante saiu do painel
   * inteiro (decisao do dono de 03/10/2026, `SINAPSE_FLOATING_LAUNCHER` no
   * AppShell), e com ele a cessao do canto (X23) e a reserva de 96x96 que
   * empurrava o paginador da previa para fora do eixo do celular.
   */
  const sectionButtons = (
    <>
      {navButton(
        "personal-security",
        <ShieldCheck size={16} />,
        t("settings.personalSecurityTab"),
      )}
      {canView &&
        settingGroups.map((group) =>
          navButton(
            group.id,
            groupIcons[group.id],
            t(`settings.tabs.${group.id}`),
          ),
        )}
      {/* So a aba "Geral", e nao a lista inteira: a permissao de delivery
          autoriza o cartao de entregas que mora nela, e nenhum outro grupo.
          Sem este botao o painel padrao ate abriria, mas nao haveria como
          VOLTAR a ele depois de visitar "Minha seguranca". */}
      {!canView &&
        canReachDelivery &&
        navButton(
          "general",
          groupIcons.general,
          t("settings.tabs.general"),
        )}
      {canView &&
        navButton(
          "personalization",
          <Palette size={16} />,
          t("settings.tabs.personalization", "Personalização"),
        )}
      {/*
        Fica atras de `canViewAlerts` (alert.view), e nao de `canManage`:
        ligar o aviso NO PROPRIO APARELHO e decisao de quem recebe, nao de
        quem administra a filial. Quem de fato e avisado continua sendo
        decidido no servidor pela permissao de gerenciar alertas.
      */}
      {canViewAlerts &&
        navButton(
          "alert-delivery",
          <BellRing size={16} />,
          t("settings.tabs.alertDelivery", "Aviso de alerta"),
        )}
      {canManageStorefront &&
        navButton(
          "storefront",
          <Link2 size={16} />,
          t("settings.tabs.storefront"),
        )}
      {canView &&
        navButton(
          "payment-account",
          <Landmark size={16} />,
          t("settings.tabs.paymentAccount", "Recebimento"),
        )}
      {canView &&
        navButton("fiscal", <FileText size={16} />, t("settings.tabs.fiscal"))}
      {canManageDelivery &&
        navButton(
          "sinapse-arrival",
          <MapIcon size={16} />,
          t("settings.tabs.sinapseArrival"),
        )}
      {showAdmin &&
        navButton(
          "users",
          <ShieldAlert size={16} />,
          t("settings.usersTab"),
        )}
      {canManage &&
        navButton(
          "subscription",
          <CreditCard size={16} />,
          t("settings.subscriptionTab"),
        )}
    </>
  );

  return (
    <div className="set-page" data-settings-active={active}>
      {/* Rotulo e descricao no mesmo bloco, como em Clientes: soltos, o
          `space-between` do cabecalho jogava a descricao para a direita. */}
      <header className="set-head">
        <div>
          <span className="cc-kicker">
            <Settings2 size={13} />
            {t("settings.kicker")}
          </span>
          <h2>{t("settings.title")}</h2>
          <p>{t("settings.subtitle")}</p>
          {dirty && <p role="status">{t("settings.draftRetention")}</p>}
        </div>
      </header>

      <div className="set-shell">
        {storefrontOpen ? null : (
          <SettingsSectionNavigation
            title={t("settings.title")}
            sectionLabel={t(activeLabelKey)}
            changeLabel={t("settings.changeSection")}
          >
            {sectionButtons}
          </SettingsSectionNavigation>
        )}

        <div className="set-body">
          {active === "storefront" && canManageStorefront ? (
            <StorefrontPanel
              token={token}
              canManage={canManageStorefront}
              settingsNav={sectionButtons}
            />
          ) : active === "payment-account" && canView ? (
            /*
              OS DOIS PAINEIS DO DINHEIRO NA MESMA ABA, e nesta ordem.

              Sao perguntas diferentes — "esta filial recebe?" e "quando o
              garcom tocar em Debito, algum aparelho acende?" — mas a segunda
              so tem resposta depois da primeira: sem conta vinculada nao ha
              como falar com maquininha nenhuma. Separar em duas abas faria o
              lojista parar na primeira, ler "Recebendo", e nunca descobrir que
              o cartao da mesa continua sendo digitado a mao.
            */
            <div className="set-money-panels">
              <PaymentAccountPanel token={token} canManage={canManage} />
              <PointTerminalPanel token={token} canManage={canManage} />
              {/*
                O TERCEIRO PAINEL: o que o provedor LIBEROU contra o que a
                filial registrou, dia a dia. Depois dos dois de cima porque
                so faz sentido para quem ja recebe; lazy pelo motivo escrito
                no topo do arquivo (orcamento da rota).
              */}
              <Suspense
                fallback={
                  <p className="pac__loading">
                    {t("settings.settlement.loading")}
                  </p>
                }
              >
                <SettlementReconciliationPanel
                  token={token}
                  canManage={canManage}
                />
              </Suspense>
            </div>
          ) : active === "subscription" && canManage ? (
            /*
              DUAS AUTORIDADES NA MESMA TELA, e de proposito. `canManage`
              (`settings.manage`) abre o painel — o gerente precisa VER o plano,
              o prazo e o consumo. `canManageTenant` (`tenant.manage`) libera as
              tres acoes de contrato, que por regra escrita em RBAC sao do dono.
              Passar so o primeiro faria o gerente ver botoes que respondem 403.
            */
            <SubscriptionPanel
              token={token as string}
              canManageTenant={canManageTenant}
            />
          ) : active === "personalization" && canView ? (
            /*
              A cor e da filial (salva no servidor, so com settings.manage); o
              modo leve e DESTE aparelho (localStorage, aplica na hora). Mesma
              aba porque as duas respondem "como o painel se apresenta".
            */
            <div className="pz-stack">
              <PersonalizationPanel
                token={token as string}
                canManage={canManage}
              />
              <PowerModePanel />
            </div>
          ) : active === "fiscal" && canView ? (
            <Suspense fallback={null}>
              <FiscalPanel token={token as string} canManage={canManage} />
            </Suspense>
          ) : active === "sinapse-arrival" && canManageDelivery ? (
            <Suspense fallback={null}>
              <SinapseArrivalPanel token={token as string} />
            </Suspense>
          ) : active === "alert-delivery" && canViewAlerts ? (
            <AlertDeliveryPanel />
          ) : active === "personal-security" ? (
            <MfaSecurityPanel token={token as string} />
          ) : active === "users" && showAdmin ? (
            <AdminCenter
              token={token}
              canViewUsers={canViewUsers}
              canManageUsers={canManageUsers}
              canViewRoles={canViewRoles}
              canManageRoles={canManageRoles}
              canManageTenant={canManageTenant}
            />
          ) : (
            <>
              {active === "general" && canReachDelivery && (
                <DeliveryLocationCard
                  token={token as string}
                  canManage={canManageDelivery}
                />
              )}
              {canView && (
                <SettingsPanel
                  token={token as string}
                  groupId={active}
                  canManage={canManage}
                  session={session}
                  onSessionChange={setSession}
                  onRemoteStateChange={onRemoteStateChange}
                />
              )}
              {/* As chaves do grupo "print" dizem QUAIS documentos a filial
                  imprime; este painel diz em QUAL impressora deste terminal
                  cada papel sai — e e o unico lugar onde um pareamento errado
                  pode ser desfeito sem ter um documento aberto na tela. A aba
                  so existe com `settings.view`, mas o painel fica FORA da
                  consulta das configuracoes de proposito: a autorizacao de
                  porta serial e do navegador deste aparelho, nao da filial,
                  nao ha nada para salvar no servidor, e ele precisa abrir
                  mesmo quando a consulta das configuracoes falhou. */}
              {active === "print" && canView && <PrinterRoutesPanel />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function initialSettingsPanel(canView: boolean, fallback: string): string {
  /*
   * QUEM VOLTA DO MERCADO PAGO CAI NA TELA QUE EXPLICA O RESULTADO.
   *
   * O callback do OAuth devolve `/app/settings?mercadopago=<resultado>`, e sem
   * esta linha o lojista chegava em Configuracoes > Geral: a aba de
   * Recebimento — a unica que sabe traduzir `account_already_linked_elsewhere`
   * em uma frase — nem chegava a montar, e a mensagem sobre o que aconteceu
   * com a conta bancaria dele simplesmente nao existia.
   *
   * O parametro NAO decide permissao: sem `settings.view` a aba nao abre, e o
   * `useEffect` de `panelAllowed` devolveria o operador para o painel padrao
   * de qualquer forma. A URL escolhe a tela; o servidor continua escolhendo o
   * que ela pode ler.
   */
  if (
    canView &&
    new URLSearchParams(window.location.search).has("mercadopago")
  ) {
    return "payment-account";
  }
  // A aba da URL vale para qualquer painel; `panelAllowed` devolve ao padrao
  // o que a permissao nao cobre, no mesmo render.
  const route = parseDashboardRoute(window.location.pathname);
  return route?.section === "settings" && route.entity?.type === "settings"
    ? route.entity.id
    : fallback;
}

function SettingsPanel({
  token,
  groupId,
  canManage,
  session,
  onSessionChange,
  onRemoteStateChange,
}: {
  token: string;
  groupId: string;
  canManage: boolean;
  session: EditSession | null;
  onSessionChange: Dispatch<SetStateAction<EditSession | null>>;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState<"currency" | "discard" | null>(
    null,
  );
  const activeSaveContext = useRef<{
    token: string;
    applyDraft: Dispatch<SetStateAction<EditSession | null>>;
  } | null>({ token, applyDraft: onSessionChange });
  activeSaveContext.current = { token, applyDraft: onSessionChange };
  useEffect(() => {
    // Restore during StrictMode's setup/cleanup/setup cycle as well.
    activeSaveContext.current = { token, applyDraft: onSessionChange };
    return () => {
      activeSaveContext.current = null;
    };
  }, [token, onSessionChange]);
  // The mutation can outlive a tab or section. A remounted editor must not
  // start another PATCH before that request has completed.
  const pendingSaves = useIsMutating({ mutationKey: ["branch-settings-save"] });

  const settingsQuery = useQuery({
    queryKey: ["branch-settings"],
    queryFn: () => api.branchSettings(token),
    // Cadencia garantida < staleAfterMs (5min): W/2 impede o stale-refetch
    // permanente com a tela de configuracoes aberta.
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  const settings = settingsQuery.data;
  const group = settingGroups.find((g) => g.id === groupId);
  const settingsState = deriveRemoteDataState({
    signals: [settingsQuery],
    hasData: settings !== undefined,
    isEmpty: false,
    online,
    staleAfterMs: 5 * 60_000,
  });
  const settingsAuthorityKnown =
    settings !== undefined && isRemoteAuthorityKnown(settingsState);

  useEffect(() => {
    onRemoteStateChange?.(settingsState, settingsQuery.dataUpdatedAt);
  }, [onRemoteStateChange, settingsQuery.dataUpdatedAt, settingsState]);

  // "Configuracao aplicada" some sozinha: um aviso que nunca muda de estado
  // deixa de informar depois do primeiro minuto.
  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(false), APPLIED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const draft = session?.draft ?? {};
  const merged = settings ? { ...settings, ...draft } : undefined;
  const changedKeys = session
    ? changedSettingKeys(session.draft, session.baseline)
    : [];
  const dirty = changedKeys.length > 0;
  const changedElsewhere =
    session && settings
      ? settingKeysChangedElsewhere(session.draft, session.baseline, settings)
      : [];

  // O que sairia da tela ja recusado: regras cruzadas do servidor e campos
  // numericos vazios ou fora do limite. Nada disso chega ao PATCH.
  const violations = merged ? settingsRuleViolations(merged) : [];
  const fieldProblems = new Map<keyof BranchSettings, NumberFieldProblem>();
  for (const key of changedKeys) {
    const field = fieldByKey.get(key);
    if (field?.type !== "number") continue;
    const problem = numberFieldProblem(draft[key], field);
    if (problem) fieldProblems.set(key, problem);
  }
  const violatedFields = new Set(
    violations.flatMap((violation) => violation.fields),
  );
  const blocked = violations.length > 0 || fieldProblems.size > 0;

  const save = useMutation({
    mutationKey: ["branch-settings-save"],
    mutationFn: (submission: {
      payload: Partial<BranchSettings>;
      request: () => Promise<BranchSettings>;
      isCurrentContext: () => boolean;
      applyDraft: Dispatch<SetStateAction<EditSession | null>>;
    }) => submission.request(),
    onSuccess: (updated, submission) => {
      // Never inject an old tenant's response into the current global cache.
      // The submitted callback retains the dashboard's identity guard even
      // if this hook's props change before the response arrives.
      if (submission.isCurrentContext()) {
        queryClient.setQueryData(["branch-settings"], updated);
      } else {
        void queryClient.invalidateQueries({ queryKey: ["branch-settings"] });
      }
      // `branch-regionalization` e a consulta que formata dinheiro, data e
      // idioma em TODAS as telas. Ate 03/09/2026 a invalidacao apontava para
      // `["settings"]`, chave que nenhuma consulta usa: o dono lia
      // "Configuracao aplicada" numa tela que continuava em real e em
      // portugues.
      void queryClient.invalidateQueries({
        queryKey: ["branch-regionalization"],
      });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      submission.applyDraft((current) =>
        acknowledgeSettingsDraftSave(current, submission.payload, updated),
      );
      if (submission.isCurrentContext()) {
        setError(null);
        setSaved(true);
      }
    },
    onError: (e, submission) => {
      if (submission.isCurrentContext()) {
        setError(operatorErrorMessage(e, t, t("settings.saveError")));
      }
    },
  });
  const savePending = save.isPending || pendingSaves > 0;

  function buildPayload(): Partial<BranchSettings> {
    const payload: Partial<BranchSettings> = {};
    if (!session) return payload;
    for (const key of changedKeys) {
      (payload as Record<string, unknown>)[key] = session.draft[key];
    }
    return payload;
  }

  function requestSave() {
    if (savePending || !settingsAuthorityKnown || blocked || !dirty) return;
    const needsConfirm = changedKeys.some(
      (key) => fieldByKey.get(key)?.confirm === "currency",
    );
    if (needsConfirm) {
      setConfirming("currency");
      return;
    }
    submitSave();
  }

  function submitSave() {
    if (savePending || !settingsAuthorityKnown || blocked || !dirty) return;
    const payload = buildPayload();
    save.mutate({
      payload,
      request: () => api.updateBranchSettings(token, payload),
      isCurrentContext: () =>
        activeSaveContext.current?.token === token &&
        activeSaveContext.current.applyDraft === onSessionChange,
      applyDraft: onSessionChange,
    });
  }

  function setField(key: keyof BranchSettings, value: unknown) {
    if (!settingsAuthorityKnown) return;
    if (!settings) return;
    setSaved(false);
    onSessionChange((current) => ({
      baseline: current?.baseline ?? settings,
      draft: { ...(current?.draft ?? {}), [key]: value },
    }));
  }

  if (!group) {
    return <div className="cust-muted">{t("settings.unknownGroup")}</div>;
  }

  const currencyFrom = session?.baseline.currency ?? settings?.currency ?? "";
  const currencyTo = String(draft.currency ?? currencyFrom);

  return (
    <RemoteDataBoundary
      state={settingsState}
      updatedAt={settingsQuery.dataUpdatedAt}
      surface={`settings-${groupId}`}
      onRetry={() => settingsQuery.refetch()}
      blockInteractionWhenStale
    >
      {settings && merged ? (
        <div className="set-panel">
          <div className="set-panel-head">
            <h2>{t(`settings.tabs.${group.id}`)}</h2>
          </div>

          {!canManage && (
            <p className="set-readonly" role="note">
              <Lock size={14} aria-hidden="true" />
              {t("settings.readOnly")}
            </p>
          )}

          <div className="set-rows">
            {group.rows.map((field) => (
              <SettingRow
                key={field.key}
                field={field}
                value={merged[field.key]}
                disabled={!canManage || !settingsAuthorityKnown}
                problem={fieldProblems.get(field.key) ?? null}
                violated={violatedFields.has(field.key)}
                onChange={(v) => setField(field.key, v)}
              />
            ))}
          </div>

          {violations.length > 0 && (
            <div className="set-rules" role="alert">
              <strong>{t("settings.rules.title")}</strong>
              <ul>
                {violations.map((violation) => (
                  <li key={violation.id}>
                    {violation.group !== group.id && (
                      <b>{t(`settings.tabs.${violation.group}`)} · </b>
                    )}
                    {t(`settings.rules.${violation.id}`)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {changedElsewhere.length > 0 && (
            <p className="set-conflict" role="status">
              <AlertTriangle size={14} aria-hidden="true" />
              {t("settings.conflict", { count: changedElsewhere.length })}
            </p>
          )}

          {dirty && canManage && (
            <div className="set-savebar">
              <span>
                <AlertTriangle size={15} />
                {blocked
                  ? t("settings.saveBlocked")
                  : t("common.unsavedChanges")}
              </span>
              <div>
                <button
                  className="cust-ghost"
                  onClick={() => setConfirming("discard")}
                >
                  {t("common.discard")}
                </button>
                <button
                  className="cust-primary"
                  disabled={savePending || !settingsAuthorityKnown || blocked}
                  onClick={requestSave}
                >
                  {savePending ? t("common.saving") : t("common.save")}
                </button>
              </div>
            </div>
          )}

          {saved && (
            <div className="set-applied" role="status">
              {t("settings.applied")}
            </div>
          )}
          {error && (
            <div className="cust-form-error" role="alert">
              {error}
            </div>
          )}

          <DialogPresence>{confirming === "discard" && (
            <ConfirmDialog
              title={t("settings.discard.title")}
              consequences={[
                t("settings.discard.consequence", {
                  count: changedKeys.length,
                }),
                t("settings.discard.keep"),
              ]}
              confirmLabel={t("settings.discard.confirm")}
              tone="danger"
              onConfirm={() => {
                onSessionChange(null);
                setConfirming(null);
              }}
              onClose={() => setConfirming(null)}
            />
          )}</DialogPresence>
          <DialogPresence>{confirming === "currency" && (
            <ConfirmDialog
              title={t("settings.currencyConfirm.title")}
              icon={<Banknote size={18} />}
              consequences={[
                t("settings.currencyConfirm.from", {
                  from: currencyFrom,
                  to: currencyTo,
                }),
                t("settings.currencyConfirm.noConversion"),
                t("settings.currencyConfirm.everywhere", { to: currencyTo }),
              ]}
              footnote={t("settings.currencyConfirm.footnote")}
              confirmLabel={t("settings.currencyConfirm.confirm")}
              tone="danger"
              busy={savePending}
              onConfirm={() => {
                setConfirming(null);
                submitSave();
              }}
              onClose={() => setConfirming(null)}
            />
          )}</DialogPresence>
        </div>
      ) : (
        <div className="cust-muted">{t("settings.loadError")}</div>
      )}
    </RemoteDataBoundary>
  );
}

function SettingRow({
  field,
  value,
  disabled,
  problem,
  violated,
  onChange,
}: {
  field: SettingField;
  value: unknown;
  disabled: boolean;
  problem: NumberFieldProblem;
  violated: boolean;
  onChange: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const descriptionId = `${baseId}-description`;
  const warningId = `${baseId}-warning`;
  const errorId = `${baseId}-error`;
  const problemText =
    problem === "empty"
      ? t("settings.fieldErrors.empty")
      : problem === "belowMin"
        ? t("settings.fieldErrors.belowMin", { min: field.min })
        : problem === "aboveMax"
          ? t("settings.fieldErrors.aboveMax", { max: field.max })
          : null;
  // A descricao e o aviso "Sensivel" existem para frear; ate 03/09/2026 nada
  // ligava os dois ao controle, e o leitor de tela pulava justamente eles.
  const describedBy = [
    descriptionId,
    field.warningKey ? warningId : null,
    problemText ? errorId : null,
  ]
    .filter(Boolean)
    .join(" ");
  const invalid = problemText !== null || violated;
  return (
    <div
      className={`set-row${invalid ? " is-invalid" : ""}`}
      data-setting-key={field.key}
    >
      <div className="set-row-copy">
        <strong>
          {t(field.labelKey)}
          {field.warningKey && (
            <span className="set-warn-badge">
              <ShieldAlert size={12} aria-hidden="true" />
              {t("settings.sensitive")}
            </span>
          )}
        </strong>
        <span id={descriptionId}>{t(field.descriptionKey)}</span>
        {field.warningKey && (
          <em className="set-warn" id={warningId}>
            {t(field.warningKey)}
          </em>
        )}
        {problemText && (
          <em className="set-field-error" id={errorId} role="alert">
            {problemText}
          </em>
        )}
      </div>
      <div className="set-row-control">
        {field.type === "toggle" ? (
          <button
            type="button"
            className={value ? "set-toggle is-on" : "set-toggle"}
            disabled={disabled}
            onClick={() => onChange(!value)}
            aria-pressed={Boolean(value)}
            aria-label={t(field.labelKey)}
            aria-describedby={describedBy}
            aria-invalid={violated || undefined}
          >
            <i />
          </button>
        ) : field.type === "select" ? (
          <select
            aria-label={t(field.labelKey)}
            aria-describedby={describedBy}
            value={String(value ?? "")}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          >
            {field.options?.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
        ) : field.type === "number" ? (
          <div className="set-number">
            <input
              aria-label={t(field.labelKey)}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              type="number"
              inputMode="numeric"
              min={field.min}
              max={field.max}
              // Campo apagado e `null`, nunca 0: `Number("")` era o 0 que a
              // tela gravava quando o dono limpava o campo para digitar outro
              // numero — e para "minutos de atraso" (minimo 1) isso e um 400.
              value={value === null || value === undefined ? "" : String(value)}
              disabled={disabled}
              onChange={(e) => {
                const raw = e.target.value;
                const parsed = raw === "" ? null : Number(raw);
                onChange(
                  parsed === null || Number.isNaN(parsed) ? null : parsed,
                );
              }}
            />
            {field.unit && <span>{field.unit}</span>}
          </div>
        ) : (
          <input
            type="text"
            aria-label={t(field.labelKey)}
            aria-describedby={describedBy}
            value={String(value ?? "")}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </div>
    </div>
  );
}
