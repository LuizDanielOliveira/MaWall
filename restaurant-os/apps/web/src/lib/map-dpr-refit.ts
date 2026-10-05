/**
 * GL JS 3.9 skips resize when CSS dimensions are unchanged, even if DPR changed.
 * Match its canvas/painter resize together, without changing camera or geometry.
 * Private capabilities are restricted to that pinned SDK; there is no frame loop.
 */
type MapDprSurface = {
  resize(): void;
  readonly version?: string;
  readonly _removed?: boolean;
  readonly _containerWidth?: number;
  readonly _containerHeight?: number;
  getCanvas?(): { width: number; height: number; isConnected: boolean };
  _resizeCanvas?(width: number, height: number): void;
  painter?: {
    width: number;
    height: number;
    resize(width: number, height: number): void;
  };
  triggerRepaint?(): void;
};

export function refitMapPixelRatio(
  map: MapDprSurface,
  options: { canRefit: () => boolean; readPixelRatio: () => number },
): "inactive" | "unsupported" | "unchanged" | "refit" {
  if (!options.canRefit() || map._removed) return "inactive";
  // Preserve the SDK's public path for ordinary container changes.
  map.resize();
  if (!options.canRefit() || map._removed) return "inactive";
  if (map.version !== "3.9.0" || typeof map.getCanvas !== "function") {
    return "unsupported";
  }
  const canvas = map.getCanvas();
  if (!canvas?.isConnected) return "inactive";
  const width = map._containerWidth, height = map._containerHeight;
  const dpr = options.readPixelRatio();
  if (
    typeof width !== "number" || !Number.isFinite(width) || width <= 0 ||
    typeof height !== "number" || !Number.isFinite(height) || height <= 0 ||
    !Number.isFinite(dpr) || dpr <= 0
  ) return "unsupported";
  const roundedWidth = Math.ceil(width), roundedHeight = Math.ceil(height);
  // Canvas attributes truncate fractional backing pixels; Painter keeps floats.
  const pixelsWidth = Math.floor(roundedWidth * dpr);
  const pixelsHeight = Math.floor(roundedHeight * dpr);
  const painter = map.painter;
  if (!painter || !Number.isFinite(painter.width) || !Number.isFinite(painter.height)) {
    return "unsupported";
  }
  if (
    canvas.width === pixelsWidth && canvas.height === pixelsHeight &&
    painter.width === roundedWidth * dpr && painter.height === roundedHeight * dpr
  ) {
    return "unchanged";
  }
  if (
    typeof map._resizeCanvas !== "function" ||
    typeof map.triggerRepaint !== "function" ||
    typeof painter.resize !== "function" ||
    !Number.isSafeInteger(pixelsWidth) || pixelsWidth <= 0 ||
    !Number.isSafeInteger(pixelsHeight) || pixelsHeight <= 0
  ) return "unsupported";
  if (!options.canRefit() || map._removed || !canvas.isConnected) return "inactive";
  map._resizeCanvas(width, height);
  painter.resize(roundedWidth, roundedHeight);
  if (
    canvas.width !== pixelsWidth || canvas.height !== pixelsHeight ||
    painter.width !== roundedWidth * dpr || painter.height !== roundedHeight * dpr
  ) throw new Error("Mapbox 3.9 DPR refit left canvas/painter inconsistent");
  map.triggerRepaint();
  return "refit";
}
