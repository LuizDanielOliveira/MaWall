import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import type { StorefrontTableQrIssue } from "../../lib/api";
import { formatDate } from "../../ui/formatters";
import { AdminStatus } from "./storefront-admin-editor";
import { useStorefrontCommand } from "./storefront-admin-command";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";

export function StorefrontTablesQrBlock({
  token,
  publicLink,
  storeName,
  canView,
  canManage,
}: {
  token: string | null;
  publicLink: string | null;
  storeName: string;
  canView: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const command = useStorefrontCommand(token);
  const setError = command.setError;
  const client = useQueryClient();
  const key = ["storefront-admin", command.identity, "table-qr"];
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.tableQrList(token!, { signal }),
    enabled: Boolean(token) && canView,
    gcTime: 0,
  });
  const [confirm, setConfirm] = useState<string | null>(null);
  const [secret, setSecret] = useState<StorefrontTableQrIssue | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  useEffect(
    () =>
      onAuthenticationTransition(() => {
        if (authenticationTransitionPending()) {
          setSecret(null);
          setQr(null);
          setConfirm(null);
          setUnknown(null);
        }
      }),
    [],
  );
  useEffect(() => {
    if (!secret || !publicLink) return;
    let stopped = false;
    const timer = setTimeout(() => {
      setSecret(null);
      setQr(null);
    }, 300000);
    void import("qrcode-generator")
      .then(({ default: make }) => {
        if (stopped) return;
        const code = make(0, "M");
        code.addData(`${publicLink}#mesa=${encodeURIComponent(secret.token)}`);
        code.make();
        setQr(code.createDataURL(8, 4));
      })
      .catch(() => {
        if (!stopped) setError(t("storefrontV5.admin.qrFailed"));
      });
    const afterPrint = () => {
      setSecret(null);
      setQr(null);
    };
    window.addEventListener("afterprint", afterPrint);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, [secret, publicLink, t, setError]);
  async function issue(tableId: string) {
    setSecret(null);
    setQr(null);
    setUnknown(tableId);
    const result = await command.run(`qr:${tableId}`, (token, options) =>
      api.issueTableQr(token, tableId, options),
    );
    setConfirm(null);
    if (result) {
      setUnknown(null);
      setSecret(result);
    }
    await client.invalidateQueries({ queryKey: key });
    void client.invalidateQueries({ queryKey: ["storefront-config"] });
  }
  if (!canView)
    return (
      <section className="sfp__block sfv__block">
        <h3>{t("storefrontV5.admin.tables")}</h3>
        <p>{t("storefrontV5.admin.tablePermissions")}</p>
      </section>
    );
  return (
    <section className="sfp__block sfv__block">
      <h3>{t("storefrontV5.admin.tables")}</h3>
      <p className="sfv__hint">{t("storefrontV5.admin.qrHint")}</p>
      <AdminStatus {...command} />
      {!publicLink ? <p>{t("storefrontV5.admin.qrNeedsSlug")}</p> : null}
      {list.isError ? (
        <p role="alert">{t("storefrontV5.admin.loadFailed")}</p>
      ) : null}
      <button
        type="button"
        disabled={command.busy}
        onClick={() => void list.refetch()}
      >
        {t("storefrontV5.admin.refresh")}
      </button>
      {unknown ? (
        <p className="sfv__error" role="alert">
          {t("storefrontV5.admin.qrUnknown")}
        </p>
      ) : null}
      <ul className="sfv__records">
        {list.data?.tables.map((table) => (
          <li key={table.tableId}>
            <strong>{table.tableLabel}</strong>
            <span>
              {t(
                table.active
                  ? "storefrontV5.admin.qrActive"
                  : "storefrontV5.admin.qrMissing",
              )}
            </span>
            {table.active ? (
              <>
                <code>{table.active.tokenHash.slice(0, 12)}</code>
                <time dateTime={table.active.createdAt}>
                  {formatDate(table.active.createdAt)}
                </time>
              </>
            ) : null}
            <button
              type="button"
              disabled={command.busy || !canManage || !publicLink}
              onClick={() => setConfirm(table.tableId)}
            >
              {t(
                table.active
                  ? "storefrontV5.admin.rotateQr"
                  : "storefrontV5.admin.issueQr",
              )}
            </button>
            {confirm === table.tableId ? (
              <div>
                <p>
                  {t(
                    table.active || unknown === table.tableId
                      ? "storefrontV5.admin.rotateConfirm"
                      : "storefrontV5.admin.issueConfirm",
                  )}
                </p>
                <button
                  type="button"
                  disabled={command.busy}
                  onClick={() => void issue(table.tableId)}
                >
                  {t("storefrontV5.admin.confirm")}
                </button>
                <button type="button" onClick={() => setConfirm(null)}>
                  {t("storefrontV5.admin.cancel")}
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {list.data?.tables.length === 0 ? (
        <p>{t("storefrontV5.admin.noTables")}</p>
      ) : null}
      {secret ? (
        <>
          <p role="status">{t("storefrontV5.admin.secretLifetime")}</p>
          <div className="sfv-qr-print">
            <h2>{storeName}</h2>
            <h3>{secret.tableLabel}</h3>
            {qr ? (
              <img
                src={qr}
                alt={t("storefrontV5.admin.tableQrAlt", {
                  table: secret.tableLabel,
                })}
              />
            ) : (
              <p role="status">{t("storefrontV5.admin.loading")}</p>
            )}
            <p>{t("storefrontV5.admin.qrInstructions")}</p>
            <small>{publicLink}</small>
          </div>
          <div className="sfv__actions">
            <button type="button" disabled={!qr} onClick={() => window.print()}>
              {t("storefrontV5.admin.print")}
            </button>
            <button
              type="button"
              onClick={() => {
                setSecret(null);
                setQr(null);
              }}
            >
              {t("storefrontV5.admin.forgetSecret")}
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
