import { useTranslation } from "react-i18next";
import { Check, CircleHelp, Circle } from "lucide-react";
import type {
  StorefrontConfig,
  StorefrontOpeningHours,
  StorefrontPublishedState,
} from "../../lib/api";
import {
  storefrontChecklist,
  type StorefrontSectionId,
} from "../../lib/storefront-v5-state";

export function StorefrontChecklist({
  data,
  hours,
  published,
  configured,
  onJump,
}: {
  data: StorefrontConfig;
  hours?: StorefrontOpeningHours;
  published?: StorefrontPublishedState;
  configured?: { loyalty?: boolean; welcome?: boolean; catalog?: boolean };
  onJump: (section: StorefrontSectionId) => void;
}) {
  const { t } = useTranslation();
  const items = storefrontChecklist(data, hours, published, configured);
  const essential = items.filter((item) => item.required);
  const optional = items.filter((item) => !item.required);
  const ready = essential.filter((item) => item.configured === true).length;
  const renderItem = (item: (typeof items)[number]) => (
    <button
      type="button"
      key={item.id}
      className={item.configured ? "is-ready" : ""}
      onClick={() => onJump(item.section)}
      aria-label={t("storefrontV5.checklist.jump", {
        item: t(`storefrontV5.checklist.items.${item.id}`),
        state: t(
          item.configured === null
            ? "storefrontV5.checklist.unknown"
            : item.configured
              ? "storefrontV5.checklist.configured"
              : item.required
                ? "storefrontV5.checklist.pending"
                : "storefrontV5.setup.optional",
        ),
      })}
    >
      {item.configured === null ? (
        <CircleHelp size={16} />
      ) : item.configured ? (
        <Check size={16} />
      ) : (
        <Circle size={16} />
      )}
      <span>{t(`storefrontV5.checklist.items.${item.id}`)}</span>
    </button>
  );
  return (
    <section className="sfv-checklist" aria-labelledby="sfv-checklist-title">
      <header>
        <h4 id="sfv-checklist-title">{t("storefrontV5.checklist.title")}</h4>
        <span>
          {t("storefrontV5.checklist.progress", {
            ready,
            total: essential.length,
          })}
        </span>
      </header>
      <p className="sfv__hint">{t("storefrontV5.checklist.hint")}</p>
      <progress
        value={ready}
        max={Math.max(1, essential.length)}
        aria-label={t("storefrontV5.checklist.progress", {
          ready,
          total: essential.length,
        })}
      />
      <div className="sfv-checklist__items">{essential.map(renderItem)}</div>
      <details className="sfv__advanced">
        <summary>{t("storefrontV5.setup.optionalTools")}</summary>
        <p className="sfv__hint">{t("storefrontV5.setup.optionalHint")}</p>
        <div className="sfv-checklist__items">{optional.map(renderItem)}</div>
      </details>
    </section>
  );
}
