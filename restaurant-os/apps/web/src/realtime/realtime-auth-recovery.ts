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
      // Unknown server rejection is not evidence of recoverable expiration.
      if (reason === "io server disconnect" && state === "open")
        state = "blocked";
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
