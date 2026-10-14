import {
  Alignment,
  Fit,
  Layout,
  Rive,
  RuntimeLoader,
  type ViewModelInstance,
} from "@rive-app/canvas";
import riveWasmUrl from "@rive-app/canvas/rive.wasm?url";
import riveFallbackWasmUrl from "@rive-app/canvas/rive_fallback.wasm?url";
import { SINAPSE_MASCOT_APPROVED_SPLASH_SHA256 } from "./sinapse-mascot-asset-policy";
import {
  SINAPSE_MASCOT_ARTBOARD,
  SINAPSE_MASCOT_RIV_URL,
  SINAPSE_MASCOT_STATE_MACHINE,
  type SinapseMascotStatus,
  type SinapseMascotTrigger,
  type SinapseMascotVariant,
} from "./sinapse-mascot-contract";

/*
 * O RUNTIME DO MASCOTE (pedaco sob demanda).
 *
 * Este modulo e o unico que importa o runtime oficial do Rive (canvas) e
 * o WebAssembly dele; a tela so o carrega quando o mascote pode se mexer. O
 * WASM vem do proprio app (nada de CDN), e o .riv e baixado uma vez so e
 * dividido entre o mascote do centro e o do menu.
 *
 * Aqui nao ha animacao: o controlador escreve as propriedades do View Model e
 * dispara os gatilhos do contrato. Quem move o personagem e o arquivo.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

RuntimeLoader.setWasmUrl(riveWasmUrl);
RuntimeLoader.setWasmFallbackUrl(riveFallbackWasmUrl);

type MascotFile = { buffer: ArrayBuffer; approvedSplash: boolean };
let fileRequest: Promise<MascotFile> | null = null;

function loadMascotFile(): Promise<MascotFile> {
  fileRequest ??= fetch(SINAPSE_MASCOT_RIV_URL, { credentials: "same-origin" })
    .then((response) => {
      if (!response.ok) throw new Error(`mascot file: HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then(async (buffer) => {
      // O servidor devolve o index.html para caminho que nao existe: um .riv
      // de verdade comeca com a assinatura "RIVE".
      const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
      if (String.fromCharCode(...head) !== "RIVE") {
        throw new Error("mascot file: not a Rive file");
      }
      const contents = new TextDecoder("latin1").decode(buffer);
      const hasSplash = ["Watermark", "NuRiveBrandmark", "NuRiveWordmark"]
        .some((name) => contents.includes(name));
      let approvedSplash = false;
      if (hasSplash) {
        const digest = await crypto.subtle.digest("SHA-256", buffer);
        const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        approvedSplash = hash === SINAPSE_MASCOT_APPROVED_SPLASH_SHA256;
        if (!approvedSplash) throw new Error("mascot file: unapproved Rive splash export");
      }
      return { buffer, approvedSplash };
    })
    .catch((error: unknown) => {
      fileRequest = null; // a proxima montagem tenta de novo
      throw error;
    });
  return fileRequest;
}

export type SinapseMascotController = {
  setStatus: (status: SinapseMascotStatus) => void;
  setLook: (x: number, y: number) => void;
  setHovered: (hovered: boolean) => void;
  setPressed: (pressed: boolean) => void;
  setIntensity: (intensity: number) => void;
  fire: (trigger: SinapseMascotTrigger) => void;
  /** Para o laco de desenho (aba escondida, fora da tela, tela ociosa). */
  setPaused: (paused: boolean) => void;
  /** Reajusta a superficie de desenho ao tamanho atual do canvas. */
  resize: (devicePixelRatio: number) => void;
  destroy: () => void;
};

export type SinapseMascotOptions = {
  canvas: HTMLCanvasElement;
  variant: SinapseMascotVariant;
  status: SinapseMascotStatus;
  intensity: number;
  devicePixelRatio: number;
  signal: AbortSignal;
};

const clampUnit = (value: number) => Math.max(-1, Math.min(1, value));

export async function createSinapseMascot(
  options: SinapseMascotOptions,
): Promise<SinapseMascotController> {
  const { canvas, signal } = options;
  if (signal.aborted) throw new DOMException("aborted", "AbortError");
  const { buffer, approvedSplash } = await loadMascotFile();
  if (signal.aborted) throw new DOMException("aborted", "AbortError");

  const rive = await new Promise<Rive>((resolve, reject) => {
    let settled = false;
    const cancel = () => {
      if (settled) return;
      settled = true;
      instance?.cleanup();
      signal.removeEventListener("abort", cancel);
      reject(new DOMException("aborted", "AbortError"));
    };
    signal.addEventListener("abort", cancel, { once: true });
    const instance = new Rive({
      // O runtime fica com o buffer; cada instancia recebe a sua copia.
      buffer: buffer.slice(0),
      canvas,
      artboard: SINAPSE_MASCOT_ARTBOARD,
      stateMachine: SINAPSE_MASCOT_STATE_MACHINE,
      autoplay: false,
      autoBind: true,
      layout: new Layout({ fit: Fit.Contain, alignment: Alignment.Center }),
      // Decorativo: quem escuta o ponteiro e o app, nao o canvas.
      shouldDisableRiveListeners: true,
      automaticallyHandleEvents: false,
      enableRiveAssetCDN: false,
      onLoad: () => {
        if (settled || !instance) return;
        settled = true;
        signal.removeEventListener("abort", cancel);
        resolve(instance);
      },
      onLoadError: (event) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", cancel);
        instance?.cleanup();
        reject(new Error(`mascot file: ${String(event.data ?? "load error")}`));
      },
    });
  });

  const fail = (message: string): never => {
    rive.cleanup();
    throw new Error(message);
  };
  const need = <T,>(value: T | null | undefined, what: string): T =>
    value ?? fail(`mascot file: contract mismatch (${what})`);
  if (signal.aborted) {
    rive.cleanup();
    throw new DOMException("aborted", "AbortError");
  }
  // A abertura oficial e preservada apenas no arquivo aprovado por hash.
  if (!approvedSplash && rive.contents?.artboards?.some((artboard) => artboard.name === "Watermark")) {
    fail("mascot file: unapproved Rive splash export");
  }
  const model: ViewModelInstance = need(rive.viewModelInstance, "view model");
  const status = need(model.enum("status"), "status");
  const variant = need(model.enum("variant"), "variant");
  const lookX = need(model.number("lookX"), "lookX");
  const lookY = need(model.number("lookY"), "lookY");
  const hovered = need(model.boolean("hovered"), "hovered");
  const pressed = need(model.boolean("pressed"), "pressed");
  const intensity = need(model.number("motionIntensity"), "motionIntensity");
  const reducedMotion = need(model.boolean("reducedMotion"), "reducedMotion");

  variant.value = options.variant;
  status.value = options.status;
  intensity.value = options.intensity;
  // Quem pediu menos movimento nem chega aqui (SinapseMascot nao carrega o runtime).
  reducedMotion.value = false;
  rive.resizeDrawingSurfaceToCanvas(options.devicePixelRatio);
  rive.play();

  let destroyed = false;
  return {
    setStatus(next) {
      if (!destroyed && status.value !== next) status.value = next;
    },
    setLook(x, y) {
      if (destroyed) return;
      lookX.value = clampUnit(x);
      lookY.value = clampUnit(y);
    },
    setHovered(next) {
      if (!destroyed && hovered.value !== next) hovered.value = next;
    },
    setPressed(next) {
      if (!destroyed && pressed.value !== next) pressed.value = next;
    },
    setIntensity(next) {
      if (!destroyed) intensity.value = Math.max(0, Math.min(1, next));
    },
    fire(trigger) {
      if (!destroyed) model.trigger(trigger)?.trigger();
    },
    setPaused(paused) {
      if (destroyed) return;
      if (paused) rive.pause();
      else rive.play();
    },
    resize(devicePixelRatio) {
      if (!destroyed) rive.resizeDrawingSurfaceToCanvas(devicePixelRatio);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      rive.cleanup();
    },
  };
}
