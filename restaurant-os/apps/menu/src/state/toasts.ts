/**
 * A FILA DE AVISOS FLUTUANTES (Rodada 2, B-02).
 *
 * Um módulo, e não um contexto React: o aviso nasce em qualquer árvore — a
 * tela de confirmação vive fora do `<App>` renderizado do cardápio — e um
 * contexto obrigaria a costurar provedor por provedor. Aqui qualquer código
 * chama `showToast`, e qualquer árvore que monte um `<ToastHost>` mostra.
 *
 * UM aviso por vez, os demais esperam: dois toasts empilhados disputam o mesmo
 * canto da tela e o leitor de tela anuncia os dois por cima um do outro. A
 * fila anda quando o da vez expira (o relógio é do componente, que sabe a
 * coreografia de saída).
 */

export type ToastKind = "ok" | "bad";

export type ToastItem = {
  readonly id: number;
  readonly kind: ToastKind;
  readonly message: string;
};

let queue: readonly ToastItem[] = [];
const listeners = new Set<() => void>();
let sequence = 0;

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * O MESMO AVISO NAO ENTRA DUAS VEZES NA FILA (achado m21, 02/10/2026). Dois
 * toques seguidos no mesmo botao, ou duas respostas que dizem a mesma coisa,
 * empilhavam o mesmo cartao e a pessoa o via de novo depois de ja te-lo lido.
 * Igual ao que esta na tela (cabeca) ou ao ultimo da fila (cauda): ignora.
 */
export function showToast(kind: ToastKind, message: string): void {
  if ([queue[0], queue.at(-1)].some((toast) => toast?.kind === kind && toast.message === message)) return;
  queue = [...queue, { id: ++sequence, kind, message }];
  emit();
}

export function dismissToast(id: number): void {
  const next = queue.filter((toast) => toast.id !== id);
  if (next.length === queue.length) return;
  queue = next;
  emit();
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Identidade estável entre emissões — exigência do `useSyncExternalStore`. */
export function readToasts(): readonly ToastItem[] {
  return queue;
}
