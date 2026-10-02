import { useId, useMemo, useRef, type CSSProperties, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronRight, Sparkles } from "lucide-react";
import type { StorefrontLoyaltyTeaser } from "../../lib/api";
import {
  STOREFRONT_CLUB_TEASER_COLORS,
  storefrontReadableInk,
} from "../../lib/storefront-gradient-presets";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import { StorefrontFieldStatus, type StorefrontBlockProps } from "./storefront-v5-fields";
import "./storefront-club-teaser.css";

/*
 * O PADRAO DO BANNER E CONTEUDO DA LOJA, E A LOJA FALA PT-BR.
 *
 * Os textos saem do catalogo (`storefrontV5.club.defaults`) so para o painel
 * nao carregar texto cru; o valor e o mesmo `DEFAULT_LOYALTY_TEASER` do
 * servidor nos dois idiomas. As cores vem de `storefront-gradient-presets`
 * pelo mesmo motivo dos gradientes: sao arte de campanha, nao paleta do painel.
 */
function clubTeaserDefaults(t: TFunction): StorefrontLoyaltyTeaser {
  return {
    enabled: true,
    eyebrow: t("storefrontV5.club.defaults.eyebrow"),
    title: t("storefrontV5.club.defaults.title"),
    description: t("storefrontV5.club.defaults.description"),
    imageUrl: null,
    ...STOREFRONT_CLUB_TEASER_COLORS,
    buttonLabel: t("storefrontV5.club.defaults.buttonLabel"),
    destination: "ACCOUNT",
    showPoints: true,
    showRate: true,
  };
}

const COLOR_FIELDS = ["backgroundFrom", "backgroundTo", "textColor", "accentColor"] as const;

export function StorefrontClubTeaserEditor(props: StorefrontBlockProps) {
  const { t } = useTranslation();
  const id = useId();
  const defaults = useMemo(() => clubTeaserDefaults(t), [t]);
  const design = { ...defaults, ...props.data.loyaltyTeaser };
  const latestDesign = useRef(design);
  latestDesign.current = design;
  const busy = props.disabled || props.states.loyaltyTeaser?.state === "saving";
  const change = (patch: Partial<StorefrontLoyaltyTeaser>) => props.onDraft({ loyaltyTeaser: { ...latestDesign.current, ...patch } });
  const text = (key: "eyebrow" | "title" | "description" | "buttonLabel", maxLength: number) =>
    <div className="sfv__field" key={key}>
      <label htmlFor={`${id}-${key}`}>{t(`storefrontV5.club.fields.${key}`)}</label>
      <input id={`${id}-${key}`} value={design[key] ?? ""} maxLength={maxLength} disabled={busy}
        required={key !== "description"} onChange={(event) => change({ [key]: event.target.value || (key === "description" ? null : "") })} />
    </div>;
  async function save(event: FormEvent) {
    event.preventDefault();
    await props.onCommit({ loyaltyTeaser: {
      ...design, eyebrow: design.eyebrow.trim(), title: design.title.trim(),
      description: design.description?.trim() || null, buttonLabel: design.buttonLabel.trim(),
    } });
  }
  const style = {
    "--sfc-from": design.backgroundFrom, "--sfc-to": design.backgroundTo,
    "--sfc-text": design.textColor, "--sfc-accent": design.accentColor,
    "--sfc-button-text": storefrontReadableInk(design.accentColor),
  } as CSSProperties;
  return <section className="sfp__block sfv__block sfc-editor" aria-labelledby={`${id}-heading`}>
    <h4 id={`${id}-heading`}>{t("storefrontV5.club.heading")}</h4>
    <p className="sfv__hint">{t("storefrontV5.club.intro")}</p>
    <form onSubmit={(event) => void save(event)}>
      <div className="sfc-preview" data-custom-art={Boolean(design.imageUrl)} style={style} aria-label={t("storefrontV5.club.previewLabel")}>
        <div><small><Sparkles size={12} />{design.eyebrow}</small><strong>{design.title}</strong>
          {design.description ? <p>{design.description}</p> : null}</div>
        <img src={design.imageUrl ?? "/assets/club-rewards-v1.webp"} width={512} height={512} alt="" />
        <span className="sfc-preview__action">{design.buttonLabel}<ChevronRight size={14} /></span>
      </div>
      <div className="sfv__field sfc-check">
        <label><input type="checkbox" checked={design.enabled} disabled={busy} onChange={(event) => change({ enabled: event.target.checked })} />{t("storefrontV5.club.show")}</label>
      </div>
      <fieldset className="sfc-group"><legend>{t("storefrontV5.club.messageGroup")}</legend>
        {text("eyebrow", 24)}
        {text("title", 48)}
        {text("description", 96)}
      </fieldset>
      <fieldset className="sfc-group"><legend>{t("storefrontV5.club.artGroup")}</legend>
        <StoreMediaField kind="STORE_LOGO" value={design.imageUrl} label={t("storefrontV5.club.artLabel")} aspect={1}
          hint={t("storefrontV5.club.artHint")}
          disabled={busy} storageConfigured={props.data.imageStorageActive}
          onDraft={(imageUrl) => change({ imageUrl })}
          onChange={(imageUrl) => props.onCommit({ loyaltyTeaser: { ...latestDesign.current, imageUrl } })} />
        <div className="sfc-colors">{COLOR_FIELDS.map((key) => <div className="sfv__field" key={key}>
          <label htmlFor={`${id}-${key}`}>{t(`storefrontV5.club.colors.${key}`)}</label>
          <div className="sfc-color"><input id={`${id}-${key}`} type="color" value={design[key]} disabled={busy}
            onChange={(event) => change({ [key]: event.target.value.toUpperCase() })} /><span>{design[key]}</span></div>
        </div>)}</div>
        <p className="sfv__hint">{t("storefrontV5.club.contrastHint")}</p>
      </fieldset>
      <fieldset className="sfc-group"><legend>{t("storefrontV5.club.actionsGroup")}</legend>
        {text("buttonLabel", 32)}
        <div className="sfv__field"><label htmlFor={`${id}-destination`}>{t("storefrontV5.club.destination")}</label>
          <select id={`${id}-destination`} value={design.destination} disabled={busy}
            onChange={(event) => change({ destination: event.target.value as StorefrontLoyaltyTeaser["destination"] })}>
            <option value="ACCOUNT">{t("storefrontV5.club.destinationACCOUNT")}</option>
            <option value="COUPONS">{t("storefrontV5.club.destinationCOUPONS")}</option>
          </select></div>
        <div className="sfv__field sfc-check"><label><input type="checkbox" checked={design.showRate} disabled={busy}
          onChange={(event) => change({ showRate: event.target.checked })} />{t("storefrontV5.club.showRate")}</label></div>
        <div className="sfv__field sfc-check"><label><input type="checkbox" checked={design.showPoints} disabled={busy}
          onChange={(event) => change({ showPoints: event.target.checked })} />{t("storefrontV5.club.showPoints")}</label></div>
      </fieldset>
      <div className="sfc-actions"><button className="sfp__btn sfp__btn--primary" type="submit" disabled={busy}>{t("storefrontV5.club.save")}</button>
        <button className="sfp__btn" type="button" disabled={busy} onClick={() => change(defaults)}>{t("storefrontV5.club.reset")}</button>
        <StorefrontFieldStatus {...props} field="loyaltyTeaser" />
      </div>
    </form>
  </section>;
}
