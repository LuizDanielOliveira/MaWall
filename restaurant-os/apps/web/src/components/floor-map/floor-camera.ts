export type FloorViewport = Readonly<{
  width: number;
  height: number;
}>;

export type FloorSafeInsets = Readonly<{
  top: number;
  right: number;
  bottom: number;
  left: number;
}>;

export type FloorWorldRect = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

export type FloorCamera = Readonly<{
  centerX: number;
  centerY: number;
  /** Pixels de viewport por unidade do mundo. */
  zoom: number;
}>;

export const FLOOR_CAMERA_STORAGE_VERSION = 2;
export const FLOOR_CAMERA_MIN_ZOOM = 0.18;
export const FLOOR_CAMERA_MAX_ZOOM = 4;
export const FLOOR_CAMERA_FIT_RATIO = 0.88;

const EMPTY_INSETS: FloorSafeInsets = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

function finite(value: number, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function positive(value: number, fallback = 1) {
  return Math.max(1, finite(value, fallback));
}

export function clampFloorZoom(value: number) {
  return Math.min(
    FLOOR_CAMERA_MAX_ZOOM,
    Math.max(FLOOR_CAMERA_MIN_ZOOM, finite(value, 1)),
  );
}

export function normalizeFloorInsets(
  insets: Partial<FloorSafeInsets> | undefined,
): FloorSafeInsets {
  return {
    top: Math.max(0, finite(insets?.top ?? EMPTY_INSETS.top)),
    right: Math.max(0, finite(insets?.right ?? EMPTY_INSETS.right)),
    bottom: Math.max(0, finite(insets?.bottom ?? EMPTY_INSETS.bottom)),
    left: Math.max(0, finite(insets?.left ?? EMPTY_INSETS.left)),
  };
}

export function centeredFloorItemBounds(item: {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}): FloorWorldRect {
  const width = positive(item.width);
  const height = positive(item.height);
  const radians = (finite(item.rotation ?? 0) * Math.PI) / 180;
  const rotatedWidth =
    Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians));
  const rotatedHeight =
    Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));

  return {
    x: finite(item.x) - rotatedWidth / 2,
    y: finite(item.y) - rotatedHeight / 2,
    width: rotatedWidth,
    height: rotatedHeight,
  };
}

export function topLeftFloorItemBounds(item: {
  x: number;
  y: number;
  width: number;
  height: number;
}): FloorWorldRect {
  return {
    x: finite(item.x),
    y: finite(item.y),
    width: positive(item.width),
    height: positive(item.height),
  };
}

export function mergeFloorBounds(
  rects: readonly FloorWorldRect[],
  fallback: FloorWorldRect,
  padding = 0,
): FloorWorldRect {
  if (rects.length === 0) return fallback;

  const minX = Math.min(...rects.map((rect) => rect.x));
  const minY = Math.min(...rects.map((rect) => rect.y));
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
  const safePadding = Math.max(0, finite(padding));

  return {
    x: minX - safePadding,
    y: minY - safePadding,
    width: Math.max(1, maxX - minX + safePadding * 2),
    height: Math.max(1, maxY - minY + safePadding * 2),
  };
}

function safeViewportRect(
  viewport: FloorViewport,
  insets?: Partial<FloorSafeInsets>,
) {
  const normalized = normalizeFloorInsets(insets);
  const width = positive(viewport.width);
  const height = positive(viewport.height);
  const availableWidth = Math.max(
    1,
    width - normalized.left - normalized.right,
  );
  const availableHeight = Math.max(
    1,
    height - normalized.top - normalized.bottom,
  );

  return {
    width,
    height,
    availableWidth,
    availableHeight,
    centerX: normalized.left + availableWidth / 2,
    centerY: normalized.top + availableHeight / 2,
    insets: normalized,
  };
}

/**
 * Enquadra o bounding box real na área útil, com 12% de respiro por padrão.
 * Insets assimétricos deslocam a câmera para que o conteúdo continue
 * visualmente centralizado quando um inspector ocupa uma lateral.
 */
export function fitFloorCamera(input: {
  content: FloorWorldRect;
  viewport: FloorViewport;
  insets?: Partial<FloorSafeInsets>;
  fitRatio?: number;
  minZoom?: number;
  maxZoom?: number;
}): FloorCamera {
  const safe = safeViewportRect(input.viewport, input.insets);
  const contentWidth = positive(input.content.width);
  const contentHeight = positive(input.content.height);
  const ratio = Math.min(
    0.94,
    Math.max(0.72, input.fitRatio ?? FLOOR_CAMERA_FIT_RATIO),
  );
  const minZoom = input.minZoom ?? FLOOR_CAMERA_MIN_ZOOM;
  const maxZoom = input.maxZoom ?? FLOOR_CAMERA_MAX_ZOOM;
  const zoom = Math.min(
    maxZoom,
    Math.max(
      minZoom,
      Math.min(
        safe.availableWidth / contentWidth,
        safe.availableHeight / contentHeight,
      ) * ratio,
    ),
  );
  const worldCenterX = input.content.x + contentWidth / 2;
  const worldCenterY = input.content.y + contentHeight / 2;

  return {
    centerX: worldCenterX - (safe.centerX - safe.width / 2) / zoom,
    centerY: worldCenterY - (safe.centerY - safe.height / 2) / zoom,
    zoom,
  };
}

export function floorCameraViewBox(
  camera: FloorCamera,
  viewport: FloorViewport,
): FloorWorldRect {
  const zoom = clampFloorZoom(camera.zoom);
  const width = positive(viewport.width) / zoom;
  const height = positive(viewport.height) / zoom;
  return {
    x: camera.centerX - width / 2,
    y: camera.centerY - height / 2,
    width,
    height,
  };
}

export function zoomFloorCameraAtPoint(input: {
  camera: FloorCamera;
  viewport: FloorViewport;
  pointX: number;
  pointY: number;
  nextZoom: number;
}): FloorCamera {
  const width = positive(input.viewport.width);
  const height = positive(input.viewport.height);
  const currentZoom = clampFloorZoom(input.camera.zoom);
  const nextZoom = clampFloorZoom(input.nextZoom);
  const pointX = finite(input.pointX, width / 2);
  const pointY = finite(input.pointY, height / 2);
  const worldX = input.camera.centerX + (pointX - width / 2) / currentZoom;
  const worldY = input.camera.centerY + (pointY - height / 2) / currentZoom;

  return {
    centerX: worldX - (pointX - width / 2) / nextZoom,
    centerY: worldY - (pointY - height / 2) / nextZoom,
    zoom: nextZoom,
  };
}

export function panFloorCameraByPixels(
  camera: FloorCamera,
  deltaX: number,
  deltaY: number,
): FloorCamera {
  const zoom = clampFloorZoom(camera.zoom);
  return {
    centerX: camera.centerX - finite(deltaX) / zoom,
    centerY: camera.centerY - finite(deltaY) / zoom,
    zoom,
  };
}

export function ensureFloorTargetVisible(input: {
  camera: FloorCamera;
  target: FloorWorldRect;
  viewport: FloorViewport;
  insets?: Partial<FloorSafeInsets>;
  padding?: number;
}): FloorCamera {
  const safe = safeViewportRect(input.viewport, input.insets);
  const padding = Math.max(12, finite(input.padding ?? 28));
  const zoom = clampFloorZoom(input.camera.zoom);
  const viewportCenterX = safe.width / 2;
  const viewportCenterY = safe.height / 2;
  const left = (input.target.x - input.camera.centerX) * zoom + viewportCenterX;
  const right = left + input.target.width * zoom;
  const top = (input.target.y - input.camera.centerY) * zoom + viewportCenterY;
  const bottom = top + input.target.height * zoom;
  const safeLeft = safe.insets.left + padding;
  const safeRight = safe.width - safe.insets.right - padding;
  const safeTop = safe.insets.top + padding;
  const safeBottom = safe.height - safe.insets.bottom - padding;
  let centerX = input.camera.centerX;
  let centerY = input.camera.centerY;

  if (left < safeLeft) centerX -= (safeLeft - left) / zoom;
  else if (right > safeRight) centerX += (right - safeRight) / zoom;
  if (top < safeTop) centerY -= (safeTop - top) / zoom;
  else if (bottom > safeBottom) centerY += (bottom - safeBottom) / zoom;

  return { centerX, centerY, zoom };
}

export function centerFloorTarget(input: {
  camera: FloorCamera;
  target: FloorWorldRect;
  viewport: FloorViewport;
  insets?: Partial<FloorSafeInsets>;
  minimumZoom?: number;
}): FloorCamera {
  const safe = safeViewportRect(input.viewport, input.insets);
  const zoom = clampFloorZoom(
    Math.max(input.camera.zoom, input.minimumZoom ?? 0.9),
  );
  const targetCenterX = input.target.x + input.target.width / 2;
  const targetCenterY = input.target.y + input.target.height / 2;

  return {
    centerX: targetCenterX - (safe.centerX - safe.width / 2) / zoom,
    centerY: targetCenterY - (safe.centerY - safe.height / 2) / zoom,
    zoom,
  };
}

export function floorViewportBucket(viewport: FloorViewport) {
  const shortest = Math.min(
    positive(viewport.width),
    positive(viewport.height),
  );
  const longest = Math.max(positive(viewport.width), positive(viewport.height));
  if (longest <= 700 || shortest <= 520) return "compact";
  if (longest <= 1180) return "tablet";
  if (longest <= 1680) return "desktop";
  return "wide";
}
