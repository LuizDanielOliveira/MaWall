import type { PrintFeedWatchStatus } from "./api";

export const PRINT_FEED_DEVICE_KEY: string;
export const PRINT_FEED_FALLBACK_INTERVAL_MS: number;

/** O que a tela pode afirmar sobre a impressao automatica desta filial. */
export type PrintFeedWatchTone =
  | "unknown"
  | "printing-here"
  | "printing-elsewhere"
  | "unattended";

export type PrintFeedWatchReading = {
  tone: PrintFeedWatchTone;
  watchers: number;
  unattendedSinceMs: number | null;
  /** `true` so quando a leitura FALHOU; ambiente sem espelho nao e falha. */
  degraded: boolean;
};

export function readPrintFeedDeviceId(storage: Storage | null | undefined): string;

export function describePrintFeedWatch(
  status: PrintFeedWatchStatus | null | undefined,
  deviceId: string,
): PrintFeedWatchReading;

export function printFeedHeartbeatInterval(
  status: PrintFeedWatchStatus | null | undefined,
): number;
