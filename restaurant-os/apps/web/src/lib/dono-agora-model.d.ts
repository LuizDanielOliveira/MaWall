import type { OwnerCan, OwnerHome, OwnerNeed } from "../dono/contract";
import type { DonoPhrase } from "./dono-stores-model";
import type { DonoRegion } from "./dono-time";

export const DONO_STALE_STAMP_MS: number;

export function ageLine(updatedAtMs: number | null | undefined, nowMs: number, region: DonoRegion): DonoPhrase | null;
export function offlineLine(updatedAtMs: number | null | undefined, region: DonoRegion): DonoPhrase;

export type DonoAgoraBlocks = {
  stores: boolean;
  need: boolean;
  sales: boolean;
  live: boolean;
  hot: boolean;
  yesterday: boolean;
  opens: boolean;
};
export type DonoAgoraView = {
  mode: "loading" | "ready" | "error" | "offline" | "denied";
  stamp: DonoPhrase | null;
  retry: boolean;
  afterHours: boolean;
  oldDay: boolean;
  blocks: DonoAgoraBlocks;
};
export function agoraView(input: {
  home: {
    data?: OwnerHome | null;
    status?: string;
    isFetching?: boolean;
    isError?: boolean;
    dataUpdatedAt?: number;
  };
  can: Partial<OwnerCan> | null | undefined;
  online: boolean;
  deviceNowMs: number;
  serverNowMs: number;
  region: DonoRegion;
}): DonoAgoraView;

export function salesTitle(view: Pick<DonoAgoraView, "oldDay">, data: Pick<OwnerHome, "day">, region: DonoRegion): DonoPhrase;
export function compareLine(data: Pick<OwnerHome, "sales" | "day"> | null | undefined): DonoPhrase | null;
export function liveLines(live: OwnerHome["live"] | null | undefined): {
  main: DonoPhrase;
  late: DonoPhrase | null;
  active: number;
  lateCount: number;
};
export function hotLine(hot: OwnerHome["hot"] | null | undefined): DonoPhrase | null;
export function yesterdayLines(
  data: Pick<OwnerHome, "yesterday" | "day"> | null | undefined,
): { cents: number; orders: DonoPhrase; compare: DonoPhrase | null } | null;
export function opensLine(open: OwnerHome["open"] | null | undefined, nowMs: number, region: DonoRegion): DonoPhrase;

export type DonoNeedRoute = { folha: "lojas"; loja: string | null } | { folha: "aviso"; aviso: string | null };
export function needAction(need: OwnerNeed): { key: string; route: DonoNeedRoute };
export function needRows(need: OwnerHome["need"] | null | undefined): {
  rows: Array<{
    id: string;
    title: string;
    detail: string;
    severity: OwnerNeed["severity"];
    since: string;
    action: { key: string; route: DonoNeedRoute };
  }>;
  more: DonoPhrase | null;
  empty: boolean;
};
export function copyAgeDays(data: Pick<OwnerHome, "day"> | null | undefined, serverNowMs: number, timeZone: string): number | null;
