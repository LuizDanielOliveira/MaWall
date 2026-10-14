import { rumSampleRate, type RumEnvironment } from "./rum-policy.ts";
import type { RumSender } from "./rum";

const RUM_BOOT_TIMEOUT_MS = 1000;
type RumRuntime = Pick<typeof import("./rum"), "armRum">;

/** Await before first render; optional telemetry never holds boot indefinitely. */
export function prepareRum(
  send: RumSender,
  env: RumEnvironment,
  options: {
    load?: () => Promise<RumRuntime>;
    timeoutMs?: number;
  } = {},
): Promise<void> {
  if (rumSampleRate(env) === 0) return Promise.resolve();
  const load = options.load ?? (() => import("./rum"));
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      finished = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(finish, options.timeoutMs ?? RUM_BOOT_TIMEOUT_MS);
    // Deferring the call also handles a synchronous loader failure. A late
    // chunk must not install observers after the first-render checkpoint.
    void Promise.resolve().then(load).then((runtime) => {
      if (!finished) runtime.armRum(send, env as ImportMetaEnv);
    }).catch(() => undefined).finally(finish);
  });
}
