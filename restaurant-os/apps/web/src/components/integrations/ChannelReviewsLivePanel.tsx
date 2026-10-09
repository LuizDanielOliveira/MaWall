import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Download,
  RefreshCw,
  Search,
  Send,
  Star,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type ChannelReviewLiveItem,
  type ChannelReviewLiveQuery,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import {
  liveReviewDayRange,
  liveReviewDefaultDates,
  REVIEW_LIVE_PAGE_SIZES,
} from "../../lib/channel-reviews-ui";
import { formatDateTime } from "../../ui/formatters";

/**
 * CONSULTA AO VIVO NO IFOOD — o caminho da homologacao do modulo Review.
 *
 * A lista ao lado (ChannelReviewsPanel) mostra o ESPELHO no nosso banco. O
 * checklist do iFood exige outra coisa: cada cenario rodando de ponta a ponta
 * (tela -> nossa API -> iFood), com os filtros chegando ao parceiro e a
 * recusa DELE aparecendo na tela. Por isso aqui:
 *
 *  - os filtros sao os do parceiro: periodo (`dateFrom`/`dateTo`, ate 90
 *    dias), `page` e `pageSize` (10, 20 ou 50);
 *  - o detalhe e lido pelo id do iFood, sem depender do espelho;
 *  - a resposta e publicada na hora. O contador avisa da regra de 10..300
 *    caracteres, mas NAO trava o envio: quem recusa e o iFood, e a recusa
 *    dele (codigo, mensagem e status) aparece embaixo do formulario;
 *  - o log das requisicoes feitas ao iFood fica visivel e pode ser baixado
 *    em JSON — e a evidencia que o avaliador pede.
 */

const ANSWER_MIN = 10;
const ANSWER_MAX = 300;

type PartnerFailure = {
  code: string;
  message: string | null;
  partnerStatus: number | null;
  status: number;
};

/**
 * Recusa -> o que a tela mostra. A mensagem exibida e SO a que o nosso
 * backend montou no corpo (`payload.message`, que carrega o texto do iFood);
 * sem ela a tela usa a frase generica do catalogo, nunca o texto cru da
 * excecao do navegador.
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
      message: typeof payload.message === "string" ? payload.message : null,
      partnerStatus:
        typeof payload.partnerStatus === "number"
          ? payload.partnerStatus
          : null,
      status: failure.status,
    };
  }
  return { code: "UNKNOWN", message: null, partnerStatus: null, status: 0 };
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
        {failure.message ?? t("integrations.center.reviewsLive.failureGeneric")}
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
  onAnswered,
}: {
  token: string;
  externalId: string;
  onAnswered: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const answer = useMutation({
    mutationFn: (value: string) =>
      api.answerChannelReviewLive(token, externalId, value),
    onSuccess: () => onAnswered(),
  });
  const trimmed = text.trim();
  const outOfRange =
    trimmed.length > 0 &&
    (trimmed.length < ANSWER_MIN || trimmed.length > ANSWER_MAX);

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
        if (!trimmed || answer.isPending) return;
        answer.mutate(trimmed);
      }}
    >
      <label htmlFor={`channel-review-live-${externalId}`}>
        {t("integrations.center.reviews.answerFieldLabel")}
      </label>
      <textarea
        id={`channel-review-live-${externalId}`}
        rows={3}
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
          disabled={!trimmed || answer.isPending}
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
      {answer.isError && <FailureBox error={answer.error} />}
    </form>
  );
}

function LiveReviewRow({
  item,
  token,
  canAnswer,
  onChanged,
}: {
  item: ChannelReviewLiveItem;
  token: string;
  canAnswer: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [answering, setAnswering] = useState(false);
  const detail = useMutation({
    mutationFn: () => api.channelReviewLiveDetail(token, item.externalId),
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
        {canAnswer && !shown.answered && !answering && (
          <button
            type="button"
            className="cust-ghost"
            onClick={() => setAnswering(true)}
          >
            {t("integrations.center.reviews.answerCta")}
          </button>
        )}
      </div>
      {detail.isError && <FailureBox error={detail.error} />}
      {canAnswer && answering && (
        <LiveAnswerForm
          token={token}
          externalId={item.externalId}
          onAnswered={() => {
            onChanged();
            detail.mutate();
          }}
        />
      )}
    </li>
  );
}

function RequestLog({ token }: { token: string }) {
  const { t } = useTranslation();
  const log = useQuery({
    queryKey: ["channel-reviews-request-log"],
    queryFn: () => api.channelReviewRequestLog(token),
    enabled: Boolean(token),
  });
  const entries = log.data?.entries ?? [];

  function download() {
    if (!log.data) return;
    try {
      const blob = new Blob([JSON.stringify(log.data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ifood-review-requests-${log.data.generatedAt.replace(/[:.]/g, "-")}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      /* sem download o operador ainda le a tabela */
    }
  }

  return (
    <div className="channel-review-requestlog">
      <div className="channel-review-filters">
        <strong>{t("integrations.center.reviewsLive.logTitle")}</strong>
        <button
          type="button"
          className="cust-ghost"
          onClick={() => void log.refetch()}
          disabled={log.isFetching}
        >
          <RefreshCw size={12} aria-hidden="true" />{" "}
          {t("integrations.center.reviewsLive.logRefresh")}
        </button>
        <button
          type="button"
          className="cust-ghost"
          onClick={download}
          disabled={!log.data || entries.length === 0}
        >
          <Download size={12} aria-hidden="true" />{" "}
          {t("integrations.center.reviewsLive.logDownload")}
        </button>
      </div>
      <p className="channel-review-rules">
        {t("integrations.center.reviewsLive.logHint")}
      </p>
      {log.isError ? (
        <FailureBox error={log.error} />
      ) : entries.length === 0 ? (
        <p className="channel-review-empty">
          {t("integrations.center.reviewsLive.logEmpty")}
        </p>
      ) : (
        <div className="channel-review-requestlog-scroll">
          <table>
            <thead>
              <tr>
                <th>{t("integrations.center.reviewsLive.logAt")}</th>
                <th>{t("integrations.center.reviewsLive.logRequest")}</th>
                <th>{t("integrations.center.reviewsLive.logStatus")}</th>
                <th>{t("integrations.center.reviewsLive.logDuration")}</th>
                <th>{t("integrations.center.reviewsLive.logTrace")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr
                  key={`${entry.at}-${index}`}
                  className={
                    entry.status >= 200 && entry.status < 300
                      ? undefined
                      : "is-failed"
                  }
                >
                  <td>{formatDateTime(entry.at)}</td>
                  <td>
                    <code>
                      {entry.method} {entry.path}
                    </code>
                    {entry.requestBody && (
                      <small>
                        {t("integrations.center.reviewsLive.logBody")}{" "}
                        <code>{entry.requestBody}</code>
                      </small>
                    )}
                    {entry.error && <small>{entry.error}</small>}
                  </td>
                  <td>{entry.status || "—"}</td>
                  <td>{entry.durationMs} ms</td>
                  <td>{entry.partnerRequestId ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ChannelReviewsLivePanel({ token }: { token: string }) {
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
    queryKey: ["channel-reviews-live", query],
    queryFn: () => api.channelReviewsLive(token, query ?? undefined),
    enabled: Boolean(token) && canView && query !== null,
    retry: false,
  });

  const lookup = useQuery({
    queryKey: ["channel-reviews-live-detail", lookupTarget],
    queryFn: () => api.channelReviewLiveDetail(token, lookupTarget as string),
    enabled: Boolean(token) && canView && lookupTarget !== null,
    retry: false,
  });

  if (!canView) return null;

  function refreshAfterWrite() {
    void queryClient.invalidateQueries({ queryKey: ["channel-reviews-live"] });
    void queryClient.invalidateQueries({ queryKey: ["channel-reviews"] });
    void queryClient.invalidateQueries({
      queryKey: ["channel-reviews-request-log"],
    });
  }

  function search(page: number) {
    const range = liveReviewDayRange(fromDay, toDay);
    setQuery({ ...range, page, pageSize });
    void queryClient.invalidateQueries({
      queryKey: ["channel-reviews-request-log"],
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
        <div>
          <strong id="channel-reviews-live-title">
            {t("integrations.center.reviewsLive.title")}
          </strong>
          <span>{t("integrations.center.reviewsLive.subtitle")}</span>
        </div>
      </header>

      <form
        className="channel-review-filters"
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
                {size}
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
        {t("integrations.center.reviewsLive.windowRule")}
      </p>

      <form
        className="channel-review-filters"
        onSubmit={(event) => {
          event.preventDefault();
          const id = lookupId.trim();
          if (id) setLookupTarget(id);
        }}
      >
        <label className="channel-review-minrating">
          {t("integrations.center.reviewsLive.lookupLabel")}
          <input
            type="text"
            value={lookupId}
            onChange={(event) => setLookupId(event.target.value)}
            placeholder={t("integrations.center.reviewsLive.lookupPlaceholder")}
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
            onChanged={refreshAfterWrite}
          />
        </ul>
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
          <p className="channel-review-rules" role="status">
            {t("integrations.center.reviewsLive.meta", {
              page: data.page,
              pages: pages ?? "?",
              total: data.total ?? "?",
              size: data.pageSize,
              at: formatDateTime(data.fetchedAt),
            })}
          </p>
          <ul className="channel-review-list">
            {data.items.map((item) => (
              <LiveReviewRow
                key={item.externalId}
                item={item}
                token={token}
                canAnswer={canAnswer}
                onChanged={refreshAfterWrite}
              />
            ))}
          </ul>
          <div className="channel-review-pager">
            <button
              type="button"
              className="cust-ghost"
              disabled={page <= 1 || list.isFetching}
              onClick={() => search(page - 1)}
            >
              {t("integrations.center.reviews.previous")}
            </button>
            <button
              type="button"
              className="cust-ghost"
              disabled={!data.hasNextPage || list.isFetching}
              onClick={() => search(page + 1)}
            >
              {t("integrations.center.reviews.next")}
            </button>
          </div>
        </>
      ) : null}

      <RequestLog token={token} />
    </section>
  );
}
