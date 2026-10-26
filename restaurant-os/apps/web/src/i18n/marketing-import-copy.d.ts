export function marketingImportCopy(
  key: string,
  values?: Record<string, unknown>,
  language?: string,
): string;
export function subscribeImportLanguage(listener: () => void): () => void;
export function importLanguage(): string;
