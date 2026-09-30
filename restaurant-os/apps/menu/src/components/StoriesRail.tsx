import { useShopShell } from "../state/shop-shell";
import { resolveHomeTarget } from "../state/home-target";
import { initialsOf } from "../state/menu-view";
import { useState } from "react";
import { CampaignArt } from "./CampaignArt";
export function StoriesRail() {
  const shell = useShopShell();
  const [seen, setSeen] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(`shop:stories-seen:v1:${shell.store?.slug}`) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((id: unknown): id is string => typeof id === "string" && id.length <= 128).slice(-100) : []);
    } catch { return new Set(); }
  });
  if (!shell.store?.stories?.length) return null;
  return <div className="shop-stories" role="list">{shell.store.stories.map((story) => {
    const action = resolveHomeTarget(shell, story.targetKind, story.targetRef);
    const visual = <><span className="shop-story__ring"><CampaignArt className="shop-story__art" imageUrl={story.imageUrl} gradientKey={story.gradientKey} glyph={story.emoji ?? initialsOf(story.label)} width={70} height={70} /></span><span className="shop-story__label">{story.label}</span></>;
    return <div className={`shop-stories__item${seen.has(story.id) ? " is-seen" : ""}`} role="listitem" key={story.id}>{action ? <button className="shop-story" type="button" onClick={() => {
      const next = new Set([...seen, story.id].slice(-100)); setSeen(next);
      try { sessionStorage.setItem(`shop:stories-seen:v1:${shell.store!.slug}`, JSON.stringify([...next])); } catch { /* private mode */ }
      action();
    }}>{visual}</button> : <div className="shop-story">{visual}</div>}</div>;
  })}</div>;
}
