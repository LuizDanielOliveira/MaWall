import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatDateTime as formatCanonicalDateTime,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import {
  api,
  ApiError,
  type BackgroundDeadLetterResolutionPreview,
  type BackgroundDeadLetterDiscardCategory,
  type PlatformBackgroundDeadLetter,
} from "../../lib/api";
import { Button, Input, Modal, Select } from "../../ui/components";
import "./background-jobs-dead-letter.css";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

type DeadLetterGroup = {
  key: string;
  primary: PlatformBackgroundDeadLetter;
  items: PlatformBackgroundDeadLetter[];
};

const categoryKeys: Record<BackgroundDeadLetterDiscardCategory, string> = {
  DEPLOYMENT_VERSION_SKEW: "platformPage.dlq.categories.deploymentVersionSkew",
  OBSOLETE_JOB: "platformPage.dlq.categories.obsoleteJob",
  INVALID_LEGACY_ENVELOPE: "platformPage.dlq.categories.invalidLegacyEnvelope",
  OPERATOR_CONFIRMED_NO_REPLAY:
    "platformPage.dlq.categories.operatorConfirmedNoReplay",
};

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
      { dateStyle: "short", timeStyle: "medium", timeZoneName: "short" },
    );
  } catch {
    return t("platformPage.dlq.timeUnavailable");
  }
}

function errorMessage(t: Translator, error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : t("platformPage.dlq.resolutionError");
}

function ResolutionPreview({
  preview,
}: {
  preview: BackgroundDeadLetterResolutionPreview;
}) {
  const { t } = useTranslation();
  const versions = preview.envelopes.reduce<Record<number, number>>(
    (counts, envelope) => ({
      ...counts,
      [envelope.schemaVersion]: (counts[envelope.schemaVersion] ?? 0) + 1,
    }),
    {},
  );

  return (
    <div className="pc-dlq-preview">
      {!preview.discardEnabled && (
        <div className="pc-dlq-error" role="alert">
          <AlertTriangle size={15} />{" "}
          {t("platformPage.dlq.preview.killSwitchOff")}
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
          <code key={envelope.id}>
            v{envelope.schemaVersion} · {envelope.errorType} ·{" "}
            {envelope.errorFingerprint.slice(0, 12)}
          </code>
        ))}
      </div>
      <div className="pc-dlq-confirmation-code">
        <span>{t("platformPage.dlq.preview.confirmationCode")}</span>
        <code>{preview.confirmation}</code>
      </div>
    </div>
  );
}

export function BackgroundJobsDeadLetterPanel({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<DeadLetterGroup | null>(null);
  const [category, setCategory] = useState<
    BackgroundDeadLetterDiscardCategory | ""
  >("");
  const [reason, setReason] = useState("");
  const [typedConfirmation, setTypedConfirmation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const deadLettersQuery = useQuery({
    queryKey: ["platform-background-dead-letter"],
    queryFn: () => api.platformBackgroundDeadLetters(token, 100),
    enabled: Boolean(token),
    refetchInterval: 15_000,
  });
  const groups = useMemo(
    () => groupDeadLetters(deadLettersQuery.data ?? []),
    [deadLettersQuery.data],
  );
  const selectedId = selected?.primary.id ?? null;
  const previewQuery = useQuery({
    queryKey: ["platform-background-dead-letter-preview", selectedId],
    queryFn: () => {
      if (!selectedId) {
        throw new Error(t("platformPage.dlq.errors.envelopeWithoutIdentity"));
      }
      return api.platformBackgroundDeadLetterPreview(token, selectedId);
    },
    enabled: Boolean(token && selectedId),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const discard = useMutation({
    mutationFn: async () => {
      const deadLetterId = selected?.primary.id;
      const preview = previewQuery.data;
      if (!deadLetterId || !preview || !category) {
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
    onSuccess: (result) => {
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
    },
  });

  const canConfirm =
    Boolean(previewQuery.data?.discardEnabled) &&
    Boolean(category) &&
    typedConfirmation.trim() === previewQuery.data?.confirmation &&
    reason.trim().length >= 8 &&
    !discard.isPending;

  return (
    <section
      className="ds-card pc-dlq"
      aria-labelledby="pc-dlq-title"
      aria-live="polite"
    >
      <div className="pc-dlq-head">
        <div>
          <div className="pc-dlq-title-row">
            <span className="pc-dlq-icon">
              <ShieldAlert size={17} />
            </span>
            <strong id="pc-dlq-title">{t("platformPage.dlq.title")}</strong>
            <span
              className={`pc-dlq-count ${groups.length > 0 ? "is-alert" : "is-clear"}`}
            >
              {t("platformPage.dlq.groups", { count: groups.length })}
            </span>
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

      {notice && (
        <div className="pc-dlq-notice" role="status">
          <CheckCircle2 size={15} /> {notice}
        </div>
      )}

      {deadLettersQuery.isLoading ? (
        <div className="pc-dlq-state">{t("platformPage.dlq.loading")}</div>
      ) : deadLettersQuery.isError ? (
        <div className="pc-dlq-error" role="alert">
          <AlertTriangle size={15} /> {errorMessage(t, deadLettersQuery.error)}
        </div>
      ) : groups.length === 0 ? (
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
            const actionable = Boolean(
              group.primary.id && data && group.primary.actionable,
            );
            return (
              <article className="pc-dlq-row" key={group.key}>
                <div className="pc-dlq-row-main">
                  <div className="pc-dlq-job">
                    {data?.sourceJobName ??
                      t("platformPage.dlq.row.invalidEnvelope")}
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
                </div>
                <Button
                  size="sm"
                  variant="danger-outline"
                  icon={<Trash2 size={14} />}
                  disabled={!actionable}
                  onClick={() => {
                    setNotice(null);
                    setSelected(group);
                    setCategory("");
                    setReason("");
                    setTypedConfirmation("");
                    discard.reset();
                  }}
                >
                  {t("platformPage.dlq.row.resolve")}
                </Button>
              </article>
            );
          })}
        </div>
      )}

      {selected && (
        <Modal
          title={t("platformPage.dlq.modal.title")}
          subtitle={t("platformPage.dlq.modal.subtitle")}
          icon={<ShieldAlert size={18} />}
          size="md"
          onClose={() => {
            if (!discard.isPending) setSelected(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={discard.isPending}
                onClick={() => setSelected(null)}
              >
                {t("platformPage.common.cancel")}
              </Button>
              <Button
                variant="danger"
                icon={<Trash2 size={15} />}
                disabled={!canConfirm}
                onClick={() => discard.mutate()}
              >
                {discard.isPending
                  ? t("platformPage.dlq.modal.confirming")
                  : t("platformPage.dlq.modal.confirm")}
              </Button>
            </>
          }
        >
          <div className="pc-dlq-dialog">
            {previewQuery.isLoading ? (
              <div className="pc-dlq-state" role="status">
                {t("platformPage.dlq.modal.calculatingScope")}
              </div>
            ) : previewQuery.isError ? (
              <div className="pc-dlq-error" role="alert">
                <AlertTriangle size={15} />{" "}
                {errorMessage(t, previewQuery.error)}
              </div>
            ) : previewQuery.data ? (
              <ResolutionPreview preview={previewQuery.data} />
            ) : null}
            <div className="pc-dlq-warning">
              <AlertTriangle size={17} />
              <p>{t("platformPage.dlq.modal.scopeWarning")}</p>
            </div>
            <Select
              label={t("platformPage.dlq.modal.categoryLabel")}
              required
              value={category}
              onChange={(event) =>
                setCategory(
                  event.target.value as BackgroundDeadLetterDiscardCategory,
                )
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
                previewQuery.data
                  ? t("platformPage.dlq.modal.confirmationHint", {
                      code: previewQuery.data.confirmation,
                    })
                  : t("platformPage.dlq.modal.confirmationWaiting")
              }
            />
            {discard.isError && (
              <div className="pc-dlq-error" role="alert">
                <AlertTriangle size={15} /> {errorMessage(t, discard.error)}
              </div>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
