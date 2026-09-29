/**
 * QUEM RENDERIZOU EM CADA COMMIT (Entregas V3, incremento 7 — V2-P08, P03).
 *
 * "O tique nao re-renderiza a pagina" era, ate aqui, contrato de fonte (quem
 * assina o relogio). Aqui se CONTA: o gancho que o React DevTools usa
 * (`__REACT_DEVTOOLS_GLOBAL_HOOK__`) recebe cada commit, e a arvore de fibras
 * diz quem executou a funcao de render nele — o mesmo criterio do DevTools
 * (`didFiberRender`): a flag `PerformedWork` num componente clonado para este
 * commit, e subarvore cujo filho e o MESMO objeto do commit anterior nao foi
 * visitada.
 *
 * Tem de ser instalado ANTES de o `react-dom/client` carregar (ele procura o
 * gancho na carga). So para teste: nada disto entra no bundle.
 */
const PERFORMED_WORK = 1;
// FunctionComponent, ClassComponent, ForwardRef, SimpleMemoComponent: onde a
// funcao de render roda. O MemoComponent (14) so embrulha o filho.
const RENDERING_TAGS = new Set([0, 1, 11, 15]);

function nameOf(type) {
  if (!type) return null;
  if (typeof type === "function") return type.displayName || type.name || "anonimo";
  if (typeof type === "object") {
    if (type.displayName) return type.displayName;
    if (type.render) return type.render.displayName || type.render.name || "forwardRef";
    if (type.type) return nameOf(type.type);
  }
  return null;
}

export function installRenderCounter() {
  let active = false;
  let counts = new Map();
  const hook = {
    supportsFiber: true,
    renderers: new Map(),
    inject(renderer) {
      const id = hook.renderers.size + 1;
      hook.renderers.set(id, renderer);
      return id;
    },
    onScheduleFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      if (!active) return;
      walk(root.current, root.current.alternate);
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  function walk(next, prev) {
    if (RENDERING_TAGS.has(next.tag)) {
      const rendered =
        prev === null || (next.flags & PERFORMED_WORK) === PERFORMED_WORK;
      if (rendered) {
        const name = nameOf(next.type) ?? nameOf(next.elementType) ?? "?";
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    // Subarvore que o commit nao tocou: os filhos sao os mesmos objetos.
    if (prev !== null && next.child === prev.child) return;
    for (let child = next.child; child; child = child.sibling)
      walk(child, child.alternate);
  }
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
  return {
    /** Comeca a contar do zero. */
    start() {
      counts = new Map();
      active = true;
    },
    /** Para e devolve `nome -> renders` desde o `start`. */
    stop() {
      active = false;
      return counts;
    },
  };
}
