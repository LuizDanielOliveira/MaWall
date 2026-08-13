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

/**
 * A module-level lazy wrapper normally keeps a rejected payload forever. This
 * wrapper creates that payload per mount, so remounting an error boundary is a
 * real retry even when the JavaScript module containing the wrapper is cached.
 */
export function retryableLazyComponent<Props extends object>(
  loader: LazyLoader<Props>,
): ComponentType<Props> {
  function RetryableLazyComponent(props: Props) {
    const [Component] = useState(() => lazy(loader));
    return createElement(Component, props);
  }
  RetryableLazyComponent.displayName = "RetryableLazyComponent";
  return RetryableLazyComponent;
}
