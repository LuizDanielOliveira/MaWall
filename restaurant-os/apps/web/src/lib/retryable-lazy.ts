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
          Promise.resolve().then(loader).catch((reason: unknown) => {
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
