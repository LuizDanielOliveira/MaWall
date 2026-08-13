export class SyntheticMonitorError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = "SyntheticMonitorError";
    this.code = code;
  }
}

export function asSyntheticError(error) {
  if (error instanceof SyntheticMonitorError) return error;
  const causeCode =
    error && typeof error === "object" && typeof error.code === "string"
      ? error.code
      : null;
  return new SyntheticMonitorError(
    causeCode && /^[A-Z0-9_]{1,64}$/.test(causeCode)
      ? causeCode
      : "SYNTHETIC_MONITOR_FAILED",
    "Synthetic monitor failed.",
    { cause: error },
  );
}
