import {
  createElement,
  lazy,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from "react";

export type LazyModule<Props extends object> = {
  default: ComponentType<Props>;
};
export type LazyLoader<Props extends object> = () => Promise<
  LazyModule<Props>
>;

export type RetryableLazyState<Props extends object> = {
  generation: number;
  Component: LazyExoticComponent<ComponentType<Props>>;
};

/** Creates a new React.lazy identity; rejected lazy payloads are never reused. */
export function createRetryableLazyState<Props extends object>(
  loader: LazyLoader<Props>,
  generation = 0,
): RetryableLazyState<Props> {
  return { generation, Component: lazy(loader) };
}

export function retryLazyState<Props extends object>(
  current: RetryableLazyState<Props>,
  loader: LazyLoader<Props>,
): RetryableLazyState<Props> {
  return createRetryableLazyState(loader, current.generation + 1);
}

export type RetryableLazySource<Props extends object> = {
  acquire: () => LazyExoticComponent<ComponentType<Props>>;
};

/**
 * Identidade de lazy COMPARTILHADA entre montagens, recriada apenas depois de
 * uma rejeicao real do carregador.
 *
 * Um `lazy()` novo POR MONTAGEM nunca converge quando a montagem acontece
 * dentro de uma subarvore suspensa que ainda nao commitou: o React descarta a
 * tentativa, a proxima tentativa recria o hook, o hook cria OUTRO payload
 * pendente, que suspende de novo — loop infinito com o Suspense preso no
 * fallback (medido no gate de navegador: 101 payloads criados e resolvidos em
 * 12s na mesma rota, tela nunca pronta). Compartilhar a identidade faz a
 * segunda tentativa reencontrar o payload ja resolvido e commitar.
 *
 * A rejeicao continua sendo o unico caso em que reutilizar congelaria um erro
 * para sempre — e so nela a identidade e descartada.
 */
export function createRetryableLazySource<Props extends object>(
  loader: LazyLoader<Props>,
): RetryableLazySource<Props> {
  let current: LazyExoticComponent<ComponentType<Props>> | null = null;
  let rejected = false;
  return {
    acquire() {
      if (!current || rejected) {
        rejected = false;
        current = lazy(() =>
          loader().catch((error: unknown) => {
            rejected = true;
            throw error;
          }),
        );
      }
      return current;
    },
  };
}

/**
 * A module-level lazy wrapper normally keeps a rejected payload forever. This
 * wrapper acquires a shared identity per mount — stable while the loader
 * succeeds (see `createRetryableLazySource`), fresh after a rejection — so
 * remounting an error boundary is a real retry without the infinite-suspense
 * loop of a per-mount payload.
 */
export function retryableLazyComponent<Props extends object>(
  loader: LazyLoader<Props>,
): ComponentType<Props> {
  const source = createRetryableLazySource(loader);
  function RetryableLazyComponent(props: Props) {
    const [Component] = useState(source.acquire);
    return createElement(Component, props);
  }
  RetryableLazyComponent.displayName = "RetryableLazyComponent";
  return RetryableLazyComponent;
}
