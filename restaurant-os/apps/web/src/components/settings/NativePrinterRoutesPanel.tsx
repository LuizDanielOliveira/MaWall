import { Printer, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { operatorErrorMessage } from "../../lib/operator-error";
import type {
  DesktopBridge,
  DesktopPrinter,
  DesktopPrinterRole,
  DesktopPrinterRoutes,
} from "../../lib/desktop-bridge";
import { PRINTER_ROLES } from "../../lib/thermal-printer";
import "./native-printer-routes-panel.css";

const ROLE_LABEL_KEY: Record<DesktopPrinterRole, string> = {
  kitchen: "settings.printers.roleKitchen",
  bar: "settings.printers.roleBar",
  cashier: "settings.printers.roleCashier",
};

/** Driver names belong to this Windows computer, never to branch settings. */
export function NativePrinterRoutesPanel({
  bridge,
}: {
  bridge: DesktopBridge;
}) {
  const { t } = useTranslation();
  const id = useId();
  const requestVersion = useRef(0);
  const [printers, setPrinters] = useState<DesktopPrinter[]>([]);
  const [routes, setRoutes] = useState<DesktopPrinterRoutes>({});
  const [drafts, setDrafts] = useState<DesktopPrinterRoutes>({});
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState<DesktopPrinterRole | null>(null);
  const [openingSettings, setOpeningSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<DesktopPrinterRoutes>({});
  const [savedRole, setSavedRole] = useState<DesktopPrinterRole | null>(null);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setLoaded(false);
    setError(null);
    setSavedRole(null);
    setRowErrors({});
    try {
      const [available, saved] = await Promise.all([
        bridge.printing.listPrinters(),
        bridge.printing.getRoutes(),
      ]);
      if (version !== requestVersion.current) return;
      setPrinters(available);
      setRoutes(saved);
      setDrafts(saved);
      setLoaded(true);
    } catch (cause) {
      if (version !== requestVersion.current) return;
      setError(
        operatorErrorMessage(cause, t, t("settings.printers.native.loadError")),
      );
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [bridge, t]);

  useEffect(() => {
    void refresh();
    return () => {
      requestVersion.current += 1;
    };
  }, [refresh]);

  async function save(role: DesktopPrinterRole) {
    if (!loaded || loading || saving) return;
    setSaving(role);
    setSavedRole(null);
    setRowErrors((current) => ({ ...current, [role]: undefined }));
    try {
      const saved = await bridge.printing.setRoute(role, drafts[role] || null);
      setRoutes(saved);
      setDrafts((current) => ({ ...current, [role]: saved[role] }));
      setSavedRole(role);
    } catch (cause) {
      setRowErrors((current) => ({
        ...current,
        [role]: operatorErrorMessage(
          cause,
          t,
          t("settings.printers.native.saveError"),
        ),
      }));
    } finally {
      setSaving(null);
    }
  }

  async function openSettings() {
    setOpeningSettings(true);
    setError(null);
    try {
      await bridge.printing.openSettings();
    } catch (cause) {
      setError(
        operatorErrorMessage(
          cause,
          t,
          t("settings.printers.native.settingsError"),
        ),
      );
    } finally {
      setOpeningSettings(false);
    }
  }

  const busy = loading || saving !== null || openingSettings;

  return (
    <section
      className="printer-routes native-printer-routes"
      aria-labelledby={`${id}-title`}
      aria-busy={busy}
    >
      <div className="printer-routes-head">
        <Printer size={16} aria-hidden="true" />
        <div>
          <strong id={`${id}-title`}>
            {t("settings.printers.native.title")}
          </strong>
          <p>{t("settings.printers.native.description")}</p>
        </div>
      </div>
      <div className="native-printer-routes-actions">
        <button
          type="button"
          className="printer-routes-forget"
          disabled={busy}
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {t("settings.printers.native.refresh")}
        </button>
        <button
          type="button"
          className="printer-routes-forget"
          disabled={busy}
          onClick={() => void openSettings()}
        >
          {t("settings.printers.native.openSettings")}
        </button>
      </div>
      {loading && (
        <p className="printer-routes-note" role="status">
          {t("settings.printers.native.loading")}
        </p>
      )}
      {error && (
        <p className="native-printer-routes-error" role="alert">
          {error}
        </p>
      )}
      {loaded && printers.length === 0 && (
        <p className="printer-routes-note" role="status">
          {t("settings.printers.native.empty")}
        </p>
      )}
      <ul className="printer-routes-list">
        {PRINTER_ROLES.map((role) => {
          const selected = drafts[role] ?? "";
          const missing =
            selected !== "" &&
            !printers.some((printer) => printer.name === selected);
          const changed = selected !== (routes[role] ?? "");
          const feedbackId = `${id}-${role}-feedback`;
          return (
            <li
              key={role}
              className="native-printer-routes-row"
              data-printer-role={role}
            >
              <label htmlFor={`${id}-${role}`}>{t(ROLE_LABEL_KEY[role])}</label>
              <select
                id={`${id}-${role}`}
                value={selected}
                disabled={busy || !loaded}
                aria-describedby={feedbackId}
                onChange={(event) => {
                  setDrafts((current) => ({
                    ...current,
                    [role]: event.target.value,
                  }));
                  setSavedRole(null);
                  setRowErrors((current) => ({
                    ...current,
                    [role]: undefined,
                  }));
                }}
              >
                <option value="">
                  {t("settings.printers.native.unassigned")}
                </option>
                {missing && (
                  <option value={selected} disabled>
                    {selected} — {t("settings.printers.native.unavailable")}
                  </option>
                )}
                {printers.map((printer) => (
                  <option key={printer.name} value={printer.name}>
                    {printer.displayName || printer.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="printer-routes-forget native-printer-routes-save"
                disabled={busy || !loaded || !changed || missing}
                onClick={() => void save(role)}
              >
                {saving === role
                  ? t("settings.printers.native.saving")
                  : t("settings.printers.native.save")}
              </button>
              <div id={feedbackId} className="native-printer-routes-feedback">
                {rowErrors[role] && (
                  <p className="native-printer-routes-error" role="alert">
                    {rowErrors[role]}
                  </p>
                )}
                {loaded && missing && (
                  <p className="printer-routes-note">
                    {t("settings.printers.native.missing")}
                  </p>
                )}
                {savedRole === role && (
                  <p className="printer-routes-note" role="status">
                    {t("settings.printers.native.saved")}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="printer-routes-note">
        {t("settings.printers.native.submittedHint")}
      </p>
    </section>
  );
}
