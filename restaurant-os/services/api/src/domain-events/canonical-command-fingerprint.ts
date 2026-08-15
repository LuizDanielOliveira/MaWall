import { createHash } from 'node:crypto';

/**
 * Versao do contrato de serializacao, nao da funcao SHA-256. Qualquer mudanca
 * que altere o texto canonico precisa incrementar este numero antes do deploy.
 */
export const COMMAND_FINGERPRINT_VERSION = 1 as const;

export type CommandFingerprintOptions = {
  /**
   * JSON pointers de arrays cujo significado e conjunto/multiconjunto. Arrays
   * preservam ordem por padrao; a excecao precisa ser deliberada por comando.
   * Use `*` para o indice, por exemplo o pointer composto pelos segmentos
   * `items`, `*` e `modifierIds`.
   */
  unorderedArrayPaths?: readonly string[];
};

export type CommandFingerprintInput = {
  tenantId: string;
  branchId?: string | null;
  scope: string;
  actorId?: string | null;
  payload: unknown;
};

export type CommandFingerprint = {
  version: typeof COMMAND_FINGERPRINT_VERSION;
  digest: string;
};

/**
 * Cria a identidade semantica de um comando sem persistir o payload em claro.
 * Tenant, particao de filial, escopo e ator fazem parte do envelope para que a
 * mesma chave nunca atravesse uma fronteira de autorizacao por acidente.
 */
export function createCommandFingerprint(
  input: CommandFingerprintInput,
  options: CommandFingerprintOptions = {},
): CommandFingerprint {
  const tenantId = requiredIdentity(input.tenantId, 'tenantId');
  const scope = requiredIdentity(input.scope, 'scope');
  const branchId = optionalIdentity(input.branchId, 'branchId');
  const actorId = optionalIdentity(input.actorId, 'actorId');
  const payload = canonicalizeCommand(input.payload, options);
  const envelope = JSON.stringify({
    version: COMMAND_FINGERPRINT_VERSION,
    tenantId,
    branchId,
    scope,
    actorId,
    // `payload` ja e canonico. Mantemos como string para que nenhuma segunda
    // serializacao reintroduza ordem de propriedades dependente do runtime.
    payload,
  });

  return {
    version: COMMAND_FINGERPRINT_VERSION,
    digest: createHash('sha256').update(envelope).digest('hex'),
  };
}

/**
 * Serializacao JSON canonica e estrita. Objetos sao ordenados por chave;
 * arrays preservam ordem salvo declaracao explicita; valores fora do dominio
 * JSON sao rejeitados em vez de silenciosamente desaparecer do fingerprint.
 */
export function canonicalizeCommand(
  value: unknown,
  options: CommandFingerprintOptions = {},
): string {
  const unorderedPaths = new Set(
    (options.unorderedArrayPaths ?? []).map(normalizePointer),
  );
  const active = new Set<object>();

  return serialize(value, '', unorderedPaths, active, false);
}

function serialize(
  value: unknown,
  pointer: string,
  unorderedPaths: ReadonlySet<string>,
  active: Set<object>,
  arrayElement: boolean,
): string {
  if (value === null) return 'null';

  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) {
        throw new TypeError(
          `Valor numerico nao finito em ${display(pointer)}.`,
        );
      }
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case 'undefined':
      if (arrayElement) return 'null';
      throw new TypeError(
        `Undefined nao e um comando JSON em ${display(pointer)}.`,
      );
    case 'bigint':
    case 'function':
    case 'symbol':
      throw new TypeError(
        `Tipo ${typeof value} nao e um comando JSON em ${display(pointer)}.`,
      );
    case 'object':
      break;
  }

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) {
      throw new TypeError(`Data invalida em ${display(pointer)}.`);
    }
    return JSON.stringify(value.toISOString());
  }
  if (ArrayBuffer.isView(value)) {
    throw new TypeError(`Objeto nao JSON em ${display(pointer)}.`);
  }

  // Semantica identica ao JSON de rede: um objeto que declara a propria
  // projecao JSON (Prisma Decimal, value objects) serializa por ela, exatamente
  // como JSON.stringify faria com a resposta HTTP. Sem isto, o receipt
  // idempotente caminhava pelas propriedades internas do Decimal e derrubava
  // com TypeError toda mutacao cujo RESULTADO contem um campo Decimal —
  // `PUT /floor-maps/:id/layout` devolvia 500 em TODA gravacao de planta.
  // O guard de ciclo continua fechado: um toJSON que devolve o proprio objeto
  // e rejeitado como referencia circular em vez de recursar para sempre.
  const toJson = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJson === 'function') {
    if (active.has(value)) {
      throw new TypeError(`Referencia circular em ${display(pointer)}.`);
    }
    active.add(value);
    try {
      return serialize(
        toJson.call(value),
        pointer,
        unorderedPaths,
        active,
        arrayElement,
      );
    } finally {
      active.delete(value);
    }
  }

  if (active.has(value)) {
    throw new TypeError(`Referencia circular em ${display(pointer)}.`);
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      const childPointer = `${pointer}/*`;
      const entries = value.map((entry) =>
        serialize(entry, childPointer, unorderedPaths, active, true),
      );
      if (unorderedPaths.has(pointer || '/')) entries.sort(compareCanonical);
      return `[${entries.join(',')}]`;
    }

    const prototype = Object.getPrototypeOf(value) as {
      constructor?: { name?: string };
    } | null;
    const constructorName = prototype?.constructor?.name;
    // DTOs do Nest sao instancias de classe porque ValidationPipe usa
    // `transform: true`; suas propriedades enumeraveis continuam sendo o JSON
    // real do comando. Colecoes/binarios, ao contrario, virariam `{}` e
    // colidiriam silenciosamente, por isso falham fechado.
    if (
      constructorName &&
      ['Map', 'Set', 'WeakMap', 'WeakSet', 'RegExp', 'ArrayBuffer'].includes(
        constructorName,
      )
    ) {
      throw new TypeError(`Objeto nao JSON em ${display(pointer)}.`);
    }

    const record = value as Record<string, unknown>;
    const fields: string[] = [];
    for (const key of Object.keys(record).sort(compareCanonical)) {
      const entry = record[key];
      // Igual ao JSON de rede: propriedade ausente e `undefined` nao sao dois
      // comandos distintos. Em arrays, undefined vira null conforme JSON.
      if (entry === undefined) continue;
      const childPointer = `${pointer}/${escapePointerSegment(key)}`;
      fields.push(
        `${JSON.stringify(key)}:${serialize(
          entry,
          childPointer,
          unorderedPaths,
          active,
          false,
        )}`,
      );
    }
    return `{${fields.join(',')}}`;
  } finally {
    active.delete(value);
  }
}

function requiredIdentity(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new TypeError(`${field} vazio no fingerprint.`);
  return normalized;
}

function optionalIdentity(
  value: string | null | undefined,
  field: string,
): string | null {
  if (value === null || value === undefined) return null;
  const normalized = value.trim();
  if (!normalized) throw new TypeError(`${field} vazio no fingerprint.`);
  return normalized;
}

function normalizePointer(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === '/') return '/';
  if (!trimmed.startsWith('/')) {
    throw new TypeError(`JSON pointer invalido para array sem ordem: ${value}`);
  }
  return trimmed.replace(/\/$/, '');
}

function escapePointerSegment(value: string): string {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

function display(pointer: string): string {
  return pointer || '/';
}

function compareCanonical(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
