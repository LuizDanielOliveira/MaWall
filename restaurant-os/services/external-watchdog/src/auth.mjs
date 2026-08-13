/** Constant-work comparison for the single ingest/scrape Bearer. */
export function authorized(request, expected) {
  const value = request.headers.get("authorization") ?? "";
  const actual = value.startsWith("Bearer ") ? value.slice(7) : "";
  const left = new TextEncoder().encode(actual);
  const right = new TextEncoder().encode(expected);
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}
