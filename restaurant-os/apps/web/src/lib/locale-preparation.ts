/** A cancelled/previous branch load must never open the new branch boot gate. */
export function prepareBranchLocale(options: {
  locale: string;
  load: (locale: string) => Promise<void>;
  ready: (locale: string) => void;
  failed: (error: unknown) => void;
}) {
  let active = true;
  void Promise.resolve()
    .then(() => options.load(options.locale))
    .then(
      () => {
        if (active) options.ready(options.locale);
      },
      (error: unknown) => {
        if (active) options.failed(error);
      },
    );
  return () => {
    active = false;
  };
}
