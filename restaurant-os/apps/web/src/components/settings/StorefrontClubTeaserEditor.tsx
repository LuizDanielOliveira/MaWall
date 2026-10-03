import {
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Check,
  ChevronRight,
  Hand,
  Sparkles,
  SwatchBook,
  TextCursorInput,
  TriangleAlert,
} from "lucide-react";
import type { StorefrontLoyaltyTeaser } from "../../lib/api";
import {
  STOREFRONT_CLUB_TEASER_COLORS,
  storefrontReadableInk,
} from "../../lib/storefront-gradient-presets";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import type { StorefrontBlockProps } from "./storefront-v5-fields";
import { KField, KSeg } from "./storefront/clients-kit";
import { contrastRatio } from "./storefront/clients-format";
import { useChromeRelay, type ChromeReport } from "./storefront/footer-relay";
import { SwitchRow } from "./storefront/panel-kit";
import type { PhoneSurfaceId } from "./storefront/phone-lines";
import "./storefront-club-teaser.css";

/*
 * O BANNER DO CLUBE NO CARDAPIO (K5) — o editor de hoje, MANTIDO (SPEC §6.2):
 * previa viva, os tres grupos (Mensagem · Arte e cores · O que o cliente pode
 * fazer), o contraste medido e "Usar visual padrao".
 *
 * O PADRAO DO BANNER E CONTEUDO DA LOJA, E A LOJA FALA PT-BR. Os textos saem
 * do catalogo (`storefrontV5.club.defaults`) so para o painel nao carregar
 * texto cru; o valor e o mesmo `DEFAULT_LOYALTY_TEASER` do servidor nos dois
 * idiomas. As cores vem de `storefront-gradient-presets` pelo mesmo motivo
 * dos gradientes: sao arte de campanha, nao paleta do painel.
 *
 * O banner e um objeto composto: digitar e rascunho (`onDraft`, e o celular
 * ao lado ja mostra), e "Salvar banner" no rodape grava o banner inteiro.
 * "Usar visual padrao" tambem e rascunho — restaurar o visual nao e gravar.
 * A unica gravacao imediata e a da arte enviada: o arquivo ja subiu, e
 * perde-lo por nao clicar em Salvar seria pior.
 *
 * Os tres grupos ficam todos no DOM (Ctrl+F acha, SPEC §10); so o escolhido
 * aparece.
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

const COLOR_FIELDS = [
  "backgroundFrom",
  "backgroundTo",
  "textColor",
  "accentColor",
] as const;
type Group = "msg" | "art" | "act";

/*
 * Onde cada texto do banner mora na loja, para a linha "No celular" (R4, E12).
 * Com arte propria a coluna do texto encolhe (64% em vez de 66% do banner), e
 * a medida segue a coluna que o cliente vai ver. O botao nao muda com a arte.
 */
function teaserSurface(
  key: "eyebrow" | "title" | "description" | "buttonLabel",
  customArt: boolean,
): PhoneSurfaceId {
  if (key === "buttonLabel") return "clubButton";
  if (key === "eyebrow") return customArt ? "clubArtEyebrow" : "clubEyebrow";
  if (key === "title") return customArt ? "clubArtTitle" : "clubTitle";
  return customArt ? "clubArtDescription" : "clubDescription";
}

export function StorefrontClubTeaserEditor(
  props: StorefrontBlockProps & {
    /** O banner GRAVADO (para "Descartar" e para saber se ha rascunho). */
    saved?: StorefrontLoyaltyTeaser | null;
    /** Pontos por R$ 1 do Clube, para a linha "R$ 1 = N pontos" da previa. */
    pointsPerReal?: number;
    /** Relato do rodape para a gaveta; sem ele, os botoes ficam no bloco. */
    report?: ChromeReport;
  },
) {
  const { t } = useTranslation();
  const id = useId();
  const [group, setGroup] = useState<Group>("msg");
  const defaults = useMemo(() => clubTeaserDefaults(t), [t]);
  const design = { ...defaults, ...props.data.loyaltyTeaser };
  const latestDesign = useRef(design);
  latestDesign.current = design;
  const busy = props.disabled || props.states.loyaltyTeaser?.state === "saving";
  const savedDesign = { ...defaults, ...props.saved };
  const dirty =
    props.saved === undefined
      ? props.states.loyaltyTeaser?.state === "dirty"
      : JSON.stringify(design) !== JSON.stringify(savedDesign);
  const change = (patch: Partial<StorefrontLoyaltyTeaser>) =>
    props.onDraft({ loyaltyTeaser: { ...latestDesign.current, ...patch } });

  async function save() {
    await props.onCommit({
      loyaltyTeaser: {
        ...design,
        eyebrow: design.eyebrow.trim(),
        title: design.title.trim(),
        description: design.description?.trim() || null,
        buttonLabel: design.buttonLabel.trim(),
      },
    });
  }
  function discard() {
    // Volta o rascunho ao gravado e, na mesma volta, o motor reconhece que
    // nada mudou (sem rede): a chave sai do rascunho.
    props.onDraft({ loyaltyTeaser: props.saved ?? undefined });
    void props.onCommit({ loyaltyTeaser: props.saved ?? undefined });
  }

  const status = props.states.loyaltyTeaser;
  const missing =
    !design.eyebrow.trim() || !design.title.trim() || !design.buttonLabel.trim();
  useChromeRelay(props.report, {
    footer: {
      mode: "draft",
      label: t("storefrontV5.club.save"),
      dirty,
      saving: status?.state === "saving",
      error:
        status?.state === "error"
          ? (status.message ?? t("storefrontV5.error"))
          : null,
      canSave: !missing,
      onSave: () => void save(),
      onDiscard: discard,
    },
    extra: {
      label: t("storefrontV5.club.reset"),
      disabled: busy,
      onClick: () => change(defaults),
    },
  });

  const textRatio = contrastRatio(design.textColor, design.backgroundFrom);
  const buttonRatio = contrastRatio(
    storefrontReadableInk(design.accentColor),
    design.accentColor,
  );
  const readable = textRatio >= 4.5 && buttonRatio >= 4.5;
  const style = {
    "--sfc-from": design.backgroundFrom,
    "--sfc-to": design.backgroundTo,
    "--sfc-text": design.textColor,
    "--sfc-accent": design.accentColor,
    "--sfc-button-text": storefrontReadableInk(design.accentColor),
  } as CSSProperties;
  const text = (
    key: "eyebrow" | "title" | "description" | "buttonLabel",
    maxLength: number,
  ) => (
    <KField
      key={key}
      field={`teaser.${key}`}
      label={t(`storefrontV5.club.fields.${key}`)}
      value={design[key] ?? ""}
      maxLength={maxLength}
      counter
      required={key !== "description"}
      disabled={busy}
      phone={teaserSurface(key, Boolean(design.imageUrl))}
      onChange={(value) =>
        change({ [key]: value || (key === "description" ? null : "") })
      }
    />
  );
  return (
    <section className="sfc-editor" aria-labelledby={`${id}-heading`}>
      <h4 id={`${id}-heading`} className="sfk-sr">
        {t("storefrontV5.club.heading")}
      </h4>
      <div
        className="sfc-preview"
        data-custom-art={Boolean(design.imageUrl)}
        style={style}
        role="img"
        aria-label={t("storefrontV5.club.previewLabel")}
      >
        <div>
          <small>
            <Sparkles size={12} aria-hidden="true" />
            {design.eyebrow}
          </small>
          <strong>{design.title}</strong>
          {design.description ? <p>{design.description}</p> : null}
          {/* A taxa e o botao numa linha so, como o desenho (captura 46): em
              duas linhas o banner ficava ~60 px mais alto e empurrava o
              formulario para baixo da dobra da gaveta (bancada 46). */}
          <span className="sfc-preview__row">
            {design.showRate ? (
              <span className="sfc-preview__rate">
                {t("storefrontV5.panels.clube.banner.rate", {
                  count: props.pointsPerReal ?? 1,
                })}
              </span>
            ) : null}
            <span className="sfc-preview__action">
              {design.buttonLabel}
              <ChevronRight size={14} aria-hidden="true" />
            </span>
          </span>
        </div>
        <img
          src={design.imageUrl ?? "/assets/club-rewards-v1.webp"}
          width={512}
          height={512}
          alt=""
        />
      </div>
      <SwitchRow
        field="loyaltyTeaser.enabled"
        label={t("storefrontV5.club.show")}
        checked={design.enabled}
        disabled={busy}
        onChange={(enabled) => change({ enabled })}
      />
      <KSeg
        hideLabel
        label={t("storefrontV5.panels.clube.banner.groups")}
        value={group}
        onChange={setGroup}
        options={[
          {
            value: "msg",
            label: t("storefrontV5.club.messageGroup"),
            icon: <TextCursorInput size={16} aria-hidden="true" />,
          },
          {
            value: "art",
            label: (
              <>
                <span className="sfc-seg-lg">{t("storefrontV5.club.artGroup")}</span>
                <span className="sfc-seg-sm">{t("storefrontV5.club.artGroupShort")}</span>
              </>
            ),
            icon: <SwatchBook size={16} aria-hidden="true" />,
          },
          {
            value: "act",
            label: (
              <>
                <span className="sfc-seg-lg">{t("storefrontV5.club.actionsGroup")}</span>
                <span className="sfc-seg-sm">{t("storefrontV5.club.actionsGroupShort")}</span>
              </>
            ),
            icon: <Hand size={16} aria-hidden="true" />,
          },
        ]}
      />
      {/* Chamada e titulo lado a lado; a descricao na linha de baixo. Com os
          tres empilhados o corpo da gaveta rolava ~110 px a 1280x800 (M1). */}
      <div className="sfc-group sfc-group--msg" hidden={group !== "msg"}>
        {text("eyebrow", 24)}
        {text("title", 48)}
        {text("description", 96)}
      </div>
      <div className="sfc-group sfc-group--art" hidden={group !== "art"}>
        <StoreMediaField
          kind="STORE_LOGO"
          shape="square"
          value={design.imageUrl}
          label={t("storefrontV5.club.artLabel")}
          aspect={1}
          hint={t("storefrontV5.club.artHint")}
          disabled={busy}
          storageConfigured={props.data.imageStorageActive}
          // Sem foto propria, a loja mostra a arte 3D: o campo mostra a mesma
          // arte com "Trocar arte" (desenho 47), nao uma area vazia que diz
          // "sem imagem" enquanto a loja tem uma (M1/M3 da revisao).
          placeholder="/assets/club-rewards-v1.webp"
          changeLabel={t("storefrontV5.club.changeArt")}
          layout="row"
          // Sem "Usar um link de imagem" aqui (desenho 47): com a hospedagem
          // desligada o link ja nao aparece, e com ela ligada o envio e o
          // caminho; a linha a mais rolava a gaveta no celular.
          linkInput={false}
          onDraft={(imageUrl) => change({ imageUrl })}
          onChange={(imageUrl) =>
            props.onCommit({
              loyaltyTeaser: { ...latestDesign.current, imageUrl },
            })
          }
        />
        <div className="sfc-colors">
          {COLOR_FIELDS.map((key) => (
            <div className="sfc-color" key={key}>
              <input
                id={`${id}-${key}`}
                type="color"
                value={design[key]}
                disabled={busy}
                onChange={(event) =>
                  change({ [key]: event.target.value.toUpperCase() })
                }
              />
              <span className="sfc-color__t">
                <label htmlFor={`${id}-${key}`}>
                  {t(`storefrontV5.club.colors.${key}`)}
                </label>
                <small>{design[key].toUpperCase()}</small>
              </span>
            </div>
          ))}
        </div>
        <p
          className={`sfc-contrast ${readable ? "is-ok" : "is-bad"}`}
          role="status"
        >
          {readable ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <TriangleAlert size={15} aria-hidden="true" />
          )}
          {t(
            readable
              ? "storefrontV5.panels.clube.banner.contrastOk"
              : "storefrontV5.panels.clube.banner.contrastBad",
            {
              text: textRatio.toFixed(1),
              button: buttonRatio.toFixed(1),
            },
          )}
        </p>
      </div>
      <div className="sfc-group sfc-group--act" hidden={group !== "act"}>
        {text("buttonLabel", 32)}
        <KSeg
          label={t("storefrontV5.club.destination")}
          value={design.destination}
          onChange={(destination) => change({ destination })}
          disabled={busy}
          options={[
            {
              value: "ACCOUNT",
              label: t("storefrontV5.club.destinationACCOUNT"),
            },
            {
              value: "COUPONS",
              label: t("storefrontV5.club.destinationCOUPONS"),
            },
          ]}
        />
        <div className="sfc-pair">
          <SwitchRow
            field="loyaltyTeaser.showRate"
            label={t("storefrontV5.club.showRate")}
            checked={design.showRate}
            disabled={busy}
            onChange={(showRate) => change({ showRate })}
          />
          <SwitchRow
            field="loyaltyTeaser.showPoints"
            label={t("storefrontV5.club.showPoints")}
            checked={design.showPoints}
            disabled={busy}
            onChange={(showPoints) => change({ showPoints })}
          />
        </div>
      </div>
      {props.report ? null : (
        <div className="sfk-inline-actions">
          <button
            type="button"
            className="sfx-btn sfx-btn--ghost"
            disabled={busy}
            onClick={() => change(defaults)}
          >
            {t("storefrontV5.club.reset")}
          </button>
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            disabled={busy || missing}
            onClick={() => void save()}
          >
            {t("storefrontV5.club.save")}
          </button>
        </div>
      )}
    </section>
  );
}
