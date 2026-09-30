import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import { formatDate } from "../../ui/formatters";
import {
  StorefrontNumberField,
  StorefrontToggleField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";
import { useStorefrontCommand } from "./storefront-admin-command";
export function StorefrontReviewsBlock(
  props: StorefrontBlockProps & { token: string | null },
) {
  const { t } = useTranslation();
  const { identity } = useStorefrontCommand(props.token);
  const [page, setPage] = useState(1);
  const summary = useQuery({
    queryKey: ["storefront-admin", identity, "review-summary"],
    queryFn: ({ signal }) => api.reviewsSummary(props.token!, { signal }),
    enabled: Boolean(props.token) && !props.disabled,
  });
  const reviews = useQuery({
    queryKey: ["storefront-admin", identity, "reviews", page],
    queryFn: ({ signal }) => api.reviews(props.token!, page, 20, { signal }),
    enabled: Boolean(props.token) && !props.disabled,
  });
  return (
    <section className="sfp__block sfv__block">
      <h3>{t("storefrontV5.admin.reviews")}</h3>
      <StorefrontToggleField {...props} field="reviewsEnabled" />
      <StorefrontNumberField
        {...props}
        field="reviewWindowDays"
        min={1}
        max={30}
      />
      <StorefrontNumberField
        {...props}
        field="ratingMinReviews"
        min={1}
        max={1000}
      />
      <p className="sfv__hint">{t("storefrontV5.admin.reviewPrivacy")}</p>
      {summary.data ? (
        <>
          <p>
            {t("storefrontV5.admin.reviewSummary", {
              average:
                summary.data.average ?? t("storefrontV5.admin.noAverage"),
              count: summary.data.count,
              days: summary.data.windowDays,
            })}
          </p>
          <dl className="sfv__review-tags">
            {Object.entries(summary.data.tags).map(([tag, count]) => (
              <div key={tag}>
                <dt>{t(`storefrontV5.admin.reviewTag${tag}`)}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      {reviews.isError || summary.isError ? (
        <p role="alert">
          {t("storefrontV5.admin.loadFailed")}{" "}
          <button
            type="button"
            onClick={() => {
              void reviews.refetch();
              void summary.refetch();
            }}
          >
            {t("storefrontV5.admin.retry")}
          </button>
        </p>
      ) : null}
      <ol className="sfv__records">
        {reviews.data?.items.map((item) => (
          <li key={item.id}>
            <strong>{item.displayCode}</strong>
            <span>
              {t("storefrontV5.admin.reviewRating", { rating: item.rating })}
            </span>
            <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
            <p>
              {item.tags
                .map((tag) => t(`storefrontV5.admin.reviewTag${tag}`))
                .join(" · ")}
            </p>
            {item.comment ? <p>{item.comment}</p> : null}
          </li>
        ))}
      </ol>
      <div className="sfv__actions">
        <button
          type="button"
          disabled={page <= 1 || reviews.isFetching}
          onClick={() => setPage((x) => x - 1)}
        >
          {t("storefrontV5.admin.previous")}
        </button>
        <span>{page}</span>
        <button
          type="button"
          disabled={
            !reviews.data ||
            page * 20 >= reviews.data.total ||
            reviews.isFetching
          }
          onClick={() => setPage((x) => x + 1)}
        >
          {t("storefrontV5.admin.next")}
        </button>
      </div>
    </section>
  );
}
