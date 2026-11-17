import "../../admin.css";
import "../../settings.css";
import "../../customers.css";
import {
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
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import type { BranchSettings } from "../../lib/api";
import type { SettingsEditSession as EditSession } from "../../lib/settings-draft-session";
import type { RemoteDataState } from "../../lib/remote-data-state";
import {
  dashboardSectionPath,
  dashboardSettingsPath,
  parseDashboardRoute,
} from "../../lib/dashboard-route";
import { changedSettingKeys } from "../../lib/settings-cross-rules";
import { PrinterRoutesPanel } from "./PrinterRoutesPanel";
import { settingGroups, type SettingField } from "./settings.config";
import { withLocalePart } from "../../i18n";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { ConfirmDialog } from "../../ui/components/ConfirmDialog";

// Cada destino carrega seu editor quando aberto. O kit compartilha a casca;
// as permissoes e os efeitos continuam nos servicos e paineis de origem.
const StorefrontPanel = retryableLazyComponent(
  withLocalePart("storefrontV5", () => import("./StorefrontPanel")),
);
const GeneralSettingsTab = retryableLazyComponent(
  () => import("./general/GeneralSettingsTab"),
);
const BranchSettingsTab = retryableLazyComponent(
  () => import("./branch-tabs/BranchSettingsTab"),
);
const SpecialSettingsTab = retryableLazyComponent(
  () => import("./sections/SpecialSettingsTab"),
);
import type { SpecialSettingsSectionId } from "./sections/SpecialSettingsTab";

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
  sessionScope?: string | null;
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

const generalFields = {
  timezone: fieldByKey.get("timezone") as SettingField,
  currency: fieldByKey.get("currency") as SettingField,
  locale: fieldByKey.get("locale") as SettingField,
};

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
  sessionScope,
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
  const [localDraftDirty, setLocalDraftDirty] = useState(false);
  const [pendingExit, setPendingExit] = useState<null | {
    panel: string | null;
    history: boolean;
    url: string;
    state: unknown;
  }>(null);
  const currentLocation = useRef(
    window.location.pathname + window.location.search + window.location.hash,
  );
  const allowPop = useRef(false);
  const identity = useRef({ token, sessionScope, active });
  identity.current = { token, sessionScope, active };
  const reportLocalDraft = useCallback(
    (dirty: boolean) => {
      if (
        identity.current.token === token &&
        identity.current.sessionScope === sessionScope &&
        identity.current.active === active
      )
        setLocalDraftDirty(dirty);
    },
    [token, sessionScope, active],
  );
  // O rascunho local de entrega nao e o rascunho de BranchSettings, que
  // sobrevive a navegacao. So o primeiro pede confirmacao ao desmontar.
  const canEditLocalDraft =
    active === "general" || active === "sinapse-arrival"
      ? canManageDelivery
      : active === "fiscal" && canManage;
  const guardLocalExit =
    localDraftDirty && canEditLocalDraft && panelAllowed(active);
  const leaveText =
    active === "fiscal"
      ? "settings.fiscalLeave"
      : active === "sinapse-arrival"
        ? "settings.arrivalLeave"
        : "settings.general.leave";
  const changedKeys = session
    ? changedSettingKeys(session.draft, session.baseline)
    : [];
  const dirty = changedKeys.length > 0;
  const dirtyGroups = new Set(changedKeys.map((key) => groupByKey.get(key)));

  useEffect(() => {
    const sync = (event: PopStateEvent) => {
      const route = parseDashboardRoute(window.location.pathname);
      const panel =
        route?.section === "settings"
          ? initialSettingsPanel(canView, defaultPanel)
          : null;
      const url =
        window.location.pathname +
        window.location.search +
        window.location.hash;
      if (
        !allowPop.current &&
        guardLocalExit &&
        panel !== active &&
        (panel === null || panelAllowed(panel))
      ) {
        // Captura antes da casca do app: ela nao desmonta Geral enquanto a
        // pessoa decide. A entrada de historico escolhida permanece intacta.
        event.stopImmediatePropagation();
        setPendingExit({
          panel,
          history: true,
          url,
          state: window.history.state,
        });
        return;
      }
      allowPop.current = false;
      setPendingExit(null);
      currentLocation.current = url;
      if (panel !== null) setActive(panel);
    };
    window.addEventListener("popstate", sync, true);
    return () => window.removeEventListener("popstate", sync, true);
  }, [active, canView, defaultPanel, guardLocalExit, panelAllowed]);

  useEffect(() => {
    setLocalDraftDirty(false);
    setPendingExit(null);
  }, [token, sessionScope]);

  useEffect(() => {
    if (!canEditLocalDraft || !panelAllowed(active)) {
      setLocalDraftDirty(false);
      setPendingExit(null);
    }
  }, [active, canEditLocalDraft, panelAllowed]);

  useEffect(() => {
    if (!guardLocalExit) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guardLocalExit]);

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
    if (guardLocalExit && panel !== active) {
      setPendingExit({ panel, history: false, url: nextPath, state: null });
      return;
    }
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    setActive(panel);
    currentLocation.current =
      window.location.pathname + window.location.search + window.location.hash;
  }

  function keepLocalDraft() {
    if (pendingExit?.history) {
      // Cancelar conserva o destino visitado no historico e recoloca a tela
      // atual como entrada; o proximo Voltar pode tentar aquele destino de novo.
      window.history.pushState({}, "", currentLocation.current);
    }
    setPendingExit(null);
  }

  function discardLocalAndLeave() {
    const destination = pendingExit;
    if (!destination) return;
    if (destination.panel !== null && !panelAllowed(destination.panel)) {
      keepLocalDraft();
      return;
    }
    setPendingExit(null);
    setLocalDraftDirty(false);
    if (destination.history) {
      allowPop.current = true;
      window.history.replaceState(destination.state, "", destination.url);
      window.dispatchEvent(
        new window.PopStateEvent("popstate", { state: destination.state }),
      );
    } else if (destination.panel !== null) {
      window.history.pushState({}, "", destination.url);
      currentLocation.current = destination.url;
      setActive(destination.panel);
    }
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

  const storefrontOpen = active === "storefront" && canManageStorefront;
  const currentGroup = settingGroups.find((group) => group.id === active);
  const generalOpen = active === "general" && (canView || canReachDelivery);

  // Uma lista autorizada alimenta a migalha de todas as abas, inclusive a
  // Loja publica. URL, voltar e pontos de rascunho mantem o mesmo contrato.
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
        navButton("general", groupIcons.general, t("settings.tabs.general"))}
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
        navButton("users", <ShieldAlert size={16} />, t("settings.usersTab"))}
      {canManage &&
        navButton(
          "subscription",
          <CreditCard size={16} />,
          t("settings.subscriptionTab"),
        )}
    </>
  );

  const loading = (
    <p className="skit-loading" role="status">
      {t("settings.loading")}
    </p>
  );
  return (
    <div
      className="set-page"
      data-settings-active={active}
      data-settings-kit={storefrontOpen ? undefined : active}
    >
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
        <div className="set-body">
          <Suspense fallback={loading}>
            {storefrontOpen ? (
              <StorefrontPanel
                token={token}
                canManage={canManageStorefront}
                settingsNav={sectionButtons}
              />
            ) : generalOpen ? (
              <GeneralSettingsTab
                token={token as string}
                fields={generalFields}
                canView={canView}
                canManage={canManage}
                canReachDelivery={canReachDelivery}
                canManageDelivery={canManageDelivery}
                onSessionChange={setSession}
                onRemoteStateChange={onRemoteStateChange}
                settingsNav={sectionButtons}
                sessionScope={sessionScope}
                draftElsewhere={dirty}
                onLocalDraftChange={reportLocalDraft}
              />
            ) : currentGroup && canView ? (
              <BranchSettingsTab
                key={currentGroup.id}
                token={token as string}
                group={currentGroup}
                canView={canView}
                canManage={canManage}
                session={session}
                onSessionChange={setSession}
                onRemoteStateChange={onRemoteStateChange}
                settingsNav={sectionButtons}
                sessionScope={sessionScope}
                draftElsewhere={changedKeys.some(
                  (key) => groupByKey.get(key) !== active,
                )}
                printerRoutes={
                  active === "print" ? <PrinterRoutesPanel /> : undefined
                }
                onOpenStorefront={
                  canManageStorefront
                    ? () => selectPanel("storefront")
                    : undefined
                }
              />
            ) : panelAllowed(active) ? (
              <SpecialSettingsTab
                key={active}
                sectionId={active as SpecialSettingsSectionId}
                token={token}
                canManage={canManage}
                canManageTenant={canManageTenant}
                canViewUsers={canViewUsers}
                canManageUsers={canManageUsers}
                canViewRoles={canViewRoles}
                canManageRoles={canManageRoles}
                settingsNav={sectionButtons}
                sessionScope={sessionScope}
                draftElsewhere={dirty}
                onLocalDraftChange={reportLocalDraft}
              />
            ) : (
              loading
            )}
          </Suspense>
        </div>
      </div>
      {pendingExit && guardLocalExit ? (
        <ConfirmDialog
          title={t(`${leaveText}.title`)}
          description={t(`${leaveText}.description`)}
          confirmLabel={t(`${leaveText}.discard`)}
          cancelLabel={t(`${leaveText}.keep`)}
          tone="danger"
          onClose={keepLocalDraft}
          onConfirm={discardLocalAndLeave}
        />
      ) : null}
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
    (new URLSearchParams(window.location.search).has("mercadopago") ||
      // O retorno do PagBank Connect cai na mesma aba (painel do PagBank).
      new URLSearchParams(window.location.search).has("pagbank"))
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
