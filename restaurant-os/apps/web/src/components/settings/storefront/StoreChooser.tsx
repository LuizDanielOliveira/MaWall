import { Check, Copy, ExternalLink, Plus, Store } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { StorefrontBrand } from "../../../lib/api";
import { useBrandLens } from "../../../lib/brand-lens";
import { BrandLogo } from "../../layout/BrandLogo";
import { useStorefrontEngine } from "./engine-context";
import { storefrontLink } from "./slug";
import "./store-chooser.css";

/*
 * LOJA PUBLICA EM "TODAS AS MARCAS".
 *
 * Cada loja tem nome, logo, link e vitrine proprios, entao nao existe "editar
 * todas": a tela mostra as lojas e a pessoa entra em uma. Sem isto, ela mudaria
 * a loja principal achando que mudava o conjunto.
 */
function StoreCard({ brand, index }: { brand: StorefrontBrand; index: number }) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const lens = useBrandLens();
  const [copied, setCopied] = useState(false);
  const link = brand.slug ? storefrontLink(brand.slug) : null;
  const live = engine.mainData.enabled && brand.isActive && Boolean(link);
  return (
    <li className="ros-store-card" style={{ "--sfx-row": index } as CSSProperties}>
      <div className="ros-store-card__id">
        <BrandLogo brand={brand} size={48} />
        <span>
          <b>{brand.name}</b>
          <small data-live={live}>
            <i aria-hidden="true" />
            {t(`shell.brand.chooser.${live ? "live" : "off"}`)}
          </small>
        </span>
      </div>
      {link ? (
        <div className="ros-store-card__link">
          <a href={link} target="_blank" rel="noreferrer noopener">
            <span>/{brand.slug}</span>
            <ExternalLink size={13} aria-hidden="true" />
          </a>
          <button
            type="button"
            aria-label={
              copied
                ? t("shell.brand.chooser.copied")
                : t("shell.brand.chooser.copy", { name: brand.name })
            }
            onClick={() => {
              navigator.clipboard
                ?.writeText(link)
                .then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                })
                .catch(() => undefined);
            }}
          >
            {copied ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
          </button>
        </div>
      ) : (
        <p className="ros-store-card__nolink">
          {t("shell.brand.chooser.noLink")}
        </p>
      )}
      <button
        type="button"
        className="ros-store-card__enter"
        onClick={() => lens.selectBrand(brand.id)}
      >
        {t("shell.brand.chooser.enter", { name: brand.name })}
      </button>
    </li>
  );
}

export default function StoreChooser() {
  const { t } = useTranslation();
  const lens = useBrandLens();
  return (
    <div className="ros-store-chooser">
      <header>
        <span aria-hidden="true">
          <Store size={22} />
        </span>
        <h2>{t("shell.brand.chooser.title")}</h2>
        <p>{t("shell.brand.chooser.hint")}</p>
      </header>
      <ul>
        {lens.brands.map((brand, index) => (
          <StoreCard key={brand.id} brand={brand} index={index} />
        ))}
        {lens.canManage ? (
          <li
            className="ros-store-card ros-store-card--new"
            style={{ "--sfx-row": lens.brands.length } as CSSProperties}
          >
            <button type="button" onClick={lens.openNewBrand}>
              <Plus size={20} aria-hidden="true" />
              {t("shell.brand.new")}
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
