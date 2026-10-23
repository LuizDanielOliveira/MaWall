import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Clock,
  ExternalLink,
  MessageSquare,
  Send,
  Star,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type ChannelReview,
  type ChannelReviewAnswerDelivery,
  type ChannelReviewSummary,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  IFOOD_REVIEW_POLICY_URL,
  REVIEW_ANSWER_EDIT_WINDOW_MINUTES,
  REVIEW_ANSWER_WINDOW_DAYS,
  reviewAnswerDaysLeft,
  reviewAnswerDeadline,
} from "../../lib/channel-reviews-ui";
import { ChannelReviewsLivePanel } from "./ChannelReviewsLivePanel";
import { formatDateTime } from "../../ui/formatters";

/**
 * AVALIACOES DA LOJA NO CANAL (modulo Review do iFood).
 *
 * Nenhuma concorrente pesquisada expoe isto dentro do PDV — o dono responde
 * avaliacao no app do parceiro, de madrugada, no celular. A tela existe para
 * duas coisas que a lista crua nao da:
 *
 *  1. o filtro "nao respondidas" em DESTAQUE — e a unica pergunta operacional
 *     ("o que ainda me espera?"); e
 *  2. responder INLINE, sem sair da linha da avaliacao, com contador de
 *     caracteres visivel: o parceiro aceita 10..300 e descobrir isso depois de
 *     escrever e perder o texto.
 *
 * Honestidade obrigatoria aqui:
 *  - nota ausente NAO vira zero estrela (o iFood aceita comentario sem nota);
 *  - `summary` null NAO vira media 0,0 — vira "o parceiro nao devolveu";
 *  - o 2xx do envio prova gravacao local + enfileiramento, nao publicacao no
 *    iFood: o texto de sucesso diz exatamente isso;
 *  - "respondido aqui" NAO e "publicado la": `answerDelivery` separa os dois, e
 *    resposta recusada pelo parceiro volta a oferecer o formulario — EXCETO
 *    quando a recusa foi "ja respondida" (ALREADY_ANSWERED): ai o estado e
 *    final e o formulario nao volta, porque o parceiro recusaria de novo;
 *  - as regras do parceiro ficam VISIVEIS: link fixo para a Politica de
 *    Avaliacoes, prazo de 5 dias para responder em cada avaliacao aberta e o
 *    aviso de que a resposta publicada so pode ser editada por 10 minutos (no
 *    app do iFood — a API nao expoe edicao, entao a tela avisa e nao finge).
 */

/**
 * Limites do PARCEIRO, medidos por sonda e cobrados em dois pontos do backend
 * (o DTO e o servico). Escrever 1000 aqui deixava o botao habilitado para um
 * texto que voltava 400 com a mensagem crua do class-validator — o trabalho de
 * escrita ficava na tela e o operador nao tinha como saber a regra.
 */
const ANSWER_MIN = 10;
const ANSWER_MAX = 300;
const PAGE_SIZE = 20;
const RATING_SCALE = [5, 4, 3, 2, 1] as const;

/** Envio que terminou SEM resposta publicada: da para tentar de novo. */
const RETRYABLE_DELIVERY = new Set<ChannelReviewAnswerDelivery>([
  "REJECTED",
  "FAILED",
  "ABANDONED",
]);

type AnsweredFilter = "all" | "unanswered" | "answered";

/**
 * Tom do estado de envio. `null` (a resposta ja veio do parceiro) e neutro:
 * nao ha comando nosso para dar certo ou errado.
 */
function deliveryTone(delivery: ChannelReviewAnswerDelivery | null) {
  if (delivery === null) return "partner";
  // ALREADY_ANSWERED: o parceiro ja tinha resposta — e "publicada", nao falha.
  if (delivery === "SENT" || delivery === "ALREADY_ANSWERED") return "sent";
  if (delivery === "NOT_ANSWERABLE") return "failed";
  if (RETRYABLE_DELIVERY.has(delivery)) return "failed";
  return "pending";
}

function ratingStars(rating: number | null, label: string) {
  // Nota ausente e ESTADO, nao zero: o parceiro aceita comentario sem nota, e
  // desenhar cinco estrelas vazias afirmaria uma nota 0 que ninguem deu.
  if (typeof rating !== "number") {
    return (
      <span className="channel-review-stars is-empty" aria-label={label}>
        {label}
      </span>
    );
  }
  return (
    <span className="channel-review-stars" aria-label={label}>
      {RATING_SCALE.map((step) => 6 - step).map((position) => (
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

function SummaryCard({
  summary,
  mirrorOk,
}: {
  summary: ChannelReviewSummary | null;
  /** O espelho abaixo esta alimentado? Decide se da para prometer a lista. */
  mirrorOk: boolean;
}) {
  const { t } = useTranslation();
  if (!summary) {
    return (
      <div className="channel-review-summary is-unavailable" role="status">
        <AlertTriangle size={14} aria-hidden="true" />
        {/* A garantia "a lista abaixo continua valida" so pode ser dita
            quando ela E valida. Com o espelho parado, a mesma frase virava a
            segunda mentira da tela, logo acima da primeira. */}
        <span>
          {mirrorOk
            ? t("integrations.center.reviews.summaryUnavailable")
            : t("integrations.center.reviews.summaryUnavailableMirrorDown")}
        </span>
      </div>
    );
  }
  const distribution = summary.distribution;
  // Total das barras: soma da propria distribuicao. Usar `count` aqui faria a
  // barra encolher quando o parceiro conta pesquisas que nao viraram nota.
  const distributionTotal = distribution
    ? Object.values(distribution).reduce((sum, value) => sum + value, 0)
    : 0;
  return (
    <div className="channel-review-summary">
      <div className="channel-review-average">
        <strong>
          {typeof summary.average === "number"
            ? summary.average.toFixed(1)
            : t("integrations.center.reviews.averageUnknown")}
        </strong>
        <span>
          {/* `total`, nao `count`: `count` e palavra reservada de pluralizacao
              do i18next e exigiria as variantes _one/_other de cada catalogo. */}
          {typeof summary.count === "number"
            ? t("integrations.center.reviews.countLabel", {
                total: summary.count,
              })
            : t("integrations.center.reviews.countUnknown")}
        </span>
        {typeof summary.validCount === "number" ? (
          <span>
            {t("integrations.center.reviews.validCountLabel", {
              total: summary.validCount,
            })}
          </span>
        ) : null}
      </div>
      {distribution && distributionTotal > 0 ? (
        <ul className="channel-review-distribution">
          {RATING_SCALE.map((step) => {
            const value = distribution[String(step)] ?? 0;
            const percent = Math.round((value / distributionTotal) * 100);
            return (
              <li key={step}>
                <span>{step}</span>
                <Star size={11} aria-hidden="true" />
                <i>
                  <b style={{ inlineSize: `${percent}%` }} />
                </i>
                <em>{value}</em>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="channel-review-nodistribution">
          {t("integrations.center.reviews.distributionUnavailable")}
        </p>
      )}
    </div>
  );
}

/** Prazo de resposta do parceiro (publicacao + 5 dias), so em avaliacao aberta. */
function AnswerDeadline({ publishedAt }: { publishedAt: string | null }) {
  const { t } = useTranslation();
  const deadline = reviewAnswerDeadline(publishedAt);
  const daysLeft = reviewAnswerDaysLeft(publishedAt);
  if (!deadline || daysLeft === null) {
    return (
      <small className="channel-review-deadline is-unknown">
        <Clock size={11} aria-hidden="true" />{" "}
        {t("integrations.center.reviews.deadlineUnknown", {
          days: REVIEW_ANSWER_WINDOW_DAYS,
        })}
      </small>
    );
  }
  if (daysLeft <= 0) {
    return (
      <small className="channel-review-deadline is-over">
        <Clock size={11} aria-hidden="true" />{" "}
        {t("integrations.center.reviews.deadlineOver", {
          at: formatDateTime(deadline.toISOString()),
        })}
      </small>
    );
  }
  return (
    <small
      className={`channel-review-deadline${daysLeft <= 1 ? " is-urgent" : ""}`}
    >
      <Clock size={11} aria-hidden="true" />{" "}
      {t("integrations.center.reviews.deadline", {
        at: formatDateTime(deadline.toISOString()),
        days: daysLeft,
      })}
    </small>
  );
}

function ReviewRow({
  review,
  canAnswer,
  onAnswer,
  pending,
  errorMessage,
  answeredNow,
  token,
}: {
  review: ChannelReview;
  canAnswer: boolean;
  onAnswer: (text: string) => void;
  pending: boolean;
  errorMessage: string | null;
  answeredNow: boolean;
  token: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  // Leitura AO VIVO no parceiro: "la ja tem resposta?". Quando tem e o
  // espelho nao sabia, o backend marca a avaliacao como respondida.
  const partner = useMutation({
    mutationFn: () => api.channelReviewPartner(token, review.id),
    onSuccess: (view) => {
      if (view.mirror.answered !== review.answered) {
        void queryClient.invalidateQueries({ queryKey: ["channel-reviews"] });
      }
    },
  });
  const trimmed = text.trim();
  const valid = trimmed.length >= ANSWER_MIN && trimmed.length <= ANSWER_MAX;
  // A recusa do parceiro e o UNICO caso em que a avaliacao volta a aceitar
  // resposta: o backend abre excecao ao 409 exatamente nesses tres estados.
  const rejected =
    review.answerDelivery !== null &&
    RETRYABLE_DELIVERY.has(review.answerDelivery);
  const showForm = !review.answered || rejected;

  return (
    <li className={`channel-review${review.answered ? " is-answered" : ""}`}>
      <div className="channel-review-head">
        {ratingStars(
          review.rating,
          typeof review.rating === "number"
            ? t("integrations.center.reviews.ratingAria", {
                rating: review.rating,
              })
            : t("integrations.center.reviews.ratingMissing"),
        )}
        <span className="channel-review-who">
          {review.customerName ?? t("integrations.center.reviews.anonymous")}
        </span>
        {review.publishedAt && (
          <small>{formatDateTime(review.publishedAt)}</small>
        )}
        {review.orderId ? (
          <code className="channel-review-order">{review.orderId}</code>
        ) : (
          <small className="channel-review-noorder">
            {t("integrations.center.reviews.noOrder")}
          </small>
        )}
        {/* O prazo do parceiro so importa enquanto a avaliacao esta ABERTA. */}
        {!review.answered && (
          <AnswerDeadline publishedAt={review.publishedAt} />
        )}
      </div>

      {review.comment ? (
        <p className="channel-review-comment">{review.comment}</p>
      ) : (
        <p className="channel-review-comment is-muted">
          {t("integrations.center.reviews.noComment")}
        </p>
      )}

      {review.answered && (
        <div
          className={`channel-review-answer${rejected ? " is-rejected" : ""}`}
        >
          <MessageSquare size={13} aria-hidden="true" />
          <div>
            <strong>{t("integrations.center.reviews.answerLabel")}</strong>
            <p>
              {review.answerText ??
                t("integrations.center.reviews.answerTextMissing")}
            </p>
            {review.answeredAt && (
              <small>{formatDateTime(review.answeredAt)}</small>
            )}
            {/* GRAVADO AQUI != PUBLICADO LA. Sem esta linha, uma resposta que
                o parceiro recusou aparecia identica a uma publicada, e o dono
                acreditava que o cliente tinha lido. */}
            <small
              className={`channel-review-delivery is-${deliveryTone(review.answerDelivery)}`}
            >
              {t(
                `integrations.center.reviews.delivery.${review.answerDelivery ?? "PARTNER"}`,
              )}
              {rejected && review.answerError ? ` · ${review.answerError}` : ""}
            </small>
          </div>
        </div>
      )}

      {!showForm ? null : answeredNow ? (
        // Sucesso do POST: gravado aqui e ENFILEIRADO para o parceiro. Dizer
        // "publicado no iFood" seria mentir — o envio real e assincrono. E a
        // edicao (10 min) so existe no app do parceiro: a tela AVISA, nao
        // oferece um botao que a API nao tem.
        <p className="channel-review-queued" role="status">
          {t("integrations.center.reviews.queued")}{" "}
          {t("integrations.center.reviews.editWindow", {
            minutes: REVIEW_ANSWER_EDIT_WINDOW_MINUTES,
          })}
        </p>
      ) : canAnswer ? (
        open ? (
          <form
            className="channel-review-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!valid || pending) return;
              onAnswer(trimmed);
            }}
          >
            <label htmlFor={`channel-review-answer-${review.id}`}>
              {t("integrations.center.reviews.answerFieldLabel")}
            </label>
            <textarea
              id={`channel-review-answer-${review.id}`}
              rows={3}
              minLength={ANSWER_MIN}
              maxLength={ANSWER_MAX}
              value={text}
              placeholder={t("integrations.center.reviews.answerPlaceholder")}
              onChange={(event) => setText(event.target.value)}
            />
            <div className="channel-review-formfoot">
              <span className={valid || !trimmed ? undefined : "is-over"}>
                {t("integrations.center.reviews.counter", {
                  used: trimmed.length,
                  min: ANSWER_MIN,
                  max: ANSWER_MAX,
                })}
              </span>
              <button
                type="button"
                className="cust-ghost"
                onClick={() => {
                  setOpen(false);
                  setText("");
                }}
                disabled={pending}
              >
                {t("integrations.center.cancel")}
              </button>
              <button
                type="submit"
                className="cust-primary"
                disabled={!valid || pending}
              >
                <Send size={13} aria-hidden="true" />{" "}
                {pending
                  ? t("integrations.center.reviews.sending")
                  : t("integrations.center.reviews.send")}
              </button>
            </div>
            {errorMessage && (
              <p className="channel-review-error" role="alert">
                <AlertTriangle size={13} aria-hidden="true" /> {errorMessage}
              </p>
            )}
          </form>
        ) : (
          <button
            type="button"
            className="cust-ghost channel-review-open"
            onClick={() => setOpen(true)}
          >
            <MessageSquare size={13} aria-hidden="true" />{" "}
            {t("integrations.center.reviews.answerCta")}
          </button>
        )
      ) : (
        <p className="channel-review-locked">
          {t("integrations.center.reviews.answerLocked")}
        </p>
      )}

      <div className="channel-review-partner">
        <button
          type="button"
          className="cust-ghost channel-review-partner-check"
          onClick={() => partner.mutate()}
          disabled={partner.isPending}
        >
          <ExternalLink size={12} aria-hidden="true" />{" "}
          {partner.isPending
            ? t("integrations.center.reviews.partnerChecking")
            : t("integrations.center.reviews.partnerCheck")}
        </button>
        {partner.isError && (
          <small
            className="channel-review-partner-state is-failed"
            role="alert"
          >
            {partner.error instanceof ApiError && partner.error.status === 404
              ? t("integrations.center.reviews.partnerGone")
              : t("integrations.center.reviews.partnerError")}
          </small>
        )}
        {partner.data &&
          (partner.data.unavailable || !partner.data.partner ? (
            <small
              className="channel-review-partner-state is-failed"
              role="status"
            >
              {t("integrations.center.reviews.partnerUnavailable", {
                reason: partner.data.reason ?? "—",
              })}
            </small>
          ) : partner.data.partner.answered ? (
            <small
              className="channel-review-partner-state is-answered"
              role="status"
            >
              {t("integrations.center.reviews.partnerAnswered", {
                at: formatDateTime(partner.data.fetchedAt),
              })}
              {partner.data.partner.answer?.text
                ? ` · ${partner.data.partner.answer.text}`
                : ""}
            </small>
          ) : (
            <small
              className="channel-review-partner-state is-open"
              role="status"
            >
              {t("integrations.center.reviews.partnerUnanswered", {
                at: formatDateTime(partner.data.fetchedAt),
              })}
            </small>
          ))}
      </div>
    </li>
  );
}

export function ChannelReviewsPanel({
  token,
  connectionPublicId,
}: {
  token: string;
  connectionPublicId?: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [filter, setFilter] = useState<AnsweredFilter>("unanswered");
  const [minRating, setMinRating] = useState(0);
  const [page, setPage] = useState(1);
  const [answeredIds, setAnsweredIds] = useState<readonly string[]>([]);

  // Ler avaliacao e 'report.view'; RESPONDER e ato de gestao em nome da loja e
  // o backend exige report.view + settings.manage. Sem o par a tela nao
  // esconde a lista — so nao oferece um botao que devolveria 403.
  const canView = can("report.view");
  const canAnswer = canView && can("settings.manage");

  const reviewsQuery = useQuery({
    queryKey: ["channel-reviews", token, filter, minRating, page],
    queryFn: () =>
      api.channelReviews(token, {
        answered:
          filter === "all" ? undefined : filter === "answered" ? true : false,
        minRating: minRating > 0 ? minRating : undefined,
        page,
        size: PAGE_SIZE,
      }),
    enabled: Boolean(token) && canView,
  });

  const answer = useMutation({
    mutationFn: (value: { id: string; text: string }) =>
      api.answerChannelReview(token, value.id, value.text),
    onSuccess: (_result, value) => {
      setAnsweredIds((current) =>
        current.includes(value.id) ? current : [...current, value.id],
      );
      void queryClient.invalidateQueries({ queryKey: ["channel-reviews"] });
    },
  });

  function answerErrorFor(reviewId: string): string | null {
    if (answer.variables?.id !== reviewId || !answer.isError) return null;
    if (answer.error instanceof ApiError && answer.error.status === 409) {
      return answer.error.code === "CHANNEL_REVIEW_ALREADY_ANSWERED"
        ? t("integrations.center.reviews.alreadyAnswered")
        : operatorErrorMessage(
            answer.error,
            t,
            t("integrations.center.reviews.answerError"),
          );
    }
    // 400 = o texto nao cabe na regra do parceiro. Mostrar o generico aqui
    // ("nao foi possivel gravar") esconderia a UNICA informacao que resolve o
    // problema: qual e o limite.
    if (answer.error instanceof ApiError && answer.error.status === 400) {
      return t("integrations.center.reviews.answerLength", {
        min: ANSWER_MIN,
        max: ANSWER_MAX,
      });
    }
    return t("integrations.center.reviews.answerError");
  }

  if (!canView) {
    return null;
  }

  const data = reviewsQuery.data ?? null;
  const items = data?.items ?? [];
  // `mirror` ausente = backend anterior a este campo: nao da para provar que o
  // espelho esta parado, entao a leitura otimista continua (e o comportamento
  // antigo), mas SO nesse caso.
  const mirror = data?.mirror ?? null;
  const mirrorOk = mirror === null ? true : mirror.ok;
  const total = data?.total ?? 0;
  const size = data?.size ?? PAGE_SIZE;
  const lastPage = Math.max(1, Math.ceil(total / Math.max(1, size)));

  return (
    <>
      <ChannelReviewsLivePanel
        key={`${token}:${connectionPublicId ?? "default"}`}
        token={token}
        connectionPublicId={connectionPublicId}
        connections={data?.connections}
      />
      <section
        className="integration-subpanel channel-reviews"
        aria-labelledby="channel-reviews-title"
      >
        <header>
          <Star size={16} aria-hidden="true" />
          <div>
            <strong id="channel-reviews-title">
              {t("integrations.center.reviews.title")}
            </strong>
            <span>{t("integrations.center.reviews.subtitle")}</span>
          </div>
          {/* Regras do parceiro, SEMPRE visiveis: a politica e o prazo de
            resposta. Sem isto o operador descobria a regra pela recusa. */}
          <a
            className="channel-review-policy"
            href={IFOOD_REVIEW_POLICY_URL}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={12} aria-hidden="true" />{" "}
            {t("integrations.center.reviews.policyLink")}
          </a>
        </header>
        <p className="channel-review-rules">
          {t("integrations.center.reviews.rules", {
            days: REVIEW_ANSWER_WINDOW_DAYS,
            minutes: REVIEW_ANSWER_EDIT_WINDOW_MINUTES,
          })}
        </p>

        <SummaryCard summary={data?.summary ?? null} mirrorOk={mirrorOk} />

        <div
          className="channel-review-filters"
          role="group"
          aria-label={t("integrations.center.reviews.filtersAria")}
        >
          {(["unanswered", "answered", "all"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={`channel-review-filter${filter === option ? " is-active" : ""}${option === "unanswered" ? " is-primary" : ""}`}
              aria-pressed={filter === option}
              onClick={() => {
                setFilter(option);
                setPage(1);
              }}
            >
              {t(`integrations.center.reviews.filter.${option}`)}
            </button>
          ))}
          <label className="channel-review-minrating">
            {t("integrations.center.reviews.minRatingLabel")}
            <select
              value={minRating}
              onChange={(event) => {
                setMinRating(Number(event.target.value));
                setPage(1);
              }}
            >
              <option value={0}>
                {t("integrations.center.reviews.minRatingAny")}
              </option>
              {RATING_SCALE.map((step) => (
                <option key={step} value={step}>
                  {t("integrations.center.reviews.minRatingOption", {
                    rating: step,
                  })}
                </option>
              ))}
            </select>
          </label>
        </div>

        {reviewsQuery.isLoading ? (
          <p role="status">{t("integrations.center.reviews.loading")}</p>
        ) : reviewsQuery.isError ? (
          <div className="channel-review-error" role="alert">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{t("integrations.center.reviews.loadError")}</span>
            <button
              type="button"
              className="cust-ghost"
              onClick={() => void reviewsQuery.refetch()}
            >
              {t("integrations.center.retry")}
            </button>
          </div>
        ) : items.length === 0 && !mirrorOk ? (
          /* Lista vazia COM o espelho parado nao e "nada pendente": e "nao
           sabemos". A frase positiva aqui fazia o dono deixar de responder
           por semanas, acreditando na tela — o oposto exato do que o painel
           existe para entregar. */
          <div className="channel-review-error" role="status">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {t("integrations.center.reviews.mirrorDown", {
                reason: mirror?.reason ?? "UNKNOWN",
              })}
            </span>
          </div>
        ) : items.length === 0 ? (
          <p className="channel-review-empty">
            {t(
              filter === "unanswered"
                ? "integrations.center.reviews.emptyUnanswered"
                : "integrations.center.reviews.empty",
            )}
          </p>
        ) : (
          <>
            <ul className="channel-review-list">
              {items.map((review) => (
                <ReviewRow
                  key={review.id}
                  review={review}
                  canAnswer={canAnswer}
                  pending={
                    answer.isPending && answer.variables?.id === review.id
                  }
                  errorMessage={answerErrorFor(review.id)}
                  answeredNow={answeredIds.includes(review.id)}
                  onAnswer={(text) => answer.mutate({ id: review.id, text })}
                  token={token}
                />
              ))}
            </ul>
            <div className="channel-review-pager">
              <button
                type="button"
                className="cust-ghost"
                disabled={page <= 1 || reviewsQuery.isFetching}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                {t("integrations.center.reviews.previous")}
              </button>
              <span>
                {t("integrations.center.reviews.pageOf", {
                  page,
                  pages: lastPage,
                  total,
                })}
              </span>
              <button
                type="button"
                className="cust-ghost"
                disabled={page >= lastPage || reviewsQuery.isFetching}
                onClick={() => setPage((current) => current + 1)}
              >
                {t("integrations.center.reviews.next")}
              </button>
            </div>
          </>
        )}
      </section>
    </>
  );
}
