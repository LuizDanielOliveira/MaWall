import type { SafeAuthErrorMessageOptions } from "./auth-error-message.js";

/** The detailed safe formatter is needed only after failure; chunk failure uses local copy. */
export async function safeAuthErrorMessage(
  error: unknown,
  options: SafeAuthErrorMessageOptions,
): Promise<string> {
  try {
    const formatter = await import("./auth-error-message.js");
    return formatter.safeAuthErrorMessage(error, options);
  } catch {
    return options.fallback;
  }
}
