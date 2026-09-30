import { useEffect, useRef, useState } from "react";
import { useShopShell } from "../state/shop-shell";
import { resolveHomeTarget } from "../state/home-target";
import { ta } from "../strings-app";
import { CampaignArt } from "./CampaignArt";
export function BannerCarousel({ large = false }: { large?: boolean }) {
  const shell = useShopShell();
  const banners = shell.store?.banners ?? [];
  const rail = useRef<HTMLDivElement>(null);
  const pausedUntil = useRef(0);
  const hovered = useRef(false);
  const focused = useRef(false);
  const [paused, setPaused] = useState(false);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (paused || banners.length < 2 || shell.reducedMotion || shell.wideViewport || (window as Window & { __menuGate?: boolean }).__menuGate) return;
    let frame = 0; let last = performance.now();
    const advance = (now: number) => {
      if (document.hidden || hovered.current || focused.current || now < pausedUntil.current) last = now;
      if (now - last >= 4200 && rail.current) {
        const node = rail.current; const width = (node.children[0] as HTMLElement)?.offsetWidth ?? node.clientWidth;
        const next = Math.round(node.scrollLeft / (width + 10)) + 1;
        node.scrollTo({ left: next >= banners.length ? 0 : next * (width + 10), behavior: "smooth" }); last = now;
      }
      frame = window.requestAnimationFrame(advance);
    };
    frame = window.requestAnimationFrame(advance);
    return () => window.cancelAnimationFrame(frame);
  }, [banners.length, shell.reducedMotion, shell.wideViewport, paused]);
  if (!banners.length) return null;
  return <section className={`shop-banners${large ? " shop-banners--large" : ""}`} aria-label={ta.banners.label} aria-roledescription="carrossel">
    <div className="shop-banners__rail" ref={rail} onPointerDown={() => { pausedUntil.current = performance.now() + 9000; }}
      onMouseEnter={() => { hovered.current = true; }} onMouseLeave={() => { hovered.current = false; }}
      onFocusCapture={() => { focused.current = true; }} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focused.current = false; }}
      onScroll={() => { const node = rail.current; if (node) { const width = (node.children[0] as HTMLElement)?.offsetWidth ?? node.clientWidth; setActive(Math.max(0, Math.min(banners.length - 1, Math.round(node.scrollLeft / (width + 10))))); } }}>
      {banners.map((banner, index) => {
        const action = resolveHomeTarget(shell, banner.targetKind, banner.targetRef);
        const content = <><CampaignArt className="shop-banner__art" imageUrl={banner.imageUrl} gradientKey={banner.gradientKey} glyph={banner.emoji} width={600} height={360} eager={index === 0 && large} focalX={banner.focalX} focalY={banner.focalY} />
          <span className="shop-banner__copy">{banner.eyebrow ? <span className="shop-banner__eyebrow">{banner.eyebrow}</span> : null}<strong>{banner.title}</strong>{banner.subtitle ? <span>{banner.subtitle}</span> : null}{large && action ? <span className="shop-banner__offer">{ta.banners.offer}</span> : null}</span><span className="shop-sr">{ta.home.banner(index + 1, banners.length)}</span></>;
        return action ? <button type="button" className="shop-banner" key={banner.id} onClick={action}>{content}</button> : <div className="shop-banner" key={banner.id}>{content}</div>;
      })}
    </div>
    {banners.length > 1 ? <div className="shop-banners__dots" aria-hidden="true">{banners.map((banner, i) => <span key={banner.id} className={i === active ? "is-active" : ""} />)}</div> : null}
    {banners.length > 1 && !shell.reducedMotion && !shell.wideViewport && !(window as Window & { __menuGate?: boolean }).__menuGate ? <button type="button" className="shop-banners__pause" onClick={() => setPaused((value) => !value)}>{paused ? ta.banners.resume : ta.banners.pause}</button> : null}
  </section>;
}
