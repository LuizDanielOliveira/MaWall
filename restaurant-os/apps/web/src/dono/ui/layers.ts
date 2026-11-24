/**
 * CAMADAS EM PORTAL (folhas): quem esta por cima deixa o resto INERTE.
 *
 * Cada folha aberta empilha a raiz do seu portal (filha do <body>). A do topo
 * fica viva; todo outro filho do <body> recebe `inert` + `aria-hidden` (o
 * app, e uma folha de baixo, se houver). Ao sair da pilha, so o que FOI
 * marcado aqui volta ao que era antes.
 */

const stack: HTMLElement[] = [];
const marked = new Map<Element, { inert: boolean; hidden: string | null }>();

function sync(): void {
  if (typeof document === "undefined") return;
  const top = stack[stack.length - 1];
  const want = new Set<Element>();
  if (top) {
    for (const child of Array.from(document.body.children)) {
      if (child === top) continue;
      if (child.tagName === "SCRIPT" || child.tagName === "STYLE" || child.tagName === "TEMPLATE") continue;
      want.add(child);
    }
  }
  for (const [element, before] of [...marked]) {
    if (want.has(element)) continue;
    if (!before.inert) element.removeAttribute("inert");
    if (before.hidden === null) element.removeAttribute("aria-hidden");
    else element.setAttribute("aria-hidden", before.hidden);
    marked.delete(element);
  }
  for (const element of want) {
    if (marked.has(element)) continue;
    marked.set(element, {
      inert: element.hasAttribute("inert"),
      hidden: element.getAttribute("aria-hidden"),
    });
    element.setAttribute("inert", "");
    element.setAttribute("aria-hidden", "true");
  }
}

/** Poe `root` no topo. Devolve quem tira (pode chamar mais de uma vez). */
export function pushLayer(root: HTMLElement): () => void {
  stack.push(root);
  sync();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const index = stack.lastIndexOf(root);
    if (index >= 0) stack.splice(index, 1);
    sync();
  };
}

export function isTopLayer(root: HTMLElement | null): boolean {
  return Boolean(root) && stack[stack.length - 1] === root;
}

/**
 * O iOS so aplica `:active` com algum ouvinte de `touchstart` no caminho: um
 * ouvinte passivo vazio no documento liga o retorno imediato de toda peca.
 */
let activeStatesReady = false;
export function enableActiveStates(): void {
  if (activeStatesReady || typeof document === "undefined") return;
  activeStatesReady = true;
  document.addEventListener("touchstart", () => {}, { passive: true });
}

/** Junta classes, ignorando vazias. */
export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}
