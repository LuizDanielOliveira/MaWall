import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Info,
  RefreshCw,
  ScanQrCode,
  ScrollText,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import type { StorefrontTableQrIssue } from "../../lib/api";
import { formatDate } from "../../ui/formatters";
import { useStorefrontCommand } from "./storefront-admin-command";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";

/*
 * MESAS E QR (D12): o QR de CADA MESA — o da loja mora no Inicio.
 *
 * O SEGREDO DO QR APARECE UMA VEZ. A lista do servidor so traz o hash do QR
 * ativo; a folha impressa so pode ser gerada no instante da emissao, e some
 * em 5 minutos ou ao imprimir (`afterprint`). Por isso uma mesa com QR ativo
 * nao tem "Imprimir" de novo: tem "Substituir QR", que emite uma folha nova
 * e invalida a anterior — com a pergunta no proprio cartao, porque as folhas
 * antigas param de funcionar na hora.
 *
 * Lista paginada POR REGISTRO ("Mesas 1–4 de 10"), nunca "pagina 3 de 8".
 */
const PAGE = 4;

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
  const [page, setPage] = useState(0);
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
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.admin.tablePermissions")}</span>
      </p>
    );
  const tables = list.data?.tables ?? [];
  const withQr = tables.filter((table) => table.active).length;
  const last = Math.max(0, Math.ceil(tables.length / PAGE) - 1);
  const current = Math.min(page, last);
  const shown = tables.slice(current * PAGE, current * PAGE + PAGE);
  return (
    <div className="sfx-part">
      {command.error ? (
        <p className="sfx-field__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{command.error}</span>
        </p>
      ) : command.busy ? (
        <p className="sfx-phint" role="status">
          {t("storefrontV5.saving")}
        </p>
      ) : null}
      {!publicLink ? (
        <p className="sfx-note sfx-note--warn">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{t("storefrontV5.admin.qrNeedsSlug")}</span>
        </p>
      ) : null}
      {list.isError ? (
        <p className="sfx-field__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{t("storefrontV5.admin.loadFailed")}</span>
        </p>
      ) : null}
      {unknown ? (
        <p className="sfx-note sfx-note--warn" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{t("storefrontV5.admin.qrUnknown")}</span>
        </p>
      ) : null}

      {secret ? (
        <div className="sfx-qrsheet">
          <p className="sfx-note sfx-note--info" role="status">
            <Info size={16} aria-hidden="true" />
            <span>{t("storefrontV5.admin.secretLifetime")}</span>
          </p>
          <div className="sfv-qr-print sfx-qrprint">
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
          <div className="sfx-media__bar">
            <button
              type="button"
              className="sfx-btn sfx-btn--primary"
              disabled={!qr}
              onClick={() => window.print()}
            >
              <ScrollText size={16} aria-hidden="true" />
              {t("storefrontV5.admin.print")}
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              onClick={() => {
                setSecret(null);
                setQr(null);
              }}
            >
              <X size={16} aria-hidden="true" />
              {t("storefrontV5.admin.forgetSecret")}
            </button>
          </div>
        </div>
      ) : null}

      <div className="sfx-listhead">
        <span className="sfx-psec__title">
          {t("storefrontV5.ops.mesas.counts", {
            withQr,
            without: tables.length - withQr,
          })}
        </span>
        {tables.length > PAGE ? (
          <span className="sfx-pager">
            <span>
              {t("storefrontV5.ops.mesas.range", {
                from: current * PAGE + 1,
                to: Math.min(tables.length, current * PAGE + PAGE),
                total: tables.length,
              })}
            </span>
            <button
              type="button"
              className="sfx-btn sfx-btn--icon"
              disabled={current === 0}
              aria-label={t("storefrontV5.ops.mesas.previous")}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--icon"
              disabled={current >= last}
              aria-label={t("storefrontV5.ops.mesas.next")}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </span>
        ) : null}
        <button
          type="button"
          className="sfx-btn sfx-btn--ghost"
          disabled={command.busy || list.isFetching}
          onClick={() => void list.refetch()}
          title={t("storefrontV5.admin.refresh")}
        >
          <RefreshCw size={16} aria-hidden="true" />
          <span className="sfx-sr">{t("storefrontV5.admin.refresh")}</span>
        </button>
      </div>
      {list.isPending ? (
        <p className="sfx-phint" role="status">
          {t("storefrontV5.admin.loading")}
        </p>
      ) : null}
      <ul className="sfx-list">
        {shown.map((table) =>
          confirm === table.tableId ? (
            <li key={table.tableId} className="sfx-confirm sfx-confirm--warn">
              <p className="sfx-confirm__question">
                <TriangleAlert size={16} aria-hidden="true" />
                {t(
                  table.active || unknown === table.tableId
                    ? "storefrontV5.admin.rotateConfirm"
                    : "storefrontV5.admin.issueConfirm",
                )}
              </p>
              <div className="sfx-confirm__actions">
                <button
                  type="button"
                  className="sfx-btn sfx-btn--danger"
                  disabled={command.busy}
                  onClick={() => void issue(table.tableId)}
                >
                  {t(
                    table.active || unknown === table.tableId
                      ? "storefrontV5.admin.rotateDo"
                      : "storefrontV5.admin.issueDo",
                  )}
                </button>
                {/* Foco no lado seguro e nomes claros (m6 da revisao de
                    fidelidade): era "Confirmar · Cancelar". */}
                <button
                  type="button"
                  className="sfx-btn"
                  autoFocus
                  onClick={() => setConfirm(null)}
                >
                  {t("storefrontV5.admin.rotateKeep")}
                </button>
              </div>
            </li>
          ) : (
            <li key={table.tableId} className="sfx-li sfx-li--static">
              <span
                className={`sfx-qrthumb${table.active ? " is-on" : ""}`}
                aria-hidden="true"
              >
                <ScanQrCode size={22} />
              </span>
              <span className="sfx-li__t">
                <b>{table.tableLabel}</b>
                <small>
                  {table.active ? (
                    <>
                      {t("storefrontV5.ops.mesas.activeSince")}{" "}
                      <time dateTime={table.active.createdAt}>
                        {formatDate(table.active.createdAt)}
                      </time>
                    </>
                  ) : (
                    t("storefrontV5.ops.mesas.noQr")
                  )}
                </small>
              </span>
              <span className="sfx-li__acts">
                <button
                  type="button"
                  className={`sfx-btn${table.active ? " sfx-btn--ghost" : " sfx-btn--primary"}`}
                  disabled={command.busy || !canManage || !publicLink}
                  onClick={() => setConfirm(table.tableId)}
                >
                  {table.active ? null : (
                    <ScanQrCode size={16} aria-hidden="true" />
                  )}
                  {t(
                    table.active
                      ? "storefrontV5.admin.rotateQr"
                      : "storefrontV5.admin.issueQr",
                  )}
                </button>
              </span>
            </li>
          ),
        )}
      </ul>
      {list.data?.tables.length === 0 ? (
        <p className="sfx-phint">{t("storefrontV5.admin.noTables")}</p>
      ) : null}
      <p className="sfx-lockline">
        <ShieldCheck size={15} aria-hidden="true" />
        {t("storefrontV5.ops.mesas.once")}
      </p>
    </div>
  );
}
