import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ExternalLink,
  RefreshCw,
  Search,
  Send,
  Star,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type ChannelReviewLiveItem,
  type ChannelReviewLiveQuery,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  IFOOD_REVIEW_POLICY_URL,
  liveReviewDayRange,
  liveReviewDefaultDates,
  REVIEW_LIVE_PAGE_SIZES,
} from "../../lib/channel-reviews-ui";
import { formatDateTime } from "../../ui/formatters";
import "./channel-reviews-live.css";

/** Explicit live reads and writes. Provider refusals remain visible; request
 * evidence comes from the iFood Developer Portal, not a local substitute. */
const ANSWER_MIN = 10;
const ANSWER_MAX = 300;

type PartnerFailure = {
  code: string;
  partnerStatus: number | null;
  status: number;
};

/**
 * Provider status and stable error code remain visible for homologation.
 * Human-readable copy always goes through the shared operator translator.
 */
function failureOf(failure: unknown): PartnerFailure | null {
  if (!failure) return null;
  if (failure instanceof ApiError) {
    const payload =
      failure.payload && typeof failure.payload === "object"
        ? (failure.payload as Record<string, unknown>)
        : {};
    return {
      code: typeof payload.code === "string" ? payload.code : failure.code,
      partnerStatus:
        typeof payload.partnerStatus === "number"
          ? payload.partnerStatus
          : null,
      status: failure.status,
    };
  }
  return { code: "UNKNOWN", partnerStatus: null, status: 0 };
}

function FailureBox({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const failure = failureOf(error);
  if (!failure) return null;
  return (
    <p className="channel-review-error" role="alert">
      <AlertTriangle size={13} aria-hidden="true" />{" "}
      {t("integrations.center.reviewsLive.failure", {
        status: failure.status,
        code: failure.code,
        partner: failure.partnerStatus ?? "—",
      })}{" "}
      <span>
        {operatorErrorMessage(
          error,
          t,
          t("integrations.center.reviewsLive.failureGeneric"),
        )}
      </span>
    </p>
  );
}

function Stars({ rating }: { rating: number | null }) {
  const { t } = useTranslation();
  if (typeof rating !== "number") {
    return (
      <span className="channel-review-stars is-empty">
        {t("integrations.center.reviews.ratingMissing")}
      </span>
    );
  }
  return (
    <span
      className="channel-review-stars"
      aria-label={t("integrations.center.reviews.ratingAria", { rating })}
    >
      {[1, 2, 3, 4, 5].map((position) => (
        <Star
          key={position}
          size={13}
          aria-hidden="true"
          className={position <= rating ? "is-on" : "is-off"}
        />
      ))}
      <strong>{rating}</strong>
    </span>
  );
}

function LiveAnswerForm({
  token,
  externalId,
  connectionId,
  status,
  onAnswered,
}: {
  token: string;
  externalId: string;
  connectionId: string;
  status: string | null;
  onAnswered: () => void;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  const [text, setText] = useState("");
  const [testRefusal, setTestRefusal] = useState(false);
  const answer = useMutation({
    mutationFn: (value: string) =>
      api.answerChannelReviewLive(token, externalId, value, connectionId),
    onSuccess: () => onAnswered(),
  });
  const trimmed = text.trim();
  const outOfRange =
    trimmed.length > 0 &&
    (trimmed.length < ANSWER_MIN || trimmed.length > ANSWER_MAX);

  const needsConfirmation = outOfRange || status !== "NOT_REPLIED";

  if (answer.isSuccess) {
    return (
      <p className="channel-review-queued" role="status">
        {t("integrations.center.reviewsLive.answered", {
          at: formatDateTime(answer.data.answeredAt),
        })}
      </p>
    );
  }
  return (
    <form
      className="channel-review-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!trimmed || answer.isPending || (needsConfirmation && !testRefusal))
          return;
        answer.mutate(trimmed);
      }}
    >
      <label htmlFor={fieldId}>
        {t("integrations.center.reviews.answerFieldLabel")}
      </label>
      <textarea
        id={fieldId}
        rows={3}
        maxLength={2000}
        value={text}
        placeholder={t("integrations.center.reviews.answerPlaceholder")}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="channel-review-formfoot">
        <span className={outOfRange ? "is-over" : undefined}>
          {t("integrations.center.reviews.counter", {
            used: trimmed.length,
            min: ANSWER_MIN,
            max: ANSWER_MAX,
          })}
        </span>
        <button
          type="submit"
          className="cust-primary"
          disabled={
            !trimmed || answer.isPending || (needsConfirmation && !testRefusal)
          }
        >
          <Send size={13} aria-hidden="true" />{" "}
          {answer.isPending
            ? t("integrations.center.reviews.sending")
            : t("integrations.center.reviewsLive.sendNow")}
        </button>
      </div>
      {outOfRange && (
        <small className="channel-review-deadline is-urgent">
          {t("integrations.center.reviewsLive.outOfRange", {
            min: ANSWER_MIN,
            max: ANSWER_MAX,
          })}
        </small>
      )}
      {needsConfirmation && (
        <label className="channel-review-rules">
          <input
            type="checkbox"
            checked={testRefusal}
            onChange={(event) => setTestRefusal(event.target.checked)}
          />
          {t("integrations.center.reviewsLive.testRefusal")}
        </label>
      )}
      {answer.isError && <FailureBox error={answer.error} />}
    </form>
  );
}

function LiveReviewRow({
  item,
  token,
  canAnswer,
  connectionId,
  onChanged,
}: {
  item: ChannelReviewLiveItem;
  token: string;
  canAnswer: boolean;
  connectionId: string;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [answering, setAnswering] = useState(false);
  const detail = useMutation({
    mutationFn: () =>
      api.channelReviewLiveDetail(token, item.externalId, connectionId),
  });
  const shown = detail.data?.item ?? item;

  return (
    <li className={`channel-review${shown.answered ? " is-answered" : ""}`}>
      <div className="channel-review-head">
        <Stars rating={shown.rating} />
        <span className="channel-review-who">
          {shown.customerName ?? t("integrations.center.reviews.anonymous")}
        </span>
        {shown.createdAt && <small>{formatDateTime(shown.createdAt)}</small>}
        <code className="channel-review-order">{shown.externalId}</code>
        {shown.orderId ? (
          <small>
            {t("integrations.center.reviewsLive.order", {
              order: shown.orderId,
            })}
          </small>
        ) : (
          <small className="channel-review-noorder">
            {t("integrations.center.reviews.noOrder")}
          </small>
        )}
      </div>
      <dl className="channel-review-fields">
        <dt>{t("integrations.center.reviewsLive.status")}</dt>
        <dd>{shown.status ?? "—"}</dd>
        <dt>{t("integrations.center.reviewsLive.visibility")}</dt>
        <dd>{shown.visibility ?? "—"}</dd>
        <dt>{t("integrations.center.reviewsLive.version")}</dt>
        <dd>{shown.version ?? "—"}</dd>
        <dt>{t("integrations.center.reviewsLive.survey")}</dt>
        <dd>{shown.surveyId ?? "—"}</dd>
        {shown.order && (
          <>
            <dt>{t("integrations.center.reviewsLive.orderDetails")}</dt>
            <dd>
              {shown.order.id ?? "—"} · {shown.order.shortId ?? "—"} ·{" "}
              {shown.order.createdAt
                ? formatDateTime(shown.order.createdAt)
                : "—"}
            </dd>
          </>
        )}
      </dl>
      {shown.questions.length > 0 && (
        <ul className="channel-review-questions">
          {shown.questions.map((question, index) => (
            <li key={question.id ?? index}>
              <strong>{question.title ?? "—"}</strong>{" "}
              <small>
                {question.type ?? "—"} · {question.id ?? "—"}
              </small>
              <ul>
                {question.answers.map((answer, answerIndex) => (
                  <li key={answer.id ?? answerIndex}>
                    {answer.title ?? "—"} <small>{answer.id ?? "—"}</small>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {shown.replies.length > 0 && (
        <div className="channel-review-conversation">
          <strong>{t("integrations.center.reviewsLive.conversation")}</strong>
          {shown.replies.map((reply, index) => (
            <blockquote key={index}>
              <strong>{reply.from ?? "—"}</strong>
              <p>{reply.text}</p>
              <small>
                {reply.createdAt ? formatDateTime(reply.createdAt) : "—"}
              </small>
            </blockquote>
          ))}
        </div>
      )}
      {shown.comment ? (
        <p className="channel-review-comment">{shown.comment}</p>
      ) : (
        <p className="channel-review-comment is-muted">
          {t("integrations.center.reviews.noComment")}
        </p>
      )}
      {shown.answer && (
        <div className="channel-review-answer">
          <div>
            <strong>
              {t("integrations.center.reviewsLive.publishedAnswer")}
            </strong>
            <p>{shown.answer.text}</p>
            {shown.answer.createdAt && (
              <small>{formatDateTime(shown.answer.createdAt)}</small>
            )}
          </div>
        </div>
      )}
      <div className="channel-review-partner">
        <button
          type="button"
          className="cust-ghost"
          onClick={() => detail.mutate()}
          disabled={detail.isPending}
        >
          <RefreshCw size={12} aria-hidden="true" />{" "}
          {detail.isPending
            ? t("integrations.center.reviews.partnerChecking")
            : t("integrations.center.reviewsLive.detail")}
        </button>
        {detail.data && (
          <small className="channel-review-partner-state is-open" role="status">
            {t("integrations.center.reviewsLive.detailRead", {
              at: formatDateTime(detail.data.fetchedAt),
            })}
          </small>
        )}
        {canAnswer && !answering && (
          <button
            type="button"
            className="cust-ghost"
            onClick={() => setAnswering(true)}
          >
            {t(
              shown.status === "NOT_REPLIED"
                ? "integrations.center.reviews.answerCta"
                : "integrations.center.reviewsLive.checkRefusal",
            )}
          </button>
        )}
      </div>
      {detail.isError && <FailureBox error={detail.error} />}
      {canAnswer && answering && (
        <LiveAnswerForm
          token={token}
          externalId={item.externalId}
          connectionId={connectionId}
          status={shown.status}
          onAnswered={() => {
            onChanged();
            detail.mutate();
          }}
        />
      )}
    </li>
  );
}

type LivePanelProps = {
  token: string;
  connectionPublicId?: string;
  connections?: {
    publicId: string;
    displayName: string;
    brandId?: string | null;
  }[];
};

export function ChannelReviewsLivePanel({
  token,
  connectionPublicId,
  connections: allConnections = [],
}: LivePanelProps) {
  const { t } = useTranslation();
  const { activeBrandId } = useBrandLens();
  const connections = activeBrandId
    ? allConnections.filter(
        (connection) =>
          (connection.brandId ?? MAIN_STORE_ID) === activeBrandId,
      )
    : allConnections;
  const [selected, setSelected] = useState("");
  const publicId =
    connectionPublicId ??
    (connections.some((connection) => connection.publicId === selected)
      ? selected
      : connections[0]?.publicId);
  // Sem conexao nesta marca, o servidor escolheria a mais antiga da filial.
  if (activeBrandId && !publicId) return null;
  return (
    <>
      {!connectionPublicId && connections.length > 1 && (
        <label className="channel-review-minrating">
          {t("integrations.center.reviewsLive.connection")}
          <select
            value={publicId ?? ""}
            onChange={(event) => setSelected(event.target.value)}
          >
            {connections.map((connection) => (
              <option key={connection.publicId} value={connection.publicId}>
                {connection.displayName}
              </option>
            ))}
          </select>
        </label>
      )}
      <LivePanelContent
        key={`${token}:${publicId ?? "default"}`}
        token={token}
        connectionPublicId={publicId}
      />
    </>
  );
}

function LivePanelContent({ token, connectionPublicId }: LivePanelProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canView = can("report.view");
  const canAnswer = canView && can("settings.manage");

  const defaults = liveReviewDefaultDates();
  const [fromDay, setFromDay] = useState(defaults.from);
  const [toDay, setToDay] = useState(defaults.to);
  const [pageSize, setPageSize] = useState<number>(REVIEW_LIVE_PAGE_SIZES[0]);
  const [query, setQuery] = useState<ChannelReviewLiveQuery | null>(null);
  const [lookupId, setLookupId] = useState("");
  const [lookupTarget, setLookupTarget] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ["channel-reviews-live", token, connectionPublicId, query],
    queryFn: () => api.channelReviewsLive(token, query ?? undefined),
    enabled: Boolean(token) && canView && query !== null,
    retry: false,
  });

  const lookup = useQuery({
    queryKey: [
      "channel-reviews-live-detail",
      token,
      connectionPublicId,
      lookupTarget,
    ],
    queryFn: () =>
      api.channelReviewLiveDetail(
        token,
        lookupTarget as string,
        undefined,
        connectionPublicId,
      ),
    enabled: Boolean(token) && canView && lookupTarget !== null,
    retry: false,
  });

  if (!canView) return null;

  function refreshAfterWrite() {
    void queryClient.invalidateQueries({ queryKey: ["channel-reviews-live"] });
    void queryClient.invalidateQueries({ queryKey: ["channel-reviews"] });
    void queryClient.invalidateQueries({
      queryKey: ["channel-reviews-live-detail"],
    });
  }

  function search(page: number) {
    const range = liveReviewDayRange(fromDay, toDay);
    const next = {
      ...range,
      page,
      pageSize,
      ...(connectionPublicId ? { connectionPublicId } : {}),
    };
    if (JSON.stringify(next) === JSON.stringify(query)) void list.refetch();
    else setQuery(next);
    void queryClient.invalidateQueries({
      queryKey: ["channel-reviews-live-detail"],
    });
  }

  const data = list.data ?? null;
  const page = query?.page ?? 1;
  const pages = data?.pageCount ?? null;

  return (
    <section
      className="integration-subpanel channel-reviews channel-reviews-live"
      aria-labelledby="channel-reviews-live-title"
    >
      <header>
        <Search size={16} aria-hidden="true" />
        <div className="channel-review-heading-copy">
          <h3 id="channel-reviews-live-title">
            {t("integrations.center.reviewsLive.title")}
          </h3>
          <p>{t("integrations.center.reviewsLive.subtitle")}</p>
        </div>
      </header>

      <form
        className="channel-review-filters channel-review-live-search"
        onSubmit={(event) => {
          event.preventDefault();
          search(1);
        }}
      >
        <label className="channel-review-minrating">
          {t("integrations.center.reviewsLive.from")}
          <input
            type="date"
            value={fromDay}
            onChange={(event) => setFromDay(event.target.value)}
          />
        </label>
        <label className="channel-review-minrating">
          {t("integrations.center.reviewsLive.to")}
          <input
            type="date"
            value={toDay}
            onChange={(event) => setToDay(event.target.value)}
          />
        </label>
        <label className="channel-review-minrating">
          {t("integrations.center.reviewsLive.pageSize")}
          <select
            value={pageSize}
            onChange={(event) => setPageSize(Number(event.target.value))}
          >
            {REVIEW_LIVE_PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size === 100
                  ? t("integrations.center.reviewsLive.limitTest")
                  : size}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="cust-primary"
          disabled={list.isFetching}
        >
          <Search size={13} aria-hidden="true" />{" "}
          {list.isFetching
            ? t("integrations.center.reviewsLive.searching")
            : t("integrations.center.reviewsLive.search")}
        </button>
      </form>
      <p className="channel-review-rules">
        {t("integrations.center.reviewsLive.windowRule")}{" "}
        <a href={IFOOD_REVIEW_POLICY_URL} target="_blank" rel="noreferrer">
          <ExternalLink size={12} aria-hidden="true" />{" "}
          {t("integrations.center.reviews.policyLink")}
        </a>
      </p>
      <details className="channel-review-homologation">
        <summary>
          {t("integrations.center.reviewsLive.homologationDetails")}
        </summary>
        <p>{t("integrations.center.reviewsLive.portalEvidence")}</p>
      </details>

      <details className="channel-review-lookup-disclosure">
        <summary>{t("integrations.center.reviewsLive.lookupTitle")}</summary>
        <form
          className="channel-review-filters channel-review-live-lookup"
          onSubmit={(event) => {
            event.preventDefault();
            const id = lookupId.trim();
            if (id === lookupTarget) void lookup.refetch();
            else if (id) setLookupTarget(id);
          }}
        >
          <label className="channel-review-minrating">
            {t("integrations.center.reviewsLive.lookupLabel")}
            <input
              type="text"
              value={lookupId}
              onChange={(event) => setLookupId(event.target.value)}
              placeholder={t(
                "integrations.center.reviewsLive.lookupPlaceholder",
              )}
            />
          </label>
          <button
            type="submit"
            className="cust-ghost"
            disabled={!lookupId.trim() || lookup.isFetching}
          >
            {t("integrations.center.reviewsLive.lookup")}
          </button>
        </form>
        {lookup.isError && <FailureBox error={lookup.error} />}
        {lookup.data && (
          <ul className="channel-review-list">
            <LiveReviewRow
              key={`lookup-${lookup.data.item.externalId}`}
              item={lookup.data.item}
              token={token}
              canAnswer={canAnswer}
              connectionId={lookup.data.connectionId}
              onChanged={refreshAfterWrite}
            />
          </ul>
        )}
      </details>

      {data && !list.isError && (
        <p className="channel-review-rules" role="status">
          {t("integrations.center.reviewsLive.meta", {
            page: data.page,
            pages: pages ?? "?",
            total: data.total ?? "?",
            size: data.pageSize,
            requested: data.requestedPageSize,
            returned: data.returnedCount,
            at: formatDateTime(data.fetchedAt),
          })}
        </p>
      )}
      {query === null ? (
        <p className="channel-review-empty">
          {t("integrations.center.reviewsLive.idle")}
        </p>
      ) : list.isLoading ? (
        <p role="status">{t("integrations.center.reviewsLive.searching")}</p>
      ) : list.isError ? (
        <FailureBox error={list.error} />
      ) : data && data.items.length === 0 ? (
        <p className="channel-review-empty">
          {t("integrations.center.reviewsLive.empty", {
            at: formatDateTime(data.fetchedAt),
          })}
        </p>
      ) : data ? (
        <>
          <ul className="channel-review-list">
            {data.items.map((item) => (
              <LiveReviewRow
                key={item.externalId}
                item={item}
                token={token}
                canAnswer={canAnswer}
                connectionId={data.connectionId}
                onChanged={refreshAfterWrite}
              />
            ))}
          </ul>
          <div className="channel-review-pager">
            <button
              type="button"
              className="cust-ghost"
              disabled={page <= 1 || list.isFetching}
              onClick={() =>
                setQuery((current) => ({ ...current, page: page - 1 }))
              }
            >
              {t("integrations.center.reviews.previous")}
            </button>
            <button
              type="button"
              className="cust-ghost"
              disabled={!data.hasNextPage || list.isFetching}
              onClick={() =>
                setQuery((current) => ({ ...current, page: page + 1 }))
              }
            >
              {t("integrations.center.reviews.next")}
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
