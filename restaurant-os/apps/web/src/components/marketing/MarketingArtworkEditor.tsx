import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronLeft, ChevronRight, Copy, Download, Maximize2, Redo2, Search, Star, Undo2 } from "lucide-react";
import { Button } from "../../ui/components/Button";
import type { MarketingObjective } from "./marketing-api";
import { MARKETING_ART_FAMILIES, MARKETING_ART_PALETTES, MARKETING_ART_STYLES } from "./marketing-art-catalog";
import { MARKETING_SIZES, marketingThumbnail, type MarketingArtwork, type MarketingFormat, type MarketingPalette, type MarketingStyle } from "./marketing-export";
import { MarketingArtworkPreview } from "./MarketingArtworkPreview";
import { marketingArtAdvice } from "./marketing-art-advisor";
import { readMarketingArtFavorites, saveMarketingArtFavorites } from "./marketing-art-favorites";

export type MarketingPhotoFocus = { x: number; y: number };
const searchKey = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
type Props = {
  artwork: MarketingArtwork; objective: MarketingObjective; format: MarketingFormat;
  style: MarketingStyle; palette: MarketingPalette; photoFocus: MarketingPhotoFocus;
  textOnly: boolean; showQr: boolean; disabled: boolean; canExport: boolean; exporting: boolean;
  onFormat: (value: MarketingFormat) => void; onStyle: (value: MarketingStyle) => void;
  onPalette: (value: MarketingPalette) => void; onPhotoFocus: (value: MarketingPhotoFocus, group?: string) => void;
  onTextOnly: (value: boolean) => void; onShowQr: (value: boolean) => void; onDownload: () => void; onCopy: () => void;
  textPanel?: ReactNode; canUndo?: boolean; canRedo?: boolean;
  channelLabel?: string;
  onUndo?: () => void; onRedo?: () => void; onRecommend?: (style: MarketingStyle) => void;
};

// Only visible thumbnails enter this two-job queue. Aborted queued work is
// removed immediately, so another identity cannot retain an old campaign job.
type ThumbnailJob = { run: () => Promise<Blob>; signal: AbortSignal; resolve: (blob: Blob) => void; reject: (error: unknown) => void; abort: () => void };
const jobs: ThumbnailJob[] = [];
let activeJobs = 0;
function drainThumbnails() {
  while (activeJobs < 2 && jobs.length) {
    const job = jobs.shift()!;
    if (job.signal.aborted) { job.abort(); continue; }
    activeJobs++;
    void Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => {
      job.signal.removeEventListener("abort", job.abort);
      activeJobs--; drainThumbnails();
    });
  }
}
function scheduleThumbnail(run: () => Promise<Blob>, signal: AbortSignal) {
  return new Promise<Blob>((resolve, reject) => {
    const job: ThumbnailJob = { run, signal, resolve, reject, abort() {
      const index = jobs.indexOf(job);
      if (index >= 0) jobs.splice(index, 1);
      signal.removeEventListener("abort", job.abort);
      reject(new Error("aborted"));
    } };
    if (signal.aborted) { job.abort(); return; }
    signal.addEventListener("abort", job.abort, { once: true });
    jobs.push(job); drainThumbnails();
  });
}

function ArtworkThumbnail({ artwork, format, style, palette, photoFocus, textOnly, showQr }: Pick<Props, "artwork" | "format" | "style" | "palette" | "photoFocus" | "textOnly" | "showQr">) {
  const { t } = useTranslation();
  const element = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<{ request: string; signal: AbortSignal; url: string | null; failed: boolean } | null>(null);
  const request = JSON.stringify({ artwork, format, style, palette, photoFocus, textOnly, showQr });
  useEffect(() => {
    if (!element.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "80px" });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let url: string | null = null;
    const input = JSON.parse(request) as Pick<Props, "artwork" | "format" | "style" | "palette" | "photoFocus" | "textOnly" | "showQr">;
    const timer = setTimeout(() => {
      void scheduleThumbnail(() => marketingThumbnail(input.artwork, input.format, controller.signal,
        input.textOnly, input.style, { palette: input.palette, photoFocus: input.photoFocus, showQr: input.showQr }, 240), controller.signal)
        .then(blob => {
          if (controller.signal.aborted) return;
          url = URL.createObjectURL(blob); setResult({ request, signal: controller.signal, url, failed: false });
        }).catch(() => { if (!controller.signal.aborted) setResult({ request, signal: controller.signal, url: null, failed: true }); });
    }, 120);
    return () => { clearTimeout(timer); controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [visible, request]);
  // A matching request can belong to an earlier, already-revoked execution.
  const current = result?.request === request && !result.signal.aborted ? result : null;
  return <span ref={element} className={`mkt-template-image mkt-template-image--${format}`} aria-hidden="true">
    {current?.url ? <img src={current.url} alt="" /> : <span className="mkt-template-placeholder">{t(current?.failed ? "marketing.art.thumbnailFailed" : "marketing.art.thumbnailLoading")}</span>}
  </span>;
}

/** Visual-only controls: product, price and conditions cannot be edited here. */
export function MarketingArtworkEditor(props: Props) {
  const { t } = useTranslation();
  const copy = (key: string, values?: Record<string, unknown>) => t(`marketing.${key}`, values);
  const id = useId();
  const editorElement = useRef<HTMLElement>(null);
  const panelElement = useRef<HTMLDivElement>(null);
  const tabListElement = useRef<HTMLDivElement>(null);
  const previewElement = useRef<HTMLDivElement>(null);
  const previewHeading = useRef<HTMLElement>(null);
  const revealFrame = useRef<number | null>(null);
  const focusGesture = useRef<string | undefined>(undefined);
  const focusSequence = useRef(0);
  const [panel, setPanel] = useState<"models" | "adjustments" | "text">("models");
  const [library, setLibrary] = useState<"recommended" | "all" | "favorites">("recommended");
  const [favorites, setFavorites] = useState(readMarketingArtFavorites);
  const [favoritesSaved, setFavoritesSaved] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const [family, setFamily] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const pageSize = 6;
  const advice = marketingArtAdvice({ objective: props.objective, hasPhoto: Boolean(props.artwork.imageUrl) && !props.textOnly,
    headline: props.artwork.headline, conditions: props.artwork.conditions, format: props.format });
  const recommended = advice.suggestions.map(suggestion => MARKETING_ART_STYLES.find(item => item.id === suggestion.style)!);
  const candidates = (library === "recommended" && recommended.length ? recommended : MARKETING_ART_STYLES)
    .filter(item => (library !== "favorites" || favorites.includes(item.id)) && (family === "all" || item.family === family) &&
      searchKey(`${copy(`artStyles.${item.id}`)} ${copy(`art.families.${item.family}`)}`).includes(searchKey(search.trim())));
  const pageCount = Math.max(1, Math.ceil(candidates.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = candidates.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const options = { palette: props.palette, photoFocus: props.photoFocus, showQr: props.showQr };
  const selected = MARKETING_ART_STYLES.find(item => item.id === props.style)!;
  const panels = ["models", "adjustments", "text"] as const;
  useEffect(() => () => { if (revealFrame.current !== null) cancelAnimationFrame(revealFrame.current); }, []);
  function revealMobile(target: "panel" | "art", focus = false) {
    if (!window.matchMedia?.("(max-width: 800px)").matches) return;
    if (revealFrame.current !== null) cancelAnimationFrame(revealFrame.current);
    revealFrame.current = requestAnimationFrame(() => {
      revealFrame.current = null;
      if (!window.matchMedia?.("(max-width: 800px)").matches) return;
      const scroller = editorElement.current?.closest<HTMLElement>(".mkt-studio");
      const destination = target === "panel" ? panelElement.current : previewElement.current;
      if (!scroller || !destination) return;
      const top = Math.max(0, scroller.scrollTop + destination.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (tabListElement.current?.getBoundingClientRect().height ?? 0) - 8);
      if (focus) previewHeading.current?.focus({ preventScroll: true });
      const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      scroller.scrollTo({ top, behavior });
    });
  }
  function toggleFavorite(style: MarketingStyle) {
    const next = favorites.includes(style) ? favorites.filter(item => item !== style) : [...favorites, style];
    setFavorites(next); setFavoritesSaved(saveMarketingArtFavorites(next));
  }
  function chooseLibrary(next: typeof library) { setLibrary(next); setPage(0); setSearch(""); setFamily("all"); }
  function beginFocusGesture() { focusGesture.current = `${id}-photo-focus-${++focusSequence.current}`; }
  function endFocusGesture() { focusGesture.current = undefined; }
  return <section ref={editorElement} className="mkt-artwork-editor" aria-label={copy("art.editor")}>
    <div ref={tabListElement} className="mkt-inspector-tabs" role="tablist" aria-label={copy("art.workspace")}
      style={{ "--mkt-active-tab": panels.indexOf(panel) } as CSSProperties}>
      {panels.map((value, index) => <button type="button" role="tab" id={`${id}-tab-${value}`} key={value}
        ref={node => { tabButtons.current[index] = node; }} aria-selected={panel === value} aria-controls={`${id}-panel-${value}`}
        tabIndex={panel === value ? 0 : -1} disabled={props.disabled} onClick={() => { setPanel(value); revealMobile("panel"); }}
        onKeyDown={event => {
          const next = event.key === "ArrowRight" ? (index + 1) % panels.length : event.key === "ArrowLeft" ? (index + panels.length - 1) % panels.length : event.key === "Home" ? 0 : event.key === "End" ? panels.length - 1 : null;
          if (next === null) return;
          event.preventDefault(); setPanel(panels[next]); tabButtons.current[next]?.focus({ preventScroll: true }); revealMobile("panel");
        }}>{copy(`art.panels.${value}`)}</button>)}
    </div>
    <div className="mkt-artwork-workbench">
      <aside className="mkt-inspector">
        <div ref={panelElement} className="mkt-inspector-panel" role="tabpanel" id={`${id}-panel-${panel}`} aria-labelledby={`${id}-tab-${panel}`} key={panel}>
        <div className="mkt-panel-mobile-tools"><Button size="sm" variant="ghost" onClick={() => revealMobile("art", true)} icon={<ChevronLeft size={15} />}>{copy("art.viewArtwork")}</Button></div>
        {panel === "models" && <section className="mkt-template-library" aria-label={copy("art.library")}>
          <div className="mkt-library-modes" role="group" aria-label={copy("art.browseMode")}>{(["recommended", "all", "favorites"] as const).map(value => <button type="button" key={value} aria-pressed={library === value} disabled={props.disabled} onClick={() => chooseLibrary(value)}>{copy(`art.libraryModes.${value}`, { count: value === "all" ? MARKETING_ART_STYLES.length : favorites.length })}</button>)}</div>
          {library === "recommended" && <div className="mkt-advice"><p>{copy("art.applyAdviceHint")}</p>
            {advice.notes.length > 0 && <details><summary>{copy("art.adviceNotesTitle")}</summary>{advice.notes.map(note => <p className="mkt-advice-note" key={note}>{copy(`art.advice.notes.${note}`)}</p>)}
              {advice.recommendedFormat && advice.recommendedFormat !== props.format && <button className="mkt-text-link" type="button" disabled={props.disabled} onClick={() => props.onFormat(advice.recommendedFormat!)}>{copy("art.advice.tryFormat", { format: copy(`art.formatNames.${advice.recommendedFormat}`) })}</button>}
            </details>}
          </div>}
          {library === "all" && <div className="mkt-library-filters">
            <label className="mkt-search"><Search size={16} aria-hidden="true" /><input aria-label={copy("art.search")} placeholder={copy("art.search")} value={search} disabled={props.disabled} onChange={event => { setSearch(event.target.value); setPage(0); }} /></label>
            <select aria-label={copy("art.family")} value={family} disabled={props.disabled} onChange={event => { setFamily(event.target.value); setPage(0); }}><option value="all">{copy("art.allFamilies")}</option>{MARKETING_ART_FAMILIES.map(value => <option key={value} value={value}>{copy(`art.families.${value}`)}</option>)}</select>
          </div>}
          {visible.length ? <div className={`mkt-template-grid${library === "recommended" ? " is-recommended" : ""}`}>{visible.map(item => <div className="mkt-template-item" key={item.id}>
            <button type="button" className="mkt-template-card" aria-pressed={props.style === item.id && (library !== "recommended" || props.palette === item.defaultPalette)} disabled={props.disabled}
              onClick={() => { if (library !== "recommended") props.onStyle(item.id); else if (props.onRecommend) props.onRecommend(item.id); else { props.onStyle(item.id); props.onPalette(item.defaultPalette); } }}>
              <ArtworkThumbnail artwork={props.artwork} format={props.format} style={item.id} palette={library === "recommended" ? item.defaultPalette : props.palette} photoFocus={props.photoFocus} textOnly={props.textOnly} showQr={props.showQr} />
              <span className="mkt-template-name"><strong>{copy(`artStyles.${item.id}`)}</strong>{props.style === item.id && (library !== "recommended" || props.palette === item.defaultPalette) && <Check size={15} aria-label={copy("selected")} />}</span>
              <small>{library === "recommended" ? copy(`art.advice.reasons.${advice.suggestions.find(suggestion => suggestion.style === item.id)?.reason ?? "flexible"}`) : copy(`art.families.${item.family}`)}</small>
            </button>
            <button type="button" className="mkt-template-favorite" aria-pressed={favorites.includes(item.id)} disabled={props.disabled}
              aria-label={copy(favorites.includes(item.id) ? "art.removeFavorite" : "art.addFavorite", { model: copy(`artStyles.${item.id}`) })}
              onClick={() => toggleFavorite(item.id)}><Star size={15} fill={favorites.includes(item.id) ? "currentColor" : "none"} /></button>
          </div>)}</div> : <div className="mkt-library-empty"><p>{copy(library === "favorites" && !favorites.length ? "art.noFavorites" : "art.noMatches")}</p><Button size="sm" disabled={props.disabled} onClick={() => chooseLibrary("all")}>{copy("art.clearFilters")}</Button></div>}
          {pageCount > 1 && <nav className="mkt-library-pagination" aria-label={copy("art.libraryPages")}>
            <Button size="sm" aria-label={copy("art.previous")} icon={<ChevronLeft size={16} />} disabled={props.disabled || currentPage === 0} onClick={() => setPage(currentPage - 1)}>{copy("art.previous")}</Button>
            <span>{copy("art.page", { current: currentPage + 1, total: pageCount })}</span>
            <Button size="sm" aria-label={copy("art.next")} icon={<ChevronRight size={16} />} disabled={props.disabled || currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}>{copy("art.next")}</Button>
          </nav>}
          <p className="mkt-favorites-hint" role={favoritesSaved ? undefined : "status"}>{copy(favoritesSaved ? "art.favoritesHint" : "art.favoritesVisitOnly")}</p>
        </section>}
        {panel === "adjustments" && <div className="mkt-art-controls">
        <div><span className="mkt-eyebrow">{copy("art.identity")}</span><h3>{copy("art.makeItYours")}</h3><p className="mkt-hint">{copy("art.safeChanges")}</p></div>
        <fieldset className="mkt-palette-options" disabled={props.disabled}><legend>{copy("art.palette")}</legend>
          <div>{MARKETING_ART_PALETTES.map(({ id }) => <button key={id} type="button" aria-pressed={props.palette === id}
            onClick={() => props.onPalette(id)} aria-label={copy(`art.palettes.${id}`)}>
            <span className="mkt-palette-chip" style={{ background: `var(--ros-marketing-art-${id}-background)`, color: `var(--ros-marketing-art-${id}-ink)` }} aria-hidden="true">
              <i style={{ background: `var(--ros-marketing-art-${id}-accent)` }} />{props.palette === id && <Check size={17} />}</span>
            <span>{copy(`art.palettes.${id}`)}</span></button>)}</div>
          <button type="button" className="mkt-text-link" onClick={() => props.onPalette(selected.defaultPalette)}>{copy("art.modelColors")}</button>
        </fieldset>
        <fieldset className="mkt-qr-option" disabled={props.disabled}>
          <label className="mkt-check"><input type="checkbox" checked={props.showQr} onChange={event => props.onShowQr(event.target.checked)} />{copy("art.showQr")}</label>
          <p className="mkt-hint">{copy(props.artwork.shareUrl ? "art.qrHint" : "art.qrPending")}</p>
        </fieldset>
        <details className="mkt-photo-controls"><summary>{copy("art.photo")}</summary>
          <fieldset disabled={props.disabled}>
            <label className="mkt-check"><input type="checkbox" checked={props.textOnly} onChange={event => props.onTextOnly(event.target.checked)} />{copy("textOnly")}</label>
            {!props.textOnly && props.artwork.imageUrl ? <>
              <p className="mkt-hint">{copy("art.focusHint")}</p>
              {(["x", "y"] as const).map(axis => <label className="mkt-focus-control" key={axis}>
                <span>{copy(`art.focus${axis.toUpperCase()}`)} <output>{props.photoFocus[axis]}%</output></span>
                <input type="range" aria-label={copy(`art.focus${axis.toUpperCase()}`)} min={0} max={100} step={1} value={props.photoFocus[axis]}
                  onPointerDown={beginFocusGesture} onPointerUp={endFocusGesture} onPointerCancel={endFocusGesture} onBlur={endFocusGesture}
                  onKeyDown={event => { if (!event.repeat && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) beginFocusGesture(); }}
                  onKeyUp={endFocusGesture}
                  onChange={event => props.onPhotoFocus({ ...props.photoFocus, [axis]: Number(event.target.value) }, focusGesture.current)} />
              </label>)}
              <button type="button" className="mkt-text-link" onClick={() => props.onPhotoFocus({ x: 50, y: 50 })}>{copy("art.centerPhoto")}</button>
            </> : <p className="mkt-hint">{copy(props.textOnly ? "art.textComposition" : "noPhoto")}</p>}
            <p className="mkt-hint">{copy("photoHint")} {copy("noFakePhoto")}</p>
          </fieldset>
        </details>
        {props.artwork.logoUrl && <p className="mkt-hint">{copy("logoFallback")}</p>}
        </div>}
        {panel === "text" && (props.textPanel ?? <p className="mkt-hint">{copy("art.textHint")}</p>)}
        </div>
      </aside>
      <div ref={previewElement} className="mkt-preview-workspace">
        <div className="mkt-canvas-toolbar"><div><span className="mkt-eyebrow">{copy("art.livePreview")}</span><strong ref={previewHeading} role="heading" aria-level={3} tabIndex={-1}>{copy(`artStyles.${props.style}`)}</strong></div>
          <div className="mkt-canvas-tools"><Button size="sm" variant="ghost" aria-label={copy("art.undo")} icon={<Undo2 size={17} />} disabled={props.disabled || !props.canUndo} onClick={props.onUndo} />
            <Button size="sm" variant="ghost" aria-label={copy("art.redo")} icon={<Redo2 size={17} />} disabled={props.disabled || !props.canRedo} onClick={props.onRedo} />
            <Button size="sm" variant="ghost" aria-label={copy("art.expand")} icon={<Maximize2 size={17} />} disabled={props.disabled} onClick={() => setExpanded(true)}>{copy("art.expandShort")}</Button></div>
        </div>
        <div className="mkt-preview-stage"><MarketingArtworkPreview artwork={props.artwork} format={props.format}
          textOnly={props.textOnly} style={props.style} options={options} expanded={expanded} onCloseExpanded={() => setExpanded(false)}
          onUseTextOnly={props.disabled ? undefined : () => props.onTextOnly(true)} /></div>
        <fieldset className="mkt-format-options mkt-format-desktop" disabled={props.disabled}>
          <legend>{copy("art.format")}{props.channelLabel && <span> · {props.channelLabel}</span>}</legend>
          {(Object.keys(MARKETING_SIZES) as MarketingFormat[]).map(format => <button type="button" key={format}
            aria-pressed={props.format === format} onClick={() => props.onFormat(format)}>
            <span className={`mkt-format-symbol mkt-format-symbol--${format}`} aria-hidden="true" />
            <span><strong>{copy(`art.formatNames.${format}`)}</strong><small>{MARKETING_SIZES[format].join(" × ")} px</small></span>
          </button>)}
        </fieldset>
        <label className="mkt-format-mobile"><span>{copy("art.format")}{props.channelLabel && <small>{props.channelLabel}</small>}</span>
          <select aria-label={copy("art.format")} value={props.format} disabled={props.disabled} onChange={event => props.onFormat(event.target.value as MarketingFormat)}>
            {(Object.keys(MARKETING_SIZES) as MarketingFormat[]).map(format => <option key={format} value={format}>{copy(`art.formatNames.${format}`)} · {MARKETING_SIZES[format].join(" × ")}</option>)}
          </select>
        </label>
        <div className="mkt-export-bar">
          <div><strong>{copy("art.yourArtwork")}</strong>{props.exporting ? <span role="status">{copy("downloading")}</span> : <span>{copy(`art.palettes.${props.palette}`)} · PNG</span>}</div>
          <div className="mkt-actions"><Button variant="primary" icon={<Download size={17} />} onClick={props.onDownload}
            loading={props.exporting} disabled={props.disabled || !props.canExport}>{copy("download")}</Button>
            <Button icon={<Copy size={16} />} onClick={props.onCopy} disabled={props.disabled || !props.canExport}>{copy("art.copyCaption")}</Button></div>
        </div>
        {!props.canExport && <p className="mkt-export-pending">{copy("art.draftPreview")}</p>}
      </div>
    </div>
  </section>;
}
