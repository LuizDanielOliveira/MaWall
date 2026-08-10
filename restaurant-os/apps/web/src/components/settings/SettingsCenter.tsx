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
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api, type BranchSettings } from "../../lib/api";
import {
  dashboardSectionPath,
  dashboardSettingsPath,
  parseDashboardRoute,
} from "../../lib/dashboard-route";
import { AdminCenter } from "../admin/AdminCenter";
import { AlertDeliveryPanel } from "./AlertDeliveryPanel";
import { SubscriptionPanel } from "../commercial/SubscriptionPanel";
import { DeliveryLocationCard } from "../delivery/DeliveryLocationCard";
import { MfaSecurityPanel } from "./MfaSecurityPanel";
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
  /** `tenant.manage`: ligar e desligar recurso da conta inteira. */
  canManageTenant: boolean;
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
  canManageTenant,
}: Props) {
  const { t } = useTranslation();
  const showAdmin = canViewUsers || canViewRoles;
  const defaultPanel = canView ? "general" : showAdmin ? "users" : "general";
  const [active, setActive] = useState<string>(() =>
    initialSettingsPanel(canManage, defaultPanel),
  );

  useEffect(() => {
    const sync = () => setActive(initialSettingsPanel(canManage, defaultPanel));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [canManage, defaultPanel]);

  function selectPanel(panel: string) {
    const nextPath =
      panel === "subscription"
        ? dashboardSettingsPath("subscription")
        : dashboardSectionPath("settings");
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    setActive(panel);
  }

  if (!canView && !showAdmin && !canManageDelivery) {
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
            Fica atras de `canView` (alert.view), e nao de `canManage`: ligar o
            aviso NO PROPRIO APARELHO e decisao de quem recebe, nao de quem
            administra a filial. Quem de fato e avisado continua sendo decidido
            no servidor pela permissao de gerenciar alertas.
          */}
          {canView && (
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
              {t("settings.tabs.storefront", "Link público")}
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
          {active === "storefront" ? (
            <StorefrontPanel token={token} canManage={canManageStorefront} />
          ) : active === "subscription" ? (
            <SubscriptionPanel token={token as string} />
          ) : active === "personalization" ? (
            <PersonalizationPanel
              token={token as string}
              canManage={canManage}
            />
          ) : active === "alert-delivery" ? (
            <AlertDeliveryPanel />
          ) : active === "personal-security" ? (
            <MfaSecurityPanel token={token as string} />
          ) : active === "users" ? (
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
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function initialSettingsPanel(canManage: boolean, fallback: string): string {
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
}: {
  token: string;
  groupId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Partial<BranchSettings>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["branch-settings"],
    queryFn: () => api.branchSettings(token),
  });

  const settings = settingsQuery.data;
  const group = settingGroups.find((g) => g.id === groupId);

  const merged = useMemo(
    () => ({ ...(settings ?? {}), ...draft }) as BranchSettings,
    [settings, draft],
  );

  const changedKeys = Object.keys(draft) as (keyof BranchSettings)[];
  const dirty = changedKeys.some((k) => settings && draft[k] !== settings[k]);

  const save = useMutation({
    mutationFn: () => {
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
        e instanceof ApiError
          ? ((e.payload as { message?: string })?.message ?? e.message)
          : t("settings.saveError"),
      ),
  });

  function setField(key: keyof BranchSettings, value: unknown) {
    setSaved(false);
    setDraft((d) => ({ ...d, [key]: value }));
  }

  if (settingsQuery.isLoading) {
    return <div className="cust-muted">{t("settings.loading")}</div>;
  }
  if (!settings || !group) {
    return <div className="cust-muted">{t("settings.loadError")}</div>;
  }

  return (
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
            disabled={!canManage}
            onChange={(v) => setField(field.key, v)}
          />
        ))}
      </div>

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
              disabled={save.isPending}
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
