const SHAPE = /^account:v1:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCustomerContextRef = (value: unknown): value is string => typeof value === 'string' && SHAPE.test(value);
/** Identity is frozen with the command; a session supplies proof, never replacement identity. */
export function customerContextOf(snapshot: string): string | null {
  const row = JSON.parse(snapshot) as Record<string, unknown>;
  if (row.customerContextRef === undefined) return null;
  if (!isCustomerContextRef(row.customerContextRef) || row.orderProtocol !== 'v5') throw new TypeError('customer:context');
  return row.customerContextRef;
}
