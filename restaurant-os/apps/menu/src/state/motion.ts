/** Preferencia de movimento lida no momento da acao, nao apenas no boot. */
export function prefersReducedMotion(
  matchMedia: Pick<Window, 'matchMedia'> | null =
    typeof window === 'undefined' ? null : window,
): boolean {
  return matchMedia?.matchMedia('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function scrollBehaviorFor(reduce: boolean): ScrollBehavior {
  return reduce ? 'auto' : 'smooth';
}

export function preferredScrollBehavior(): ScrollBehavior {
  return scrollBehaviorFor(prefersReducedMotion());
}

/**
 * Atrasa o foco so enquanto uma transicao visual realmente acontece.
 * Quem pediu movimento reduzido nao deve esperar uma animacao invisivel.
 */
export function afterMotion(callback: () => void, durationMs = 220): number {
  return window.setTimeout(callback, prefersReducedMotion() ? 0 : durationMs);
}
