export type MarketingArtErrorCode = "overflow" | "fonts" | "image";

/** Translate private renderer failures into a closed set of operator-facing codes. */
export function classifyMarketingArtError(error: unknown): MarketingArtErrorCode {
  try {
    if (error instanceof Error) {
      const message = error.message;
      if (message === "text-overflow") return "overflow";
      if (message === "fonts") return "fonts";
    }
  } catch {
    // Even an unreadable error must use the generic, localized recovery path.
  }
  return "image";
}
