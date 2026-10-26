import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { marketingPng, type MarketingArtwork, type MarketingFormat, type MarketingStyle } from "./marketing-export";
import type { MarketingArtOptions } from "./marketing-art-catalog";
import { Modal } from "../../ui/components/Modal";
import { classifyMarketingArtError, type MarketingArtErrorCode } from "../../lib/marketing-art-error";

/** The preview and download use the same raster renderer, including line wrapping. */
export function MarketingArtworkPreview({ artwork, format, textOnly, style, options = {}, onUseTextOnly, expanded = false, onCloseExpanded }: {
  artwork: MarketingArtwork; format: MarketingFormat; textOnly: boolean; style: MarketingStyle; options?: MarketingArtOptions;
  onUseTextOnly?: () => void;
  expanded?: boolean; onCloseExpanded?: () => void;
}) {
  const { t } = useTranslation();
  const request = JSON.stringify({ artwork, format, textOnly, style, options });
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ request: string; signal: AbortSignal; url: string | null; failure: MarketingArtErrorCode | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    const input = JSON.parse(request) as { artwork: MarketingArtwork; format: MarketingFormat; textOnly: boolean; style: MarketingStyle; options: MarketingArtOptions };
    const timer = setTimeout(() => { void marketingPng(input.artwork, input.format, controller.signal, input.textOnly, input.style, input.options).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setResult({ request, signal: controller.signal, url, failure: null });
    }).catch((error: unknown) => { if (!controller.signal.aborted) setResult({ request, signal: controller.signal, url: null, failure: classifyMarketingArtError(error) }); }); }, 120);
    return () => { clearTimeout(timer); controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [request, retry]);
  // A repeated request must not reuse a URL revoked by an earlier effect lifetime.
  const current = result?.request === request && !result.signal.aborted ? result : null;
  const visual = current?.url ? <img key={current.url} src={current.url} alt={`${artwork.storeName}. ${artwork.headline}. ${artwork.price}. ${artwork.conditions}`} /> :
      <div className="mkt-raster-pending"><strong>{artwork.headline}</strong><span>{artwork.price}</span><p role="status">{t(current?.failure ? current.failure === "fonts" ? "marketing.fontsError" : current.failure === "overflow" ? "marketing.exportOverflow" : "marketing.previewFailed" : "marketing.previewLoading")}</p>{current?.failure && <div className="mkt-actions"><button type="button" className="mkt-text-link" onClick={() => { setResult(null); setRetry(value => value + 1); }}>{t("marketing.retry")}</button>{current.failure === "image" && !textOnly && artwork.imageUrl && onUseTextOnly && <button type="button" className="mkt-text-link" onClick={onUseTextOnly}>{t("marketing.art.tryTextOnly")}</button>}</div>}</div>;
  return <><figure className={`mkt-raster mkt-raster--${format}`} aria-busy={!current}>
    {visual}
    <figcaption>{t("marketing.preview")}</figcaption>
  </figure>
    {expanded && onCloseExpanded && <Modal title={t("marketing.art.expand")} subtitle={artwork.storeName} size="lg"
      onClose={onCloseExpanded} className="mkt-preview-dialog" bodyClassName="mkt-preview-dialog-body">
      <figure className={`mkt-raster mkt-raster--${format}`} aria-busy={!current}>{visual}<figcaption>{t("marketing.preview")}</figcaption></figure>
    </Modal>}
  </>;
}
