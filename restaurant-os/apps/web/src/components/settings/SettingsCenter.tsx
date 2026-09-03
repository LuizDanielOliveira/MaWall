import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  Landmark,
  Link2,
  Lock,
  Map,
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
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { api, type BranchSettings } from "../../lib/api";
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
import { AdminCenter } from "../admin/AdminCenter";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { AlertDeliveryPanel } from "./AlertDeliveryPanel";
import { SubscriptionPanel } from "../commercial/SubscriptionPanel";
import { DeliveryLocationCard } from "../delivery/DeliveryLocationCard";
import { MfaSecurityPanel } from "./MfaSecurityPanel";
import { PaymentAccountPanel } from "./PaymentAccountPanel";
import { PointTerminalPanel } from "./PointTerminalPanel";
import { PrinterRoutesPanel } from "./PrinterRoutesPanel";
import { StorefrontPanel } from "./StorefrontPanel";
import { PersonalizationPanel } from "./PersonalizationPanel";
import { settingGroups, type SettingField } from "./settings.config";

type Props = {
  token: string | null;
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

const groupIcons: Record<string, ReactNode> = {
  general: <Settings2 size={16} />,
  financial: <Banknote size={16} />,
  cash: <Landmark size={16} />,
  stock: <Package size={16} />,
  orders: <ReceiptText size={16} />,
  production: <ChefHat size={16} />,
  reservations: <CalendarClock size={16} />,
  tables: <Table2 size={16} />,
  map: <Map size={16} />,
  print: <Printer size={16} />,
  security: <Shield size={16} />,
};

export function SettingsCenter({
  token,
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
  const defaultPanel = canView
    ? "general"
    : canViewAlerts
      ? "alert-delivery"
      : showAdmin
        ? "users"
        : canManageStorefront
          ? "storefront"
          : canViewDelivery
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
      if (panel === "subscription") return canManage;
      if (panel === "users") return showAdmin;
      /*
       * "general" e o unico grupo que hospeda algo ALEM de `BranchSettings`: o
       * cartao de localizacao de entregas, que renderiza atras de
       * `canViewDelivery` (delivery.view). Sem esta linha, quem tem so a
       * permissao de delivery entrava na secao e ficava trancado em "Minha
       * seguranca" — o painel que a permissao dele autoriza nunca abria,
       * porque a regra generica dos grupos exige `settings.view`.
       */
      if (panel === "general") return canView || canViewDelivery;
      return canView && settingGroups.some((group) => group.id === panel);
    },
    [
      canManage,
      canManageStorefront,
      canView,
      canViewAlerts,
      canViewDelivery,
      showAdmin,
    ],
  );
  const [active, setActive] = useState<string>(() =>
    initialSettingsPanel(canManage, canView, defaultPanel),
  );

  useEffect(() => {
    const sync = () =>
      setActive(initialSettingsPanel(canManage, canView, defaultPanel));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [canManage, canView, defaultPanel]);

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
    const nextPath =
      panel === "subscription"
        ? dashboardSettingsPath("subscription")
        : dashboardSectionPath("settings");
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
    !canViewDelivery &&
    !canManageDelivery &&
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

  return (
    <div className="set-page">
      <header className="set-head">
        <span className="cc-kicker">
          <Settings2 size={13} />
          {t("settings.kicker")}
        </span>
        <h2>{t("settings.title")}</h2>
        <p>{t("settings.subtitle")}</p>
      </header>

      <div className="set-shell">
        <nav className="set-nav">
          <button
            className={active === "personal-security" ? "is-active" : ""}
            onClick={() => selectPanel("personal-security")}
          >
            <ShieldCheck size={16} />
            {t("settings.personalSecurityTab")}
          </button>
          {canView &&
            settingGroups.map((group) => (
              <button
                key={group.id}
                className={active === group.id ? "is-active" : ""}
                onClick={() => selectPanel(group.id)}
              >
                {groupIcons[group.id]}
                {t(`settings.tabs.${group.id}`)}
              </button>
            ))}
          {/* So a aba "Geral", e nao a lista inteira: delivery.view autoriza o
              cartao de entregas que mora nela, e nenhum outro grupo. Sem este
              botao o painel padrao ate abriria, mas nao haveria como VOLTAR a
              ele depois de visitar "Minha seguranca". */}
          {!canView && canViewDelivery && (
            <button
              className={active === "general" ? "is-active" : ""}
              onClick={() => selectPanel("general")}
            >
              {groupIcons.general}
              {t("settings.tabs.general")}
            </button>
          )}
          {canView && (
            <button
              className={active === "personalization" ? "is-active" : ""}
              onClick={() => selectPanel("personalization")}
            >
              <Palette size={16} />
              {t("settings.tabs.personalization", "Personalização")}
            </button>
          )}
          {/*
            Fica atras de `canViewAlerts` (alert.view), e nao de `canManage`:
            ligar o
            aviso NO PROPRIO APARELHO e decisao de quem recebe, nao de quem
            administra a filial. Quem de fato e avisado continua sendo decidido
            no servidor pela permissao de gerenciar alertas.
          */}
          {canViewAlerts && (
            <button
              className={active === "alert-delivery" ? "is-active" : ""}
              onClick={() => selectPanel("alert-delivery")}
            >
              <BellRing size={16} />
              {t("settings.tabs.alertDelivery", "Aviso de alerta")}
            </button>
          )}
          {canManageStorefront && (
            <button
              className={active === "storefront" ? "is-active" : ""}
              onClick={() => selectPanel("storefront")}
            >
              <Link2 size={16} />
              {t("settings.tabs.storefront", "Loja online")}
            </button>
          )}
          {canView && (
            <button
              className={active === "payment-account" ? "is-active" : ""}
              onClick={() => selectPanel("payment-account")}
            >
              <Landmark size={16} />
              {t("settings.tabs.paymentAccount", "Recebimento")}
            </button>
          )}
          {showAdmin && (
            <button
              className={active === "users" ? "is-active" : ""}
              onClick={() => selectPanel("users")}
            >
              <ShieldAlert size={16} />
              {t("settings.usersTab")}
            </button>
          )}
          {canManage && (
            <button
              className={active === "subscription" ? "is-active" : ""}
              onClick={() => selectPanel("subscription")}
            >
              <CreditCard size={16} />
              {t("settings.subscriptionTab")}
            </button>
          )}
        </nav>

        <div className="set-body">
          {active === "storefront" && canManageStorefront ? (
            <StorefrontPanel token={token} canManage={canManageStorefront} />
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
            <PersonalizationPanel
              token={token as string}
              canManage={canManage}
            />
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
              {active === "general" && canViewDelivery && (
                <DeliveryLocationCard
                  token={token as string}
                  canManage={canManageDelivery}
                />
              )}
              {canView && (
                <SettingsPanel
                  key={active}
                  token={token as string}
                  groupId={active}
                  canManage={canManage}
                  onRemoteStateChange={onRemoteStateChange}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function initialSettingsPanel(
  canManage: boolean,
  canView: boolean,
  fallback: string,
): string {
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
  if (canView && new URLSearchParams(window.location.search).has("mercadopago")) {
    return "payment-account";
  }
  const route = parseDashboardRoute(window.location.pathname);
  return canManage &&
    route?.section === "settings" &&
    route.entity?.type === "settings"
    ? route.entity.id
    : fallback;
}

function SettingsPanel({
  token,
  groupId,
  canManage,
  onRemoteStateChange,
}: {
  token: string;
  groupId: string;
  canManage: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [draft, setDraft] = useState<Partial<BranchSettings>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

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

  const merged = useMemo(
    () => ({ ...(settings ?? {}), ...draft }) as BranchSettings,
    [settings, draft],
  );

  const changedKeys = Object.keys(draft) as (keyof BranchSettings)[];
  const dirty = changedKeys.some((k) => settings && draft[k] !== settings[k]);

  const save = useMutation({
    mutationFn: () => {
      if (!settingsAuthorityKnown) {
        throw new Error(t("settings.loadError"));
      }
      const payload: Partial<BranchSettings> = {};
      for (const key of changedKeys) {
        if (settings && draft[key] !== settings[key]) {
          (payload as Record<string, unknown>)[key] = draft[key];
        }
      }
      return api.updateBranchSettings(token, payload);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["branch-settings"], updated);
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      setDraft({});
      setError(null);
      setSaved(true);
    },
    onError: (e) =>
      setError(
        operatorErrorMessage(e, t, t("settings.saveError")),
      ),
  });

  function setField(key: keyof BranchSettings, value: unknown) {
    if (!settingsAuthorityKnown) return;
    setSaved(false);
    setDraft((d) => ({ ...d, [key]: value }));
  }

  if (!group) {
    return <div className="cust-muted">{t("settings.loadError")}</div>;
  }

  return (
    <RemoteDataBoundary
      state={settingsState}
      updatedAt={settingsQuery.dataUpdatedAt}
      surface={`settings-${groupId}`}
      onRetry={() => settingsQuery.refetch()}
      blockInteractionWhenStale
    >
      {settings ? (
        <div className="set-panel">
          <div className="set-panel-head">
            <h2>{t(`settings.tabs.${group.id}`)}</h2>
          </div>

          <div className="set-rows">
            {group.rows.map((field) => (
              <SettingRow
                key={field.key}
                field={field}
                value={merged[field.key]}
                disabled={!canManage || !settingsAuthorityKnown}
                onChange={(v) => setField(field.key, v)}
              />
            ))}
          </div>

          {/* As chaves acima dizem QUAIS documentos a filial imprime; este
              painel diz em QUAL impressora deste terminal cada papel sai — e e
              o unico lugar onde um pareamento errado pode ser desfeito sem ter
              um documento aberto na tela. Fica sem gate de permissao de
              proposito: a autorizacao de porta serial e do navegador deste
              aparelho, nao da filial, e nao ha nada para salvar no servidor. */}
          {group.id === "print" && <PrinterRoutesPanel />}

          {dirty && canManage && (
            <div className="set-savebar">
              <span>
                <AlertTriangle size={15} />
                {t("common.unsavedChanges")}
              </span>
              <div>
                <button className="cust-ghost" onClick={() => setDraft({})}>
                  {t("common.discard")}
                </button>
                <button
                  className="cust-primary"
                  disabled={save.isPending || !settingsAuthorityKnown}
                  onClick={() => save.mutate()}
                >
                  {save.isPending ? t("common.saving") : t("common.save")}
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
  onChange,
}: {
  field: SettingField;
  value: unknown;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="set-row">
      <div className="set-row-copy">
        <strong>
          {t(field.labelKey)}
          {field.warningKey && (
            <span className="set-warn-badge" title={t(field.warningKey)}>
              <ShieldAlert size={12} />
              {t("settings.sensitive")}
            </span>
          )}
        </strong>
        <span>{t(field.descriptionKey)}</span>
        {field.warningKey && (
          <em className="set-warn">{t(field.warningKey)}</em>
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
          >
            <i />
          </button>
        ) : field.type === "select" ? (
          <select
            aria-label={t(field.labelKey)}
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
              type="number"
              min={field.min}
              max={field.max}
              value={Number(value ?? 0)}
              disabled={disabled}
              onChange={(e) => onChange(Number(e.target.value))}
            />
            {field.unit && <span>{field.unit}</span>}
          </div>
        ) : (
          <input
            type="text"
            aria-label={t(field.labelKey)}
            value={String(value ?? "")}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </div>
    </div>
  );
}
