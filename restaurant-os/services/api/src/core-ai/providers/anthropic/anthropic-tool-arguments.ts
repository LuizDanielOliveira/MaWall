import type { AiJsonSchema } from '../ai-provider.port';

/**
 * Valida sem coercoes o mesmo dialeto que toClaudeJsonSchema envia: objetos
 * fechados (mesmo sem additionalProperties na origem), enums por tipo e null
 * como ramo proprio da uniao. Nao altera os argumentos usados no replay.
 */
export function validateToolArguments(
  value: unknown,
  schema: AiJsonSchema,
): boolean {
  return validate(value, schema, new Set<object>());
}

function validate(
  value: unknown,
  schema: AiJsonSchema,
  ancestors: Set<object>,
): boolean {
  const types = typeof schema.type === 'string' ? [schema.type] : schema.type;
  return types.some((type) => {
    if (!matchesType(value, type)) return false;
    if (type === 'null') return true;
    if (schema.enum) {
      const allowed = schema.enum.filter((item) => matchesType(item, type));
      if (allowed.length && !allowed.some((item) => item === value))
        return false;
    }
    if (type !== 'object' && type !== 'array') return true;
    const object = value as object;
    if (ancestors.has(object)) return false;
    ancestors.add(object);
    try {
      if (type === 'array') {
        if (!schema.items) return true;
        for (const item of value as unknown[])
          if (!validate(item, schema.items, ancestors)) return false;
        return true;
      }
      const record = value as Record<string, unknown>;
      const properties = schema.properties ?? {};
      if (
        (schema.required ?? []).some(
          (name) => !Object.prototype.hasOwnProperty.call(record, name),
        )
      )
        return false;
      return Object.keys(record).every(
        (name) =>
          Object.prototype.hasOwnProperty.call(properties, name) &&
          validate(record[name], properties[name], ancestors),
      );
    } finally {
      ancestors.delete(object);
    }
  });
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object': {
      if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
      const prototype: unknown = Object.getPrototypeOf(value);
      return prototype === Object.prototype || prototype === null;
    }
    default:
      return false;
  }
}
