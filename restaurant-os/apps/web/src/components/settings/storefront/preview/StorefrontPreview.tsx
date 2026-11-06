import { realBrandId, useBrandLens } from "../../../../lib/brand-lens";
import {
  productInBrand,
  storeOfSaved,
} from "../../../../lib/brand-lens-scope";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, SwatchBook } from "lucide-react";
import {
  STOREFRONT_CLUB_TEASER_COLORS,
  storefrontReadableInk,
} from "../../../../lib/storefront-gradient-presets";
import { usePreviewCampaigns } from "../../storefront-clients-data";
import { isStorefrontPanelId, type StorefrontPreviewScreen } from "../areas";
import { useStorefrontEngine } from "../engine-context";
import { setPreviewAccent, usePreviewAccent } from "../panels/preview-accent";
import { usePreviewBus } from "../preview-bus";
import { useStorefrontShell } from "../shell-context";
import { useNow } from "../status-text";
import {
  PREVIEW_SCREENS,
  coverPosition,
  followScreen,
  previewBag,
  previewPickupAddress,
  previewCampaigns,
  previewCategories,
  previewCouponList,
  previewLoyalty,
  previewOpenState,
  previewPayments,
  previewProducts,
  previewTeaser,
  previewWelcome,
  profileFor,
  type PreviewItem,
  type PreviewProfile,
  type PreviewSim,
} from "./model";
import { DraftPill } from "./parts";
import { PhoneFrame } from "./PhoneFrame";
import { PreviewContext, type PreviewData } from "./preview-context";
import { PreviewControls } from "./PreviewControls";
import {
  AccountScreen,
  CouponsScreen,
  NotFoundScreen,
  RateScreen,
  TrackScreen,
} from "./screens/AccountScreens";
import {
  HomeScreen,
  InfoScreen,
  TableScreen,
  WelcomeScreen,
} from "./screens/HomeScreens";
import {
  CartScreen,
  CheckoutScreen,
  PaymentScreen,
  ProductScreen,
  RegisterScreen,
  SentScreen,
} from "./screens/OrderScreens";
import "../../storefront-store.css";
import { hasStoreAddress } from "../signals";

/*
 * A PREVIA DA COLUNA DIREITA (SPEC §7) — "Como o cliente ve".
 *
 * Um renderizador FIEL da loja dentro do painel (a CSP dos dois apps proibe
 * iframe): os tokens da loja (`storefront-store.css`, presos a
 * `apps/menu/src/shop-tokens.css` por teste), o payload publico quando a loja
 * esta no ar, e o rascunho por cima — campos, fotos, campanhas e os objetos
 * compostos abertos nos paineis (cupom, programa do Clube, recompensa).
 *
 * 15 telas com setas ‹ ›; por padrao a previa SEGUE o painel aberto (tela e
 * trecho realcado), e "voltar a seguir o painel" desfaz a escolha manual.
 * Perfis (visitante novo / cliente com conta) e "Simular: Agora · Fechada ·
 * Pausada" mudam so a previa. Clicar num trecho do celular abre o painel e a
 * aba certos.
 *
 * Este arquivo e a fronteira do chunk preguicoso `StorefrontPreview-*`
 * (`check-web-bundle-budget`). A raiz leva o apelido `sfv-preview` so para o
 * teste de comportamento do Agente A, que ainda le a classe da previa antiga
 * (sai na Onda 2).
 */

const SCREENS: Record<StorefrontPreviewScreen, () => ReactElement> = {
  home: () => <HomeScreen />,
  welcome: () => <WelcomeScreen />,
  info: () => <InfoScreen />,
  product: () => <ProductScreen />,
  cart: () => <CartScreen />,
  checkout: () => <CheckoutScreen />,
  register: () => <RegisterScreen />,
  payment: () => <PaymentScreen />,
  sent: () => <SentScreen />,
  coupons: () => <CouponsScreen />,
  account: () => <AccountScreen />,
  track: () => <TrackScreen />,
  rate: () => <RateScreen />,
  table: () => <TableScreen />,
  notfound: () => <NotFoundScreen />,
};

const HEX = /^#[0-9a-f]{6}$/i;

function prefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export default function StorefrontPreview() {
  const { t, i18n } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const now = useNow();
  const welcomeStep = usePreviewBus((state) => state.welcomeStep);
  const couponDraft = usePreviewBus((state) => state.couponDraft);
  const loyaltyDraft = usePreviewBus((state) => state.loyaltyDraft);
  const rewardDraft = usePreviewBus((state) => state.rewardDraft);
  // A cor de teste do painel Cor e tema (Agente B, `panels/preview-accent`):
  // presa a identidade da filial, nunca grava nada.
  const testAccentRaw = usePreviewAccent(engine.saveIdentity);
  const testAccent =
    testAccentRaw && HEX.test(testAccentRaw) ? testAccentRaw : null;
  const [override, setOverride] = useState<StorefrontPreviewScreen | null>(null);
  const [sim, setSim] = useState<PreviewSim>(null);
  const [theme, setTheme] = useState<"light" | "dark" | null>(null);
  const [profile, setProfile] = useState<PreviewProfile>("guest");
  const screenRef = useRef<HTMLDivElement>(null);
  const route = shell.route;

  // Abrir outro painel (ou outra aba) volta a seguir o painel, e o perfil que
  // o painel pede vale: o teste do presente e de visitante; o Clube, de
  // cliente com conta.
  useEffect(() => {
    setOverride(null);
    const forced = profileFor(route.panel, route.tab);
    if (forced) setProfile(forced);
  }, [route.panel, route.tab]);

  const data = engine.data;
  const live = data.enabled && Boolean(data.slug);
  // A loja mostrada: a marca aberta no editor, a escolhida aqui, ou a filial.
  const brandDraft = usePreviewBus((current) => current.brandDraft);
  const { activeBrandId } = useBrandLens();
  const lensBrandId = realBrandId(activeBrandId);
  const [chosenBrand, setChosenBrand] = useState<string | null>(lensBrandId);
  useEffect(() => setChosenBrand(lensBrandId), [lensBrandId]);
  const brands = engine.brands ?? [];
  const brand =
    brandDraft ?? brands.find((item) => item.id === chosenBrand) ?? null;
  const brandId = brand?.id ?? null;
  // A leitura publica do motor e a da loja da lente: outra loja le o que esta salvo.
  const published =
    live && brandId === lensBrandId ? engine.publishedState : undefined;
  const campaigns = usePreviewCampaigns(
    engine.token,
    engine.saveIdentity,
    !published && engine.canManage,
  );
  const view = useMemo(
    () => ({
      ...engine.view,
      ...engine.mediaPreview,
      ...(brand
        ? {
            logoUrl: brand.logoUrl,
            coverUrl: brand.coverUrl,
            description: brand.description,
            tagline: null,
            networkName: null,
          }
        : {}),
    }),
    [engine.view, engine.mediaPreview, brand],
  );
  const locale = i18n?.language ?? "pt-BR";

  const fullCatalog = (engine.fullCatalog ?? engine.catalog).data;
  const fullCoupons = (engine.fullCoupons ?? engine.coupons).data;
  const model: PreviewData = useMemo(() => {
    // A loja mostrada, nunca "todas": sem marca e a principal, que nao vende
    // a categoria escondida dela nem as copias da marca separada.
    const catalog = fullCatalog?.filter(
      (product) => productInBrand(product, storeOfSaved(brandId)),
    );
    const items = previewProducts(catalog, view.newBadgeDays, now);
    const featured = view.featuredCategoryId;
    const sorted = featured
      ? [
          ...items.filter(
            (item) =>
              catalog?.find((product) => product.id === item.id)?.categoryId ===
              featured,
          ),
          ...items.filter(
            (item) =>
              catalog?.find((product) => product.id === item.id)?.categoryId !==
              featured,
          ),
        ]
      : items;
    const caps = published
      ? {
          coupon: published.capabilities.coupon,
          customerLogin: published.capabilities.customerLogin,
          reviews: published.capabilities.reviews,
          loyalty: published.capabilities.loyalty,
          table: published.capabilities.table,
        }
      : {
          coupon: engine.coupons.data?.capabilities?.coupon ?? true,
          customerLogin: view.customerLoginEnabled,
          reviews: view.reviewsEnabled,
          loyalty: engine.loyalty.data?.enabled ?? false,
          table: view.acceptsTable,
        };
    const couponPage =
      brand && fullCoupons
        ? {
            ...fullCoupons,
            data: fullCoupons.data.filter(
              (coupon) => !coupon.brandId || coupon.brandId === brandId,
            ),
          }
        : engine.coupons.data;
    const welcome = previewWelcome(couponPage, couponDraft, now);
    const cartCoupon =
      route.panel === "cupons" && couponDraft ? couponDraft : welcome;
    const sample: [PreviewItem, PreviewItem] = [
      {
        id: "sample-1",
        name: t("storefrontV5.preview.sample.dish"),
        priceCents: 4200,
        imageUrl: null,
        minutes: 25,
        isNew: false,
      },
      {
        id: "sample-2",
        name: t("storefrontV5.preview.sample.drink"),
        priceCents: 800,
        imageUrl: null,
        minutes: null,
        isNew: false,
      },
    ];
    const hours = engine.hours.data;
    const timezone =
      hours?.timezone ?? engine.branch.data?.timezone ?? "America/Sao_Paulo";
    const weekdays = [1, 2, 3, 4, 5, 6, 0]
      .map((weekday) => {
        const windows = (hours?.windows ?? []).filter(
          (window) => window.weekday === weekday,
        );
        if (!windows.length) return null;
        const day = new Intl.DateTimeFormat(locale, {
          weekday: "short",
          timeZone: "UTC",
        }).format(new Date(Date.UTC(2024, 0, 7 + weekday)));
        return `${day} ${windows
          .map((window) => `${window.opensAt}–${window.closesAt}`)
          .join(", ")}`;
      })
      .filter(Boolean)
      .slice(0, 3);
    const products = new Map(
      (catalog ?? []).map((product) => [product.id, product.imageUrl]),
    );
    return {
      view,
      name: brand?.name ?? engine.storeName,
      network: brand ? null : view.networkName,
      label: brand?.name ?? (view.branchLabel || engine.storeName),
      logoUrl: brand ? brand.logoUrl : view.logoUrl,
      coverUrl: brand ? brand.coverUrl : view.coverUrl,
      coverPosition: coverPosition(view, published),
      open: previewOpenState(hours, now, sim),
      timezone,
      now,
      locale,
      live,
      ribbon: !hasStoreAddress(data)
        ? "noslug"
        : !data.enabled
          ? "offline"
          : null,
      caps,
      modes: [
        ...(view.acceptsPickup ? (["pickup"] as const) : []),
        ...(view.acceptsDelivery ? (["delivery"] as const) : []),
        ...(view.acceptsTable && caps.table ? (["table"] as const) : []),
      ],
      pickupAddress: previewPickupAddress(
        engine.publishedState?.addressLabel,
      ),
      banners: previewCampaigns({
        published: published?.banners,
        admin: campaigns.banners?.filter(
          (item) => (item.brandId ?? null) === brandId,
        ),
        draft: engine.campaignPreview.banner,
        now,
      }),
      stories: previewCampaigns({
        published: published?.stories,
        admin: campaigns.stories?.filter(
          (item) => (item.brandId ?? null) === brandId,
        ),
        draft: engine.campaignPreview.story,
        now,
      }),
      items: sorted,
      categories: previewCategories(catalog, featured),
      canViewCatalog: engine.canViewCatalog,
      coupons: previewCouponList(couponPage, couponDraft, now),
      welcome,
      cartCoupon,
      loyalty: previewLoyalty(engine.loyalty.data, loyaltyDraft, rewardDraft),
      productImage: (id) => products.get(id) ?? null,
      teaser: previewTeaser(view, {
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
      }),
      rating:
        published?.rating ??
        (data.rating.average !== null
          ? { average: data.rating.average, count: data.rating.count }
          : null),
      payments: previewPayments(engine.paymentStates, live),
      bag: previewBag(sorted, cartCoupon?.minSubtotalCents ?? 0, sample),
      profile,
      welcomeStep,
      hoursSummary: weekdays.length ? weekdays.join(" · ") : null,
      panel: route.panel,
    };
  }, [
    fullCatalog,
    fullCoupons,
    brand,
    brandId,
    engine.coupons.data,
    engine.loyalty.data,
    engine.hours.data,
    engine.branch.data,
    engine.storeName,
    engine.canViewCatalog,
    engine.campaignPreview,
    engine.paymentStates,
    view,
    data,
    published,
    campaigns.banners,
    campaigns.stories,
    couponDraft,
    loyaltyDraft,
    rewardDraft,
    route.panel,
    profile,
    welcomeStep,
    sim,
    now,
    live,
    locale,
    t,
  ]);

  const followed = followScreen({
    panel: route.panel,
    tab: route.tab,
    registry: shell.previewScreen,
    welcomeStep,
    couponEditing: route.panel === "cupons" && Boolean(couponDraft),
  });
  const screen = override ?? followed;
  const anchor = override
    ? null
    : route.panel === "boasvindas" &&
        route.tab === "testar" &&
        welcomeStep === "sacola"
      ? "coupon"
      : shell.previewAnchor;
  const dark = theme
    ? theme === "dark"
    : view.theme === "dark" || (view.theme === "auto" && prefersDark());
  const accent =
    testAccent ??
    (brand?.accentColor && HEX.test(brand.accentColor) ? brand.accentColor : null) ??
    (engine.accentColor && HEX.test(engine.accentColor)
      ? engine.accentColor
      : null);
  const teaser = model.teaser;
  const style = {
    ...(accent
      ? {
          "--sfs-acc": accent,
          "--sfs-acc-ink": storefrontReadableInk(accent),
        }
      : {}),
    "--sfs-club-from": teaser.backgroundFrom,
    "--sfs-club-to": teaser.backgroundTo,
    "--sfs-club-text": teaser.textColor,
    "--sfs-club-accent": teaser.accentColor,
    "--sfs-club-btn": storefrontReadableInk(teaser.accentColor),
  } as CSSProperties;
  const screenLabel = t(`storefrontV5.preview.screens.${screen}`);

  // Ao abrir um painel (ou trocar de aba ou de tela), o celular rola ate o
  // trecho afetado e o realca por 1,6 s; com movimento reduzido, o contorno
  // fica fixo pelo mesmo tempo (a folha decide).
  const follow = `${route.panel ?? ""}:${route.tab ?? ""}:${screen}:${anchor ?? ""}`;
  useLayoutEffect(() => {
    const root = screenRef.current;
    if (!root) return;
    const scroller = root.querySelector<HTMLElement>("[data-sfscroll], .sfs__scroll");
    const [panel] = follow.split(":");
    const target =
      (anchor && root.querySelector<HTMLElement>(`[data-anchor="${anchor}"]`)) ||
      (panel && !override
        ? root.querySelector<HTMLElement>(`[data-hot="${panel}"]`)
        : null);
    if (scroller) {
      let top = 0;
      if (target && scroller.contains(target)) {
        let node: HTMLElement | null = target;
        while (node && node !== scroller) {
          top += node.offsetTop;
          node = node.offsetParent as HTMLElement | null;
        }
      }
      scroller.scrollTop = top > 300 ? top - 140 : 0;
    }
    if (!target || !panel) return;
    target.classList.add("sfs-hl");
    const timer = window.setTimeout(
      () => target.classList.remove("sfs-hl"),
      1600,
    );
    return () => {
      window.clearTimeout(timer);
      target.classList.remove("sfs-hl");
    };
  }, [follow, anchor, override]);

  // A capa sai de cena ao rolar e entra o cabecalho compacto da loja; a barra
  // de status ganha fundo opaco assim que o conteudo passa por baixo dela.
  useEffect(() => {
    const root = screenRef.current;
    const scroller = root?.querySelector<HTMLElement>("[data-sfscroll]");
    if (!root || !scroller) {
      root?.classList.remove("is-scrolled");
      return;
    }
    const hero = Number(scroller.dataset.hero ?? 0);
    const sync = () =>
      root.classList.toggle(
        "is-scrolled",
        scroller.scrollTop > Math.max(40, hero - 40),
      );
    sync();
    scroller.addEventListener("scroll", sync, { passive: true });
    return () => scroller.removeEventListener("scroll", sync);
  }, [screen, follow]);

  function step(delta: 1 | -1) {
    const at = PREVIEW_SCREENS.indexOf(screen);
    setOverride(
      PREVIEW_SCREENS[(at + delta + PREVIEW_SCREENS.length) % PREVIEW_SCREENS.length],
    );
  }

  return (
    <PreviewContext.Provider value={model}>
      <div className="sfx-pv sfv-preview" data-pv-screen={screen}>
        <PreviewControls
          stores={activeBrandId ? [] : brands}
          store={brandDraft?.id ?? chosenBrand}
          mainName={engine.branch.data?.name}
          onStore={setChosenBrand}
          profile={profile}
          onProfile={setProfile}
          sim={sim}
          onSim={setSim}
          dark={dark}
          onTheme={() => setTheme(dark ? "light" : "dark")}
        />
        {testAccent ? (
          <div className="sfx-pvnote" role="status">
            <span className="sfx-pill sfx-pill--info">
              <SwatchBook size={13} aria-hidden="true" />
              {t("storefrontV5.preview.ctl.testAccent")}
            </span>
            <button
              type="button"
              className="sfx-linkbtn"
              onClick={() => setPreviewAccent(engine.saveIdentity, null)}
            >
              {t("storefrontV5.preview.ctl.testAccentReset")}
            </button>
          </div>
        ) : null}
        <PhoneFrame
          dark={dark}
          style={style}
          screenRef={screenRef}
          label={t("storefrontV5.preview.ctl.phoneLabel", { screen: screenLabel })}
          onHot={(panel, tab) => {
            if (isStorefrontPanelId(panel)) shell.openPanel(panel, tab);
          }}
        >
          {SCREENS[screen]()}
          <DraftPill show={engine.previewDraft} />
        </PhoneFrame>
        <div className="sfx-pvnav">
          <button
            type="button"
            className="sfx-btn sfx-btn--icon sfx-btn--ghost"
            aria-label={t("storefrontV5.preview.ctl.prev")}
            onClick={() => step(-1)}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <span className="sfx-pvnav__scr" role="status">
            <b>{screenLabel}</b>
            {override ? (
              <button
                type="button"
                className="sfx-linkbtn"
                onClick={() => setOverride(null)}
              >
                {t("storefrontV5.preview.ctl.follow")}
              </button>
            ) : (
              <small>
                {t(
                  route.panel
                    ? "storefrontV5.preview.ctl.following"
                    : "storefrontV5.preview.ctl.tapHint",
                )}
              </small>
            )}
          </span>
          <button
            type="button"
            className="sfx-btn sfx-btn--icon sfx-btn--ghost"
            aria-label={t("storefrontV5.preview.ctl.next")}
            onClick={() => step(1)}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </PreviewContext.Provider>
  );
}
