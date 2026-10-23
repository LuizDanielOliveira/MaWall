import type { AdapterCommand } from './contracts/integration-adapter';

/** Internal bounded-work limit, not a declared limit of the partner API. */
export const CATALOG_COMMAND_BATCH_LIMIT = 100;
export const CATALOG_BATCH_COMMAND_TYPES = [
  'UPDATE_CATALOG_ITEM_PRICE',
  'PAUSE_CATALOG_ITEM',
  'RESUME_CATALOG_ITEM',
] as const;
export const CATALOG_OPTION_COMMAND_TYPES = [
  'UPDATE_CATALOG_OPTION_PRICE',
  'PAUSE_CATALOG_OPTION',
  'RESUME_CATALOG_OPTION',
] as const;
export const CATALOG_MUTATION_COMMAND_TYPES = [
  ...CATALOG_BATCH_COMMAND_TYPES,
  ...CATALOG_OPTION_COMMAND_TYPES,
  'PUBLISH_CATALOG_ITEM',
] as const;
export function isCatalogMutationCommand(type: string): boolean {
  return (CATALOG_MUTATION_COMMAND_TYPES as readonly string[]).includes(type);
}

export function catalogCommandBatchId(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return null;
  const value = (payload as Record<string, unknown>).catalogBatchId;
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
    ? value
    : null;
}

export function isCatalogBatchCommand(type: string): boolean {
  return (CATALOG_BATCH_COMMAND_TYPES as readonly string[]).includes(type);
}

export function validCatalogCommandBatch(
  commands: readonly AdapterCommand[],
): boolean {
  const first = commands[0];
  const batchId = catalogCommandBatchId(first?.payload);
  return (
    commands.length > 0 &&
    commands.length <= CATALOG_COMMAND_BATCH_LIMIT &&
    !!batchId &&
    isCatalogBatchCommand(first.type) &&
    commands.every(
      (command) =>
        command.type === first.type &&
        catalogCommandBatchId(command.payload) === batchId &&
        !!command.externalId &&
        !!command.idempotencyKey,
    ) &&
    new Set(commands.map((command) => command.externalId)).size ===
      commands.length &&
    new Set(commands.map((command) => command.idempotencyKey)).size ===
      commands.length
  );
}
