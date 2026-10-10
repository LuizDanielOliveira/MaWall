/**
 * The only place that names the motion worker. Vite turns this exact
 * `new Worker(new URL(...), { type: "module" })` into its own asset
 * (`assets/login-motion.worker-<hash>.js`), kept out of the entry and of the
 * PWA precache (pwa-policy.mjs); the login asks for it only after the poster
 * painted and the browser went idle.
 */
export function createMotionWorker(): Worker {
  return new Worker(new URL("./login-motion.worker.js", import.meta.url), {
    type: "module",
    name: "login-motion",
  });
}
