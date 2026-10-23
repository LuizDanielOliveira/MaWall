import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { usePermissions } from "../../auth/permissions";
import { api, type CatalogUncertainCommand } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { formatDateTime } from "../../ui/formatters";
import "./catalog-command-resolution.css";

type Draft = {
  command: CatalogUncertainCommand;
  connectionRevision: number;
  outcome: "APPLIED" | "NOT_APPLIED" | "";
  reason: string;
  evidence: string;
  confirm: string;
  finalityConfirmed: boolean;
  idempotencyKey: string;
};

/** Disposition records the operator's evidence; it never re-sends the PATCH. */
export function CatalogCommandResolutionPanel({
  token,
  publicId,
}: {
  token: string;
  publicId: string;
}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const canRead = can("settings.manage") && can("product.view");
  const canResolve = can("settings.manage") && can("product.manage");
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState(false);
  const query = useQuery({
    queryKey: ["catalog-command-resolutions", publicId, page],
    queryFn: () => api.catalogUncertainCommands(token, publicId, page),
    enabled: canRead,
  });
  const resolve = useMutation({
    mutationFn: (value: Draft) => {
      if (!canResolve || !valid(value))
        throw new Error(t("integrations.center.commandResolution.incomplete"));
      return api.resolveCatalogCommand(
        token,
        publicId,
        value.command.id,
        {
          confirm: value.confirm.trim(),
          expectedUpdatedAt: value.command.updatedAt,
          expectedExecutionRevision: value.connectionRevision,
          expectedCommandRevision: value.command.executionRevision,
          merchantRef: value.command.merchantRef,
          outcome: value.outcome as "APPLIED" | "NOT_APPLIED",
          reason: value.reason.trim(),
          evidence: value.evidence.trim(),
          finalityConfirmed: true,
        },
        value.idempotencyKey,
      );
    },
    onSuccess: () => {
      setDraft(null);
      setNotice(true);
      void client.invalidateQueries({
        queryKey: ["catalog-command-resolutions", publicId],
      });
    },
  });
  function edit(patch: Partial<Draft>) {
    resolve.reset();
    setDraft((current) =>
      current
        ? { ...current, ...patch, idempotencyKey: crypto.randomUUID() }
        : null,
    );
  }
  if (!canRead) return null;
  const key = "integrations.center.commandResolution.";
  return (
    <section
      className="integration-subpanel catalog-command-resolution"
      aria-label={t(key + "title")}
    >
      <header>
        <h3>{t(key + "title")}</h3>
      </header>
      <p>{t(key + "description")}</p>
      {notice && <p role="status">{t(key + "saved")}</p>}
      {query.isLoading ? (
        <p role="status">{t(key + "loading")}</p>
      ) : query.isError ? (
        <p role="alert">
          {operatorErrorMessage(query.error, t, t(key + "loadError"))}
        </p>
      ) : query.data?.items.length === 0 ? (
        <p>{t(key + "empty")}</p>
      ) : (
        <ul className="catalog-command-resolution-list">
          {query.data?.items.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{t(key + "types." + item.type)}</strong>
                <span>
                  {t(
                    key +
                      (item.type.includes("_OPTION") ? "option" : "product"),
                    { id: item.externalId },
                  )}
                </span>
                <small>{formatDateTime(item.createdAt)}</small>
                <details className="catalog-command-identifiers">
                  <summary>{t(key + "identifiers")}</summary>
                  <small>{t(key + "merchant", { id: item.merchantRef })}</small>
                  <code>{item.id}</code>
                  {item.providerRef && (
                    <small>
                      {t(key + "receipt", { id: item.providerRef })}
                    </small>
                  )}
                </details>
              </div>
              {canResolve && (
                <button
                  type="button"
                  className="cust-ghost"
                  disabled={resolve.isPending}
                  onClick={() => {
                    resolve.reset();
                    setNotice(false);
                    setDraft({
                      command: item,
                      connectionRevision: query.data!.executionRevision,
                      outcome: "",
                      reason: "",
                      evidence: "",
                      confirm: "",
                      finalityConfirmed: false,
                      idempotencyKey: crypto.randomUUID(),
                    });
                  }}
                >
                  {t(key + "review")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!canResolve && <p>{t(key + "permission")}</p>}
      {draft && canResolve && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (valid(draft) && !resolve.isPending) resolve.mutate(draft);
          }}
        >
          <fieldset disabled={resolve.isPending}>
            <legend>{t(key + "decision")}</legend>
            <p>{t(key + "warning")}</p>
            <code>{draft.command.id}</code>
            {draft.command.providerRef && (
              <p>{t(key + "receipt", { id: draft.command.providerRef })}</p>
            )}
            <label>
              {t(key + "outcome")}
              <select
                value={draft.outcome}
                onChange={(event) =>
                  edit({ outcome: event.target.value as Draft["outcome"] })
                }
                required
              >
                <option value="">{t(key + "choose")}</option>
                <option value="APPLIED">{t(key + "applied")}</option>
                <option value="NOT_APPLIED">{t(key + "notApplied")}</option>
              </select>
            </label>
            <label>
              {t(key + "evidence")}
              <textarea
                value={draft.evidence}
                onChange={(event) => edit({ evidence: event.target.value })}
                minLength={20}
                maxLength={2000}
                required
              />
            </label>
            <label>
              {t(key + "reason")}
              <textarea
                value={draft.reason}
                onChange={(event) => edit({ reason: event.target.value })}
                minLength={12}
                maxLength={500}
                required
              />
            </label>
            <label>
              {t(key + "confirm")}
              <input
                value={draft.confirm}
                onChange={(event) => edit({ confirm: event.target.value })}
                autoComplete="off"
                required
              />
            </label>
            <label className="catalog-command-finality">
              <input
                type="checkbox"
                checked={draft.finalityConfirmed}
                onChange={(event) =>
                  edit({ finalityConfirmed: event.target.checked })
                }
                required
              />
              {t(key + "finality")}
            </label>
            <div className="catalog-command-actions">
              <button
                type="submit"
                className="cust-primary"
                disabled={!valid(draft) || resolve.isPending}
              >
                {t(key + "save")}
              </button>
              <button
                type="button"
                className="cust-ghost"
                onClick={() => {
                  setDraft(null);
                  resolve.reset();
                }}
              >
                {t(key + "cancel")}
              </button>
            </div>
          </fieldset>
          {resolve.isError && (
            <p role="alert">
              {operatorErrorMessage(resolve.error, t, t(key + "saveError"))}
            </p>
          )}
        </form>
      )}
      <div className="catalog-command-actions">
        <button
          type="button"
          className="cust-ghost"
          disabled={query.isFetching || resolve.isPending}
          onClick={() => {
            setDraft(null);
            resolve.reset();
            void query.refetch();
          }}
        >
          {t(key + "reload")}
        </button>
        {page > 1 && (
          <button
            type="button"
            className="cust-ghost"
            disabled={query.isFetching || resolve.isPending}
            onClick={() => {
              setDraft(null);
              setPage(page - 1);
            }}
          >
            {t(key + "previous")}
          </button>
        )}
        {query.data?.hasMore && (
          <button
            type="button"
            className="cust-ghost"
            disabled={query.isFetching || resolve.isPending}
            onClick={() => {
              setDraft(null);
              setPage(page + 1);
            }}
          >
            {t(key + "next")}
          </button>
        )}
      </div>
    </section>
  );
}

function valid(draft: Draft) {
  return Boolean(
    draft.outcome &&
    draft.reason.trim().length >= 12 &&
    draft.reason.trim().length <= 500 &&
    draft.evidence.trim().length >= 20 &&
    draft.evidence.trim().length <= 2000 &&
    draft.confirm.trim() === draft.command.id &&
    draft.finalityConfirmed,
  );
}
