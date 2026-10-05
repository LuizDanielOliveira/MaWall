import type { GLProps } from '@react-three/fiber';
import { WebGLRenderer, type WebGLRendererParameters } from 'three';
import { readMapDevicePixelRatio } from '../../lib/map-pixel-ratio';

type RendererFactory = Extract<GLProps, (...args: never[]) => unknown>;
export type StudioRendererDefaults = Parameters<RendererFactory>[0];

export class StudioWebGLUnavailableError extends Error {
  constructor() {
    super('3D rendering requires graphics acceleration.');
    this.name = 'StudioWebGLUnavailableError';
  }
}

/** Context creation only: no projector, SVG or import runtime enters production. */
export function tryCreateStudioWebGLRenderer(defaultProps: StudioRendererDefaults, preserveDrawingBuffer: boolean): WebGLRenderer | null {
  const canvas = defaultProps.canvas;
  if (typeof HTMLCanvasElement === 'undefined' || !(canvas instanceof HTMLCanvasElement)) {
    throw new Error('The salon studio renderer requires a DOM canvas.');
  }
  const parameters: WebGLRendererParameters = {
    ...defaultProps,
    canvas,
    preserveDrawingBuffer,
    // O contexto nasce uma vez. Retina/modo leve dispensam as amostras MSAA.
    antialias: readMapDevicePixelRatio() >= 2 ||
      (typeof document !== 'undefined' && document.documentElement.getAttribute('data-ros-power') === 'lite')
      ? false : defaultProps.antialias ?? true,
    // A preferencia precisa chegar ao getContext, mesmo que o Fiber tenha
    // fornecido low-power nos defaults. O navegador ainda decide a GPU real.
    powerPreference: typeof navigator !== 'undefined' && /^Mac/.test(navigator.platform)
      ? 'high-performance' : defaultProps.powerPreference ?? 'low-power',
  };
  try {
    const context = canvas.getContext('webgl2', {
      alpha: parameters.alpha ?? true,
      antialias: parameters.antialias ?? true,
      depth: parameters.depth ?? true,
      stencil: parameters.stencil ?? false,
      premultipliedAlpha: parameters.premultipliedAlpha ?? true,
      powerPreference: parameters.powerPreference ?? 'low-power',
      preserveDrawingBuffer,
    });
    if (context) {
      const renderer = new WebGLRenderer({ ...parameters, context });
      canvas.dataset.studioRenderer = 'webgl';
      return renderer;
    }
  } catch {
    // The browser can prohibit or fail GPU initialization. Geometry still renders.
  }
  return null;
}

export function createStudioWebGLRenderer(defaultProps: StudioRendererDefaults): WebGLRenderer {
  const renderer = tryCreateStudioWebGLRenderer(defaultProps, false);
  if (!renderer) throw new StudioWebGLUnavailableError();
  return renderer;
}
