import { marketingHttpsUrl, marketingPublicLink } from "./marketing-model";
import { marketingDevelopment } from "./marketing-runtime";
import { MARKETING_ART_PALETTES, MARKETING_ART_STYLES, type MarketingArtOptions, type MarketingStyle } from "./marketing-art-catalog";
import { drawMarketingLayout, type ArtRect, type PhotoShape } from "./marketing-art-layouts";
export type { MarketingArtOptions, MarketingPalette, MarketingStyle } from "./marketing-art-catalog";

export type MarketingFormat = "story" | "feed" | "portrait" | "banner";
export const MARKETING_SIZES = { story: [1080, 1920], feed: [1080, 1080], portrait: [1080, 1350], banner: [1200, 628] } as const;
export type MarketingArtwork = {
  storeName: string; headline: string; price: string; callToAction: string;
  conditions: string; imageUrl: string | null; shareUrl: string | null; logoUrl?: string | null;
};

export function marketingImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const safe = marketingHttpsUrl(url);
    if (!safe || signal.aborted) { reject(new Error("image")); return; }
    const image = new Image();
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      image.onload = null;
      image.onerror = null;
      if (error) { image.src = ""; reject(error); } else resolve(image);
    };
    const abort = () => finish(new Error("aborted"));
    const timer = setTimeout(() => finish(new Error("image")), 12_000);
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    image.onload = () => finish(image.naturalWidth && image.naturalHeight && image.naturalWidth * image.naturalHeight <= 50_000_000 ? undefined : new Error("image"));
    image.onerror = () => finish(new Error("image"));
    signal.addEventListener("abort", abort, { once: true });
    image.src = safe;
  });
}

/** Wrap text with measured widths, including an unusually long unbroken word. */
export function marketingLines(context: Pick<CanvasRenderingContext2D, "measureText">, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (context.measureText(candidate).width <= width) { line = candidate; continue; }
      if (line) lines.push(line);
      line = "";
      for (const character of word) {
        if (line && context.measureText(line + character).width > width) { lines.push(line); line = ""; }
        line += character;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function textLayout(context: CanvasRenderingContext2D, text: string,
  width: number, height: number, preferredSize: number, minSize: number, weight = 600, display = false, wholeWords = false) {
  let size = preferredSize;
  let lines: string[] = [];
  while (size >= minSize) {
    context.font = `${weight} ${size}px "${display ? "Space Grotesk Variable" : "Hanken Grotesk Variable"}", Arial, sans-serif`;
    // Fit ordinary words before considering character wrapping. Prices never split a monetary amount.
    const wordTooWide = text.split(/\s+/).some((word) => context.measureText(word).width > width);
    if (wordTooWide && (size > minSize || wholeWords)) { size -= 1; continue; }
    lines = marketingLines(context, text, width);
    if (lines.length * size * 1.18 <= height) break;
    size -= 1;
  }
  // Never omit commercial conditions just to make an artwork fit.
  if (size < minSize) throw new Error("text-overflow");
  return { font: context.font, size, lines, height: Math.ceil(lines.length * size * 1.18) };
}

function drawText(context: CanvasRenderingContext2D, text: ReturnType<typeof textLayout>, x: number, y: number, align: CanvasTextAlign = "left") {
  context.font = text.font; context.textBaseline = "top"; context.textAlign = align;
  text.lines.forEach((line, index) => context.fillText(line, x, y + index * text.size * 1.18));
}

/** Integer modules and four-module quiet zones survive raster scaling better than fractional cells. */
export function marketingQrLayout(count: number, format: MarketingFormat) {
  if (!Number.isInteger(count) || count < 21 || count > 177) throw new Error("text-overflow");
  const cell = Math.max(format === "story" ? 4 : 3, Math.ceil((format === "story" ? 224 : 180) / (count + 8)));
  const size = (count + 8) * cell;
  if (size > (format === "story" ? 300 : 240)) throw new Error("text-overflow");
  return { cell, size };
}

function cover(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, width: number, height: number, focus?: MarketingArtOptions["photoFocus"], shape: PhotoShape = "rect") {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const sw = width / scale, sh = height / scale;
  const position = (value: number | undefined) => Number.isFinite(value) ? Math.max(0, Math.min(100, value as number)) / 100 : .5;
  if (shape !== "rect") {
    context.save(); context.beginPath();
    if (shape === "circle") context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
    else if (shape === "diamond") {
      context.moveTo(x + width / 2, y); context.lineTo(x + width, y + height / 2);
      context.lineTo(x + width / 2, y + height); context.lineTo(x, y + height / 2); context.closePath();
    } else if (shape === "wave") {
      context.moveTo(x, y + height * .14);
      context.quadraticCurveTo(x + width * .25, y - height * .12, x + width * .52, y + height * .10);
      context.quadraticCurveTo(x + width * .80, y + height * .30, x + width, y + height * .04);
      context.lineTo(x + width, y + height * .86);
      context.quadraticCurveTo(x + width * .72, y + height * 1.10, x + width * .44, y + height * .90);
      context.quadraticCurveTo(x + width * .20, y + height * .70, x, y + height * .96); context.closePath();
    } else if (shape === "slant") {
      context.moveTo(x + width * .18, y); context.lineTo(x + width, y); context.lineTo(x + width, y + height); context.lineTo(x, y + height); context.closePath();
    } else {
      const radius = Math.min(width / 2, height * .45);
      context.moveTo(x, y + height); context.lineTo(x, y + radius); context.quadraticCurveTo(x, y, x + radius, y);
      context.lineTo(x + width - radius, y); context.quadraticCurveTo(x + width, y, x + width, y + radius);
      context.lineTo(x + width, y + height); context.closePath();
    }
    context.clip();
  }
  context.drawImage(image, (image.naturalWidth - sw) * position(focus?.x), (image.naturalHeight - sh) * position(focus?.y), sw, sh, x, y, width, height);
  if (shape !== "rect") context.restore();
}

let artworkFonts: Promise<void> | undefined;
function loadArtworkFonts(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (!document.fonts?.load) return Promise.reject(new Error("fonts"));
  // FontFaceSet.load has no abort/deadline contract. Bound the shared load,
  // but let each preview stop waiting without cancelling the other consumers.
  artworkFonts ??= new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve();
    };
    const timer = setTimeout(() => finish(new Error("fonts")), 12_000);
    void Promise.resolve().then(() => Promise.all([
      document.fonts.load('700 48px "Space Grotesk Variable"'),
      document.fonts.load('500 24px "Hanken Grotesk Variable"'),
    ])).then((faces) => finish(faces.some((loaded) => loaded.length === 0) ? new Error("fonts") : undefined),
      () => finish(new Error("fonts")));
  }).catch(() => { artworkFonts = undefined; throw new Error("fonts"); });
  const fonts = artworkFonts;
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return; settled = true; signal.removeEventListener("abort", abort);
      if (error) reject(error); else resolve();
    };
    const abort = () => finish(new Error("aborted"));
    signal.addEventListener("abort", abort, { once: true });
    void fonts.then(() => finish(), () => finish(new Error("fonts")));
  });
}

type ArtworkQr = { count: number; cell: number; size: number; isDark: (row: number, column: number) => boolean };
type ArtworkPalette = { background: string; ink: string; accent: string };
function drawQr(context: CanvasRenderingContext2D, qr: ArtworkQr, left: number, top: number, color: (name: string) => string) {
  left = Math.round(left); top = Math.round(top);
  context.fillStyle = color("qr-background"); context.fillRect(left, top, qr.size, qr.size);
  context.fillStyle = color("qr-ink");
  for (let row = 0; row < qr.count; row++) for (let column = 0; column < qr.count; column++)
    if (qr.isDark(row, column)) context.fillRect(left + (column + 4) * qr.cell, top + (row + 4) * qr.cell, qr.cell, qr.cell);
}

function canvasBlob(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (blob?: Blob, error?: Error) => {
      if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener("abort", abort);
      if (blob && !signal.aborted) resolve(blob); else reject(error ?? new Error("aborted"));
    };
    const abort = () => finish(undefined, new Error("aborted"));
    const timer = setTimeout(() => finish(undefined, new Error("canvas")), 15_000);
    signal.addEventListener("abort", abort, { once: true });
    try { canvas.toBlob((blob) => finish(blob ?? undefined, blob ? undefined : new Error("canvas")), "image/png"); }
    catch { finish(undefined, new Error("image")); }
  });
}

/** Full export dimensions and integer QR modules are invariant; options change art, never resolution. */
export function marketingPng(art: MarketingArtwork, format: MarketingFormat, signal: AbortSignal, textOnly = false, style: MarketingStyle = "signature", options: MarketingArtOptions = {}): Promise<Blob> {
  return renderMarketingArt(art, format, signal, textOnly, style, options);
}

/** Same logical geometry/text fitting as export, rasterized smaller only for the gallery. */
export function marketingThumbnail(art: MarketingArtwork, format: MarketingFormat, signal: AbortSignal, textOnly = false, style: MarketingStyle = "signature", options: MarketingArtOptions = {}, maxWidth = 320): Promise<Blob> {
  const previewWidth = Number.isFinite(maxWidth) ? Math.max(160, Math.min(640, Math.round(maxWidth))) : 320;
  return renderMarketingArt(art, format, signal, textOnly, style, options, previewWidth);
}

/** Canvas draws literal content and real images; no HTML/SVG markup or remote renderer. */
async function renderMarketingArt(art: MarketingArtwork, format: MarketingFormat, signal: AbortSignal, textOnly: boolean, style: MarketingStyle, options: MarketingArtOptions, previewWidth?: number): Promise<Blob> {
  signal.throwIfAborted();
  const preset = MARKETING_ART_STYLES.find((candidate) => candidate.id === style);
  const paletteId = options.palette ?? preset?.defaultPalette;
  if (!preset || !MARKETING_ART_PALETTES.some((palette) => palette.id === paletteId) || !Object.hasOwn(MARKETING_SIZES, format)) throw new Error("style");
  const [width, height] = MARKETING_SIZES[format];
  const image = art.imageUrl && !textOnly ? await marketingImage(art.imageUrl, signal) : null;
  // An inaccessible logo falls back to the store name. The product photo never does.
  const logo = art.logoUrl ? await marketingImage(art.logoUrl, signal).catch(() => null) : null;
  await loadArtworkFonts(signal);
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  canvas.width = previewWidth ?? width; canvas.height = previewWidth ? Math.round(height * previewWidth / width) : height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  if (previewWidth) context.scale(canvas.width / width, canvas.height / height);
  const horizontal = format === "banner", story = format === "story";
  const tokens = getComputedStyle(document.documentElement);
  const color = (name: string) => {
    const value = tokens.getPropertyValue(`--ros-marketing-art-${name}`).trim();
    if (!value) throw new Error("tokens");
    return value;
  };
  const palette = { background: color(`${paletteId}-background`), ink: color(`${paletteId}-ink`), accent: color(`${paletteId}-accent`) };
  let qr: ArtworkQr | null = null;
  const publicLink = marketingPublicLink(art.shareUrl, marketingDevelopment);
  if (options.showQr !== false && publicLink) {
    const { default: qrcode } = await import("qrcode-generator");
    signal.throwIfAborted();
    const code = qrcode(0, "M"); code.addData(publicLink); code.make();
    const count = code.getModuleCount(); qr = { count, ...marketingQrLayout(count, format), isDark: (row, column) => code.isDark(row, column) };
  }
  if (!["signature", "spotlight", "poster"].includes(style)) {
    drawCatalogArtwork(context, art, format, style, image, logo, qr, palette, color, options);
    return canvasBlob(canvas, signal);
  }
  const pad = horizontal ? 36 : story ? 64 : 48;
  const gap = story ? 28 : horizontal ? 16 : 18;
  const pictureLeft = horizontal && image && style === "poster";
  const textX = pictureLeft ? 652 : pad;
  const textWidth = horizontal && image ? 512 : width - 2 * pad;
  const headerLogoSize = horizontal ? 46 : story ? 76 : 54;
  const header = textLayout(context, art.storeName, textWidth - (logo ? headerLogoSize + gap : 0), horizontal ? 52 : 80, horizontal ? 23 : story ? 34 : 27, 18, 700);
  const headerHeight = Math.max(header.height, logo ? headerLogoSize : 0);
  const headline = textLayout(context, art.headline, textWidth, horizontal ? 138 : story ? 280 : 180,
    horizontal ? 49 : story ? image ? 92 : 134 : image ? 65 : 96, horizontal ? 27 : 32, 700, true);
  const price = textLayout(context, art.price, textWidth, horizontal ? 68 : 112, horizontal ? 40 : story ? 76 : 62, 24, 700, true, true);
  const conditions = textLayout(context, art.conditions, textWidth, horizontal ? 128 : story ? 290 : 185,
    horizontal ? 19 : story ? 27 : 22, 16, 400);
  const ctaWidth = textWidth - (qr && (!horizontal || !image) ? qr.size + gap : 0);
  const cta = textLayout(context, art.callToAction, ctaWidth, horizontal ? 76 : 140, horizontal ? 24 : story ? 35 : 27, 18, 700);
  const footerHeight = horizontal && image ? cta.height : Math.max(cta.height, qr?.size ?? 0);
  const footerTop = height - pad - footerHeight;
  const headerBottom = pad + headerHeight;
  const contentHeight = headline.height + price.height + conditions.height;
  // Flow measured text around the actual photo. Spare space belongs to the photo, not a blank price panel.
  const photoHeight = image && !horizontal ? footerTop - headerBottom - contentHeight - gap * (conditions.height ? 6 : 5) : 0;
  if (image && !horizontal && photoHeight < (story ? 360 : 150)) throw new Error("text-overflow");
  context.fillStyle = palette.background;
  context.fillRect(0, 0, width, height);
  if (horizontal && image) cover(context, image, pictureLeft ? 0 : 600, 0, 600, height, options.photoFocus);
  if (logo) {
    const scale = Math.min(headerLogoSize / logo.naturalWidth, headerLogoSize / logo.naturalHeight);
    context.fillStyle = color("logo-background"); context.fillRect(textX, pad, headerLogoSize, headerLogoSize);
    context.drawImage(logo, textX + (headerLogoSize - logo.naturalWidth * scale) / 2, pad + (headerLogoSize - logo.naturalHeight * scale) / 2, logo.naturalWidth * scale, logo.naturalHeight * scale);
  }
  context.fillStyle = palette.ink; drawText(context, header, textX + (logo ? headerLogoSize + gap : 0), pad + (headerHeight - header.height) / 2);
  let y = headerBottom + gap;
  if (!image) y += Math.max(0, (footerTop - y - contentHeight - gap * 4) * .3);
  const drawPhoto = () => {
    if (!image || horizontal) return;
    const fullBleed = style === "spotlight";
    cover(context, image, fullBleed ? 0 : pad, y, fullBleed ? width : textWidth, photoHeight, options.photoFocus);
    y += photoHeight + gap;
  };
  if (style === "spotlight") drawPhoto();
  context.fillStyle = palette.ink; drawText(context, headline, textX, y); y += headline.height + gap;
  if (style === "signature") drawPhoto();
  context.fillStyle = palette.accent; drawText(context, price, textX, y); y += price.height + gap;
  if (style === "poster") drawPhoto();
  if (y + conditions.height > footerTop - gap) throw new Error("text-overflow");
  context.fillStyle = palette.ink; drawText(context, conditions, textX, y);
  context.fillStyle = palette.accent; context.fillRect(textX, footerTop - gap, Math.min(64, textWidth), 4);
  context.fillStyle = palette.ink; drawText(context, cta, textX, footerTop + (footerHeight - cta.height) / 2);
  if (qr) {
    const left = horizontal && image ? (pictureLeft ? 600 : width) - pad - qr.size : width - pad - qr.size;
    const top = height - pad - qr.size;
    drawQr(context, qr, left, top, color);
  }
  return canvasBlob(canvas, signal);
}

function drawCatalogArtwork(context: CanvasRenderingContext2D, art: MarketingArtwork, format: MarketingFormat, style: MarketingStyle,
  image: HTMLImageElement | null, logo: HTMLImageElement | null, qr: ArtworkQr | null, palette: ArtworkPalette,
  color: (name: string) => string, options: MarketingArtOptions) {
  const [width, height] = MARKETING_SIZES[format];
  const wide = format === "banner", story = format === "story";
  const pad = wide ? 36 : story ? 64 : 48, gap = story ? 28 : wide ? 16 : 18;
  const legalWidth = width - pad * 2 - (qr ? qr.size + gap : 0);
  const conditions = textLayout(context, art.conditions, legalWidth, height * .30, story ? 27 : wide ? 19 : 22, 16, 400);
  const cta = textLayout(context, art.callToAction, legalWidth, wide ? 72 : 126, story ? 35 : wide ? 24 : 27, 18, 700);
  const footerHeight = Math.max(qr?.size ?? 0, conditions.height + (conditions.height ? gap : 0) + cta.height);
  const footerTop = height - pad - footerHeight;
  const area = { x: pad, y: pad, width: width - pad * 2, height: footerTop - pad - gap * 2 };
  if (area.height < (wide ? 200 : story ? 650 : 300)) throw new Error("text-overflow");
  context.fillStyle = palette.background; context.fillRect(0, 0, width, height);
  type TextOptions = { color?: string; align?: "left" | "center" | "right"; emphasis?: number };
  const text = (value: string, rect: ArtRect, preferred: number, minimum: number, display: boolean, opts: TextOptions = {}, wholeWords = false) => {
    const block = textLayout(context, value, rect.width, rect.height, Math.round(preferred * (opts.emphasis ?? 1)), minimum, 700, display, wholeWords);
    const align = opts.align ?? "left";
    context.fillStyle = opts.color ?? palette.ink;
    drawText(context, block, rect.x + (align === "center" ? rect.width / 2 : align === "right" ? rect.width : 0), rect.y + (rect.height - block.height) / 2, align);
  };
  drawMarketingLayout(style, { context, area, width, horizontal: wide, hasPhoto: Boolean(image), colors: palette,
    photo: (rect, shape) => { if (image) cover(context, image, rect.x, rect.y, rect.width, rect.height, options.photoFocus, shape); },
    title: (rect, opts) => text(art.headline, rect, story ? 110 : wide ? 50 : 76, wide ? 22 : 28, true, opts),
    price: (rect, opts) => text(art.price, rect, story ? 90 : wide ? 46 : 68, 22, true, { color: palette.accent, ...opts }, true),
    brand: (rect, opts) => {
      const logoSize = logo ? Math.min(rect.height, story ? 70 : wide ? 38 : 50) : 0;
      if (logo) {
        const scale = Math.min(logoSize / logo.naturalWidth, logoSize / logo.naturalHeight);
        const y = rect.y + (rect.height - logoSize) / 2;
        context.fillStyle = color("logo-background"); context.fillRect(rect.x, y, logoSize, logoSize);
        context.drawImage(logo, rect.x + (logoSize - logo.naturalWidth * scale) / 2, y + (logoSize - logo.naturalHeight * scale) / 2, logo.naturalWidth * scale, logo.naturalHeight * scale);
      }
      const inset = logoSize ? logoSize + gap / 2 : 0;
      text(art.storeName, { ...rect, x: rect.x + inset, width: rect.width - inset }, story ? 32 : wide ? 22 : 26, 16, false, opts);
    },
  });
  // The opaque commercial footer is drawn after artwork. No decoration or photograph can cover it.
  context.fillStyle = palette.background; context.fillRect(0, footerTop - gap, width, height - footerTop + gap);
  context.fillStyle = palette.accent; context.fillRect(pad, footerTop - gap, 64, 4);
  context.fillStyle = palette.ink; drawText(context, conditions, pad, footerTop);
  drawText(context, cta, pad, footerTop + conditions.height + (conditions.height ? gap : 0));
  if (qr) drawQr(context, qr, width - pad - qr.size, height - pad - qr.size, color);
}

export function downloadMarketingPng(blob: Blob, format: MarketingFormat) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = `mawall-${format}.png`;
  document.body.append(anchor); anchor.click(); anchor.remove();
  // Browser takes ownership on click; defer revocation until it has consumed the URL.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
