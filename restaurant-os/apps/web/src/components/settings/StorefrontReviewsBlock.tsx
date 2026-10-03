import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Award, ChevronRight, Star } from "lucide-react";
import type { StorefrontConfigInput } from "../../lib/api";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import { formatDate, formatNumber } from "../../ui/formatters";
import type { StorefrontBlockProps } from "./storefront-v5-fields";
import { useStorefrontCommand } from "./storefront-admin-command";
import { reviewTagLabel } from "./storefront/clients-format";
import { KField, KFieldState, KPager } from "./storefront/clients-kit";
import { PanelNote, SwitchRow } from "./storefront/panel-kit";

/**
 * AVALIACOES (K6-K9): Configurar (a nota minima mora SO aqui) e Recebidas.
 *
 * Configurar e de campos simples: cada um grava sozinho ao sair dele (o
 * interruptor, ao tocar), com o estado de gravacao no proprio campo. A faixa
 * do servidor (1 a 30 dias, 1 a 1.000 avaliacoes) e conferida no campo, sem
 * ida a rede, e o erro aparece ao lado dele.
 *
 * Recebidas usa codigos publicos, sem nome nem telefone, e nao permite editar
 * avaliacao. A distribuicao por estrela NAO aparece: o resumo do servidor nao
 * a manda, e a tela nao inventa barras.
 */
type Part = "config" | "received";
const PAGE = 5;
const BAD_TAGS = new Set(["DEMOROU", "FRIO", "FALTOU_ITEM"]);

function NumberSetting({
  props,
  field,
  min,
  max,
  label,
  suffix,
  hint,
}: {
  props: StorefrontBlockProps;
  field: "reviewWindowDays" | "ratingMinReviews";
  min: number;
  max: number;
  label: string;
  suffix: string;
  hint: string;
}) {
  const { t } = useTranslation();
  const saved = props.data[field];
  const [value, setValue] = useState(String(saved));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setValue(String(saved));
    setError(null);
  }, [saved]);
  const status = props.states[field];
  return (
    <KField
      field={field}
      label={label}
      value={value}
      inputMode="numeric"
      mono
      suffix={suffix}
      hint={hint}
      error={error}
      disabled={props.disabled}
      status={
        <KFieldState
          state={status?.state}
          message={status?.message}
          labels={{
            dirty: t("storefrontV5.dirty"),
            saving: t("storefrontV5.saving"),
            saved: t("storefrontV5.saved"),
            error: t("storefrontV5.error"),
          }}
        />
      }
      onChange={(next) => {
        setValue(next);
        setError(null);
      }}
      onBlur={() => {
        const number = Number(value);
        if (!/^\d+$/.test(value.trim()) || number < min || number > max) {
          setError(t("storefrontV5.range", { min, max }));
          return;
        }
        if (number !== saved)
          void props.onCommit({ [field]: number } as Partial<StorefrontConfigInput>);
      }}
    />
  );
}

export function StorefrontReviewsBlock(
  props: StorefrontBlockProps & {
    token: string | null;
    part?: Part;
    /** Pontos que o Clube da por avaliacao (quando o Clube esta ativo). */
    bonusPoints?: number | null;
    /** Abre Cardapio na loja › Jeito de mostrar › Na capa. */
    onOpenRating?: () => void;
  },
) {
  const { t } = useTranslation();
  const { identity } = useStorefrontCommand(props.token);
  const [page, setPage] = useState(1);
  const showConfig = props.part !== "received";
  const showReceived = props.part !== "config";
  const summary = useQuery({
    queryKey: ["storefront-admin", identity, "review-summary"],
    queryFn: ({ signal }) => api.reviewsSummary(props.token as string, { signal }),
    enabled: Boolean(props.token) && !props.disabled && showReceived,
  });
  const reviews = useQuery({
    queryKey: ["storefront-admin", identity, "reviews", page, PAGE],
    queryFn: ({ signal }) =>
      api.reviews(props.token as string, page, PAGE, { signal }),
    enabled: Boolean(props.token) && !props.disabled && showReceived,
  });
  const enabledStatus = props.states.reviewsEnabled;
  const labels = {
    dirty: t("storefrontV5.dirty"),
    saving: t("storefrontV5.saving"),
    saved: t("storefrontV5.saved"),
    error: t("storefrontV5.error"),
  };
  const total = reviews.data?.total ?? 0;
  return (
    <div className="sfk-reviews">
      {showConfig ? (
        <section className="sfk-part" data-part="config">
          <SwitchRow
            field="reviewsEnabled"
            label={t("storefrontV5.fields.reviewsEnabled")}
            hint={t(
              props.data.reviewsEnabled
                ? "storefrontV5.panels.avaliacoes.config.onHint"
                : "storefrontV5.panels.avaliacoes.config.offHint",
            )}
            status={
              <KFieldState
                state={enabledStatus?.state}
                message={enabledStatus?.message}
                labels={labels}
              />
            }
            checked={props.data.reviewsEnabled}
            disabled={props.disabled}
            onChange={(reviewsEnabled) => void props.onCommit({ reviewsEnabled })}
          />
          <div className="sfk-row2">
            <NumberSetting
              props={props}
              field="reviewWindowDays"
              min={1}
              max={30}
              label={t("storefrontV5.fields.reviewWindowDays")}
              suffix={t("storefrontV5.panels.avaliacoes.config.days")}
              hint={t("storefrontV5.panels.avaliacoes.config.windowHint")}
            />
            <NumberSetting
              props={props}
              field="ratingMinReviews"
              min={1}
              max={1000}
              label={t("storefrontV5.panels.avaliacoes.config.minLabel")}
              suffix={t("storefrontV5.panels.avaliacoes.config.reviewsUnit")}
              hint={t("storefrontV5.panels.avaliacoes.config.minHint")}
            />
          </div>
          <PanelNote icon={<Star size={16} />}>
            <p>
              {t(
                props.data.showRating
                  ? "storefrontV5.panels.avaliacoes.config.ratingOn"
                  : "storefrontV5.panels.avaliacoes.config.ratingOff",
              )}
            </p>
            {props.onOpenRating ? (
              <button
                type="button"
                className="sfx-linkbtn"
                onClick={props.onOpenRating}
              >
                {t("storefrontV5.panels.avaliacoes.config.openRating")}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            ) : null}
          </PanelNote>
          {props.bonusPoints ? (
            <PanelNote icon={<Award size={16} />}>
              {t("storefrontV5.panels.avaliacoes.config.bonus", {
                count: props.bonusPoints,
              })}
            </PanelNote>
          ) : null}
        </section>
      ) : null}
      {showReceived ? (
        <section className="sfk-part" data-part="received">
          {summary.data ? (
            <div className="sfk-revsum">
              <div className="sfk-revsum__avg">
                <b>
                  {summary.data.average === null
                    ? t("storefrontV5.panels.avaliacoes.received.noAverage")
                    : formatNumber(summary.data.average, {
                        maximumFractionDigits: 1,
                        minimumFractionDigits: 1,
                      })}
                </b>
                <span className="sfk-stars" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((index) => (
                    <Star key={index} size={16} />
                  ))}
                </span>
                <small>
                  {t("storefrontV5.panels.avaliacoes.received.window", {
                    count: summary.data.count,
                    days: summary.data.windowDays,
                  })}
                </small>
              </div>
              {Object.keys(summary.data.tags).length ? (
                <ul className="sfk-tagcloud">
                  {Object.entries(summary.data.tags)
                    .sort((a, b) => b[1] - a[1])
                    .map(([tag, count]) => (
                      <li
                        key={tag}
                        className={BAD_TAGS.has(tag) ? "is-bad" : undefined}
                      >
                        {reviewTagLabel(t, tag)}
                        <span>{count}</span>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="sfx-phint">
                  {t("storefrontV5.panels.avaliacoes.received.noTags")}
                </p>
              )}
            </div>
          ) : null}
          {reviews.isError || summary.isError ? (
            <PanelNote tone="bad" role="alert">
              <p>{t("storefrontV5.admin.loadFailed")}</p>
              <button
                type="button"
                className="sfx-linkbtn"
                onClick={() => {
                  void reviews.refetch();
                  void summary.refetch();
                }}
              >
                {t("storefrontV5.admin.retry")}
              </button>
            </PanelNote>
          ) : null}
          <div className="sfk-listhead">
            <h4 className="sfx-psec__title">
              {t("storefrontV5.panels.avaliacoes.received.latest")}
            </h4>
            {total > PAGE ? (
              <KPager
                text={t("storefrontV5.panels.avaliacoes.received.pager", {
                  from: (page - 1) * PAGE + 1,
                  to: Math.min(total, page * PAGE),
                  total,
                })}
                canPrev={page > 1 && !reviews.isFetching}
                canNext={page * PAGE < total && !reviews.isFetching}
                onPrev={() => setPage((value) => value - 1)}
                onNext={() => setPage((value) => value + 1)}
                prevLabel={t("storefrontV5.admin.previous")}
                nextLabel={t("storefrontV5.admin.next")}
              />
            ) : null}
          </div>
          {reviews.data && reviews.data.items.length === 0 ? (
            <p className="sfx-phint">
              {t("storefrontV5.panels.avaliacoes.received.empty")}
            </p>
          ) : null}
          <ol className="sfk-revs">
            {reviews.data?.items.map((item) => (
              <li key={item.id}>
                <span
                  className="sfk-revs__note"
                  aria-label={t("storefrontV5.admin.reviewRating", {
                    rating: item.rating,
                  })}
                >
                  {item.rating}
                  <Star size={13} aria-hidden="true" />
                </span>
                <span className="sfk-revs__t">
                  <b>
                    {item.comment
                      ? t("storefrontV5.panels.avaliacoes.received.quote", {
                          text: item.comment,
                        })
                      : t("storefrontV5.panels.avaliacoes.received.noComment")}
                  </b>
                  <small>
                    {item.displayCode} ·{" "}
                    <time dateTime={item.createdAt}>
                      {formatDate(item.createdAt)}
                    </time>
                    {item.tags.length
                      ? ` · ${item.tags
                          .map((tag) => reviewTagLabel(t, tag))
                          .join(", ")}`
                      : ""}
                  </small>
                </span>
              </li>
            ))}
          </ol>
          <p className="sfk-f__hint">{t("storefrontV5.admin.reviewPrivacy")}</p>
        </section>
      ) : null}
    </div>
  );
}
