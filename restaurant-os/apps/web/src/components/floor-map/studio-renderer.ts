import studioMaterialTokens from './studio-materials/renderer.json';
import {
  AmbientLight,
  Color,
  DirectionalLight,
  NoToneMapping,
  PCFSoftShadowMap,
  PointLight,
  SRGBColorSpace,
  Vector2,
  Vector4,
  WebGLRenderer,
  type Camera,
  type ColorRepresentation,
  type Scene,
  type ToneMapping,
} from 'three';
import { SVGRenderer } from 'three/examples/jsm/renderers/SVGRenderer.js';
import { tryCreateStudioWebGLRenderer, type StudioRendererDefaults } from './studio-webgl-renderer';
import { isStudioSVGRenderer } from './studio-renderer-kind';
export { createStudioWebGLRenderer, StudioWebGLUnavailableError } from './studio-webgl-renderer';
export { isStudioSVGRenderer } from './studio-renderer-kind';
export type { StudioRendererDefaults } from './studio-webgl-renderer';

export type StudioRenderer = WebGLRenderer | StudioSVGRenderer;

/**
 * CPU fallback for this studio's geometric scene. It projects the same Three.js
 * meshes using the official SVGRenderer, kept detached from the page. A single
 * Canvas2D displays its rasterized output, avoiding thousands of live SVG paths.
 * The original canvas remains Fiber's event and pointer-capture surface.
 *
 * Deliberately not a generic WebGL emulation: shadows, maps, postprocessing,
 * render targets, XR and physically based material effects are unsupported.
 * Use frameloop="demand"; SVG projection and painting are CPU operations.
 */
export class StudioSVGRenderer {
  readonly isStudioSVGRenderer = true;
  readonly domElement: HTMLCanvasElement;
  readonly svgRenderer = new SVGRenderer();
  readonly shadowMap = {
    enabled: false,
    autoUpdate: false,
    needsUpdate: false,
    type: PCFSoftShadowMap,
  };
  readonly xr = {
    enabled: false,
    isPresenting: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    setAnimationLoop: () => undefined,
  };
  /** Fiber invokes renderLists.dispose/forceContextLoss during unmount. */
  readonly renderLists = { dispose: () => this.dispose() };
  readonly capabilities = { isWebGL2: false };
  toneMapping: ToneMapping = NoToneMapping;
  toneMappingExposure = 1;
  private readonly size = new Vector2(1, 1);
  private readonly clearColor = new Color(studioMaterialTokens.previewBackdrop);
  private readonly originalOpacity: string;
  private readonly outputCanvas: HTMLCanvasElement | null;
  private readonly outputContext: CanvasRenderingContext2D | null;
  private rasterRevision = 0;
  private projectedFrames = 0;
  private droppedRasterFrames = 0;
  private rasterPending = false;
  private rasterJob: { image: HTMLImageElement; url: string; revision: number } | null = null;
  private pixelRatio = 1;
  private clearAlpha = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, rasterize = true) {
    this.domElement = canvas;
    this.originalOpacity = canvas.style.opacity;
    canvas.style.opacity = '0';
    canvas.dataset.studioRenderer = 'svg';
    const svg = this.svgRenderer.domElement;
    svg.dataset.studioRenderer = 'svg';
    svg.setAttribute('aria-hidden', 'true');
    this.outputCanvas = rasterize ? canvas.ownerDocument.createElement('canvas') : null;
    this.outputContext = this.outputCanvas?.getContext('2d', { alpha: true }) ?? null;
    if (this.outputCanvas) {
      this.outputCanvas.dataset.studioRenderer = 'svg';
      this.outputCanvas.dataset.studioRasterState = 'idle';
      this.outputCanvas.setAttribute('aria-hidden', 'true');
      Object.assign(this.outputCanvas.style, { position: 'absolute', inset: '0', display: 'block', pointerEvents: 'none' });
      if (!this.outputContext) throw new Error('O modo de compatibilidade precisa de Canvas 2D.');
    }
    this.svgRenderer.setPrecision(2);
    this.svgRenderer.setQuality('high');
    // Three's default half-pixel overlap closes raster antialias seams between
    // triangles; it does not change geometry or fix painter-order occlusion.
    this.svgRenderer.overdraw = 0.5;
    this.svgRenderer.outputColorSpace = SRGBColorSpace;
    this.mount();
  }

  private mount(): void {
    const parent = this.domElement.parentElement;
    if (parent && this.outputCanvas && this.outputCanvas.parentElement !== parent) {
      parent.appendChild(this.outputCanvas);
    }
  }

  private resizeBuffers(): void {
    const width = Math.max(1, Math.round(this.size.x * this.pixelRatio));
    const height = Math.max(1, Math.round(this.size.y * this.pixelRatio));
    for (const canvas of [this.domElement, this.outputCanvas]) {
      if (!canvas) continue;
      // Setting the same dimensions would clear a completed raster frame.
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    }
    if (this.outputCanvas) {
      this.outputCanvas.style.width = `${this.size.x}px`;
      this.outputCanvas.style.height = `${this.size.y}px`;
    }
  }

  private queueRasterFrame(): void {
    if (!this.outputCanvas || this.disposed) return;
    this.rasterRevision++;
    this.rasterPending = true;
    this.startRasterFrame();
  }

  private startRasterFrame(): void {
    if (this.disposed || this.rasterJob || !this.rasterPending || !this.outputCanvas || !this.outputContext) return;
    this.rasterPending = false;
    // Serialize only when the decoder is free. New renders replace the pending
    // scene instead of allocating an image/blob/string for every pointer move.
    const serializationStarted = performance.now();
    const xml = new XMLSerializer().serializeToString(this.svgRenderer.domElement);
    this.outputCanvas.dataset.studioSerializeMs = (performance.now() - serializationStarted).toFixed(1);
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }));
    const image = this.domElement.ownerDocument.createElement('img');
    const job = { image, url, revision: this.rasterRevision };
    const width = this.outputCanvas.width, height = this.outputCanvas.height;
    const background = this.svgRenderer.domElement.style.backgroundColor;
    this.rasterJob = job;
    this.outputCanvas.dataset.studioRasterState = 'loading';
    const rasterStarted = performance.now();
    const finish = (ready: boolean) => {
      if (this.rasterJob !== job) return;
      image.onload = null; image.onerror = null;
      URL.revokeObjectURL(url);
      this.rasterJob = null;
      if (this.disposed) return;
      // Never let a slow decode replace a newer camera, room or object state.
      if (job.revision === this.rasterRevision && this.outputCanvas && this.outputContext) {
        if (ready) {
          const context = this.outputContext;
          context.clearRect(0, 0, width, height);
          if (background && background !== 'transparent') {
            context.fillStyle = background;
            context.fillRect(0, 0, width, height);
          }
          context.drawImage(image, 0, 0, width, height);
          this.outputCanvas.dataset.studioRasterState = 'ready';
        } else {
          // Preserve the last completed frame; a future render can retry.
          this.outputCanvas.dataset.studioRasterState = 'error';
        }
      } else {
        this.droppedRasterFrames++;
      }
      if (this.outputCanvas) {
        // Elapsed decode + draw also includes time the main thread was busy;
        // this deliberately measures the delay experienced by the editor.
        this.outputCanvas.dataset.studioRasterMs = (performance.now() - rasterStarted).toFixed(1);
        this.outputCanvas.dataset.studioRasterDropped = String(this.droppedRasterFrames);
      }
      this.startRasterFrame();
    };
    image.onload = () => finish(true);
    image.onerror = () => finish(false);
    image.src = url;
  }

  get info() { return this.svgRenderer.info; }
  get outputColorSpace(): string { return this.svgRenderer.outputColorSpace; }
  set outputColorSpace(value: string) { this.svgRenderer.outputColorSpace = value; }
  get autoClear(): boolean { return this.svgRenderer.autoClear; }
  set autoClear(value: boolean) { this.svgRenderer.autoClear = value; }
  get sortObjects(): boolean { return this.svgRenderer.sortObjects; }
  set sortObjects(value: boolean) { this.svgRenderer.sortObjects = value; }

  setSize(width: number, height: number, updateStyle = true): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (w !== this.size.x || h !== this.size.y) this.rasterRevision++;
    this.size.set(w, h);
    this.resizeBuffers();
    if (updateStyle) {
      this.domElement.style.width = `${w}px`;
      this.domElement.style.height = `${h}px`;
    }
    this.svgRenderer.setSize(w, h);
    this.mount();
  }

  getSize(target = new Vector2()): Vector2 { return target.copy(this.size); }
  getDrawingBufferSize(target = new Vector2()): Vector2 {
    return target.copy(this.size).multiplyScalar(this.pixelRatio).floor();
  }
  getViewport(target = new Vector4()): Vector4 { return target.set(0, 0, this.size.x, this.size.y); }
  setPixelRatio(ratio: number): void {
    const next = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    if (next !== this.pixelRatio) this.rasterRevision++;
    this.pixelRatio = next;
    this.resizeBuffers();
  }
  getPixelRatio(): number { return this.pixelRatio; }

  setClearColor(color: ColorRepresentation, alpha = this.clearAlpha): void {
    this.clearColor.set(color);
    this.clearAlpha = Math.max(0, Math.min(1, alpha));
    this.svgRenderer.setClearColor(this.clearColor, this.clearAlpha);
  }
  getClearColor(target = new Color()): Color { return target.copy(this.clearColor); }
  setClearAlpha(alpha: number): void { this.clearAlpha = Math.max(0, Math.min(1, alpha)); }
  getClearAlpha(): number { return this.clearAlpha; }

  private applyBackground(): void {
    const style = this.svgRenderer.domElement.style;
    if (this.clearAlpha === 0) style.backgroundColor = 'transparent';
    else if (this.clearAlpha === 1) style.backgroundColor = this.clearColor.getStyle(this.outputColorSpace);
    else {
      const color = this.clearColor.clone().convertLinearToSRGB();
      style.backgroundColor = `rgba(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)},${this.clearAlpha})`;
    }
  }

  clear(): void {
    this.svgRenderer.clear();
    this.applyBackground();
    this.queueRasterFrame();
  }

  render(scene: Scene, camera: Camera): void {
    if (this.disposed) return;
    this.mount();
    const projectionStarted = performance.now();
    const restores: (() => void)[] = [];
    // SVGRenderer ignores AmbientLight.intensity and has no ACES tone mapping.
    // Normalize only during its synchronous draw, then restore the exact scene.
    scene.traverseVisible(object => {
      if (object instanceof AmbientLight) {
        const color = object.color.clone();
        restores.push(() => object.color.copy(color));
        object.color.multiplyScalar(Math.max(0, object.intensity) * 0.55);
      } else if (object instanceof DirectionalLight || object instanceof PointLight) {
        const intensity = object.intensity;
        restores.push(() => { object.intensity = intensity; });
        object.intensity = Math.max(0, intensity) * 0.4;
      }
    });
    try {
      this.svgRenderer.render(scene, camera);
      if (!(scene.background instanceof Color)) this.applyBackground();
      if (this.outputCanvas) {
        this.outputCanvas.dataset.studioProjectionMs = (performance.now() - projectionStarted).toFixed(1);
        this.outputCanvas.dataset.studioFaces = String(this.svgRenderer.info.render.faces);
        this.outputCanvas.dataset.studioProjectionFrames = String(++this.projectedFrames);
      }
      this.queueRasterFrame();
    } finally {
      for (const restore of restores) restore();
    }
  }

  forceContextLoss(): void { this.dispose(); }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rasterPending = false;
    const job = this.rasterJob;
    this.rasterJob = null;
    if (job) {
      job.image.onload = null; job.image.onerror = null;
      job.image.removeAttribute('src');
      URL.revokeObjectURL(job.url);
    }
    this.svgRenderer.clear();
    this.svgRenderer.domElement.remove();
    this.outputCanvas?.remove();
    this.domElement.style.opacity = this.originalOpacity;
    delete this.domElement.dataset.studioRenderer;
  }

  toDataURL(): string {
    const xml = new XMLSerializer().serializeToString(this.svgRenderer.domElement);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  }
}

/** Interactive software fallback remains available to standalone previews only. */
export function createStudioRenderer(defaultProps: StudioRendererDefaults): StudioRenderer {
  return createRenderer(defaultProps, false);
}
function createRenderer(defaultProps: StudioRendererDefaults, preserveDrawingBuffer: boolean): StudioRenderer {
  const renderer = tryCreateStudioWebGLRenderer(defaultProps, preserveDrawingBuffer);
  if (renderer) return renderer;
  return new StudioSVGRenderer(defaultProps.canvas as HTMLCanvasElement, !preserveDrawingBuffer);
}

/** Only the offscreen catalogue retains pixels for image capture. */
export function createStudioThumbnailRenderer(defaultProps: StudioRendererDefaults): StudioRenderer {
  return createRenderer(defaultProps, true);
}

/** Call after gl.render(scene, camera). SVG fallback yields a valid img src. */
export function captureStudioThumbnail(
  renderer: Pick<WebGLRenderer, 'domElement'>,
  mimeType: 'image/png' | 'image/webp' | 'image/jpeg' = 'image/png',
  quality = 0.9,
): string {
  return isStudioSVGRenderer(renderer)
    ? renderer.toDataURL()
    : renderer.domElement.toDataURL(mimeType, quality);
}

/**
 * Keep catalogue <img> sources compact even when a model has thousands of SVG
 * faces. The source SVG remains an inline, detached snapshot of our own scene.
 * Callers can abort a replaced selection; decode failures reject so the UI can
 * retain its small placeholder instead of falling back to a huge SVG data URL.
 */
export async function captureStudioThumbnailAsync(
  renderer: Pick<WebGLRenderer, 'domElement'>,
  mimeType: 'image/png' | 'image/webp' | 'image/jpeg' = 'image/webp',
  quality = .86,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) throw new DOMException('Miniatura cancelada.', 'AbortError');
  if (!isStudioSVGRenderer(renderer)) return captureStudioThumbnail(renderer, mimeType, quality);

  const size = renderer.getDrawingBufferSize(new Vector2());
  const scale = Math.min(1, 512 / Math.max(1, size.x, size.y));
  const canvas = renderer.domElement.ownerDocument.createElement('canvas');
  canvas.width = Math.max(1, Math.round(size.x * scale));
  canvas.height = Math.max(1, Math.round(size.y * scale));
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) throw new Error('Thumbnail rendering failed.');
  const xml = new XMLSerializer().serializeToString(renderer.svgRenderer.domElement);
  const background = renderer.svgRenderer.domElement.style.backgroundColor;
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }));
  const image = renderer.domElement.ownerDocument.createElement('img');

  return new Promise<string>((resolve, reject) => {
    let complete = false;
    const timer = globalThis.setTimeout(() => finish(undefined, new Error('A miniatura demorou demais para carregar.')), 8000);
    const abort = () => finish(undefined, new DOMException('Miniatura cancelada.', 'AbortError'));
    function finish(result?: string, error?: Error) {
      if (complete) return;
      complete = true;
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      image.onload = null; image.onerror = null;
      image.removeAttribute('src');
      URL.revokeObjectURL(url);
      // Release the detached pixel buffer as soon as the encoded image exists.
      canvas.width = 1; canvas.height = 1;
      if (error) reject(error);
      else resolve(result!);
    }
    image.onload = () => {
      try {
        if (background && background !== 'transparent') {
          context.fillStyle = background;
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const result = canvas.toDataURL(mimeType, Math.max(0, Math.min(1, quality)));
        if (!/^data:image\/(?:png|webp|jpeg)[;,]/.test(result)) throw new Error('Thumbnail encoding failed.');
        finish(result);
      } catch (error) {
        finish(undefined, error instanceof Error ? error : new Error('Thumbnail rendering failed.'));
      }
    };
    image.onerror = () => finish(undefined, new Error('Thumbnail image could not be loaded.'));
    signal?.addEventListener('abort', abort, { once: true });
    // A caller may have cancelled while preparing this synchronous snapshot.
    if (signal?.aborted) abort();
    else image.src = url;
  });
}
