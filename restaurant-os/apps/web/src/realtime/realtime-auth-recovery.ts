export type RealtimeAuthError = { code?: string; message?: string };

/** One cookie revalidation and reconnect per expiry, reset by server ACK only. */
export function createRealtimeAuthRecovery(options: {
  revalidate: () => Promise<boolean>;
  connect: () => void;
  isConnected: () => boolean;
}) {
  let state: "open" | "expired" | "blocked" = "open";
  let disconnected = false;
  let validated = false;
  let attempted = false;
  let disposed = false;
  let pending: Promise<void> | null = null;
  // Server-initiated disconnects that carried no auth error, since the last
  // server ACK. Each one costs an HTTP revalidation and one reconnect; a
  // server that keeps bouncing a freshly validated socket without saying why
  // is a defect, and after this many rounds the tab stops trying.
  let unexplainedBounces = 0;
  const MAX_UNEXPLAINED_BOUNCES = 3;

  const connectAfterValidation = () => {
    if (
      disposed ||
      state !== "expired" ||
      !disconnected ||
      !validated ||
      attempted
    )
      return;
    attempted = true;
    options.connect();
  };
  const revalidate = () => {
    if (pending || attempted || disposed || state !== "expired") return;
    pending = options
      .revalidate()
      .then((valid) => {
        if (disposed || state !== "expired") return;
        validated = valid;
        connectAfterValidation();
      })
      .catch(() => undefined)
      .finally(() => {
        pending = null;
      });
  };

  return {
    onError(error: RealtimeAuthError = {}) {
      if (
        error.code === "SESSION_EXPIRED" ||
        /sess[a\u00e3]o expirada/i.test(error.message ?? "")
      ) {
        if (state === "blocked") return;
        state = "expired";
        revalidate();
      } else if (
        error.code === "SESSION_REVOKED" ||
        error.code === "SUPPORT_SESSION_READ_ONLY" ||
        /sess[a\u00e3]o revogada|sess[a\u00e3]o de suporte/i.test(error.message ?? "")
      ) {
        state = "blocked";
        validated = false;
      }
    },
    onDisconnect(reason: string) {
      disconnected = true;
      // A SERVER-INITIATED DISCONNECT WITHOUT A PRIOR AUTH ERROR IS NOT A
      // VERDICT. The gateway emits `realtime.error` before every disconnect
      // it decides on auth grounds (expired, revoked, support session), so a
      // bare "io server disconnect" is the API closing its sockets on a
      // deploy or a token that was already expired at connect time. Socket.IO
      // never reconnects on its own after that reason, and until 06/09/2026
      // this machine went `blocked` for the life of the tab: every deploy
      // left every open tab without push until F5, and "Sincronizar agora"
      // refused to try. Treat it exactly like an expiry: one HTTP
      // revalidation, then one reconnect — a dead session fails the HTTP
      // check and stays down, a live one comes back without a gesture.
      if (reason === "io server disconnect") {
        if (state === "open") {
          unexplainedBounces += 1;
          if (unexplainedBounces > MAX_UNEXPLAINED_BOUNCES) {
            state = "blocked";
            validated = false;
            return;
          }
          state = "expired";
          revalidate();
          return;
        }
        if (state === "expired" && attempted && !pending) {
          // Our own reconnect got bounced again before the server ACKed it:
          // another round, under the same cap.
          unexplainedBounces += 1;
          if (unexplainedBounces > MAX_UNEXPLAINED_BOUNCES) {
            state = "blocked";
            validated = false;
            return;
          }
          attempted = false;
          validated = false;
          revalidate();
          return;
        }
      }
      connectAfterValidation();
    },
    onAuthorizationVerified() {
      // If the expiry's HTTP request failed transiently, a later periodic /me
      // can restore push without a user gesture. Ignore older in-flight reads
      // while the expiry's own revalidation is pending.
      if (pending || disposed || state !== "expired" || attempted) return;
      validated = true;
      connectAfterValidation();
    },
    onAcknowledged() {
      if (disposed || state === "blocked") return;
      state = "open";
      disconnected = false;
      attempted = false;
      validated = false;
      unexplainedBounces = 0;
    },
    reconnect() {
      if (disposed || state === "blocked" || options.isConnected()) return;
      if (state === "expired") {
        revalidate();
        return;
      }
      options.connect();
    },
    dispose() {
      disposed = true;
    },
  };
}
