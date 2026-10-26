export const OCR_ASSET_BASE: string;
export const OCR_LIMITS: Readonly<{
  bytes: number;
  pixels: number;
  timeoutMs: number;
}>;
export function validateOcrFile(file: File): void;
export function inspectOcrDimensions(
  file: File,
): Promise<{ width: number; height: number }>;
export function recognizeMenuImage(
  file: File,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: { progress: number; recognizing: boolean }) => void;
    timeoutMs?: number;
  },
): Promise<string>;
