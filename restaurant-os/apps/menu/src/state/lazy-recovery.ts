import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
} from "react";

type PublicChunk =
  "BagDrawer" | "OrderPanel" | "StoreInfoDrawer" | "TableCheckoutScreen" | "CaptchaDialog" |
  "AddressStep" | "CheckoutScreen" | "DoneScreen" | "CardPaymentForm" | "OrdersScreen" | "CouponsScreen" | "AccountScreen" | "LoginScreen" | "ProductScreen" | "BuilderScreen" | "CartScreen" | "PixScreen" | "TrackingScreen" | "RateScreen" | "BranchSwitcher" | "WelcomeCouponPopup";

type RecoveryEnvironment = {
  origin: () => string | null;
  importModule: (url: string) => Promise<unknown>;
};

const environment: RecoveryEnvironment = {
  origin: () => globalThis.location?.origin ?? null,
  importModule: (url) => import(/* @vite-ignore */ url),
};

const failedLoads = new Set<() => void>();

/** Only the failed screen's own hashed JS asset can be imported again. */
export function failedChunkRetryUrl(
  error: unknown,
  chunk: PublicChunk,
  origin: string | null,
  attempt: number,
): string | null {
  if (!(error instanceof Error) || !origin) return null;
  const match = error.message.match(
    /^Failed to fetch dynamically imported module:\s*(https?:\/\/\S+)\s*$/,
  );
  if (!match) return null;
  try {
    const url = new URL(match[1]!);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      url.hash ||
      !new RegExp(`^/assets/${chunk}-[A-Za-z0-9_-]+\\.js$`).test(
        url.pathname,
      ) ||
      [...url.searchParams.keys()].some((key) => key !== "mawall_retry")
    )
      return null;
    url.searchParams.set("mawall_retry", String(attempt));
    return url.href;
  } catch {
    return null;
  }
}

/** Called only by the error screen's explicit retry, never by a timer. */
export function retryFailedLazyImports(): void {
  for (const retry of [...failedLoads]) retry();
}

/**
 * React.lazy caches rejections. Replacing only the failed lazy instance lets
 * the boundary retry without reloading the App and losing its checkout draft.
 * A same-origin hashed asset gets a fresh module URL for a failed fetch; no
 * script source, CSP exception, arbitrary URL, or payment action is involved.
 */
export function recoverableLazy<
  Module,
  // Same component constraint used by React.lazy.
  T extends ComponentType<any>,
>(
  load: () => Promise<Module>,
  select: (module: Module) => T,
  chunk: PublicChunk,
  runtime: RecoveryEnvironment = environment,
): ComponentType<ComponentProps<T>> {
  let failure: unknown;
  let retryUrl: string | null = null;
  let attempts = 0;
  const retry = () => {
    failedLoads.delete(retry);
    retryUrl = failedChunkRetryUrl(
      failure,
      chunk,
      runtime.origin(),
      ++attempts,
    );
    failure = undefined;
    Current = makeLazy();
  };
  const makeLazy = () =>
    lazy(async () => {
      try {
        const module = retryUrl
          ? ((await runtime.importModule(retryUrl)) as Module)
          : await load();
        return { default: select(module) };
      } catch (error) {
        failure = error;
        failedLoads.add(retry);
        throw error;
      }
    });
  let Current = makeLazy();
  return function RecoverableScreen(props: ComponentProps<T>) {
    return createElement(Current, props);
  };
}
