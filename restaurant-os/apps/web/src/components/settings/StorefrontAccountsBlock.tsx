import { useEffect, useState, type FormEvent } from "react";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";
import { useTranslation } from "react-i18next";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import type { StorefrontAccount } from "../../lib/api";
import { formatDate } from "../../ui/formatters";
import { AdminField, AdminStatus } from "./storefront-admin-editor";
import { useStorefrontCommand } from "./storefront-admin-command";
export function StorefrontAccountsBlock({
  token,
  canManage,
}: {
  token: string | null;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const command = useStorefrontCommand(token);
  const [search, setSearch] = useState("");
  const [accounts, setAccounts] = useState<StorefrontAccount[] | null>(null);
  const [action, setAction] = useState<{
    id: string;
    kind: "erase" | "revoke";
  } | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  useEffect(
    () =>
      onAuthenticationTransition(() => {
        if (authenticationTransitionPending()) {
          setAccounts(null);
          setSearch("");
          setAction(null);
          setReason("");
          setConfirmation("");
        }
      }),
    [],
  );
  const [result, setResult] = useState<string | null>(null);
  async function find(event: FormEvent) {
    event.preventDefault();
    setAccounts(null);
    setResult(null);
    setAction(null);
    const data = await command.run(
      `account-search:${search}`,
      (token, options) => api.accounts(token, search.trim(), options),
    );
    if (data) setAccounts(data.accounts);
  }
  async function exportData(id: string) {
    const data = await command.run(`account-export:${id}`, (token, options) =>
      api.accountPersonalData(token, id, options),
    );
    if (!data) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `customer-data-${id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setResult(t("storefrontV5.admin.exportReady"));
  }
  async function confirmAction(event: FormEvent) {
    event.preventDefault();
    if (!action) return;
    const data = await command.run<unknown>(
      `account-${action.kind}:${action.id}:${JSON.stringify({ confirmation, reason })}`,
      (token, options) =>
        action.kind === "erase"
          ? api.eraseAccount(
              token,
              action.id,
              { confirmation: confirmation.trim(), reason: reason.trim() },
              options,
            )
          : api.revokeAccountSessions(token, action.id, options),
    );
    if (data) {
      setResult(
        t(
          action.kind === "erase"
            ? "storefrontV5.admin.erasureReady"
            : "storefrontV5.admin.sessionsRevoked",
        ),
      );
      if (action.kind === "erase")
        setAccounts(
          (current) => current?.filter((x) => x.id !== action.id) ?? null,
        );
      setAction(null);
      setConfirmation("");
      setReason("");
    }
  }
  if (!canManage)
    return (
      <section className="sfp__block sfv__block">
        <h3>{t("storefrontV5.admin.accounts")}</h3>
        <p>{t("storefrontV5.admin.customerPermission")}</p>
      </section>
    );
  return (
    <section className="sfp__block sfv__block">
      <h3>{t("storefrontV5.admin.accounts")}</h3>
      <p className="sfv__hint">{t("storefrontV5.admin.accountScope")}</p>
      <p>{t("storefrontV5.admin.localProfileBoundary")}</p>
      <AdminStatus {...command} />
      <form onSubmit={(e) => void find(e)}>
        <AdminField
          field="exactPhone"
          type="tel"
          value={search}
          maxLength={24}
          required
          disabled={command.busy}
          onChange={(value) => {
            setSearch(value);
            setAccounts(null);
            setAction(null);
            setResult(null);
          }}
        />
        <button type="submit" disabled={command.busy}>
          {t("storefrontV5.admin.search")}
        </button>
      </form>
      {accounts?.length === 0 ? (
        <p role="status">{t("storefrontV5.admin.noAccounts")}</p>
      ) : null}
      {result ? <p role="status">{result}</p> : null}
      <ul className="sfv__records">
        {accounts?.map((account) => (
          <li key={account.id}>
            <strong>{account.name ?? account.phoneMasked}</strong>
            <span>{account.phoneMasked}</span>
            <time dateTime={account.since}>{formatDate(account.since)}</time>
            <button
              type="button"
              disabled={command.busy}
              onClick={() => void exportData(account.id)}
            >
              {t("storefrontV5.admin.export")}
            </button>
            <button
              type="button"
              disabled={command.busy || account.erased}
              onClick={() => {
                setAction({ id: account.id, kind: "revoke" });
                setConfirmation("");
                setReason("");
              }}
            >
              {t("storefrontV5.admin.revokeSessions")}
            </button>
            <button
              type="button"
              disabled={command.busy || account.erased}
              onClick={() => {
                setAction({ id: account.id, kind: "erase" });
                setConfirmation("");
                setReason("");
              }}
            >
              {t("storefrontV5.admin.erase")}
            </button>
          </li>
        ))}
      </ul>
      {action ? (
        <form onSubmit={(e) => void confirmAction(e)}>
          <p>
            {t(
              action.kind === "erase"
                ? "storefrontV5.admin.erasureWarning"
                : "storefrontV5.admin.revokeWarning",
            )}
          </p>
          {action.kind === "erase" ? (
            <>
              <AdminField
                field="confirmationPhone"
                value={confirmation}
                maxLength={24}
                required
                disabled={command.busy}
                onChange={setConfirmation}
              />
              <AdminField
                field="reason"
                value={reason}
                maxLength={280}
                required
                disabled={command.busy}
                onChange={setReason}
              />
            </>
          ) : null}
          <div className="sfv__actions">
            <button
              type="submit"
              disabled={
                command.busy ||
                (action.kind === "erase" &&
                  (!confirmation.trim() || reason.trim().length < 3))
              }
            >
              {t("storefrontV5.admin.confirm")}
            </button>
            <button
              type="button"
              disabled={command.busy}
              onClick={() => setAction(null)}
            >
              {t("storefrontV5.admin.cancel")}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
