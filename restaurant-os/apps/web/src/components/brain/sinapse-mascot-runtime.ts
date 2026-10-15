import {
  SINAPSE_MASCOT_LAYER_URLS,
  type SinapseMascotStatus,
  type SinapseMascotTrigger,
  type SinapseMascotVariant,
} from "./sinapse-mascot-contract";
import { NativeMascotModel, finiteClamp } from "./sinapse-mascot-native-model";
import {
  renderNativeMascot,
  type MascotImages,
} from "./sinapse-mascot-native-renderer";
import type { LayerName } from "./sinapse-mascot-native-rig";

// Original layered illustration, authored choreography and native Canvas2D.
// Shared image decoding is independent of a component's lifetime. Each canvas
// owns only its drawing surface and clock; no external runtime is downloaded.
let imageRequest: Promise<MascotImages> | null = null;
function loadImages(): Promise<MascotImages> {
  imageRequest ??= Promise.all(
    Object.entries(SINAPSE_MASCOT_LAYER_URLS).map(
      ([name, url]) =>
        new Promise<[LayerName, HTMLImageElement]>((resolve, reject) => {
          const image = new Image();
          image.decoding = "async";
          image.onload = () => {
            image.onload = null;
            image.onerror = null;
            if (!image.naturalWidth || !image.naturalHeight)
              reject(new Error("mascot: invalid illustration layer"));
            else resolve([name as LayerName, image]);
          };
          image.onerror = () => {
            image.onload = null;
            image.onerror = null;
            reject(new Error("mascot: illustration layer unavailable"));
          };
          image.src = url;
        }),
    ),
  )
    .then((entries) => Object.fromEntries(entries) as MascotImages)
    .catch((error: unknown) => {
      imageRequest = null;
      throw error;
    });
  return imageRequest;
}

function waitForImages(signal: AbortSignal): Promise<MascotImages> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new DOMException("aborted", "AbortError"));
    signal.addEventListener("abort", cancel, { once: true });
    loadImages().then(
      (images) => {
        signal.removeEventListener("abort", cancel);
        if (!signal.aborted) resolve(images);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", cancel);
        reject(error);
      },
    );
  });
}

export type SinapseMascotController = {
  setStatus: (status: SinapseMascotStatus) => void;
  setLook: (x: number, y: number) => void;
  setHovered: (hovered: boolean) => void;
  setPressed: (pressed: boolean) => void;
  setIntensity: (intensity: number) => void;
  fire: (trigger: SinapseMascotTrigger) => void;
  setPaused: (paused: boolean) => void;
  setLowPowerMode: (enabled: boolean) => void;
  resize: (devicePixelRatio: number) => void;
  destroy: () => void;
};
export type SinapseMascotOptions = {
  canvas: HTMLCanvasElement;
  variant: SinapseMascotVariant;
  status: SinapseMascotStatus;
  intensity: number;
  devicePixelRatio: number;
  lowPowerMode?: boolean;
  signal: AbortSignal;
};

export async function createSinapseMascot(
  options: SinapseMascotOptions,
): Promise<SinapseMascotController> {
  const { canvas, signal, variant } = options;
  if (signal.aborted) throw new DOMException("aborted", "AbortError");
  const images = await waitForImages(signal);
  if (signal.aborted) throw new DOMException("aborted", "AbortError");
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("mascot: Canvas2D unavailable");
  const model = new NativeMascotModel(
    options.status,
    variant,
    options.intensity,
  );
  let destroyed = false,
    paused = false,
    lowPowerMode = options.lowPowerMode ?? false,
    requestedDpr = options.devicePixelRatio,
    idleSeconds = 0,
    raf = 0,
    last: number | null = null;
  const IDLE_WINDOW_SECONDS = 8;
  const isBusy = () =>
    model.status === "thinking" ||
    model.status === "searching" ||
    model.status === "responding";
  const draw = (dt: number) =>
    renderNativeMascot(
      ctx,
      images,
      model.advance(dt),
      variant === "sidebar",
      lowPowerMode || variant === "sidebar",
    );
  const resize = (ratio: number) => {
    if (destroyed) return;
    requestedDpr = ratio;
    const bounds = canvas.getBoundingClientRect(),
      dpr = lowPowerMode ? 1 : finiteClamp(ratio, 1, 2);
    const width = Math.max(
      1,
      Math.min(
        1024,
        Math.round((bounds.width || canvas.clientWidth || 160) * dpr),
      ),
    );
    const height = Math.max(
      1,
      Math.min(
        1024,
        Math.round((bounds.height || canvas.clientHeight || 160) * dpr),
      ),
    );
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    draw(0);
  };
  const frame = (now: number) => {
    raf = 0;
    if (destroyed || paused) return;
    if (last === null) last = now;
    const elapsed = (now - last) / 1000;
    const fps = lowPowerMode ? (variant === "hero" ? 30 : 20) : 30;
    if ((!lowPowerMode && variant === "hero") || elapsed >= 1 / fps - 1e-8) {
      draw(elapsed);
      // Count foreground animation time, never time spent hidden or asleep.
      idleSeconds += finiteClamp(elapsed, 0, 0.1);
      last = now;
    }
    if (!lowPowerMode || isBusy() || idleSeconds < IDLE_WINDOW_SECONDS) {
      raf = requestAnimationFrame(frame);
    } else {
      // A stationary lite avatar must leave no perpetual background RAF.
      last = null;
    }
  };
  const wake = () => {
    idleSeconds = 0;
    if (!destroyed && !paused && !raf) {
      last = null;
      raf = requestAnimationFrame(frame);
    }
  };
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    signal.removeEventListener("abort", destroy);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
  };
  signal.addEventListener("abort", destroy, { once: true });
  resize(options.devicePixelRatio);
  raf = requestAnimationFrame(frame);
  return {
    setStatus(next) {
      if (!destroyed && next !== model.status) {
        model.setStatus(next);
        wake();
        if (paused) draw(0);
      }
    },
    setLook(x, y) {
      if (!destroyed) {
        model.setLook(x, y);
        wake();
      }
    },
    setHovered(value) {
      if (!destroyed) {
        model.setHovered(value);
        wake();
      }
    },
    setPressed(value) {
      if (!destroyed) {
        model.setPressed(value);
        wake();
      }
    },
    setIntensity(value) {
      if (!destroyed) model.setIntensity(value);
    },
    fire(trigger) {
      if (!destroyed && !paused) {
        model.fire(trigger);
        wake();
      }
    },
    setPaused(value) {
      if (destroyed || paused === value) return;
      paused = value;
      last = null;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (!paused) wake();
    },
    setLowPowerMode(value) {
      if (destroyed || lowPowerMode === value) return;
      lowPowerMode = value;
      resize(requestedDpr);
      wake();
    },
    resize,
    destroy,
  };
}
