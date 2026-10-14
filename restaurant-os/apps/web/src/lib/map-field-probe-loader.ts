import type { installMapFieldProbe } from "./map-field-probe";

/** Keep optional measurement code out of the normal map route's dependency
 * graph; unmounting while its chunk loads must not install stale controls. */
export function loadMapFieldProbe(
  options: Parameters<typeof installMapFieldProbe>[0],
) {
  if (!options.enabled) return () => {};
  let mounted = true;
  let dispose: (() => void) | null = null;
  void import("./map-field-probe")
    .then((module) => {
      if (mounted) dispose = module.installMapFieldProbe(options);
    })
    .catch(() => {
      /* Optional diagnostics cannot interrupt delivery operations. */
    });
  return () => {
    mounted = false;
    dispose?.();
  };
}
