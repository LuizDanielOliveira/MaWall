import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { dashboardSectionPath } from "../../lib/dashboard-route";
import {
  StorefrontToggleField,
  StorefrontNumberField,
  StorefrontTextField,
  StorefrontSelectField,
  StorefrontFieldStatus,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";

export function StorefrontVitrineBlock(
  props: StorefrontBlockProps & {
    token: string | null;
    canViewCatalog: boolean;
    branchId: string | null;
  },
) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const categories = useQuery({
    queryKey: ["storefront-v5-categories", props.branchId],
    queryFn: () => api.categories(props.token as string, { isActive: true }),
    enabled: Boolean(props.token && props.canViewCatalog),
    staleTime: 60_000,
  });
  const products = useQuery({
    queryKey: ["storefront-v5-products", props.branchId],
    queryFn: () => api.products(props.token as string, { isActive: true }),
    enabled: Boolean(props.token && props.canViewCatalog),
    staleTime: 60_000,
  });
  const ids = props.data.upsellProductIds ?? [];
  return (
    <section
      className="sfp__block sfv__block"
      aria-labelledby="sfv-vitrine-title"
    >
      <h4 id="sfv-vitrine-title">{t("storefrontV5.sections.vitrine")}</h4>
      <p className="sfv__hint">{t("storefrontV5.sectionHints.vitrine")}</p>
      {props.canViewCatalog && <details className="sfv__disclosure">
        <summary>{t("storefrontV5.builderGuideTitle")}</summary>
        <p className="sfv__hint">{t("storefrontV5.builderGuide")}</p>
        <a href={dashboardSectionPath("menu")}>{t("storefrontV5.builderGuideLink")}</a>
      </details>}
      <div className="sfv__variant-grid">
        {(["CAPA", "PROMO"] as const).map((variant) => (
          <button
            type="button"
            key={variant}
            aria-pressed={props.data.homeVariant === variant}
            className={`sfv__variant ${props.data.homeVariant === variant ? "is-selected" : ""}`}
            disabled={props.disabled}
            onClick={() => void props.onCommit({ homeVariant: variant })}
          >
            <span
              className={`sfv__variant-art sfv__variant-art--${variant.toLowerCase()}`}
              aria-hidden="true"
            >
              <span />
              <span />
              <span />
            </span>
            <strong>{t(`storefrontV5.options.${variant}`)}</strong>
            <small>{t(`storefrontV5.variantHints.${variant}`)}</small>
          </button>
        ))}
      </div>
      <StorefrontFieldStatus states={props.states} field="homeVariant" />
      <StorefrontTextField {...props} field="notice" maxLength={200} />
      {!props.canViewCatalog ? (
        <p className="sfv__notice">{t("storefrontV5.catalogPermission")}</p>
      ) : categories.isError || products.isError ? (
        <div className="sfv__notice" role="alert">
          <p>{t("storefrontV5.catalogFailed")}</p>
          <button
            type="button"
            onClick={() => {
              void categories.refetch();
              void products.refetch();
            }}
          >
            {t("common.retry")}
          </button>
        </div>
      ) : null}
      <label className="sfv__field">
        <span>{t("storefrontV5.fields.featuredCategoryId")}</span>
        <select
          value={props.data.featuredCategoryId ?? ""}
          disabled={
            props.disabled ||
            !props.canViewCatalog ||
            categories.isPending ||
            categories.isError
          }
          onChange={(event) =>
            void props.onCommit({
              featuredCategoryId: event.target.value || null,
            })
          }
        >
          <option value="">{t("storefrontV5.none")}</option>
          {categories.data?.map((category) => (
            <option value={category.id} key={category.id}>
              {category.name}
            </option>
          ))}
        </select>
        <p className="sfv__hint">
          {t("storefrontV5.hints.featuredCategoryId")}
        </p>
      </label>
      <details className="sfv__advanced">
        <summary>{t("storefrontV5.setup.displayDetails")}</summary>
        <p className="sfv__hint">
          {t("storefrontV5.setup.displayDetailsHint")}
        </p>
        <StorefrontSelectField
          {...props}
          field="productVariant"
          options={["PAGE", "SHEET"]}
        />
        <StorefrontSelectField
          {...props}
          field="checkoutVariant"
          options={["SINGLE", "STEPS"]}
        />
        <StorefrontToggleField {...props} field="showRating" />
        <StorefrontNumberField
          {...props}
          field="ratingMinReviews"
          min={1}
          max={1000}
        />
        <StorefrontToggleField {...props} field="showDistance" />
        <StorefrontToggleField {...props} field="showBranchSwitcher" />
        <StorefrontNumberField
          {...props}
          field="newBadgeDays"
          min={0}
          max={90}
        />
        <fieldset
          className="sfv__field"
          disabled={
            props.disabled ||
            !props.canViewCatalog ||
            products.isPending ||
            products.isError
          }
        >
          <legend>{t("storefrontV5.fields.upsellProductIds")}</legend>
          <input
            type="search"
            aria-label={t("storefrontV5.productSearch")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("storefrontV5.productSearch")}
          />
          <p className="sfv__hint">
            {t("storefrontV5.hints.upsellProductIds", { count: ids.length })}
          </p>
          <div className="sfv__product-options">
            {products.data
              ?.filter(
                (product) =>
                  product.name
                    .toLocaleLowerCase()
                    .includes(search.toLocaleLowerCase()) ||
                  ids.includes(product.id),
              )
              .map((product) => (
                <label key={product.id} className="sfv__toggle">
                  <input
                    type="checkbox"
                    checked={ids.includes(product.id)}
                    disabled={!ids.includes(product.id) && ids.length >= 6}
                    onChange={(event) =>
                      void props.onCommit({
                        upsellProductIds: event.target.checked
                          ? [...ids, product.id]
                          : ids.filter((id) => id !== product.id),
                      })
                    }
                  />
                  <span>{product.name}</span>
                </label>
              ))}
          </div>
        </fieldset>
        <StorefrontFieldStatus states={props.states} field="upsellProductIds" />
        <StorefrontFieldStatus
          states={props.states}
          field="featuredCategoryId"
        />
      </details>
    </section>
  );
}
