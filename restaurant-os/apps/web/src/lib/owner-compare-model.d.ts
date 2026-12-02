export type OwnerCompareKind = "up" | "down" | "equal" | "fresh" | "none";

export type OwnerCompare = {
  kind: OwnerCompareKind;
  /** Inteiro positivo (o sentido esta em `kind`); `null` em `fresh` e `none`. */
  percent: number | null;
  /** Chave em `owner.compare.*`; `null` quando nao ha o que comparar. */
  key: string | null;
  /** Chave da referencia ("da sexta passada", "dos 7 dias anteriores"); entra como `ref`. */
  refKey: string | null;
  refParams: { count?: number };
};

export type OwnerCompareInput = {
  period: "today" | "7d" | "30d";
  currentCents: number;
  previousCents: number;
  referenceStart?: string | null;
  timeZone?: string;
  withTime?: boolean;
};

/** O minimo de `SalesPace` (`owner/api/pace-api.ts`) que a comparacao le. */
export type OwnerComparePace = {
  period: "today" | "7d" | "30d";
  timeZone: string;
  current: { totalCents: number };
  previous: { totalUntilSameTimeCents: number; buckets: Array<{ start: string }> };
};

export function localWeekday(iso: string | null | undefined, timeZone?: string): number | null;
export function comparePercent(currentCents: number, previousCents: number): number | null;
export function compareCopy(input: OwnerCompareInput): OwnerCompare;
export function paceCompare(
  pace: OwnerComparePace | null | undefined,
  options?: { withTime?: boolean },
): OwnerCompare;
