/** Decimal factor entered by the owner, converted without float rounding. */
export function parseBuilderMultiplier(input: string): number | null {
  const match = /^(\d{1,2})(?:[.,](\d{1,4}))?$/.exec(input.trim());
  if (!match) return null;
  const bps =
    Number(match[1]) * 10000 + Number((match[2] ?? "").padEnd(4, "0"));
  return bps >= 2500 && bps <= 100000 ? bps : null;
}
