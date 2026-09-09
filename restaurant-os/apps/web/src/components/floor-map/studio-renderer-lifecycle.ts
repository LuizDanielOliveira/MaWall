/** Fiber's Canvas configure() runs outside React's error boundary. Handle factory
 * failure here and leave setup suspended while the owner removes the canvas.
 * No rejected promise, software renderer or animation loop is left behind. */
export function guardStudioRendererFactory<TArgs, TRenderer>(factory: (args: TArgs) => TRenderer | Promise<TRenderer>, onUnavailable: () => void) {
  return async (args: TArgs): Promise<TRenderer> => {
    try { return await factory(args); }
    catch { onUnavailable(); return new Promise<never>(() => {}); }
  };
}

export function observeStudioContextLoss(canvas: HTMLCanvasElement, onUnavailable: () => void): () => void {
  let reported = false;
  const lost = () => { if (!reported) { reported = true; onUnavailable(); } };
  canvas.addEventListener('webglcontextlost', lost);
  return () => { reported = true; canvas.removeEventListener('webglcontextlost', lost); };
}
