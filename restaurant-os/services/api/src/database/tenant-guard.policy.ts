import { createHash } from 'node:crypto';

export type TenantGuardMode = 'off' | 'log' | 'canary' | 'enforce';
export type TenantGuardAction = 'observe' | 'enforce';
export type TenantContextSource =
  | 'http-jwt'
  | 'public-store'
  /**
   * O portal do entregador por link: o tenant vem da LINHA do token que o
   * motoboy apresentou, nunca da URL. Estrito como `public-store`, e pelo
   * mesmo motivo — a credencial e apresentada por um visitante anonimo.
   */
  | 'courier-run'
  | 'partner-api'
  | 'provider-webhook'
  | 'kafka'
  | 'internal'
  | 'test';

export type TenantGuardCanaryScope = Readonly<{
  tenantId: string;
  branchId: string | null;
  action: TenantGuardAction;
}>;

export type TenantGuardCanaryConfig = Readonly<{
  version: 1;
  changeId: string;
  scopes: readonly TenantGuardCanaryScope[];
  scopeHash: string;
}>;

export type TenantGuardSelection = Readonly<{
  action: TenantGuardAction;
  source: TenantContextSource;
  matched: 'global' | 'default' | 'tenant' | 'branch' | 'public-forced';
  scopeHash: string;
  changeId: string | null;
}>;

const CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHANGE_ID = /^[A-Z0-9][A-Z0-9._-]{7,63}$/;
const MAX_CANARY_JSON_BYTES = 8_192;
const MAX_CANARY_SCOPES = 32;
const GLOBAL_SCOPE_HASH = 'sha256:global';
const OBSERVE_SCOPE_HASH = 'sha256:observe';

type CanaryJson = {
  version: 1;
  change_id: string;
  scopes: Array<{
    tenant_id: string;
    branch_id?: string;
    action: TenantGuardAction;
  }>;
};

export class TenantGuardCanaryConfigurationError extends Error {
  readonly code = 'TENANT_GUARD_CANARY_CONFIG_INVALID';

  constructor() {
    super('TENANT_GUARD_CANARY_CONFIG_INVALID');
    this.name = 'TenantGuardCanaryConfigurationError';
  }
}

export class InvalidTenantGuardModeError extends Error {
  constructor(readonly configured: string | undefined) {
    super(
      'TENANT_GUARD_MODE_INVALID_FOR_PRODUCTION: producao exige ' +
        'TENANT_GUARD_MODE=canary ou enforce.',
    );
    this.name = 'InvalidTenantGuardModeError';
  }
}

export function isCanonicalTenantUuid(value: string): boolean {
  return CANONICAL_UUID.test(value);
}

export function resolveTenantGuardMode(
  configured: string | undefined,
  nodeEnvironment: string | undefined,
): TenantGuardMode {
  if (nodeEnvironment === 'production') {
    if (configured !== 'canary' && configured !== 'enforce') {
      throw new InvalidTenantGuardModeError(configured);
    }
    return configured;
  }
  if (
    configured === 'off' ||
    configured === 'log' ||
    configured === 'canary' ||
    configured === 'enforce'
  ) {
    return configured;
  }
  return 'enforce';
}

/**
 * Parser deliberadamente fechado: chaves duplicadas/desconhecidas, casing e
 * UUIDs nao canonicos sao recusados. A ordem de `scopes` e normalizada antes
 * do hash; o hash, e nunca os IDs, e o identificador operacional que pode
 * aparecer em logs, metricas e registro de frota.
 */
export function parseTenantGuardCanaryConfig(
  raw: string | undefined,
): TenantGuardCanaryConfig {
  if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_CANARY_JSON_BYTES) {
    throw new TenantGuardCanaryConfigurationError();
  }

  let parsed: unknown;
  try {
    assertNoDuplicateJsonObjectKeys(raw);
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new TenantGuardCanaryConfigurationError();
  }
  if (!isPlainObject(parsed)) throw new TenantGuardCanaryConfigurationError();
  assertExactKeys(parsed, ['change_id', 'scopes', 'version']);
  const changeId = parsed.change_id;
  if (
    parsed.version !== 1 ||
    typeof changeId !== 'string' ||
    !CHANGE_ID.test(changeId)
  ) {
    throw new TenantGuardCanaryConfigurationError();
  }
  if (
    !Array.isArray(parsed.scopes) ||
    parsed.scopes.length === 0 ||
    parsed.scopes.length > MAX_CANARY_SCOPES
  ) {
    throw new TenantGuardCanaryConfigurationError();
  }

  const scopes: TenantGuardCanaryScope[] = [];
  const targets = new Set<string>();
  const tenantScopeKinds = new Map<string, 'tenant' | 'branch'>();
  let enforceCount = 0;
  for (const candidate of parsed.scopes) {
    if (!isPlainObject(candidate)) {
      throw new TenantGuardCanaryConfigurationError();
    }
    const hasBranch = Object.prototype.hasOwnProperty.call(
      candidate,
      'branch_id',
    );
    assertExactKeys(
      candidate,
      hasBranch
        ? ['action', 'branch_id', 'tenant_id']
        : ['action', 'tenant_id'],
    );
    const tenantId = candidate.tenant_id;
    const branchId = hasBranch ? candidate.branch_id : null;
    const action = candidate.action;
    if (
      typeof tenantId !== 'string' ||
      (branchId !== null && typeof branchId !== 'string') ||
      !isCanonicalTenantUuid(tenantId) ||
      (branchId !== null && !isCanonicalTenantUuid(branchId)) ||
      (action !== 'observe' && action !== 'enforce')
    ) {
      throw new TenantGuardCanaryConfigurationError();
    }
    const target = `${tenantId}\0${branchId ?? ''}`;
    if (targets.has(target)) throw new TenantGuardCanaryConfigurationError();
    targets.add(target);
    const scopeKind = branchId === null ? 'tenant' : 'branch';
    const existingScopeKind = tenantScopeKinds.get(tenantId);
    if (existingScopeKind && existingScopeKind !== scopeKind) {
      // Sem overlap, a ausencia de branch nunca consegue cair no scope de
      // tenant e contornar o fail-closed da coorte de filial selecionada.
      throw new TenantGuardCanaryConfigurationError();
    }
    tenantScopeKinds.set(tenantId, scopeKind);
    if (action === 'enforce') enforceCount += 1;
    scopes.push({ tenantId, branchId, action });
  }
  // Uma rodada de canario tem exatamente um blast radius selecionado.
  if (enforceCount !== 1) throw new TenantGuardCanaryConfigurationError();

  scopes.sort((left, right) => {
    const leftKey = `${left.tenantId}:${left.branchId ?? ''}:${left.action}`;
    const rightKey = `${right.tenantId}:${right.branchId ?? ''}:${right.action}`;
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  const canonical: CanaryJson = {
    version: 1,
    change_id: String(parsed.change_id),
    scopes: scopes.map((scope) => ({
      tenant_id: scope.tenantId,
      ...(scope.branchId ? { branch_id: scope.branchId } : {}),
      action: scope.action,
    })),
  };
  const scopeHash = `sha256:${createHash('sha256')
    .update(JSON.stringify(canonical), 'utf8')
    .digest('hex')}`;
  return Object.freeze({
    version: 1,
    changeId: canonical.change_id,
    scopes: Object.freeze(scopes.map((scope) => Object.freeze({ ...scope }))),
    scopeHash,
  });
}

export class TenantGuardPolicy {
  readonly mode: TenantGuardMode;
  private readonly canary: TenantGuardCanaryConfig | null;

  constructor(input: {
    configuredMode: string | undefined;
    nodeEnvironment: string | undefined;
    canaryScopes: string | undefined;
  }) {
    this.mode = resolveTenantGuardMode(
      input.configuredMode,
      input.nodeEnvironment,
    );
    this.canary =
      this.mode === 'canary'
        ? parseTenantGuardCanaryConfig(input.canaryScopes)
        : null;
  }

  select(input: {
    tenantId: string;
    branchId: string | null;
    source: TenantContextSource;
  }): TenantGuardSelection {
    if (
      this.mode === 'canary' &&
      (!isCanonicalTenantUuid(input.tenantId) ||
        (input.branchId !== null && !isCanonicalTenantUuid(input.branchId)))
    ) {
      throw new Error('TENANT_GUARD_SCOPE_IDENTIFIER_INVALID');
    }

    if (input.source === 'public-store' || input.source === 'courier-run') {
      return this.selection('enforce', input.source, 'public-forced');
    }
    if (this.mode === 'enforce') {
      return this.selection('enforce', input.source, 'global');
    }
    if (this.mode !== 'canary' || !this.canary) {
      return this.selection('observe', input.source, 'global');
    }

    const exactBranch =
      input.branchId === null
        ? null
        : this.canary.scopes.find(
            (scope) =>
              scope.tenantId === input.tenantId &&
              scope.branchId === input.branchId,
          );
    if (exactBranch) {
      return this.selection(exactBranch.action, input.source, 'branch');
    }
    const exactTenant = this.canary.scopes.find(
      (scope) => scope.tenantId === input.tenantId && scope.branchId === null,
    );
    if (exactTenant) {
      return this.selection(exactTenant.action, input.source, 'tenant');
    }
    if (
      input.branchId === null &&
      this.canary.scopes.some(
        (scope) =>
          scope.tenantId === input.tenantId &&
          scope.branchId !== null &&
          scope.action === 'enforce',
      )
    ) {
      // Nao amplia um canario de filial para o tenant inteiro. O fluxo que nao
      // consegue provar branch fica indisponivel ate receber binding correto.
      throw new Error('TENANT_GUARD_CANARY_BRANCH_CONTEXT_REQUIRED');
    }
    return this.selection('observe', input.source, 'default');
  }

  descriptor() {
    return {
      mode: this.mode,
      changeId: this.canary?.changeId ?? null,
      scopeHash:
        this.canary?.scopeHash ??
        (this.mode === 'enforce' ? GLOBAL_SCOPE_HASH : OBSERVE_SCOPE_HASH),
      scopeCount: this.canary?.scopes.length ?? 0,
    } as const;
  }

  canaryScopesForStartupValidation(): readonly TenantGuardCanaryScope[] {
    return this.canary?.scopes.map((scope) => ({ ...scope })) ?? [];
  }

  private selection(
    action: TenantGuardAction,
    source: TenantContextSource,
    matched: TenantGuardSelection['matched'],
  ): TenantGuardSelection {
    const descriptor = this.descriptor();
    return Object.freeze({
      action,
      source,
      matched,
      scopeHash: descriptor.scopeHash,
      changeId: descriptor.changeId,
    });
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * `JSON.parse` aceita last-write-wins para chaves duplicadas. Para uma policy
 * de seguranca isso torna o JSON revisado diferente do efetivamente aplicado.
 * Este parser estrutural percorre o texto cru e recusa duplicatas (inclusive
 * nomes equivalentes escritos com escapes) antes do parse tipado normal.
 */
function assertNoDuplicateJsonObjectKeys(raw: string): void {
  let cursor = 0;

  const fail = (): never => {
    throw new TenantGuardCanaryConfigurationError();
  };
  const skipWhitespace = () => {
    while (
      raw[cursor] === ' ' ||
      raw[cursor] === '\n' ||
      raw[cursor] === '\r' ||
      raw[cursor] === '\t'
    ) {
      cursor += 1;
    }
  };
  const parseString = (): string => {
    if (raw[cursor] !== '"') return fail();
    const start = cursor;
    cursor += 1;
    while (cursor < raw.length) {
      const character = raw[cursor];
      if (character === '"') {
        cursor += 1;
        try {
          const decoded = JSON.parse(raw.slice(start, cursor)) as unknown;
          return typeof decoded === 'string' ? decoded : fail();
        } catch {
          return fail();
        }
      }
      if (character === '\\') {
        cursor += 1;
        const escape = raw[cursor];
        if (escape === 'u') {
          const hex = raw.slice(cursor + 1, cursor + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return fail();
          cursor += 5;
          continue;
        }
        if (!escape || !'"\\/bfnrt'.includes(escape)) return fail();
        cursor += 1;
        continue;
      }
      if (!character || character.charCodeAt(0) < 0x20) return fail();
      cursor += 1;
    }
    return fail();
  };
  const parsePrimitive = () => {
    const remaining = raw.slice(cursor);
    const literal = /^(?:true|false|null)/.exec(remaining)?.[0];
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(
      remaining,
    )?.[0];
    const token = literal ?? number;
    if (!token) return fail();
    cursor += token.length;
  };
  const parseValue = (): void => {
    skipWhitespace();
    if (raw[cursor] === '{') return parseObject();
    if (raw[cursor] === '[') return parseArray();
    if (raw[cursor] === '"') {
      parseString();
      return;
    }
    parsePrimitive();
  };
  const parseObject = (): void => {
    cursor += 1;
    skipWhitespace();
    if (raw[cursor] === '}') {
      cursor += 1;
      return;
    }
    const keys = new Set<string>();
    while (cursor < raw.length) {
      skipWhitespace();
      const key = parseString();
      if (keys.has(key)) return fail();
      keys.add(key);
      skipWhitespace();
      if (raw[cursor] !== ':') return fail();
      cursor += 1;
      parseValue();
      skipWhitespace();
      if (raw[cursor] === '}') {
        cursor += 1;
        return;
      }
      if (raw[cursor] !== ',') return fail();
      cursor += 1;
    }
    return fail();
  };
  const parseArray = (): void => {
    cursor += 1;
    skipWhitespace();
    if (raw[cursor] === ']') {
      cursor += 1;
      return;
    }
    while (cursor < raw.length) {
      parseValue();
      skipWhitespace();
      if (raw[cursor] === ']') {
        cursor += 1;
        return;
      }
      if (raw[cursor] !== ',') return fail();
      cursor += 1;
    }
    return fail();
  };

  parseValue();
  skipWhitespace();
  if (cursor !== raw.length) fail();
}

function assertExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
) {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  if (
    actual.length !== canonical.length ||
    actual.some((key, index) => key !== canonical[index])
  ) {
    throw new TenantGuardCanaryConfigurationError();
  }
}
