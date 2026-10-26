export type ImportRow = {
  id: string;
  name: string;
  price: string;
  category: string;
  description: string;
  selected: boolean;
  reviewed: boolean;
};
export type ImportPayload = Readonly<{
  name: string;
  priceCents: number;
  description?: string;
  categoryId?: string;
  type: "SIMPLE";
  isActive: false;
  isAvailable: false;
}>;
export const IMPORT_LIMITS: Readonly<{
  textBytes: number;
  items: number;
  batch: number;
  name: number;
  description: number;
  category: number;
}>;
export function importNameKey(value: unknown): string;
export function unsafeImportText(value: string): boolean;
export function parseImportPrice(value: unknown): number | null;
export function parseMenuImport(input: string): ImportRow[];
export function validateImportRow(
  row: ImportRow,
  catalog: readonly { name: string }[],
  rows: readonly ImportRow[],
): string[];
export function buildImportPayload(
  row: ImportRow,
  categories: readonly { id: string; name: string }[],
): ImportPayload;
