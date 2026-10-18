import {
  createElement,
  lazy,
  useCallback,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from "react";

export type LazyModule<Props extends object> = {
  default: ComponentType<Props>;
};
export type LazyLoader<Props extends object> = () => Promise<LazyModule<Props>>;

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

/*
 * UMA TELA JA CARREGADA NAO VOLTA A TELA DE ABERTURA QUANDO A ARVORE REMONTA.
 *
 * Trocar fuso, moeda ou idioma remonta o app (`app/settings-context.tsx`,
 * `key={regionKey}`). O `LazyScreen` de `app/App.tsx` criava um `React.lazy`
 * novo a cada montagem, e um lazy novo SUSPENDE mesmo com o modulo ja em
 * memoria: o `fallback` — a tela de abertura — piscava ~330 ms no meio do
 * painel, para quem gravou e para todo aparelho da filial que recebeu a troca
 * (verificacao de 11/10/2026, B2). O lazy que ja RESOLVEU fica guardado por
 * carregador e e reaproveitado na remontagem: nao ha o que esperar, entao nao
 * ha `fallback`. Guarda-se o TIPO do componente, nunca o estado: props e
 * estado nascem de novo a cada montagem. Um lazy pendente ou rejeitado nunca
 * entra aqui — a primeira carga e o "tentar de novo" continuam exatamente
 * como eram.
 *
 * Mora aqui, e nao em `App.tsx`, para ter teste proprio
 * (`retryable-lazy-screen.behavior.test.mjs`): `App.tsx` e a raiz de toda
 * rota e importa o app inteiro.
 */
const settledLazyStates = new WeakMap<object, unknown>();

/** O estado do lazy de `loader`: o que ja resolveu e o MESMO entre montagens. */
export function settledLazyState<Props extends object>(
  loader: LazyLoader<Props>,
): RetryableLazyState<Props> {
  const settled = settledLazyStates.get(loader) as
    RetryableLazyState<Props> | undefined;
  if (settled) return settled;
  const remembering: LazyLoader<Props> = () =>
    loader().then((module) => {
      settledLazyStates.set(loader, state);
      return module;
    });
  const state = createRetryableLazyState(remembering);
  return state;
}

/**
 * A tela preguicosa de uma rota: reaproveita o que ja carregou e sabe tentar
 * de novo. "Tentar de novo" esquece o que estava guardado para o carregador e
 * pede o modulo outra vez (um lazy rejeitado nunca e reaproveitado).
 */
export function useSettledLazyScreen<Props extends object>(
  loader: LazyLoader<Props>,
): { screen: RetryableLazyState<Props>; retry: () => void } {
  const [screen, setScreen] = useState(() => settledLazyState(loader));
  const retry = useCallback(
    () =>
      setScreen((current) => {
        settledLazyStates.delete(loader);
        return retryLazyState(current, loader);
      }),
    [loader],
  );
  return { screen, retry };
}

export type RetryableLazySource<Props extends object> = {
  acquire: () => LazyExoticComponent<ComponentType<Props>>;
  /** Explicitly discard a rejected payload; pending and resolved loads stay shared. */
  retry: () => void;
};

const rejectedLazyRetries = new WeakMap<Error, () => void>();

/** Resets only the failed source captured by an error boundary. */
export function retryRejectedLazy(error: unknown): void {
  if (!(error instanceof Error)) return;
  const retry = rejectedLazyRetries.get(error);
  rejectedLazyRetries.delete(error);
  retry?.();
}

/**
 * Keep the same lazy identity until an explicit retry, INCLUDING after rejection.
 * React must revisit the rejected payload to throw it to the error boundary:
 * https://react.dev/reference/react/lazy#parameters
 * Replacing it during acquire makes every suspended mount start another pending
 * load, so neither success nor failure can ever reach a committed boundary.
 */
export function createRetryableLazySource<Props extends object>(
  loader: LazyLoader<Props>,
): RetryableLazySource<Props> {
  let current: LazyExoticComponent<ComponentType<Props>> | null = null;
  let rejected = false;
  return {
    acquire() {
      if (!current) {
        const component = lazy(() =>
          Promise.resolve()
            .then(loader)
            .catch((reason: unknown) => {
              rejected = true;
              // An envelope per source keeps two loaders rejecting the SAME Error
              // independent. It also makes string/null rejections retryable without
              // a strong global map of arbitrary rejection values.
              const error = new Error(
                reason instanceof Error
                  ? reason.message
                  : typeof reason === "string"
                    ? reason
                    : "Lazy module failed to load",
                { cause: reason },
              );
              if (reason instanceof Error) {
                error.name = reason.name;
                error.stack = reason.stack;
              }
              rejectedLazyRetries.set(error, () => {
                // An old boundary must not invalidate a later successful retry.
                if (current !== component) return;
                current = null;
                rejected = false;
              });
              throw error;
            }),
        );
        current = component;
      }
      return current;
    },
    retry() {
      if (!rejected) return;
      current = null;
      rejected = false;
    },
  };
}

/** Shared across mounts; only an explicit boundary retry/reset drops a failure. */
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
