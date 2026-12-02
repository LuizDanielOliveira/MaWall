import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  ExternalLink,
  Info,
  MapPinned,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Store,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { api, type Category } from "../../lib/api";
import { enderecoDoCardapio } from "../../lib/cardapio-entradas";
import { formatCurrency } from "../../ui/formatters";
import {
  StorefrontChoiceField,
  StorefrontFieldStatus,
  StorefrontStepperField,
  StorefrontSwitchField,
  StorefrontTextField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";
import { firstCatalogPhoto as firstPhoto } from "./storefront/cards/card-signals";
import { MiniPhone } from "./storefront/cards/MiniPhone";

/**
 * As partes do bloco do cardapio na loja, uma por aba da casa nova (SPEC
 * §3.1): Entrada da loja (A12), Aviso do dia (A13), Destaques › Categoria
 * (V3), Peca tambem (V4), Selo Novo (V5), Jeito de mostrar › Produto (V6),
 * Finalizacao (V7), Na capa (V8-V10) e Meio a meio (V11).
 */
export type StorefrontVitrinePart =
  | "entry"
  | "notice"
  | "featured"
  | "upsell"
  | "newBadge"
  | "product"
  | "checkout"
  | "cover"
  | "builder";

/** Teto do DTO (`upsellProductIds`): a loja mostra ate 4 por vez. */
const UPSELL_MAX = 6;
const UPSELL_SHOWN = 4;

type VitrineProps = StorefrontBlockProps & {
  token: string | null;
  canViewCatalog: boolean;
  branchId: string | null;
  part: StorefrontVitrinePart;
  accentColor?: string;
  /** Quantos banners a loja publicada tem (undefined = nao conferido). */
  bannerCount?: number;
  /** Abre outro painel da aba (atalho "Conta do cliente"). */
  onOpenPanel?: (panel: "contacliente" | "avaliacoes") => void;
  /** Nota publicada da loja (chip da capa). */
  rating?: { average: number | null; count: number };
};

function useCatalog(props: VitrineProps) {
  const enabled = Boolean(props.token && props.canViewCatalog);
  const categories = useQuery({
    queryKey: ["storefront-v5-categories", props.branchId],
    queryFn: () => api.categories(props.token as string, { isActive: true }),
    enabled,
    staleTime: 60_000,
  });
  const products = useQuery({
    queryKey: ["storefront-v5-products", props.branchId],
    queryFn: () => api.products(props.token as string, { isActive: true }),
    enabled,
    staleTime: 60_000,
  });
  return { categories, products };
}

export function StorefrontVitrineBlock(props: VitrineProps) {
  switch (props.part) {
    case "entry":
      return <EntryPart {...props} />;
    case "notice":
      return <NoticePart {...props} />;
    case "featured":
      return <FeaturedPart {...props} />;
    case "upsell":
      return <UpsellPart {...props} />;
    case "newBadge":
      return <NewBadgePart {...props} />;
    case "product":
      return <ProductPart {...props} />;
    case "checkout":
      return <CheckoutPart {...props} />;
    case "cover":
      return <CoverPart {...props} />;
    case "builder":
      return <BuilderPart {...props} />;
  }
}

/** Sem permissao de cardapio, ou leitura que falhou: a frase, nunca lista vazia. */
function CatalogNotice({
  props,
  failed,
  onRetry,
}: {
  props: VitrineProps;
  failed: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (!props.canViewCatalog)
    return (
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.catalogPermission")}</span>
      </p>
    );
  if (!failed) return null;
  return (
    <div className="sfx-note sfx-note--bad" role="alert">
      <TriangleAlert size={16} aria-hidden="true" />
      <span className="sfx-note__text">
        <span>{t("storefrontV5.catalogFailed")}</span>
        <button type="button" className="sfx-linkbtn" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" />
          {t("common.retry")}
        </button>
      </span>
    </div>
  );
}

/** ENTRADA DA LOJA (A12): capa ou promocoes, cada uma com a sua miniatura. */
function EntryPart(props: VitrineProps) {
  const { t } = useTranslation();
  const { products } = useCatalog(props);
  const options = (["CAPA", "PROMO"] as const).map((value) => ({
    value,
    title: t(`storefrontV5.ops.entrada.${value}`),
    hint: t(`storefrontV5.ops.entrada.${value}Hint`),
    picture: (
      <MiniPhone
        kind={value}
        size="lg"
        cover={props.data.coverUrl}
        logo={props.data.logoUrl}
        accent={props.accentColor}
        banner={firstPhoto(products.data)}
      />
    ),
  }));
  return (
    <div className="sfx-part">
      <StorefrontChoiceField
        {...props}
        field="homeVariant"
        label={t("storefrontV5.ops.entrada.label")}
        options={options}
        columns={2}
      />
      {props.bannerCount === 0 ? (
        <p className="sfx-note sfx-note--warn" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{t("storefrontV5.ops.entrada.noBanners")}</span>
        </p>
      ) : null}
    </div>
  );
}

/** As sugestoes rapidas do aviso: frases genericas, que servem a qualquer loja. */
const NOTICE_SUGGESTIONS = ["s1", "s2", "s3", "s4"] as const;

/** AVISO DO DIA (A13): o MESMO campo da faixa do Inicio. */
function NoticePart(props: VitrineProps) {
  const { t } = useTranslation();
  return (
    <div className="sfx-part">
      <StorefrontTextField
        {...props}
        field="notice"
        maxLength={200}
        multiline
        rows={3}
        phone="notice"
        placeholder={t("storefrontV5.ops.aviso.placeholder")}
        hint={t("storefrontV5.ops.aviso.hint")}
      />
      <div className="sfx-field">
        <span className="sfx-field__label">
          {t("storefrontV5.ops.aviso.suggestions")}
        </span>
        <div className="sfx-fpills">
          {NOTICE_SUGGESTIONS.map((key) => {
            const text = t(`storefrontV5.ops.aviso.${key}`);
            return (
              <button
                key={key}
                type="button"
                className="sfx-fpill"
                aria-pressed={props.data.notice === text}
                disabled={props.disabled}
                onClick={() => void props.onCommit({ notice: text })}
              >
                {text}
              </button>
            );
          })}
        </div>
      </div>
      <button
        type="button"
        className="sfx-btn sfx-self-start"
        disabled={props.disabled || !props.data.notice}
        onClick={() => void props.onCommit({ notice: null })}
      >
        <Trash2 size={16} aria-hidden="true" />
        {t("storefrontV5.ops.aviso.clear")}
      </button>
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.aviso.note")}</span>
      </p>
    </div>
  );
}

/** DESTAQUES › CATEGORIA (V3): cartoes com a foto real de um produto da categoria. */
function FeaturedPart(props: VitrineProps) {
  const { t } = useTranslation();
  const { categories, products } = useCatalog(props);
  const options = useMemo(() => {
    const list: Array<{
      value: string | null;
      title: string;
      hint?: string;
      picture: ReactNode;
    }> = (categories.data ?? []).map((category: Category) => {
      const photo = firstPhoto(products.data, category.id);
      const count = category._count?.products;
      return {
        value: category.id,
        title: category.name,
        hint:
          count === undefined
            ? undefined
            : t("storefrontV5.ops.destaques.products", { count }),
        picture: (
          <span
            className={`sfx-catpic${photo ? "" : " sfx-catpic--none"}`}
            style={photo ? { backgroundImage: `url("${photo}")` } : undefined}
          >
            {photo ? null : <Star size={18} />}
          </span>
        ),
      };
    });
    list.push({
      value: null,
      title: t("storefrontV5.none"),
      picture: (
        <span className="sfx-catpic sfx-catpic--none">
          <X size={18} />
        </span>
      ),
    });
    return list;
  }, [categories.data, products.data, t]);
  return (
    <div className="sfx-part">
      <CatalogNotice
        props={props}
        failed={categories.isError || products.isError}
        onRetry={() => {
          void categories.refetch();
          void products.refetch();
        }}
      />
      {props.canViewCatalog && categories.data ? (
        <StorefrontChoiceField
          {...props}
          field="featuredCategoryId"
          label={t("storefrontV5.ops.destaques.categoryLabel")}
          options={options}
          columns={3}
          compact
          disabled={props.disabled || categories.isPending}
        />
      ) : null}
      {props.canViewCatalog && categories.isPending ? (
        <p className="sfx-phint" role="status">
          {t("storefrontV5.admin.loading")}
        </p>
      ) : null}
      <p className="sfx-field__hint">
        {t("storefrontV5.ops.destaques.fromMenu")}
      </p>
    </div>
  );
}

/** DESTAQUES › PECA TAMBEM (V4): ate 6 escolhidos, a loja mostra ate 4 por vez. */
function UpsellPart(props: VitrineProps) {
  const { t } = useTranslation();
  const { products } = useCatalog(props);
  const [search, setSearch] = useState("");
  const ids = props.data.upsellProductIds ?? [];
  const byId = new Map((products.data ?? []).map((item) => [item.id, item]));
  const chosen = ids.map((id) => ({ id, product: byId.get(id) }));
  const query = search.trim().toLocaleLowerCase();
  const candidates = (products.data ?? [])
    .filter((item) => !ids.includes(item.id))
    .filter((item) => !query || item.name.toLocaleLowerCase().includes(query))
    .slice(0, 8);
  const locked =
    props.disabled ||
    !props.canViewCatalog ||
    products.isPending ||
    products.isError;
  const write = (next: string[]) =>
    void props.onCommit({ upsellProductIds: next });
  return (
    <div className="sfx-part">
      <CatalogNotice
        props={props}
        failed={products.isError}
        onRetry={() => void products.refetch()}
      />
      <div className="sfx-field__top">
        <span className="sfx-field__label">
          {t("storefrontV5.ops.destaques.upsellCount", {
            used: ids.length,
            max: UPSELL_MAX,
          })}
        </span>
        <StorefrontFieldStatus
          states={props.states}
          field="upsellProductIds"
          detail
        />
      </div>
      <ul className="sfx-upgrid">
        {chosen.map(({ id, product }, index) => (
          <li key={id} className="sfx-upcard">
            <span
              className="sfx-upcard__img"
              style={
                product?.imageUrl
                  ? { backgroundImage: `url("${product.imageUrl}")` }
                  : undefined
              }
            >
              <em className={index < UPSELL_SHOWN ? "is-on" : ""}>
                {t(
                  index < UPSELL_SHOWN
                    ? "storefrontV5.ops.destaques.shown"
                    : "storefrontV5.ops.destaques.reserve",
                )}
              </em>
            </span>
            <span className="sfx-upcard__t">
              <b>{product?.name ?? t("storefrontV5.admin.savedProduct")}</b>
              {product ? (
                <small>{formatCurrency(product.priceCents)}</small>
              ) : null}
            </span>
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost sfx-btn--icon"
              disabled={props.disabled}
              aria-label={t("storefrontV5.ops.destaques.remove", {
                name: product?.name ?? id,
              })}
              onClick={() => write(ids.filter((item) => item !== id))}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
        {ids.length < UPSELL_MAX ? (
          <li className="sfx-upcard sfx-upcard--add">
            <Plus size={16} aria-hidden="true" />
            {t("storefrontV5.ops.destaques.pickBelow")}
          </li>
        ) : null}
      </ul>
      {props.canViewCatalog ? (
        <div className="sfx-field">
          <label className="sfx-field__label" htmlFor="sfx-upsell-search">
            {t("storefrontV5.ops.destaques.addLabel")}
          </label>
          <div className="sfx-inp sfx-inp--pre">
            <Search size={16} className="sfx-inp__pre" aria-hidden="true" />
            <input
              id="sfx-upsell-search"
              type="search"
              value={search}
              placeholder={t("storefrontV5.productSearch")}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="sfx-fpills">
            {candidates.map((item) => (
              <button
                key={item.id}
                type="button"
                className="sfx-fpill"
                disabled={locked || ids.length >= UPSELL_MAX}
                onClick={() => write([...ids, item.id])}
              >
                <span
                  className="sfx-fpill__img"
                  style={
                    item.imageUrl
                      ? { backgroundImage: `url("${item.imageUrl}")` }
                      : undefined
                  }
                  aria-hidden="true"
                />
                {item.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <p className="sfx-field__hint">
        <Info size={14} aria-hidden="true" />{" "}
        {t("storefrontV5.ops.destaques.upsellHint", { shown: UPSELL_SHOWN })}
      </p>
    </div>
  );
}

/** DESTAQUES › SELO NOVO (V5): 0 a 90 dias; 0 desliga. */
function NewBadgePart(props: VitrineProps) {
  const { t } = useTranslation();
  const days = props.data.newBadgeDays;
  return (
    <div className="sfx-part">
      <StorefrontStepperField
        {...props}
        field="newBadgeDays"
        label={t("storefrontV5.ops.destaques.newLabel")}
        min={0}
        max={90}
        step={7}
        hint={t("storefrontV5.ops.destaques.newHint")}
      />
      <div className="sfx-newprev">
        <span className="sfx-newprev__card">
          <span className="sfx-newprev__img">
            {days > 0 ? (
              <em>
                <Sparkles size={12} aria-hidden="true" />
                {t("storefrontV5.ops.destaques.newBadge")}
              </em>
            ) : null}
          </span>
        </span>
        <span className="sfx-field__hint">
          {days >= 3
            ? t("storefrontV5.ops.destaques.newExampleOn")
            : t("storefrontV5.ops.destaques.newExampleOff")}
        </span>
      </div>
    </div>
  );
}

/** JEITO DE MOSTRAR › PRODUTO (V6): pagina inteira ou painel por cima. */
function ProductPart(props: VitrineProps) {
  const { t } = useTranslation();
  const { products } = useCatalog(props);
  const photo = firstPhoto(products.data);
  const options = (["PAGE", "SHEET"] as const).map((value) => ({
    value,
    title: t(`storefrontV5.ops.jeito.${value}`),
    hint: t(`storefrontV5.ops.jeito.${value}Hint`),
    picture: (
      <MiniPhone
        kind={value}
        size="lg"
        cover={props.data.coverUrl}
        accent={props.accentColor}
        product={photo}
      />
    ),
  }));
  return (
    <div className="sfx-part">
      <StorefrontChoiceField
        {...props}
        field="productVariant"
        label={t("storefrontV5.ops.jeito.productLabel")}
        options={options}
        columns={2}
      />
    </div>
  );
}

/**
 * JEITO DE MOSTRAR › FINALIZACAO (V7). Com "Exigir conta" VALENDO, a loja usa
 * as etapas mesmo com "uma pagina" escolhida — e o painel diz isso aqui, no
 * cartao da escolha (achado 12.10). Quando a exigencia esta gravada mas NAO
 * vale (contrato c6: login desligado na filial ou indisponivel na
 * plataforma), a loja aceita o pedido como visitante e a frase diz o porque.
 */
function CheckoutPart(props: VitrineProps) {
  const { t } = useTranslation();
  const required = props.data.requireCustomerAccountBeforePayment === true;
  const blocked = props.data.requireAccountBlockedReason ?? null;
  const options = (["SINGLE", "STEPS"] as const).map((value) => ({
    value,
    title: t(`storefrontV5.ops.jeito.${value}`),
    hint: t(`storefrontV5.ops.jeito.${value}Hint`),
    picture: <MiniPhone kind={value} size="lg" accent={props.accentColor} />,
  }));
  return (
    <div className="sfx-part">
      <StorefrontChoiceField
        {...props}
        field="checkoutVariant"
        label={t("storefrontV5.ops.jeito.checkoutLabel")}
        options={options}
        columns={2}
      />
      {required && !blocked ? (
        <div className="sfx-note sfx-note--warn" role="note">
          <TriangleAlert size={16} aria-hidden="true" />
          <span className="sfx-note__text">
            <span>{t("storefrontV5.ops.jeito.stepsForced")}</span>
            {props.onOpenPanel ? (
              <button
                type="button"
                className="sfx-linkbtn"
                onClick={() => props.onOpenPanel?.("contacliente")}
              >
                {t("storefrontV5.ops.jeito.openAccount")}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
      {required && blocked ? (
        <div className="sfx-note sfx-note--bad" role="note">
          <TriangleAlert size={16} aria-hidden="true" />
          <span className="sfx-note__text">
            <span>{t(`storefrontV5.ops.account.blocked.${blocked}`)}</span>
            {props.onOpenPanel ? (
              <button
                type="button"
                className="sfx-linkbtn"
                onClick={() => props.onOpenPanel?.("contacliente")}
              >
                {t("storefrontV5.ops.jeito.openAccount")}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** JEITO DE MOSTRAR › NA CAPA (V8-V10). O minimo de avaliacoes mora em Avaliacoes. */
function CoverPart(props: VitrineProps) {
  const { t } = useTranslation();
  const average = props.rating?.average;
  return (
    <div className="sfx-part">
      <StorefrontSwitchField
        {...props}
        field="showRating"
        icon={<Star size={19} />}
        on={
          average != null
            ? t("storefrontV5.ops.jeito.ratingOn", {
                rating: average.toFixed(1).replace(".", ","),
                min: props.data.ratingMinReviews,
              })
            : t("storefrontV5.ops.jeito.ratingOnNone", {
                min: props.data.ratingMinReviews,
              })
        }
        off={t("storefrontV5.ops.jeito.ratingOff")}
      />
      <StorefrontSwitchField
        {...props}
        field="showDistance"
        icon={<MapPinned size={19} />}
        on={t("storefrontV5.ops.jeito.distanceOn")}
        off={t("storefrontV5.ops.jeito.distanceOff")}
      />
      <StorefrontSwitchField
        {...props}
        field="showBranchSwitcher"
        icon={<Store size={19} />}
        on={t("storefrontV5.ops.jeito.switcherOn")}
        off={t("storefrontV5.ops.jeito.switcherOff")}
      />
      {props.onOpenPanel ? (
        <button
          type="button"
          className="sfx-linkbtn sfx-self-start"
          onClick={() => props.onOpenPanel?.("avaliacoes")}
        >
          {t("storefrontV5.ops.jeito.ratingMin")}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/** MEIO A MEIO (V11): um guia e o atalho — o que se monta mora no Cardapio. */
function BuilderPart(props: VitrineProps) {
  const { t } = useTranslation();
  const { products } = useCatalog(props);
  const halves = (products.data ?? []).filter(
    (product) => product.builderKind === "HALF_AND_HALF",
  );
  const photos = (halves.length ? halves : (products.data ?? []))
    .filter((product) => product.imageUrl)
    .slice(0, 2)
    .map((product) => product.imageUrl as string);
  return (
    <div className="sfx-part">
      <div className="sfx-meiohead">
        <span className="sfx-meio" aria-hidden="true">
          <span
            style={
              photos[0] ? { backgroundImage: `url("${photos[0]}")` } : undefined
            }
          />
          <span
            style={
              photos[1] ? { backgroundImage: `url("${photos[1]}")` } : undefined
            }
          />
        </span>
        <div>
          <h4 className="sfx-meiohead__title">
            {t("storefrontV5.builderGuideTitle")}
          </h4>
          <p className="sfx-field__hint">
            {props.canViewCatalog && products.data
              ? t("storefrontV5.ops.meio.count", { count: halves.length })
              : t("storefrontV5.ops.meio.fromMenu")}
          </p>
        </div>
      </div>
      <ol className="sfx-howto">
        {(["step1", "step2", "step3"] as const).map((key, index) => (
          <li key={key}>
            <b aria-hidden="true">{index + 1}</b>
            <span>{t(`storefrontV5.ops.meio.${key}`)}</span>
          </li>
        ))}
      </ol>
      {props.canViewCatalog ? (
        <a
          className="sfx-btn sfx-btn--primary sfx-self-start"
          href={enderecoDoCardapio("sabores")}
        >
          <ExternalLink size={16} aria-hidden="true" />
          {t("storefrontV5.builderGuideLink")}
        </a>
      ) : (
        <p className="sfx-note">
          <Info size={16} aria-hidden="true" />
          <span>{t("storefrontV5.catalogPermission")}</span>
        </p>
      )}
    </div>
  );
}
