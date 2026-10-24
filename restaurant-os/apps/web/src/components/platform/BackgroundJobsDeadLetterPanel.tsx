import { useAuth } from "../../auth/use-auth";
import { authenticationContextReady } from "../../lib/authentication-transition";
import { authorizationFingerprint } from "../../lib/authorization-session";
import { operatorErrorMessage } from "../../lib/operator-error";
import { platformReadPresentation } from "../../lib/platform-read-presentation";
import { usePlatformReadDenied } from "./platform-panel-read";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
  Search,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatDateTime as formatCanonicalDateTime,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import {
  api,
  type BackgroundDeadLetterClassification,
  type BackgroundDeadLetterResolutionPreview,
  type BackgroundDeadLetterDiscardCategory,
  type BackgroundDeadLetterVerdict,
  type PlatformBackgroundDeadLetter,
} from "../../lib/api";
import { Button, Input, Select } from "../../ui/components";
import "./background-jobs-dead-letter.css";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

type DeadLetterGroup = {
  key: string;
  primary: PlatformBackgroundDeadLetter;
  items: PlatformBackgroundDeadLetter[];
  /** O pior veredito do grupo — resolver o grupo age sobre todos os itens. */
  verdict: BackgroundDeadLetterVerdict;
};

/** Acao que o operador pode executar por grupo direto desta tela. */
type ResolutionAction = "redrive" | "discard";

function commandAvailable(
  preview: BackgroundDeadLetterResolutionPreview | undefined,
  action: ResolutionAction,
): boolean {
  return (
    Boolean(preview?.commandAvailability?.[action]?.available) &&
    Boolean(
      action === "redrive" ? preview?.redriveEnabled : preview?.discardEnabled,
    )
  );
}

const categoryKeys: Record<BackgroundDeadLetterDiscardCategory, string> = {
  DEPLOYMENT_VERSION_SKEW: "platformPage.dlq.categories.deploymentVersionSkew",
  OBSOLETE_JOB: "platformPage.dlq.categories.obsoleteJob",
  INVALID_LEGACY_ENVELOPE: "platformPage.dlq.categories.invalidLegacyEnvelope",
  OPERATOR_CONFIRMED_NO_REPLAY:
    "platformPage.dlq.categories.operatorConfirmedNoReplay",
};

const classificationKeys: Record<BackgroundDeadLetterClassification, string> = {
  REPLAY_SAFE: "platformPage.dlq.verdict.replaySafe",
  EXPIRED: "platformPage.dlq.verdict.expired",
  POISON: "platformPage.dlq.verdict.poison",
};

const recommendedActionKeys: Record<
  BackgroundDeadLetterVerdict["recommendedAction"],
  string
> = {
  redrive: "platformPage.dlq.verdict.actions.redrive",
  discard: "platformPage.dlq.verdict.actions.discard",
  quarantine: "platformPage.dlq.verdict.actions.quarantine",
};

const classificationTone: Record<BackgroundDeadLetterClassification, string> = {
  REPLAY_SAFE: "is-replay-safe",
  EXPIRED: "is-expired",
  POISON: "is-poison",
};

/**
 * O pior veredito do grupo, escolhido pelo `severity` que o SERVIDOR mandou.
 * A tela nao conhece a ordem das classificacoes nem as 7 regras: uma segunda
 * copia de qualquer uma das duas divergiria, e o dia da divergencia seria o
 * dia do descarte errado.
 */
function worstVerdict(
  entries: PlatformBackgroundDeadLetter[],
): BackgroundDeadLetterVerdict {
  return entries.reduce(
    (worst, entry) =>
      entry.verdict.severity > worst.severity ? entry.verdict : worst,
    entries[0]!.verdict,
  );
}

function groupDeadLetters(
  entries: PlatformBackgroundDeadLetter[],
): DeadLetterGroup[] {
  const grouped = new Map<string, PlatformBackgroundDeadLetter[]>();
  for (const entry of entries) {
    const data = entry.data;
    const key = data
      ? `${data.sourceQueue}:${data.sourceJobRef}:${data.attempts}`
      : `invalid:${entry.id ?? entry.queuedAt}`;
    const group = grouped.get(key) ?? [];
    group.push(entry);
    grouped.set(key, group);
  }

  return [...grouped.entries()]
    .map(([key, items]) => ({
      key,
      items,
      verdict: worstVerdict(items),
      primary:
        items.find(
          (item) =>
            item.id &&
            item.data?.sourceJobName !== "unknown" &&
            item.actionable,
        ) ??
        items.find(
          (item) => item.id && item.data?.sourceJobName !== "unknown",
        ) ??
        items[0]!,
    }))
    .sort(
      (left, right) =>
        Date.parse(left.primary.queuedAt) - Date.parse(right.primary.queuedAt),
    );
}

/** Badge do veredito: classificacao + acao recomendada, com o motivo no title. */
function VerdictBadge({
  verdict,
  t,
}: {
  verdict: BackgroundDeadLetterVerdict;
  t: Translator;
}) {
  return (
    <span
      className={`pc-dlq-verdict ${classificationTone[verdict.classification]}`}
      title={verdict.reason}
    >
      <strong>{t(classificationKeys[verdict.classification])}</strong>
      <span>{t(recommendedActionKeys[verdict.recommendedAction])}</span>
    </span>
  );
}

function schemaSummary(
  t: Translator,
  entries: PlatformBackgroundDeadLetter[],
): string {
  const counts = new Map<number, number>();
  for (const entry of entries) {
    if (!entry.data) continue;
    counts.set(
      entry.data.schemaVersion,
      (counts.get(entry.data.schemaVersion) ?? 0) + 1,
    );
  }
  return (
    [...counts.entries()]
      .sort(([left], [right]) => left - right)
      .map(([version, count]) => `v${version}: ${count}`)
      .join(" · ") || t("platformPage.dlq.schemaUnavailable")
  );
}

function dateTime(t: Translator, locale: string, value: string): string {
  try {
    return formatCanonicalDateTime(
      parseExplicitInstant(value),
      { locale, timeZone: "UTC" },
      { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" },
    );
  } catch {
    return t("platformPage.dlq.timeUnavailable");
  }
}

function errorMessage(t: Translator, error: unknown): string {
  return operatorErrorMessage(error, t, t("platformPage.dlq.resolutionError"));
}

function ResolutionPreview({
  preview,
  action,
}: {
  preview: BackgroundDeadLetterResolutionPreview;
  action: ResolutionAction;
}) {
  const { t } = useTranslation();
  const versions = preview.envelopes.reduce<Record<number, number>>(
    (counts, envelope) => ({
      ...counts,
      [envelope.schemaVersion]: (counts[envelope.schemaVersion] ?? 0) + 1,
    }),
    {},
  );
  const enabled = commandAvailable(preview, action);

  return (
    <div className="pc-dlq-preview">
      {!enabled && (
        <div className="pc-dlq-warning" role="status">
          <AlertTriangle size={15} />{" "}
          {t(
            preview.commandAvailability?.[action]?.code ===
              "TRANSACTIONAL_ADMIN_CONTRACT_PENDING"
              ? "platformPage.dlq.preview.commandNotReleased"
              : "platformPage.dlq.preview.availabilityUnknown",
          )}
        </div>
      )}
      {preview.groupVerdict && (
        <div className="pc-dlq-verdict-block">
          <VerdictBadge verdict={preview.groupVerdict} t={t} />
          <p>{preview.groupVerdict.reason}</p>
          <span>
            {t("platformPage.dlq.verdict.horizon", {
              slotHours: Math.round(
                preview.classifierHorizon.maxSlotAgeMs / 3_600_000,
              ),
              replayDays: Math.round(
                preview.classifierHorizon.maxReplayAgeMs / 86_400_000,
              ),
            })}
          </span>
        </div>
      )}
      <dl className="pc-dlq-preview-grid">
        <div>
          <dt>{t("platformPage.dlq.preview.job")}</dt>
          <dd>{preview.sourceJobName}</dd>
        </div>
        <div>
          <dt>{t("platformPage.dlq.preview.sanitizedRef")}</dt>
          <dd>
            <code>{preview.sourceJobRef}</code>
          </dd>
        </div>
        <div>
          <dt>{t("platformPage.dlq.preview.confirmedScope")}</dt>
          <dd>
            {t("platformPage.dlq.preview.scopeSummary", {
              envelopes: preview.deadLetterCount,
              failures: preview.sourceFailureCount,
            })}
          </dd>
        </div>
        <div>
          <dt>{t("platformPage.dlq.preview.attempts")}</dt>
          <dd>{preview.attempts}</dd>
        </div>
        <div>
          <dt>{t("platformPage.dlq.preview.versions")}</dt>
          <dd>
            {Object.entries(versions)
              .map(([version, count]) => `v${version}: ${count}`)
              .join(" · ")}
          </dd>
        </div>
        <div>
          <dt>{t("platformPage.dlq.preview.scopeRevision")}</dt>
          <dd>
            <code>{preview.scopeRevision.slice(0, 16)}</code>
          </dd>
        </div>
      </dl>
      <div className="pc-dlq-preview-errors">
        {preview.envelopes.map((envelope) => (
          <code key={envelope.id} title={envelope.verdict.reason}>
            v{envelope.schemaVersion} · {envelope.errorType} ·{" "}
            {envelope.errorFingerprint.slice(0, 12)} ·{" "}
            {t(classificationKeys[envelope.verdict.classification])}
          </code>
        ))}
      </div>
      <div className="pc-dlq-confirmation-code">
        <span>{t("platformPage.dlq.preview.confirmationCode")}</span>
        <code>
          {action === "redrive"
            ? preview.redriveConfirmation
            : preview.confirmation}
        </code>
      </div>
    </div>
  );
}

export function BackgroundJobsDeadLetterPanel({ token }: { token: string }) {
  const auth = useAuth();
  const { t } = useTranslation();
  const allowed = Boolean(
    auth.token &&
    auth.user?.isSuperAdmin &&
    !auth.user.supportSession &&
    !auth.loading &&
    authenticationContextReady(auth.user),
  );
  const owner = `${auth.sessionVersion}:${auth.authorizationIdentity}:${auth.user ? authorizationFingerprint(auth.user) : ""}`;
  if (!allowed)
    return <p role="status">{t("platformPage.tenant.read.denied")}</p>;
  return <DeadLetterInspection key={owner} token={token} readScope={owner} />;
}

function DeadLetterInspection({
  token,
  readScope,
}: {
  token: string;
  readScope: string;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<DeadLetterGroup | null>(null);
  const [category, setCategory] = useState<
    BackgroundDeadLetterDiscardCategory | ""
  >("");
  const [reason, setReason] = useState("");
  const [typedConfirmation, setTypedConfirmation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const inspectionHeading = useRef<HTMLHeadingElement>(null);
  const inspectionTrigger = useRef<HTMLButtonElement | null>(null);
  const inspectionGroupKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (selected) inspectionHeading.current?.focus();
    else if (inspectionTrigger.current?.isConnected)
      inspectionTrigger.current.focus();
  }, [selected]);
  /**
   * A acao NASCE do veredito, mas continua editavel: o classificador julga o
   * envelope, quem responde pelo descarte e a pessoa. `quarantine` cai em
   * descarte apenas como posicao inicial do formulario — todas as travas
   * (kill switch, confirmacao digitada, motivo) seguem valendo.
   */
  const [action, setAction] = useState<ResolutionAction>("discard");

  const deadLettersQuery = useQuery({
    queryKey: ["platform-background-dead-letter", readScope],
    queryFn: ({ signal }) =>
      api.platformBackgroundDeadLetters(token, 100, signal),
    enabled: Boolean(token),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const listPresentation = platformReadPresentation(deadLettersQuery);
  const listDenied = usePlatformReadDenied(deadLettersQuery, ["platform-background-dead-letter", readScope]);
  const entries = listDenied ? undefined : deadLettersQuery.data;
  const groups = useMemo(() => groupDeadLetters(entries ?? []), [entries]);
  const selectedId = selected?.primary.id ?? null;
  const previewQuery = useQuery({
    queryKey: [
      "platform-background-dead-letter-preview",
      readScope,
      selectedId,
    ],
    queryFn: ({ signal }) => {
      if (!selectedId) {
        throw new Error(t("platformPage.dlq.errors.envelopeWithoutIdentity"));
      }
      return api.platformBackgroundDeadLetterPreview(token, selectedId, signal);
    },
    enabled: Boolean(token && selectedId && !listDenied),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const previewDenied = usePlatformReadDenied(previewQuery, ["platform-background-dead-letter-preview", readScope, selectedId]);

  const resolved = (result: {
    alreadyResolved: boolean;
    removedDeadLetterCount: number;
    removedSourceCount: number;
  }) => {
    setNotice(
      result.alreadyResolved
        ? t("platformPage.dlq.notice.alreadyResolved")
        : t("platformPage.dlq.notice.resolved", {
            envelopes: result.removedDeadLetterCount,
            failures: result.removedSourceCount,
          }),
    );
    setSelected(null);
    setCategory("");
    setReason("");
    setTypedConfirmation("");
    void queryClient.invalidateQueries({
      queryKey: ["platform-background-dead-letter"],
    });
  };

  const discard = useMutation({
    mutationFn: async () => {
      const deadLetterId = selected?.primary.id;
      const preview = previewQuery.data;
      if (
        !deadLetterId ||
        !preview ||
        !category ||
        listDenied ||
        previewDenied ||
        !previewQuery.isSuccess ||
        previewQuery.isFetching ||
        !commandAvailable(preview, "discard")
      ) {
        throw new Error(t("platformPage.dlq.errors.previewIncomplete"));
      }
      return api.platformDiscardBackgroundDeadLetter(token, deadLetterId, {
        confirmation: typedConfirmation.trim(),
        expectedGroupKey: preview.groupKey,
        expectedScopeRevision: preview.scopeRevision,
        reason: reason.trim(),
        category,
      });
    },
    onSuccess: resolved,
  });

  /**
   * O reprocessamento estava so na API: a tela oferecia descarte e nada mais.
   * Com o veredito aparecendo — e ele recomenda `redrive` no caso mais comum —,
   * um painel so de descarte empurraria o operador para a acao ERRADA por
   * falta de botao. As travas sao as mesmas: step-up, confirmacao digitada e
   * motivo auditavel.
   */
  const redrive = useMutation({
    mutationFn: async () => {
      const deadLetterId = selected?.primary.id;
      const preview = previewQuery.data;
      if (
        !deadLetterId ||
        !preview ||
        listDenied ||
        previewDenied ||
        !previewQuery.isSuccess ||
        previewQuery.isFetching ||
        !commandAvailable(preview, "redrive")
      ) {
        throw new Error(t("platformPage.dlq.errors.previewIncomplete"));
      }
      return api.platformRedriveBackgroundDeadLetter(token, deadLetterId, {
        confirmation: typedConfirmation.trim(),
        reason: reason.trim(),
      });
    },
    onSuccess: (result) =>
      resolved({
        alreadyResolved: result.alreadyResolved,
        removedDeadLetterCount: result.removedDeadLetterCount,
        removedSourceCount: result.removedSourceCount,
      }),
  });

  const pending = discard.isPending || redrive.isPending;
  const preview =
    listDenied || previewDenied
      ? undefined
      : previewQuery.data;
  const expectedConfirmation =
    action === "redrive" ? preview?.redriveConfirmation : preview?.confirmation;
  const actionEnabled =
    !listDenied &&
    !previewDenied &&
    previewQuery.isSuccess &&
    !previewQuery.isFetching &&
    commandAvailable(preview, action);
  const canConfirm =
    actionEnabled &&
    // A categoria continua obrigatoria SO no descarte: reprocessar nao tem
    // categoria de descarte, e exigir uma seria pedir uma decisao inexistente.
    (action === "discard" ? Boolean(category) : true) &&
    Boolean(expectedConfirmation) &&
    typedConfirmation.trim() === expectedConfirmation &&
    reason.trim().length >= 8 &&
    reason.trim().length <= 200 &&
    !pending;

  return (
    <section className="ds-card pc-dlq" aria-labelledby="pc-dlq-title">
      <div className="pc-dlq-head">
        <div>
          <div className="pc-dlq-title-row">
            <span className="pc-dlq-icon">
              <ShieldAlert size={17} />
            </span>
            <strong id="pc-dlq-title">{t("platformPage.dlq.title")}</strong>
            {entries && (
              <span className="pc-dlq-count">
                {t("platformPage.dlq.groups", { count: groups.length })}
              </span>
            )}
          </div>
          <p>{t("platformPage.dlq.description")}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw size={14} />}
          onClick={() => void deadLettersQuery.refetch()}
          disabled={deadLettersQuery.isFetching}
        >
          {t("platformPage.common.refresh")}
        </Button>
      </div>

      <p className="pc-dlq-read-state" role="status" aria-live="polite">
        {entries
          ? t("platformPage.dlq.sample", { count: entries.length, limit: 100 })
          : listPresentation.loading
            ? t("platformPage.dlq.loading")
            : t("platformPage.dlq.readUnavailable")}
        {entries && deadLettersQuery.dataUpdatedAt > 0 && (
          <span>
            {t("platformPage.dlq.readAt", {
              date: dateTime(
                t,
                i18n.resolvedLanguage ?? i18n.language,
                new Date(deadLettersQuery.dataUpdatedAt).toISOString(),
              ),
            })}
          </span>
        )}
      </p>
      {listPresentation.failed && (
        <div className="pc-dlq-error" role="alert">
          <AlertTriangle size={15} />
          {entries
            ? t("platformPage.dlq.previousReading")
            : errorMessage(t, deadLettersQuery.error)}
        </div>
      )}

      {notice && (
        <div className="pc-dlq-notice" role="status">
          <CheckCircle2 size={15} /> {notice}
        </div>
      )}

      {selected && !listDenied ? null : listPresentation.loading ? (
        <div className="pc-dlq-state">{t("platformPage.dlq.loading")}</div>
      ) : !entries ? null : groups.length === 0 ? (
        <div className="pc-dlq-empty">
          <CheckCircle2 size={20} />
          <div>
            <strong>{t("platformPage.dlq.empty.title")}</strong>
            <span>{t("platformPage.dlq.empty.description")}</span>
          </div>
        </div>
      ) : (
        <div className="pc-dlq-list">
          {groups.map((group) => {
            const data = group.primary.data;
            const inspectable = Boolean(group.primary.id && data);
            return (
              <article className="pc-dlq-row" key={group.key} ref={(element) => {
                if (group.key === inspectionGroupKey.current) inspectionTrigger.current = element?.querySelector<HTMLButtonElement>("button") ?? null;
              }}>
                <div className="pc-dlq-row-main">
                  <div className="pc-dlq-job">
                    <span>
                      {data?.sourceJobName ??
                        t("platformPage.dlq.row.invalidEnvelope")}
                    </span>
                    <VerdictBadge verdict={group.verdict} t={t} />
                  </div>
                  <div className="pc-dlq-meta">
                    <span>
                      {t("platformPage.dlq.row.envelopes", {
                        count: group.items.length,
                      })}
                    </span>
                    <span>
                      {data
                        ? t("platformPage.dlq.row.attempts", {
                            count: data.attempts,
                          })
                        : t("platformPage.dlq.row.attemptsUnknown")}
                    </span>
                    <span>
                      {dateTime(
                        t,
                        i18n.resolvedLanguage ?? i18n.language,
                        data?.failedAt ?? group.primary.queuedAt,
                      )}
                    </span>
                    <span>{schemaSummary(t, group.items)}</span>
                  </div>
                  {data && (
                    <code title={data.errorFingerprint}>
                      {t("platformPage.dlq.row.errorSummary", {
                        type: data.errorType,
                        fingerprint: data.errorFingerprint.slice(0, 12),
                      })}
                    </code>
                  )}
                  <p className="pc-dlq-verdict-reason">
                    {group.verdict.reason}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Search size={14} />}
                  disabled={!inspectable}
                  onClick={(event) => {
                    inspectionGroupKey.current = group.key;
                    inspectionTrigger.current = event.currentTarget;
                    setNotice(null);
                    setSelected(group);
                    setCategory("");
                    setReason("");
                    setTypedConfirmation("");
                    // A acao proposta e a RECOMENDADA pelo classificador;
                    // `quarantine` nao tem botao proprio (o motor recusaria a
                    // identidade), entao ela abre no descarte, que e onde a
                    // decisao humana e obrigatoria.
                    setAction(
                      group.verdict.recommendedAction === "redrive"
                        ? "redrive"
                        : "discard",
                    );
                    discard.reset();
                    redrive.reset();
                  }}
                >
                  {t("platformPage.dlq.row.resolve")}
                </Button>
              </article>
            );
          })}
        </div>
      )}

      {selected && !listDenied && (
        <section
          className="pc-dlq-inspection"
          aria-labelledby="pc-dlq-inspection-title"
        >
          <header className="pc-dlq-inspection-head">
            <Button
              variant="ghost"
              icon={<ArrowLeft size={16} />}
              disabled={pending}
              onClick={() => setSelected(null)}
            >
              {t("platformPage.dlq.backToSample")}
            </Button>
            <h3
              id="pc-dlq-inspection-title"
              ref={inspectionHeading}
              tabIndex={-1}
            >
              {t("platformPage.dlq.modal.title")}
            </h3>
            <p>{t("platformPage.dlq.modal.subtitle")}</p>
          </header>
          <div className="pc-dlq-dialog">
            {previewQuery.isLoading ? (
              <div className="pc-dlq-state" role="status">
                {t("platformPage.dlq.modal.calculatingScope")}
              </div>
            ) : previewQuery.isError ? (
              <div className="pc-dlq-error" role="alert">
                <AlertTriangle size={15} />{" "}
                {errorMessage(t, previewQuery.error)}
                <Button
                  variant="ghost"
                  onClick={() => void previewQuery.refetch()}
                  disabled={previewQuery.isFetching}
                >
                  {t("platformPage.common.retry")}
                </Button>
              </div>
            ) : preview ? (
              <ResolutionPreview preview={preview} action={action} />
            ) : null}
            <div className="pc-dlq-warning">
              <AlertTriangle size={17} />
              <p>{t("platformPage.dlq.modal.scopeWarning")}</p>
            </div>
            <Select
              label={t("platformPage.dlq.modal.actionLabel")}
              value={action}
              onChange={(event) => {
                setAction(event.target.value as ResolutionAction);
                setTypedConfirmation("");
              }}
            >
              <option value="redrive">
                {t("platformPage.dlq.modal.actionRedrive")}
              </option>
              <option value="discard">
                {t("platformPage.dlq.modal.actionDiscard")}
              </option>
            </Select>
            {actionEnabled && (
              <>
                {action === "discard" && (
                  <Select
                    label={t("platformPage.dlq.modal.categoryLabel")}
                    required
                    value={category}
                    onChange={(event) =>
                      setCategory(
                        event.target
                          .value as BackgroundDeadLetterDiscardCategory,
                      )
                    }
                    hint={
                      preview?.groupVerdict?.suggestedDiscardCategory
                        ? t("platformPage.dlq.modal.categoryHint", {
                            category: t(
                              categoryKeys[
                                preview.groupVerdict.suggestedDiscardCategory
                              ],
                            ),
                          })
                        : undefined
                    }
                  >
                    <option value="">
                      {t("platformPage.dlq.modal.categoryPlaceholder")}
                    </option>
                    {Object.entries(categoryKeys).map(([value, labelKey]) => (
                      <option value={value} key={value}>
                        {t(labelKey)}
                      </option>
                    ))}
                  </Select>
                )}
                <Input
                  label={t("platformPage.dlq.modal.reasonLabel")}
                  required
                  minLength={8}
                  maxLength={200}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder={t("platformPage.dlq.modal.reasonPlaceholder")}
                  hint={t("platformPage.dlq.modal.reasonHint", {
                    count: reason.trim().length,
                  })}
                />
                <Input
                  label={t("platformPage.dlq.modal.confirmationLabel")}
                  required
                  value={typedConfirmation}
                  onChange={(event) => setTypedConfirmation(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  hint={
                    expectedConfirmation
                      ? t("platformPage.dlq.modal.confirmationHint", {
                          code: expectedConfirmation,
                        })
                      : t("platformPage.dlq.modal.confirmationWaiting")
                  }
                />
                <Button
                  variant={action === "redrive" ? "primary" : "danger"}
                  icon={
                    action === "redrive" ? (
                      <RotateCcw size={15} />
                    ) : (
                      <Trash2 size={15} />
                    )
                  }
                  disabled={!canConfirm}
                  onClick={() =>
                    action === "redrive" ? redrive.mutate() : discard.mutate()
                  }
                >
                  {pending
                    ? t("platformPage.dlq.modal.confirming")
                    : t(
                        action === "redrive"
                          ? "platformPage.dlq.modal.confirmRedrive"
                          : "platformPage.dlq.modal.confirm",
                      )}
                </Button>
              </>
            )}
            {(discard.isError || redrive.isError) && (
              <div className="pc-dlq-error" role="alert">
                <AlertTriangle size={15} />{" "}
                {errorMessage(t, discard.error ?? redrive.error)}
              </div>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
