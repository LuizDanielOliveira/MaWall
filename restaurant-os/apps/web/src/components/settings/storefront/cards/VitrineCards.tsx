import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Images, Pizza, Sparkles, Star } from "lucide-react";
import {
  api,
  type StorefrontBanner,
  type StorefrontStory,
} from "../../../../lib/api";
import { campaignArt, campaignStatus } from "./campaign-art";
import { firstCatalogPhoto } from "./card-signals";
import { useStorefrontEngine } from "../engine-context";
import { useCampaignList } from "./board-data";
import { MiniPhone } from "./MiniPhone";
import { SummaryCard } from "./SummaryCard";

/*
 * O QUADRO DO CARDAPIO NA LOJA (SPEC §3; captura 13): as miniaturas REAIS dos
 * banners (2,5:1, com o ponto focal e o ponto de estado), os circulos dos
 * stories, a categoria em destaque com a foto de um produto dela, as fotos do
 * "Peca tambem", as duas escolhas de jeito em miniatura e o meio a meio.
 * Sem permissao de cardapio, os cartoes dizem isso em vez de inventar foto.
 */
export function VitrineCards() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { view } = engine;
  const banners = useCampaignList(false);
  const stories = useCampaignList(true);
  const products = engine.catalog.data;
  // A MESMA consulta do painel Destaques (mesma chave): o nome da categoria.
  const categories = useQuery({
    queryKey: ["storefront-v5-categories", engine.branchId],
    queryFn: () => api.categories(engine.token as string, { isActive: true }),
    enabled: Boolean(engine.token && engine.canViewCatalog),
    staleTime: 60_000,
  });
  const bannerList = (banners.data ?? []) as StorefrontBanner[];
  const storyList = (stories.data ?? []) as StorefrontStory[];
  const live = bannerList.filter(
    (item) => campaignStatus(item) === "live",
  ).length;
  const scheduled = bannerList.filter(
    (item) => campaignStatus(item) === "scheduled",
  ).length;
  const paused = bannerList.filter(
    (item) => campaignStatus(item) === "paused",
  ).length;
  const featuredPhoto = view.featuredCategoryId
    ? firstCatalogPhoto(products, view.featuredCategoryId)
    : null;
  const featuredName = view.featuredCategoryId
    ? (categories.data?.find((item) => item.id === view.featuredCategoryId)
        ?.name ?? t("storefrontV5.cards.destaques.featured"))
    : t("storefrontV5.cards.destaques.noCategory");
  const upsell = (view.upsellProductIds ?? [])
    .map((id) => products?.find((product) => product.id === id))
    .filter((product) => product !== undefined);
  const steps =
    view.checkoutVariant === "STEPS" ||
    (view.requireCustomerAccountBeforePayment &&
      !view.requireAccountBlockedReason);
  const halves = (products ?? []).filter(
    (product) => product.builderKind === "HALF_AND_HALF",
  );
  const halfPhotos = (halves.length ? halves : (products ?? []))
    .filter((product) => product.imageUrl)
    .slice(0, 2)
    .map((product) => product.imageUrl as string);
  return (
    <div className="sfx-board sfx-board--vitrine">
      <SummaryCard
        panel="banners"
        span={2}
        statusInHead
        status={
          <span className="sfx-pill">
            {t("storefrontV5.cards.banners.count", {
              used: bannerList.length,
              max: 6,
            })}
          </span>
        }
        value={
          bannerList.length
            ? [
                t("storefrontV5.cards.banners.live", { count: live }),
                scheduled
                  ? t("storefrontV5.cards.banners.scheduled", {
                      count: scheduled,
                    })
                  : null,
                paused
                  ? t("storefrontV5.cards.banners.paused", { count: paused })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : undefined
        }
        sub={false}
        go={
          bannerList.length ? undefined : t("storefrontV5.cards.banners.create")
        }
        brief={t("storefrontV5.cards.banners.live", { count: live })}
      >
        {bannerList.length ? (
          <div className="sfx-bgrid">
            {bannerList.slice(0, 4).map((item) => {
              const status = campaignStatus(item);
              return (
                <span
                  key={item.id}
                  className="sfx-bthumb"
                  style={campaignArt(item)}
                >
                  <b>{item.title}</b>
                  <span
                    className={`sfx-dot sfx-dot--${status === "live" ? "ok" : status === "scheduled" ? "info" : "warn"}`}
                    aria-hidden="true"
                  />
                  <span className="sfx-sr">
                    {t(`storefrontV5.ops.campanhas.status.${status}`, {
                      date: "",
                    })}
                  </span>
                  {item.imageUrl ? null : (
                    <i aria-hidden="true">{item.emoji}</i>
                  )}
                </span>
              );
            })}
            {bannerList.length > 4 ? (
              <span className="sfx-bgrid__more">
                {t("storefrontV5.ops.board.more", {
                  count: bannerList.length - 4,
                })}
              </span>
            ) : null}
          </div>
        ) : (
          <div className="sfx-empty sfx-empty--card">
            <span className="sfx-empty__art" aria-hidden="true">
              <Images size={22} />
            </span>
            <b>{t("storefrontV5.ops.campanhas.empty.banner")}</b>
            <span>{t("storefrontV5.cards.banners.emptyHint")}</span>
          </div>
        )}
      </SummaryCard>

      <SummaryCard
        panel="stories"
        sub={false}
        status={
          <span className="sfx-pill">
            {t("storefrontV5.cards.banners.count", {
              used: storyList.length,
              max: 8,
            })}
          </span>
        }
        brief={t("storefrontV5.cards.banners.count", {
          used: storyList.length,
          max: 8,
        })}
      >
        {storyList.length ? (
          <div className="sfx-sgrid">
            {storyList.slice(0, 6).map((item) => (
              <span key={item.id}>
                <span className="sfx-sdot" aria-hidden="true">
                  <span style={campaignArt(item)}>
                    {item.imageUrl ? null : item.emoji}
                  </span>
                </span>
                <small>{item.label}</small>
              </span>
            ))}
          </div>
        ) : (
          <div className="sfx-empty sfx-empty--card">
            <span className="sfx-empty__art" aria-hidden="true">
              <Sparkles size={22} />
            </span>
            <b>{t("storefrontV5.ops.campanhas.empty.story")}</b>
          </div>
        )}
      </SummaryCard>

      <SummaryCard
        panel="destaques"
        value={t("storefrontV5.cards.destaques.upsell", {
          count: upsell.length,
        })}
        sub={t("storefrontV5.cards.destaques.newBadge", {
          count: view.newBadgeDays,
        })}
        brief={t("storefrontV5.cards.destaques.upsell", {
          count: upsell.length,
        })}
      >
        <div
          className={`sfx-featvis${featuredPhoto ? "" : " sfx-featvis--none"}`}
          style={
            featuredPhoto
              ? { backgroundImage: `url("${featuredPhoto}")` }
              : undefined
          }
        >
          <span>
            <Star size={14} aria-hidden="true" />
            {featuredName}
          </span>
        </div>
        {upsell.length ? (
          <div className="sfx-avatars" aria-hidden="true">
            {upsell.slice(0, 4).map((product) => (
              <span
                key={product.id}
                style={
                  product.imageUrl
                    ? { backgroundImage: `url("${product.imageUrl}")` }
                    : undefined
                }
              />
            ))}
            {upsell.length > 4 ? (
              <em>
                {t("storefrontV5.ops.board.more", { count: upsell.length - 4 })}
              </em>
            ) : null}
          </div>
        ) : null}
      </SummaryCard>

      <SummaryCard
        panel="jeito"
        sub={false}
        brief={t(`storefrontV5.ops.jeito.${view.productVariant}`)}
      >
        <div className="sfx-jeitovis">
          <span>
            <MiniPhone
              kind={view.productVariant}
              size="md"
              cover={view.coverUrl}
              accent={engine.accentColor}
              product={firstCatalogPhoto(products)}
            />
            <small>
              {t(`storefrontV5.cards.jeito.product.${view.productVariant}`)}
            </small>
          </span>
          <span>
            <MiniPhone
              kind={steps ? "STEPS" : "SINGLE"}
              size="md"
              accent={engine.accentColor}
            />
            <small>
              {t(
                `storefrontV5.cards.jeito.checkout.${steps ? "STEPS" : "SINGLE"}`,
              )}
            </small>
          </span>
        </div>
        <div className="sfx-chips sfx-jeitovis__chips">
          <span
            className={`sfx-pill sfx-pill--${view.showRating ? "ok" : "off"}`}
          >
            {view.showRating ? <Star size={13} aria-hidden="true" /> : null}
            {t(
              view.showRating
                ? "storefrontV5.cards.jeito.rating"
                : "storefrontV5.cards.jeito.noRating",
            )}
          </span>
          <span
            className={`sfx-pill sfx-pill--${view.showBranchSwitcher ? "ok" : "off"}`}
          >
            {t(
              view.showBranchSwitcher
                ? "storefrontV5.cards.jeito.switcher"
                : "storefrontV5.cards.jeito.noSwitcher",
            )}
          </span>
        </div>
      </SummaryCard>

      <SummaryCard
        panel="meio"
        value={
          products
            ? t("storefrontV5.ops.meio.count", { count: halves.length })
            : undefined
        }
        sub={t("storefrontV5.cards.meio.sub")}
        go={t("storefrontV5.cards.meio.go")}
        brief={
          products
            ? t("storefrontV5.ops.meio.count", { count: halves.length })
            : undefined
        }
      >
        <div className="sfx-meiovis">
          <span className="sfx-meio" aria-hidden="true">
            <span
              style={
                halfPhotos[0]
                  ? { backgroundImage: `url("${halfPhotos[0]}")` }
                  : undefined
              }
            >
              {halfPhotos[0] ? null : <Pizza size={20} />}
            </span>
            <span
              style={
                halfPhotos[1]
                  ? { backgroundImage: `url("${halfPhotos[1]}")` }
                  : undefined
              }
            />
          </span>
          {!engine.canViewCatalog ? (
            <small>{t("storefrontV5.catalogPermission")}</small>
          ) : null}
        </div>
      </SummaryCard>
    </div>
  );
}
