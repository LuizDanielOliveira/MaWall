import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useShopShell } from "../state/shop-shell";
import { initialsOf } from "../state/menu-view";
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
  const stories = shell.store?.stories ?? [];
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
  if (!stories.length) return null;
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
