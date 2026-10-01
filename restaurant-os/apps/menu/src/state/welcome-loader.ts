import { failedChunkRetryUrl } from './lazy-recovery.ts';

/** A silent prefetch and the mounted popup share one load; failed loads may be retried. */
export function createWelcomeLoader<Module>(
  initial: () => Promise<Module>,
  retryImport: (url: string) => Promise<Module>,
  origin: () => string | null,
) {
  let module: Module | undefined;
  let pending: Promise<Module> | null = null;
  let prefetch: Promise<boolean> | null = null;
  let failure: unknown;
  let attempt = 0;
  const load = (): Promise<Module> => {
    if (pending) return pending;
    const retryUrl = failure ? failedChunkRetryUrl(failure, 'WelcomeCouponPopup', origin(), ++attempt) : null;
    pending = Promise.resolve().then(() => retryUrl ? retryImport(retryUrl) : initial()).then(value => {
      module = value; failure = undefined; return value;
    }).catch(error => { failure = error; pending = null; throw error; });
    return pending;
  };
  return {
    load,
    current: () => module,
    prefetch(): Promise<boolean> {
      if (!prefetch) prefetch = load().then(() => true, () => { prefetch = null; return false; });
      return prefetch;
    },
  };
}
