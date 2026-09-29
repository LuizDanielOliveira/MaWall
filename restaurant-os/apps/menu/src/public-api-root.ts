/** Empty public configuration has the same first-party default as omission. */
export function publicApiRoot(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") || "/api";
}
