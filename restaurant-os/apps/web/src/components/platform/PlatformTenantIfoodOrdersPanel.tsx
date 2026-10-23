import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCcw,
  ShieldCheck,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type PlatformIfoodProductionOverview,
  type PlatformIfoodProductionModule,
} from "../../lib/api";
import {
  formatDateTime as formatCanonicalDateTime,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import {
  grantNeedsWaiver,
  grantRowState,
  grantDefaultExpiryDate,
  grantExpiryIso,
  GRANT_EVIDENCE_MAX,
  GRANT_EVIDENCE_MIN,
  GRANT_MAX_DAYS,
  GRANT_WAIVER_REASON_MIN,
} from "../../lib/ifood-production-grant-ui";
import { operatorErrorMessage } from "../../lib/operator-error";
import "./platform-tenant-panels.css";

type Connection = PlatformIfoodProductionOverview["connections"][number];

type Draft = {
  module: PlatformIfoodProductionModule;
  date: string;
  applicationApprovalEvidence: string;
  merchantAuthorizationEvidence: string;
  reason: string;
  /** So com o modulo Merchant recusado: a confirmacao do dono e o motivo. */
  waiverConfirmed: boolean;
  waiverReason: string;
};

/**
 * PEDIDOS DO IFOOD: O GRANT POR LOJA (25/09/2026).
 *
 * O grant e a autorizacao que deixa o MaWall processar pedidos e eventos de
 * UMA loja, e so ele: a conexao vira ACTIVE e o polling comeca. Ate esta data
 * emitir, renovar e revogar existiam so como rota (super-admin, MFA recente,
 * idempotencia, CSRF), sem tela e sem lista, e o grant vale no maximo 30
 * dias: vencido, a loja para de receber pedidos sem aviso nenhum. Este painel
 * mostra a validade de cada loja e emite pelas MESMAS rotas; quem decide
 * continua sendo o servidor (ele repete o diagnostico no iFood antes).
 *
 * 26/09: o iFood pode negar a consulta de lojas (modulo Merchant) mesmo com a
 * loja autorizada. Nesse estado (`merchantProbe: MODULE_REFUSED`) o grant
 * exige a confirmacao do dono com motivo (`merchantProbeWaiver`), libera a
 * conexao, e a primeira leitura de eventos confirma a autorizacao
 * (`merchantAuthorizationConfirmedAt`). Renovar sob um grant que ja tem a
 * confirmacao nao pede outra nem manda waiver: e a regra do servidor.
 */
export function PlatformTenantIfoodOrdersPanel({
  token,
  tenantId,
}: {
  token: string;
  tenantId: string;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = ["platform-tenant", tenantId, "ifood-production-grants"];
  const formatDate = (iso: string) => formatGrantDate(iso, i18n.language);
  const query = useQuery({
    queryKey,
    queryFn: () => api.platformIfoodProductionGrants(token, tenantId),
    staleTime: 30_000,
  });
  const [issuing, setIssuing] = useState<string | null>(null);
  const [module, setModule] = useState<PlatformIfoodProductionModule>("ORDERS");
  const [revoking, setRevoking] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const fail = (value: unknown) => {
    setNotice(null);
    setError(
      operatorErrorMessage(
        value,
        t,
        t("platformPage.tenant.ifoodOrders.errors.generic"),
      ),
    );
  };

  const issue = useMutation({
    mutationFn: (input: { connection: Connection; draft: Draft }) =>
      api.platformIssueIfoodProductionGrant(
        token,
        tenantId,
        input.connection.branchId,
        input.connection.publicId,
        {
          module: input.draft.module,
          expectedExecutionRevision: input.connection.executionRevision,
          clientId: input.connection.clientId ?? "",
          merchantId: input.connection.merchantId ?? "",
          expiresAt: grantExpiryIso(input.draft.date),
          applicationApprovalEvidence:
            input.draft.applicationApprovalEvidence.trim(),
          merchantAuthorizationEvidence:
            input.draft.merchantAuthorizationEvidence.trim(),
          reason: input.draft.reason.trim(),
          // Fora do estado certo o servidor recusa o waiver (400): so vai
          // quando a consulta de lojas foi recusada.
          ...(input.draft.module === "ORDERS" &&
          grantNeedsWaiver(input.connection)
            ? {
                merchantProbeWaiver: {
                  reason: input.draft.waiverReason.trim(),
                },
              }
            : {}),
        },
      ),
    onSuccess: (result) => {
      setIssuing(null);
      setDraft(null);
      setError(null);
      setNotice(
        t(
          result.renewed
            ? "platformPage.tenant.ifoodOrders.notice.renewed"
            : "platformPage.tenant.ifoodOrders.notice.granted",
          { date: formatDate(result.expiresAt) },
        ),
      );
      void refresh();
    },
    onError: fail,
  });
  const revoke = useMutation({
    mutationFn: (input: { connection: Connection; grantId: string }) =>
      api.platformRevokeIfoodProductionGrant(
        token,
        tenantId,
        input.connection.branchId,
        input.grantId,
        { reason: revokeReason.trim() },
      ),
    onSuccess: () => {
      setRevoking(null);
      setRevokeReason("");
      setError(null);
      setNotice(t("platformPage.tenant.ifoodOrders.notice.revoked"));
      void refresh();
    },
    onError: fail,
  });
  const busy = issue.isPending || revoke.isPending;

  function openIssue(connection: Connection) {
    setRevoking(null);
    setIssuing(connection.publicId);
    setError(null);
    // Renovar repete a evidencia do grant vivo; o dono ajusta o que mudou.
    setDraft({
      module,
      date: grantDefaultExpiryDate(new Date()),
      applicationApprovalEvidence:
        connection.grant?.applicationApprovalEvidence ?? "",
      merchantAuthorizationEvidence:
        connection.grant?.merchantAuthorizationEvidence ?? "",
      reason: connection.grant?.reason ?? "",
      // A confirmacao nunca vem marcada: e uma afirmacao do dono, a cada vez.
      waiverConfirmed: false,
      waiverReason: connection.grant?.merchantProbeWaiver?.reason ?? "",
    });
  }

  if (query.isLoading)
    return (
      <div className="pt-state" role="status">
        {t("platformPage.tenant.ifoodOrders.loading")}
      </div>
    );
  if (query.isError || !query.data)
    return (
      <div className="pt-state is-error" role="alert">
        <AlertTriangle size={19} />
        <strong>{t("platformPage.tenant.ifoodOrders.loadError")}</strong>
        <button type="button" onClick={() => void query.refetch()}>
          {t("platformPage.common.retry")}
        </button>
      </div>
    );

  const now = new Date();
  const connections = query.data.connections.map((connection) => ({
    ...connection,
    grant:
      module === "ORDERS"
        ? connection.grant
        : (connection.moduleGrants?.find((entry) => entry.module === module)
            ?.grant ?? null),
  }));
  const textReady = (value: string) =>
    value.trim().length >= GRANT_EVIDENCE_MIN &&
    value.length <= GRANT_EVIDENCE_MAX;

  return (
    <section className="pt-panel" aria-labelledby="pt-ifood-orders-title">
      <header className="pt-panel-head">
        <div>
          <span className="cc-kicker">
            {t("platformPage.tenant.ifoodOrders.kicker")}
          </span>
          <h3 id="pt-ifood-orders-title">
            {t("platformPage.tenant.ifoodOrders.title")}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCcw size={13} />{" "}
          {query.isFetching
            ? t("platformPage.common.refreshing")
            : t("platformPage.common.refresh")}
        </button>
      </header>
      <p className="pt-form-note">
        {t("platformPage.tenant.ifoodOrders.intro", { days: GRANT_MAX_DAYS })}
      </p>
      <label className="pt-field">
        {t("platformPage.tenant.ifoodOrders.module")}
        <select
          value={module}
          disabled={busy}
          onChange={(event) => {
            setModule(event.target.value as PlatformIfoodProductionModule);
            setIssuing(null);
            setDraft(null);
            setRevoking(null);
            setRevokeReason("");
            setNotice(null);
            setError(null);
          }}
        >
          {(["ORDERS", "MERCHANT", "REVIEW", "CATALOG"] as const).map(
            (value) => (
              <option key={value} value={value}>
                {t(`platformPage.tenant.ifoodOrders.modules.${value}`)}
              </option>
            ),
          )}
        </select>
      </label>

      {notice && (
        <p className="pt-inline-note" role="status">
          <CheckCircle2 size={14} />
          {notice}
        </p>
      )}
      {error && (
        <p className="pt-inline-error" role="alert">
          {error}
        </p>
      )}

      {connections.length === 0 ? (
        <div className="pt-empty">
          <ShieldCheck size={20} />
          <span>
            <strong>{t("platformPage.tenant.ifoodOrders.emptyTitle")}</strong>
            {t("platformPage.tenant.ifoodOrders.emptyBody")}
          </span>
        </div>
      ) : (
        <ul className="pt-ifood-list">
          {connections.map((connection) => {
            const state = grantRowState(connection, now);
            const grant = connection.grant;
            const closed =
              connection.status === "PAUSED" ||
              connection.status === "DISCONNECTED";
            const mayIssue =
              !closed &&
              !connection.identityError &&
              Boolean(connection.clientId && connection.merchantId);
            const formOpen =
              issuing === connection.publicId && draft?.module === module;
            const probeRefused = connection.merchantProbe === "MODULE_REFUSED";
            const needsWaiver =
              module === "ORDERS" && grantNeedsWaiver(connection);
            const waiverReady =
              !needsWaiver ||
              Boolean(
                draft?.waiverConfirmed &&
                draft.waiverReason.trim().length >= GRANT_WAIVER_REASON_MIN &&
                draft.waiverReason.length <= GRANT_EVIDENCE_MAX,
              );
            return (
              <li
                key={connection.publicId}
                className={`pt-ifood-row is-${state}`}
              >
                <header>
                  <strong>{connection.displayName}</strong>
                  <span>
                    {connection.branchName ?? connection.branchId} ·{" "}
                    {connection.status}
                  </span>
                </header>
                <dl>
                  <div>
                    <dt>{t("platformPage.tenant.ifoodOrders.merchant")}</dt>
                    <dd>
                      {connection.merchantId ??
                        t("platformPage.tenant.ifoodOrders.missing")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("platformPage.tenant.ifoodOrders.clientId")}</dt>
                    <dd>
                      {connection.clientId ??
                        t("platformPage.tenant.ifoodOrders.missing")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("platformPage.tenant.ifoodOrders.revision")}</dt>
                    <dd>{connection.executionRevision}</dd>
                  </div>
                  <div>
                    <dt>{t("platformPage.tenant.ifoodOrders.grant")}</dt>
                    <dd>
                      {t(`platformPage.tenant.ifoodOrders.state.${state}`, {
                        date: grant ? formatDate(grant.expiresAt) : "",
                      })}
                    </dd>
                  </div>
                </dl>
                {connection.identityError && (
                  <p className="pt-form-note">
                    {t(
                      `platformPage.tenant.ifoodOrders.identity.${connection.identityError}`,
                      {
                        defaultValue: t(
                          "platformPage.tenant.ifoodOrders.identity.unknown",
                          { code: connection.identityError },
                        ),
                      },
                    )}
                  </p>
                )}
                {closed && (
                  <p className="pt-form-note">
                    {t("platformPage.tenant.ifoodOrders.closed")}
                  </p>
                )}
                {probeRefused && (
                  <p className="pt-form-note pt-ifood-probe">
                    {t("platformPage.tenant.ifoodOrders.probeRefused")}
                  </p>
                )}
                {connection.merchantAuthorizationConfirmedAt && (
                  <p className="pt-form-note pt-ifood-confirmed">
                    {t("platformPage.tenant.ifoodOrders.confirmedAt", {
                      date: formatDate(
                        connection.merchantAuthorizationConfirmedAt,
                      ),
                    })}
                  </p>
                )}
                {grant?.merchantProbeWaiver && (
                  <p className="pt-form-note pt-ifood-waiver">
                    {t("platformPage.tenant.ifoodOrders.waiver", {
                      date: formatDate(grant.merchantProbeWaiver.grantedAt),
                      reason: grant.merchantProbeWaiver.reason,
                    })}
                  </p>
                )}

                <div className="pt-admin-actions">
                  <button
                    type="button"
                    disabled={busy || !mayIssue}
                    onClick={() => openIssue(connection)}
                  >
                    {t(
                      grant?.valid
                        ? "platformPage.tenant.ifoodOrders.renew"
                        : "platformPage.tenant.ifoodOrders.issue",
                    )}
                  </button>
                  {grant && (
                    <button
                      type="button"
                      className="pt-sensitive"
                      disabled={busy}
                      onClick={() => {
                        setIssuing(null);
                        setDraft(null);
                        setRevokeReason("");
                        setRevoking(grant.id);
                      }}
                    >
                      {t("platformPage.tenant.ifoodOrders.revoke")}
                    </button>
                  )}
                </div>

                {formOpen && draft && (
                  <form
                    className="pt-admin-form"
                    onSubmit={(event: FormEvent) => {
                      event.preventDefault();
                      issue.mutate({ connection, draft });
                    }}
                  >
                    <label>
                      {t("platformPage.tenant.ifoodOrders.form.expires")}
                      <input
                        type="date"
                        value={draft.date}
                        min={grantDefaultExpiryDate(now, 1)}
                        max={grantDefaultExpiryDate(now)}
                        required
                        onChange={(event) =>
                          setDraft({ ...draft, date: event.target.value })
                        }
                      />
                    </label>
                    <p className="pt-form-note">
                      {t("platformPage.tenant.ifoodOrders.form.expiresHint", {
                        days: GRANT_MAX_DAYS,
                      })}
                    </p>
                    {(
                      [
                        "applicationApprovalEvidence",
                        "merchantAuthorizationEvidence",
                        "reason",
                      ] as const
                    ).map((field) => (
                      <label key={field} className="is-wide">
                        {t(`platformPage.tenant.ifoodOrders.form.${field}`)}
                        <textarea
                          value={draft[field]}
                          maxLength={GRANT_EVIDENCE_MAX}
                          placeholder={t(
                            `platformPage.tenant.ifoodOrders.form.${field}Placeholder`,
                          )}
                          required
                          onChange={(event) =>
                            setDraft({ ...draft, [field]: event.target.value })
                          }
                        />
                      </label>
                    ))}
                    {needsWaiver ? (
                      <>
                        <p className="pt-form-note">
                          {t("platformPage.tenant.ifoodOrders.form.waiverNote")}
                        </p>
                        <label className="is-wide pt-ifood-waiver-check">
                          <input
                            type="checkbox"
                            checked={draft.waiverConfirmed}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                waiverConfirmed: event.target.checked,
                              })
                            }
                          />
                          {t(
                            "platformPage.tenant.ifoodOrders.form.waiverCheck",
                          )}
                        </label>
                        <label className="is-wide">
                          {t(
                            "platformPage.tenant.ifoodOrders.form.waiverReason",
                          )}
                          <textarea
                            value={draft.waiverReason}
                            maxLength={GRANT_EVIDENCE_MAX}
                            required
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                waiverReason: event.target.value,
                              })
                            }
                          />
                        </label>
                        <p className="pt-form-note">
                          {t(
                            "platformPage.tenant.ifoodOrders.form.waiverReasonHint",
                            { min: GRANT_WAIVER_REASON_MIN },
                          )}
                        </p>
                      </>
                    ) : (
                      <p className="pt-form-note">
                        {t(
                          probeRefused && module === "ORDERS"
                            ? "platformPage.tenant.ifoodOrders.form.waiverKept"
                            : "platformPage.tenant.ifoodOrders.form.checkNote",
                        )}
                      </p>
                    )}
                    <div className="pt-admin-actions">
                      <button
                        type="submit"
                        disabled={
                          busy ||
                          !draft.date ||
                          !textReady(draft.applicationApprovalEvidence) ||
                          !textReady(draft.merchantAuthorizationEvidence) ||
                          !textReady(draft.reason) ||
                          !waiverReady
                        }
                      >
                        {issue.isPending
                          ? t("platformPage.tenant.ifoodOrders.form.sending")
                          : t("platformPage.tenant.ifoodOrders.form.submit")}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setIssuing(null);
                          setDraft(null);
                        }}
                      >
                        {t("platformPage.tenant.ifoodOrders.form.cancel")}
                      </button>
                    </div>
                  </form>
                )}

                {grant && revoking === grant.id && (
                  <form
                    className="pt-admin-form"
                    onSubmit={(event: FormEvent) => {
                      event.preventDefault();
                      revoke.mutate({ connection, grantId: grant.id });
                    }}
                  >
                    <p className="pt-form-note">
                      {t("platformPage.tenant.ifoodOrders.revokeWarning")}
                    </p>
                    <label className="is-wide">
                      {t("platformPage.tenant.ifoodOrders.form.reason")}
                      <textarea
                        value={revokeReason}
                        maxLength={GRANT_EVIDENCE_MAX}
                        required
                        onChange={(event) =>
                          setRevokeReason(event.target.value)
                        }
                      />
                    </label>
                    <div className="pt-admin-actions">
                      <button
                        type="submit"
                        className="pt-sensitive"
                        disabled={busy || !textReady(revokeReason)}
                      >
                        {t("platformPage.tenant.ifoodOrders.revokeConfirm")}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setRevoking(null)}
                      >
                        {t("platformPage.tenant.ifoodOrders.form.cancel")}
                      </button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <footer className="pt-foot">
        <ShieldCheck size={13} /> {t("platformPage.tenant.ifoodOrders.footer")}
      </footer>
    </section>
  );
}

/** Mesmo formato dos outros paineis da plataforma: instante em UTC, com o fuso. */
function formatGrantDate(value: string, locale: string) {
  try {
    return formatCanonicalDateTime(
      parseExplicitInstant(value),
      { locale, timeZone: "UTC" },
      { dateStyle: "short", timeStyle: "short", timeZoneName: "short" },
    );
  } catch {
    return value;
  }
}
