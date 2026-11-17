import { useEffect, useId, useRef, useState } from "react";
import { useShopShell } from "../state/shop-shell";
import { liveHomeTargets } from "../state/home-target";
import { ta } from "../strings-app";
import { CampaignArt } from "./CampaignArt";
export function BannerCarousel({ large = false }: { large?: boolean }) {
  const shell = useShopShell();
  /*
   * SO BANNER COM DESTINO (Loja publica 2.0, 17/11/2026): o que apontava para
   * um produto ou categoria que nao existe virava um cartao morto (`<div>`
   * bonito que nao respondia). Agora some; cada um sai com a acao resolvida.
   */
  const live = liveHomeTargets(shell, shell.store?.banners ?? []);
  const banners = live.map(({ entry }) => entry);
  const rail = useRef<HTMLDivElement>(null);
  const pausedUntil = useRef(0);
  const hovered = useRef(false);
  const focused = useRef(false);
  const pressing = useRef(false);
  const direction = useRef(1);
  const instructions = useId();
  const [paused, setPaused] = useState(false);
  const [active, setActive] = useState(0);
  useEffect(() => {
    // Sem interruptor de gate (onda R3, m22): o produto nao sabe que esta sendo
    // medido. O gate pausa como uma pessoa pausa — o ponteiro sobre o trilho
    // (`hovered`), antes das capturas da home.
    if (paused || banners.length < 2 || shell.reducedMotion || shell.wideViewport || shell.paymentOpen || shell.modal) return;
    let frame = 0; let last = performance.now();
    const advance = (now: number) => {
      if (document.hidden || hovered.current || focused.current || pressing.current || shell.paymentOpen || shell.modal || now < pausedUntil.current) last = now;
      if (now - last >= 4200 && rail.current) {
        const node = rail.current;
        const positions = [...node.children].map(child => (child as HTMLElement).offsetLeft - (node.children[0] as HTMLElement).offsetLeft);
        const current = positions.reduce((closest, offset, index) => Math.abs(offset - node.scrollLeft) < Math.abs(positions[closest] - node.scrollLeft) ? index : closest, 0);
        // Reverse at each end, rather than crossing the whole rail to restart.
        if (current === banners.length - 1) direction.current = -1;
        else if (current === 0) direction.current = 1;
        const next = Math.max(0, Math.min(banners.length - 1, current + direction.current));
        node.scrollTo({ left: positions[next], behavior: "smooth" }); last = now;
      }
      frame = window.requestAnimationFrame(advance);
    };
    frame = window.requestAnimationFrame(advance);
    return () => window.cancelAnimationFrame(frame);
  }, [banners.length, shell.reducedMotion, shell.wideViewport, shell.paymentOpen, shell.modal, paused]);
  if (!banners.length) return null;
  return <section className={`shop-banners${large ? " shop-banners--large" : ""}`} aria-label={ta.banners.label} aria-roledescription="carrossel">
    <div className="shop-banners__rail" ref={rail} tabIndex={banners.length > 1 ? 0 : undefined} aria-describedby={banners.length > 1 ? instructions : undefined}
      onKeyDown={event => { if (event.key === ' ' && event.target === event.currentTarget) { event.preventDefault(); setPaused(value => !value); } }}
      onPointerDown={() => { pressing.current = true; pausedUntil.current = performance.now() + 9000; }}
      onPointerUp={() => { pressing.current = false; pausedUntil.current = performance.now() + 9000; }}
      onPointerCancel={() => { pressing.current = false; pausedUntil.current = performance.now() + 9000; }}
      onPointerLeave={() => { pressing.current = false; }}
      onMouseEnter={() => { hovered.current = true; }} onMouseLeave={() => { hovered.current = false; }}
      onFocusCapture={() => { focused.current = true; }} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focused.current = false; }}
      onScroll={() => { const node = rail.current; if (node) { const first = (node.children[0] as HTMLElement).offsetLeft; const children = [...node.children] as HTMLElement[]; const nearest = children.reduce((closest, child, index) => Math.abs(child.offsetLeft - first - node.scrollLeft) < Math.abs(children[closest].offsetLeft - first - node.scrollLeft) ? index : closest, 0); setActive(nearest); } }}>
      {banners.map((banner, index) => {
        const action = live[index].action;
        const content = <><CampaignArt className="shop-banner__art" imageUrl={banner.imageUrl} gradientKey={banner.gradientKey} glyph={banner.emoji} width={600} height={360} eager={index === 0 && large} focalX={banner.focalX} focalY={banner.focalY} />
          <span className="shop-banner__copy">{banner.eyebrow ? <span className="shop-banner__eyebrow">{banner.eyebrow}</span> : null}<strong>{banner.title}</strong>{banner.subtitle ? <span>{banner.subtitle}</span> : null}{large ? <span className="shop-banner__offer">{ta.banners.offer}</span> : null}</span><span className="shop-sr">{ta.home.banner(index + 1, banners.length)}</span></>;
        return <button type="button" className="shop-banner" key={banner.id} onClick={action}>{content}</button>;
      })}
    </div>
    {banners.length > 1 ? <div className="shop-banners__dots" aria-hidden="true">{banners.map((banner, i) => <span key={banner.id} className={i === active ? "is-active" : ""} />)}</div> : null}
    {banners.length > 1 ? <span id={instructions} className="shop-sr">{paused ? 'Banners pausados. Pressione espaço para retomar.' : 'Banners automáticos. Pressione espaço para pausar.'} O movimento pausa enquanto você toca, lê com o teclado ou passa o mouse.</span> : null}
  </section>;
}
