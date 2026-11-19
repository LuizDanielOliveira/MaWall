import { Fragment, lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useShopShell } from "../state/shop-shell";
import { liveHomeTargets } from "../state/home-target";
import { flavorGroupOf, initialsOf, pizzaRailsOf, shortCategoryName } from "../state/menu-view";
import { tv } from "../strings-home";
import type { MenuCategory } from "../api";
import { tsr } from "../strings-stories";
import { CampaignArt } from "./CampaignArt";

const StoryViewer = lazy(() =>
  import("./StoryViewer").then((module) => ({ default: module.StoryViewer })),
);
function readSeen(slug: string): string[] {
  try {
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(`shop:stories-seen:v1:${slug}`) ?? "[]",
    );
    return Array.isArray(saved)
      ? saved
          .filter(
            (id: unknown): id is string =>
              typeof id === "string" && id.length <= 128,
          )
          .slice(-100)
      : [];
  } catch {
    return [];
  }
}
export function StoriesRail() {
  const shell = useShopShell();
  const slug = shell.store?.slug ?? "";
  /*
   * SO BOLINHA COM DESTINO (Loja publica 2.0, 17/11/2026): historia cujo
   * produto ou categoria nao existe no cardapio carregado some, em vez de abrir
   * um story com "indisponivel" no fim. O visor recebe a MESMA lista filtrada,
   * para o indice tocado ser o indice aberto.
   */
  const stories = liveHomeTargets(shell, shell.store?.stories ?? []).map(({ entry }) => entry);
  const [seen, setSeen] = useState(() => ({ slug, ids: readSeen(slug) }));
  const [active, setActive] = useState<{ slug: string; index: number } | null>(
    null,
  );
  const close = useCallback(() => setActive(null), []);
  useEffect(() => {
    setActive(null);
  }, [slug, shell.paymentOpen, shell.modal]);
  const markSeen = useCallback(
    (id: string) => {
      const ids = [...new Set([...readSeen(slug), id])].slice(-100);
      setSeen({ slug, ids });
      try {
        sessionStorage.setItem(
          `shop:stories-seen:v1:${slug}`,
          JSON.stringify(ids),
        );
      } catch {
        /* private mode */
      }
    },
    [slug],
  );
  const step = useCallback(
    (delta: number) =>
      setActive((current) => {
        if (!current || current.slug !== slug) return null;
        const index = current.index + delta;
        return index >= stories.length
          ? null
          : { slug, index: Math.max(0, index) };
      }),
    [slug, stories.length],
  );
  if (!stories.length) return <CategoryCircles />;
  const visible = active?.slug === slug && !shell.paymentOpen && !shell.modal;
  return (
    <>
      <div className="shop-stories" role="list" aria-label={tsr.label}>
        {stories.map((story, index) => (
          <div
            className={`shop-stories__item${seen.slug === slug && seen.ids.includes(story.id) ? " is-seen" : ""}`}
            role="listitem"
            key={story.id}
          >
            <button
              className="shop-story"
              type="button"
              aria-label={tsr.open(story.label)}
              aria-haspopup="dialog"
              disabled={shell.paymentOpen || Boolean(shell.modal)}
              onClick={() => setActive({ slug, index })}
            >
              <span className="shop-story__ring">
                <CampaignArt
                  className="shop-story__art"
                  imageUrl={story.imageUrl}
                  gradientKey={story.gradientKey}
                  glyph={story.emoji ?? initialsOf(story.label)}
                  width={70}
                  height={70}
                />
              </span>
              <span className="shop-story__label">{story.label}</span>
            </button>
          </div>
        ))}
      </div>
      {visible && active && (
        <Suspense
          fallback={
            <span role="status" className="shop-sr">
              {tsr.loading}
            </span>
          }
        >
          <StoryViewer
            key={slug}
            stories={stories}
            index={active.index}
            onStep={step}
            onSeen={markSeen}
            onClose={close}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * AS BOLINHAS SEM HISTORIA (prototipo v6, 18/11/2026): loja sem story com destino
 * valido (a Dom tem 0 de 12) mostra as proprias categorias, com a foto do 1o
 * prato que tem foto. O toque leva a secao, como a aba da barra. Sem pelo menos
 * duas categorias com foto, nada — uma bolinha sozinha nao e atalho.
 */
function CategoryCircles() {
  const shell = useShopShell();
  const circles = (shell.categories ?? [])
    .map((category) => ({ category, photo: categoryPhoto(category) }))
    // Nome que nao cabe numa bolinha ("Meia Portuguesa meia Calabresa + Coca-Cola 2 L") fica so na barra.
    .filter((entry) => entry.photo && shortCategoryName(entry.category.name).length <= 14)
    .slice(0, 8);
  if (circles.length < 2) return null;
  // A bolinha "Meio a meio" (prototipo v7): abre o montador da pizza de duas metades, com a foto do 2o sabor.
  const rail = (shell.categories ?? []).flatMap((category) => pizzaRailsOf(category)).find((entry) => entry.halves && entry.builder.available);
  const halfPhoto = rail ? [...new Set(rail.flavors.filter((flavor) => flavor.available && flavor.imageUrl).map((flavor) => flavor.imageUrl!))][1] ?? null : null;
  return (
    <div className="shop-stories shop-stories--cats" role="list" aria-label={tsr.categories}>
      {circles.map(({ category, photo }, index) => (<Fragment key={category.id}>
        {index === 1 && rail && halfPhoto ? <div className="shop-stories__item" role="listitem">
          <button className="shop-story" type="button" disabled={shell.paymentOpen || Boolean(shell.modal)} onClick={() => shell.openProduct(rail.builder)}>
            <span className="shop-story__ring"><CampaignArt className="shop-story__art" imageUrl={halfPhoto} glyph="½" width={70} height={70} /></span>
            <span className="shop-story__label">{tv.halfCircle}</span>
          </button>
        </div> : null}
        <div className="shop-stories__item" role="listitem">
          <button className="shop-story" type="button" onClick={() => shell.openCategory(category.id)}>
            <span className="shop-story__ring">
              <CampaignArt className="shop-story__art" imageUrl={photo} glyph={initialsOf(category.name)} width={70} height={70} />
            </span>
            <span className="shop-story__label">{shortCategoryName(category.name)}</span>
          </button>
        </div>
      </Fragment>))}
    </div>
  );
}

/** A foto da bolinha: o 1o prato com foto; na pizza montavel, a foto do 1o sabor (a da pizza em si costuma ser a mesma nas salgadas e nas doces). */
function categoryPhoto(category: MenuCategory): string | null {
  for (const item of category.items) {
    const flavor = flavorGroupOf(item)?.options.find((option) => option.imageUrl)?.imageUrl;
    if (flavor) return flavor;
  }
  return category.items.find((item) => item.imageUrl)?.imageUrl ?? null;
}
