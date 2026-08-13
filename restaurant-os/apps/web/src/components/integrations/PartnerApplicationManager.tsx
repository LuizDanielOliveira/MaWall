import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  AppWindow,
  Check,
  ChevronDown,
  Clock3,
  Inbox,
  KeyRound,
  Plus,
  RefreshCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type PartnerApplicationSummary,
  type PartnerCredentialOneTimeSecret,
  type PartnerScope,
} from "../../lib/api";
import { formatDateTime as formatBranchDateTime } from "../../ui/formatters";
import {
  PARTNER_SCOPES,
  buildPartnerApplicationPayload,
  buildPartnerCredentialPayload,
} from "../../lib/webhook-ui";
import "./partner-applications.css";

type Props = {
  token: string;
  onCredentialSecret: (
    credential: PartnerCredentialOneTimeSecret,
    subjectLabel: string,
  ) => void;
};

type Environment = "live" | "test";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

const initialApplicationDraft = {
  name: "",
  description: "",
  branchId: "",
  credentialName: "Chave inicial",
  scopes: ["branches:read"] as PartnerScope[],
  environment: "live" as Environment,
  expiresAt: "",
};

const initialCredentialDraft = {
  name: "",
  scopes: ["branches:read"] as PartnerScope[],
  environment: "live" as Environment,
  expiresAt: "",
};

const scopeLabelKeys: Record<PartnerScope, string> = {
  "branches:read": "integrations.partners.scopes.branches",
  "products:read": "integrations.partners.scopes.products",
  "orders:read": "integrations.partners.scopes.orders",
  "payments:read": "integrations.partners.scopes.payments",
};

function scopeLabel(t: Translator, scope: PartnerScope) {
  const key = scopeLabelKeys[scope];
  return key ? t(key) : scope;
}

export function PartnerApplicationManager({
  token,
  onCredentialSecret,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [selectedApplicationId, setSelectedApplicationId] = useState("");
  const [applicationDraft, setApplicationDraft] = useState(
    initialApplicationDraft,
  );
  const [credentialDraft, setCredentialDraft] = useState(
    initialCredentialDraft,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applications = useQuery({
    queryKey: ["partner-applications"],
    queryFn: () => api.partnerApplications(token),
    staleTime: 60_000,
  });
  const branches = useQuery({
    queryKey: ["branches"],
    queryFn: () => api.branches(token),
    staleTime: 60_000,
  });
  const activeApplications = useMemo(
    () =>
      applications.data?.filter(
        (application) => application.status === "ACTIVE",
      ) ?? [],
    [applications.data],
  );

  useEffect(() => {
    if (activeApplications.length === 0) {
      setSelectedApplicationId("");
      return;
    }
    if (
      !activeApplications.some(
        (application) => application.id === selectedApplicationId,
      )
    ) {
      setSelectedApplicationId(activeApplications[0]?.id ?? "");
    }
  }, [activeApplications, selectedApplicationId]);

  function showError(value: unknown, fallback: string) {
    setNotice(null);
    setError(value instanceof ApiError ? value.message : fallback);
  }

  async function refreshApplications() {
    await queryClient.invalidateQueries({ queryKey: ["partner-applications"] });
  }

  async function createApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = buildPartnerApplicationPayload(applicationDraft);
    if (payload.name.length < 2 || payload.scopes.length === 0) {
      setError(t("integrations.partners.errors.nameAndScope"));
      return;
    }
    setBusy("application:create");
    setError(null);
    try {
      const created = await api.createPartnerApplication(token, payload);
      onCredentialSecret(
        oneTimeCredential(created.credential),
        `${created.application.name} · ${created.credential.name}`,
      );
      setSelectedApplicationId(created.application.id);
      setApplicationDraft(initialApplicationDraft);
      setCreateOpen(false);
      setNotice(t("integrations.partners.notices.applicationCreated"));
      await refreshApplications();
    } catch (value) {
      showError(value, t("integrations.partners.errors.createApplication"));
    } finally {
      setBusy(null);
    }
  }

  async function createCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const application = activeApplications.find(
      (item) => item.id === selectedApplicationId,
    );
    const payload = buildPartnerCredentialPayload(credentialDraft);
    if (
      !application ||
      payload.name.length < 2 ||
      payload.scopes.length === 0
    ) {
      setError(t("integrations.partners.errors.selectAppNameScope"));
      return;
    }
    setBusy("credential:create");
    setError(null);
    try {
      const credential = await api.createPartnerCredential(
        token,
        application.id,
        payload,
      );
      onCredentialSecret(
        oneTimeCredential(credential),
        `${application.name} · ${credential.name}`,
      );
      setCredentialDraft(initialCredentialDraft);
      setCredentialOpen(false);
      setNotice(t("integrations.partners.notices.credentialCreated"));
      await refreshApplications();
    } catch (value) {
      showError(value, t("integrations.partners.errors.createCredential"));
    } finally {
      setBusy(null);
    }
  }

  async function revokeCredential(
    application: PartnerApplicationSummary,
    credential: PartnerApplicationSummary["credentials"][number],
  ) {
    const activeCount = application.credentials.filter(
      (item) => credentialState(item) === "active",
    ).length;
    const lastKeyWarning =
      activeCount === 1
        ? ` ${t("integrations.partners.revoke.lastKeyWarning")}`
        : "";
    if (
      !window.confirm(
        t("integrations.partners.revoke.confirm", {
          name: credential.name,
          prefix: credential.prefix,
          application: application.name,
          warning: lastKeyWarning,
        }),
      )
    )
      return;
    setBusy(`credential:revoke:${credential.id}`);
    setError(null);
    try {
      await api.revokePartnerCredential(token, application.id, credential.id);
      setNotice(
        t("integrations.partners.notices.credentialRevoked", {
          name: credential.name,
        }),
      );
      await refreshApplications();
    } catch (value) {
      showError(value, t("integrations.partners.errors.revokeCredential"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      className="partner-manager"
      aria-labelledby="partner-manager-title"
    >
      <header className="partner-manager-head">
        <div>
          <span className="cc-kicker">
            <AppWindow size={14} /> Partner API
          </span>
          <h2 id="partner-manager-title">{t("integrations.partners.title")}</h2>
          <p>{t("integrations.partners.subtitle")}</p>
        </div>
        <div>
          <button
            type="button"
            className="cust-ghost"
            onClick={() => void refreshApplications()}
            disabled={applications.isFetching}
          >
            <RefreshCcw size={14} />{" "}
            {applications.isFetching
              ? t("integrations.partners.refreshing")
              : t("integrations.partners.refresh")}
          </button>
          <button
            type="button"
            className="cust-ghost"
            onClick={() => {
              setCredentialOpen((open) => !open);
              setCreateOpen(false);
              setError(null);
            }}
            disabled={
              activeApplications.length === 0 ||
              applications.isLoading ||
              applications.isError
            }
            aria-expanded={credentialOpen}
            aria-controls={
              credentialOpen ? "partner-credential-form" : undefined
            }
          >
            <KeyRound size={14} /> {t("integrations.partners.newCredential")}
          </button>
          <button
            type="button"
            className="cust-primary"
            onClick={() => {
              setCreateOpen((open) => !open);
              setCredentialOpen(false);
              setError(null);
            }}
            aria-expanded={createOpen}
            aria-controls={createOpen ? "partner-application-form" : undefined}
          >
            <Plus size={14} /> {t("integrations.partners.newApplication")}
          </button>
        </div>
      </header>

      {applications.isFetching && !applications.isLoading && (
        <div className="commerce-stale" role="status">
          {t("integrations.partners.stale")}
        </div>
      )}
      {notice && (
        <div className="commerce-notice" role="status">
          <Check size={15} /> {notice}
        </div>
      )}
      {error && (
        <div className="cust-form-error" role="alert">
          {error}
        </div>
      )}

      {createOpen && (
        <form
          id="partner-application-form"
          className="partner-form"
          onSubmit={(event) => void createApplication(event)}
        >
          <header>
            <div>
              <strong>{t("integrations.partners.createForm.title")}</strong>
              <span>{t("integrations.partners.createForm.stepUpHint")}</span>
            </div>
            <ShieldCheck size={18} />
          </header>
          <label>
            {t("integrations.partners.createForm.nameLabel")}
            <input
              required
              minLength={2}
              maxLength={120}
              autoComplete="off"
              autoFocus
              value={applicationDraft.name}
              onChange={(event) =>
                setApplicationDraft((current) => ({
                  ...current,
                  name: event.target.value,
                }))
              }
            />
          </label>
          <label>
            {t("integrations.partners.createForm.initialKeyName")}
            <input
              minLength={2}
              maxLength={120}
              autoComplete="off"
              value={applicationDraft.credentialName}
              onChange={(event) =>
                setApplicationDraft((current) => ({
                  ...current,
                  credentialName: event.target.value,
                }))
              }
            />
          </label>
          <label className="is-wide">
            {t("integrations.partners.createForm.descriptionLabel")}
            <textarea
              maxLength={500}
              rows={2}
              value={applicationDraft.description}
              onChange={(event) =>
                setApplicationDraft((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
            />
          </label>
          <label>
            {t("integrations.partners.createForm.orgScope")}
            <select
              value={applicationDraft.branchId}
              onChange={(event) =>
                setApplicationDraft((current) => ({
                  ...current,
                  branchId: event.target.value,
                }))
              }
              disabled={branches.isLoading || branches.isError}
            >
              <option value="">{t("integrations.partners.wholeTenant")}</option>
              {branches.data?.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
            {branches.isError && (
              <small role="alert">
                {t("integrations.partners.createForm.branchesUnavailable")}
              </small>
            )}
          </label>
          <EnvironmentAndExpiry
            environment={applicationDraft.environment}
            expiresAt={applicationDraft.expiresAt}
            onEnvironment={(environment) =>
              setApplicationDraft((current) => ({ ...current, environment }))
            }
            onExpiry={(expiresAt) =>
              setApplicationDraft((current) => ({ ...current, expiresAt }))
            }
          />
          <ScopePicker
            scopes={applicationDraft.scopes}
            onChange={(scopes) =>
              setApplicationDraft((current) => ({ ...current, scopes }))
            }
          />
          <footer>
            <button
              type="button"
              className="cust-ghost"
              onClick={() => {
                setCreateOpen(false);
                setApplicationDraft(initialApplicationDraft);
              }}
            >
              {t("integrations.partners.cancel")}
            </button>
            <button
              type="submit"
              className="cust-primary"
              disabled={
                busy !== null ||
                applicationDraft.name.trim().length < 2 ||
                applicationDraft.scopes.length === 0
              }
            >
              <KeyRound size={14} />{" "}
              {busy === "application:create"
                ? t("integrations.partners.createForm.creating")
                : t("integrations.partners.createForm.createAndIssue")}
            </button>
          </footer>
        </form>
      )}

      {credentialOpen && (
        <form
          id="partner-credential-form"
          className="partner-form"
          onSubmit={(event) => void createCredential(event)}
        >
          <header>
            <div>
              <strong>{t("integrations.partners.credentialForm.title")}</strong>
              <span>{t("integrations.partners.credentialForm.hint")}</span>
            </div>
            <KeyRound size={18} />
          </header>
          <label>
            {t("integrations.partners.credentialForm.application")}
            <select
              required
              autoFocus
              value={selectedApplicationId}
              onChange={(event) => setSelectedApplicationId(event.target.value)}
            >
              <option value="">
                {t("integrations.partners.credentialForm.select")}
              </option>
              {activeApplications.map((application) => (
                <option key={application.id} value={application.id}>
                  {application.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("integrations.partners.credentialForm.credentialName")}
            <input
              required
              minLength={2}
              maxLength={120}
              autoComplete="off"
              value={credentialDraft.name}
              onChange={(event) =>
                setCredentialDraft((current) => ({
                  ...current,
                  name: event.target.value,
                }))
              }
            />
          </label>
          <EnvironmentAndExpiry
            environment={credentialDraft.environment}
            expiresAt={credentialDraft.expiresAt}
            onEnvironment={(environment) =>
              setCredentialDraft((current) => ({ ...current, environment }))
            }
            onExpiry={(expiresAt) =>
              setCredentialDraft((current) => ({ ...current, expiresAt }))
            }
          />
          <ScopePicker
            scopes={credentialDraft.scopes}
            onChange={(scopes) =>
              setCredentialDraft((current) => ({ ...current, scopes }))
            }
          />
          <footer>
            <button
              type="button"
              className="cust-ghost"
              onClick={() => {
                setCredentialOpen(false);
                setCredentialDraft(initialCredentialDraft);
              }}
            >
              {t("integrations.partners.cancel")}
            </button>
            <button
              type="submit"
              className="cust-primary"
              disabled={
                busy !== null ||
                !selectedApplicationId ||
                credentialDraft.name.trim().length < 2 ||
                credentialDraft.scopes.length === 0
              }
            >
              <KeyRound size={14} />{" "}
              {busy === "credential:create"
                ? t("integrations.partners.credentialForm.issuing")
                : t("integrations.partners.credentialForm.issueKey")}
            </button>
          </footer>
        </form>
      )}

      {applications.isLoading ? (
        <div className="partner-state" role="status">
          {t("integrations.partners.loading")}
        </div>
      ) : applications.isError ? (
        <div className="partner-state is-error" role="alert">
          <AlertTriangle size={18} />
          <strong>{t("integrations.partners.loadError")}</strong>
          <button
            type="button"
            className="cust-ghost"
            onClick={() => void applications.refetch()}
          >
            {t("integrations.partners.retry")}
          </button>
        </div>
      ) : (applications.data?.length ?? 0) === 0 ? (
        <div className="partner-state">
          <Inbox size={23} />
          <strong>{t("integrations.partners.emptyTitle")}</strong>
          <span>{t("integrations.partners.emptyBody")}</span>
        </div>
      ) : (
        <div className="partner-application-list">
          {applications.data?.map((application) => (
            <details key={application.id} className="partner-application-card">
              <summary>
                <span className="partner-app-icon">
                  <AppWindow size={16} />
                </span>
                <span>
                  <strong>{application.name}</strong>
                  <small>
                    {application.branchId
                      ? branchName(t, branches.data, application.branchId)
                      : t("integrations.partners.wholeTenant")}{" "}
                    ·{" "}
                    {t("integrations.partners.credentialCount", {
                      count: application.credentials.length,
                    })}
                  </small>
                </span>
                <span
                  className={`partner-app-status is-${application.status.toLowerCase()}`}
                >
                  {partnerApplicationStatusLabel(t, application.status)}
                </span>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <div className="partner-application-body">
                <p>
                  {application.description ||
                    t("integrations.partners.noDescription")}
                </p>
                {application.credentials.length === 0 ? (
                  <div className="partner-credential-empty">
                    <KeyRound size={15} />{" "}
                    {t("integrations.partners.credentialEmpty")}
                  </div>
                ) : (
                  <ul className="partner-credential-list">
                    {application.credentials.map((credential) => {
                      const state = credentialState(credential);
                      return (
                        <li key={credential.id}>
                          <div>
                            <strong>{credential.name}</strong>
                            <code>{credential.prefix}</code>
                          </div>
                          <div
                            className="partner-credential-scopes"
                            aria-label={t("integrations.partners.scopesAria")}
                          >
                            {credential.scopes.map((scope) => (
                              <span key={scope}>{scopeLabel(t, scope)}</span>
                            ))}
                          </div>
                          <dl>
                            <div>
                              <dt>{t("integrations.partners.expires")}</dt>
                              <dd>
                                {credential.expiresAt
                                  ? formatDateTime(credential.expiresAt)
                                  : t("integrations.partners.noExpiry")}
                              </dd>
                            </div>
                            <div>
                              <dt>{t("integrations.partners.lastUse")}</dt>
                              <dd>
                                {credential.lastUsedAt
                                  ? formatDateTime(credential.lastUsedAt)
                                  : t("integrations.partners.never")}
                              </dd>
                            </div>
                          </dl>
                          <span
                            className={`partner-credential-status is-${state}`}
                          >
                            {credentialStateLabel(t, state)}
                          </span>
                          {state === "active" && (
                            <button
                              type="button"
                              className="cust-danger"
                              onClick={() =>
                                void revokeCredential(application, credential)
                              }
                              disabled={busy !== null}
                            >
                              <Trash2 size={13} />{" "}
                              {busy === `credential:revoke:${credential.id}`
                                ? t("integrations.partners.revoking")
                                : t("integrations.partners.revoke.action")}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <footer>
                  <Clock3 size={13} />{" "}
                  {t("integrations.partners.createdFooter", {
                    date: formatDateTime(application.createdAt),
                    id: shortId(application.id),
                  })}
                </footer>
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function ScopePicker({
  scopes,
  onChange,
}: {
  scopes: PartnerScope[];
  onChange: (scopes: PartnerScope[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="partner-scopes">
      <legend>{t("integrations.partners.scopeLegend")}</legend>
      {PARTNER_SCOPES.map((scope) => (
        <label key={scope}>
          <input
            type="checkbox"
            checked={scopes.includes(scope)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...scopes, scope]
                  : scopes.filter((item) => item !== scope),
              )
            }
          />
          <span>
            <strong>{scopeLabel(t, scope)}</strong>
            <code>{scope}</code>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function EnvironmentAndExpiry({
  environment,
  expiresAt,
  onEnvironment,
  onExpiry,
}: {
  environment: Environment;
  expiresAt: string;
  onEnvironment: (environment: Environment) => void;
  onExpiry: (expiresAt: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <label>
        {t("integrations.partners.environment.label")}
        <select
          value={environment}
          onChange={(event) => onEnvironment(event.target.value as Environment)}
        >
          <option value="live">
            {t("integrations.partners.environment.live")}
          </option>
          {!import.meta.env.PROD && (
            <option value="test">
              {t("integrations.partners.environment.test")}
            </option>
          )}
        </select>
        <small>
          {import.meta.env.PROD
            ? t("integrations.partners.environment.prodOnlyLive")
            : t("integrations.partners.environment.testIsolated")}
        </small>
      </label>
      <label>
        {t("integrations.partners.environment.expiryLabel")}
        <input
          type="datetime-local"
          min={minimumLocalExpiry()}
          value={expiresAt}
          onChange={(event) => onExpiry(event.target.value)}
        />
      </label>
    </>
  );
}

function oneTimeCredential(
  value: PartnerCredentialOneTimeSecret,
): PartnerCredentialOneTimeSecret {
  return {
    id: value.id,
    name: value.name,
    prefix: value.prefix,
    scopes: [...value.scopes],
    ...(value.expiresAt !== undefined ? { expiresAt: value.expiresAt } : {}),
    ...(value.createdAt ? { createdAt: value.createdAt } : {}),
    key: value.key,
    displayedOnce: true,
  };
}

function credentialState(
  credential: PartnerApplicationSummary["credentials"][number],
) {
  if (credential.revokedAt) return "revoked" as const;
  if (
    credential.expiresAt &&
    new Date(credential.expiresAt).getTime() <= Date.now()
  )
    return "expired" as const;
  return "active" as const;
}

function credentialStateLabel(
  t: Translator,
  state: ReturnType<typeof credentialState>,
) {
  return t(
    (
      {
        active: "integrations.partners.credentialState.active",
        expired: "integrations.partners.credentialState.expired",
        revoked: "integrations.partners.credentialState.revoked",
      } as const
    )[state],
  );
}

function partnerApplicationStatusLabel(
  t: Translator,
  status: PartnerApplicationSummary["status"],
) {
  return t(
    (
      {
        ACTIVE: "integrations.partners.status.active",
        SUSPENDED: "integrations.partners.status.suspended",
        REVOKED: "integrations.partners.status.revoked",
      } as const
    )[status],
  );
}

function branchName(
  t: Translator,
  branches: Array<{ id: string; name: string }> | undefined,
  branchId: string,
) {
  return (
    branches?.find((branch) => branch.id === branchId)?.name ??
    t("integrations.partners.specificBranch")
  );
}

function minimumLocalExpiry() {
  const date = new Date(Date.now() + 5 * 60_000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function shortId(value: string) {
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function formatDateTime(value: string) {
  return formatBranchDateTime(value);
}
