import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TenantContextService } from './tenant-context.service';
import type { TenantGuardMode } from './tenant-guard.policy';
export {
  InvalidTenantGuardModeError,
  resolveTenantGuardMode,
} from './tenant-guard.policy';
export type { TenantGuardMode } from './tenant-guard.policy';

/**
 * S1 fase 2 — enforcement de isolamento de tenant em RUNTIME, por construção.
 *
 * Complementa o gate AST (scripts/check-tenant-query-scoping.mjs): o gate trava
 * a FORMA das queries no CI; esta extensão valida o COMPORTAMENTO em produção.
 *
 * Política deliberada (zero falso-positivo, aplicável hoje):
 * - CONTRADIÇÃO é bloqueada: query com tenantId explícito ≠ tenant autenticado,
 *   ou linha retornada pertencendo a outro tenant.
 * - ESCRITA (update/delete/upsert/updateMany/deleteMany) passa por pre-flight:
 *   uma sonda na mesma conexão/tx pergunta ANTES do efeito se o alvo cruza
 *   tenant.
 *   Em enforce a violação lança sem tocar o banco; em modo estrito o where das
 *   escritas de conjunto ainda é reescopado por construção, como rede.
 * - MODELO GLOBAL no topo com include/select tem o RESULTADO varrido: filho
 *   tenant-scoped de outro tenant é violação de resultado.
 * - AUSÊNCIA de contexto em modelo tenant-scoped é bloqueada. Jobs globais
 *   precisam entrar por `SystemScope` allowlisted; não existe passthrough.
 * - SQL bruto também é interceptado: `TenantScope` precisa aparecer como valor
 *   parametrizado e trabalho global precisa de `SystemScope` auditado.
 */

/**
 * - `args`: contradição explícita nos argumentos (tenantId ≠ contexto).
 * - `result`: linha de outro tenant apareceu no resultado.
 * - `write`: o pre-flight viu que uma ESCRITA alcançaria linha de outro tenant
 *   — detectado ANTES do efeito, nos dois modos, para a série não mudar de
 *   significado quando o modo mudar.
 */
export type TenantGuardViolationKind =
  'args' | 'result' | 'write' | 'scope' | 'raw';

/**
 * Contadores em NIVEL DE MODULO, pela mesma razao do AsyncLocalStorage do
 * TenantContextService: o guard e instalado no construtor do PrismaService, que
 * specs e workers criam manualmente fora do container de DI. Injetar o
 * MetricsService aqui acoplaria a camada de dados a de observabilidade e
 * quebraria esses caminhos. O MetricsService LE daqui no render.
 *
 * Em produção o boot aceita somente `canary` ou `enforce`. O contador permanece
 * necessário para alertar cada bloqueio e, no controle `observe` do canário ou
 * em staging/local `log`, medir violações sem depender de logs avulsos.
 */
const violationCounters = new Map<string, number>();
const actionCounters = new Map<string, number>();

/** Limite de cardinalidade: modelo x operacao x tipo e finito e conhecido. */
const MAX_VIOLATION_SERIES = 512;

export function recordTenantGuardViolation(
  model: string,
  operation: string,
  kind: TenantGuardViolationKind,
) {
  const key = `${model}\0${operation}\0${kind}`;
  const current = violationCounters.get(key);
  if (current === undefined && violationCounters.size >= MAX_VIOLATION_SERIES) {
    return;
  }
  violationCounters.set(key, (current ?? 0) + 1);
}

export function readTenantGuardViolations(): Array<{
  model: string;
  operation: string;
  kind: TenantGuardViolationKind;
  count: number;
}> {
  return [...violationCounters.entries()]
    .map(([key, count]) => {
      const [model, operation, kind] = key.split('\0');
      return {
        model,
        operation,
        kind: kind as TenantGuardViolationKind,
        count,
      };
    })
    .sort((a, b) =>
      `${a.model}:${a.operation}:${a.kind}`.localeCompare(
        `${b.model}:${b.operation}:${b.kind}`,
      ),
    );
}

/** Apenas para specs: zera o acumulado entre casos. */
export function resetTenantGuardViolations() {
  violationCounters.clear();
  actionCounters.clear();
}

export function recordTenantGuardAction(action: 'observe' | 'enforce') {
  actionCounters.set(action, (actionCounters.get(action) ?? 0) + 1);
}

export function readTenantGuardActions(): Array<{
  action: 'observe' | 'enforce';
  count: number;
}> {
  return (['observe', 'enforce'] as const).map((action) => ({
    action,
    count: actionCounters.get(action) ?? 0,
  }));
}

/**
 * Passagens SEM contexto de tenant (worker/seed/boot) sobre modelos
 * tenant-scoped. Não é violação: é a superfície que o guard deliberadamente
 * NÃO cobre — e que a decisão de `enforce` precisa enxergar dimensionada.
 * Mesmo racional de módulo-level dos contadores de violação.
 */
const passthroughCounters = new Map<string, number>();

export function recordTenantGuardPassthrough(model: string, operation: string) {
  const key = `${model} ${operation}`;
  const current = passthroughCounters.get(key);
  if (
    current === undefined &&
    passthroughCounters.size >= MAX_VIOLATION_SERIES
  ) {
    return;
  }
  passthroughCounters.set(key, (current ?? 0) + 1);
}

export function readTenantGuardPassthroughs(): Array<{
  model: string;
  operation: string;
  count: number;
}> {
  return [...passthroughCounters.entries()]
    .map(([key, count]) => {
      const [model, operation] = key.split(' ');
      return { model, operation, count };
    })
    .sort((a, b) =>
      `${a.model}:${a.operation}`.localeCompare(`${b.model}:${b.operation}`),
    );
}

/** Apenas para specs: zera o acumulado entre casos. */
export function resetTenantGuardPassthroughs() {
  passthroughCounters.clear();
}

export class TenantIsolationViolationError extends Error {
  constructor(
    readonly model: string,
    readonly operation: string,
    readonly kind: TenantGuardViolationKind,
  ) {
    super(
      `TENANT_ISOLATION_VIOLATION ${model}.${operation} (${kind}): a query ` +
        'tocou dados de outro tenant no contexto de uma requisição autenticada.',
    );
    this.name = 'TenantIsolationViolationError';
  }
}

export class TenantScopeRequiredError extends Error {
  constructor(
    readonly model: string,
    readonly operation: string,
  ) {
    super(
      `TENANT_SCOPE_REQUIRED ${model}.${operation}: use TenantScope ou ` +
        'SystemScope allowlisted antes de acessar dados tenant-scoped.',
    );
    this.name = 'TenantScopeRequiredError';
  }
}

export class RawSqlTenantScopeError extends Error {
  constructor(
    readonly operation: string,
    readonly reason: string,
  ) {
    super(`RAW_SQL_TENANT_SCOPE_REQUIRED ${operation}: ${reason}`);
    this.name = 'RawSqlTenantScopeError';
  }
}

export class InheritedTenantScopeError extends Error {
  constructor(
    readonly model: string,
    readonly operation: string,
  ) {
    super(
      `INHERITED_TENANT_SCOPE_VIOLATION ${model}.${operation}: ` +
        'a relação pai não pertence integralmente ao TenantScope ativo.',
    );
    this.name = 'InheritedTenantScopeError';
  }
}

/** Modelos tenant-scoped, da mesma fonte de verdade do gate AST. */
export function loadTenantScopedModels(): Set<string> {
  const candidates = [
    join(__dirname, '..', '..', 'prisma', 'tenant-isolation.contract.json'),
    join(process.cwd(), 'prisma', 'tenant-isolation.contract.json'),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const contract = JSON.parse(readFileSync(path, 'utf8')) as {
      scopeClasses?: Record<string, string[]>;
    };
    const models = new Set<string>();
    for (const klass of ['tenant', 'branchRequired', 'branchOptional']) {
      for (const model of contract.scopeClasses?.[klass] ?? []) {
        models.add(model);
      }
    }
    return models;
  }
  throw new Error(
    'tenant-isolation.contract.json não encontrado — o guard de tenant não pode subir cego.',
  );
}

export type InheritedTenantScopeEdge = {
  relation: string;
  foreignKey: string;
  target: string;
};

export type InheritedTenantScopes = Map<
  string,
  readonly InheritedTenantScopeEdge[]
>;

/**
 * Modelos de join/filhos sem `tenantId` próprio herdam o dono por relações
 * obrigatórias. O mapa é parte do contrato: deixar um modelo `inherited` sem
 * caminho seria apenas renomear o antigo passthrough.
 */
export function loadInheritedTenantScopes(): InheritedTenantScopes {
  const candidates = [
    join(__dirname, '..', '..', 'prisma', 'tenant-isolation.contract.json'),
    join(process.cwd(), 'prisma', 'tenant-isolation.contract.json'),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const contract = JSON.parse(readFileSync(path, 'utf8')) as {
      scopeClasses?: { inherited?: string[] };
      inheritedScopes?: Record<string, InheritedTenantScopeEdge[]>;
    };
    const inherited = contract.scopeClasses?.inherited ?? [];
    const configured = contract.inheritedScopes ?? {};
    const missing = inherited.filter(
      (model) =>
        !Array.isArray(configured[model]) || configured[model].length < 1,
    );
    const extra = Object.keys(configured).filter(
      (model) => !inherited.includes(model),
    );
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(
        `TENANT_INHERITED_SCOPE_CONTRACT_INVALID missing=${missing.join(',')} extra=${extra.join(',')}`,
      );
    }
    const scopes: InheritedTenantScopes = new Map();
    for (const model of inherited) {
      const edges = configured[model];
      if (
        edges.some(
          (edge) =>
            !edge ||
            !edge.relation?.trim() ||
            !edge.foreignKey?.trim() ||
            !edge.target?.trim(),
        )
      ) {
        throw new Error(`TENANT_INHERITED_SCOPE_EDGE_INVALID model=${model}`);
      }
      scopes.set(model, edges);
    }
    return scopes;
  }
  throw new Error(
    'tenant-isolation.contract.json não encontrado — escopos herdados não podem subir cegos.',
  );
}

/**
 * Varre os argumentos coletando valores EXPLÍCITOS de tenantId (raso e em
 * where/data aninhados, formas equals/in). Profundidade limitada: o objetivo é
 * pegar contradições diretas, não interpretar a álgebra inteira do Prisma.
 */
export function collectExplicitTenantIds(
  value: unknown,
  depth = 0,
  out: string[] = [],
): string[] {
  if (depth > 6 || value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const item of value) collectExplicitTenantIds(item, depth + 1, out);
    return out;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'tenantId') {
      if (typeof entry === 'string') out.push(entry);
      else if (entry && typeof entry === 'object') {
        const filter = entry as { equals?: unknown; in?: unknown };
        if (typeof filter.equals === 'string') out.push(filter.equals);
        if (Array.isArray(filter.in)) {
          for (const item of filter.in) {
            if (typeof item === 'string') out.push(item);
          }
        }
      }
      continue;
    }
    collectExplicitTenantIds(entry, depth + 1, out);
  }
  return out;
}

/**
 * Operações cujo resultado É composto por linhas do modelo — as únicas em que a
 * checagem de resultado tem o que inspecionar.
 *
 * Ficam de fora `count`, `aggregate`, `groupBy`, `createMany`, `updateMany` e
 * `deleteMany`: elas devolvem escalar ou `{ count }`, onde não existe linha para
 * conferir, e em que `select` significa outra coisa (reprojetar mudaria o
 * formato da resposta).
 */
const ROW_RETURNING_OPERATIONS = new Set([
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'findUnique',
  'findUniqueOrThrow',
  'create',
  'createManyAndReturn',
  'update',
  'updateManyAndReturn',
  'upsert',
  'delete',
]);

/**
 * Garante que `tenantId` volte do banco mesmo quando o call site pediu uma
 * projeção que o esconde (`select` sem a coluna, ou `omit` com ela).
 *
 * Sem isto o guard tinha um bypass trivial e de alto alcance: a checagem de
 * resultado só reconhece contradição se a linha CHEGAR com `tenantId`, então
 * `select: { name: true }` — a forma normal de ler em serviço real — apagava a
 * evidência e a linha de outro tenant saía do data layer INCLUSIVE em `enforce`.
 * Com `omit: { tenantId: true }` vazava a linha inteira (e-mail, hash de senha)
 * menos a única coluna que denunciaria o vazamento.
 *
 * Todo modelo tenant-scoped do contrato tem a coluna escalar `tenantId`, então a
 * reprojeção é sempre válida. A coluna injetada é retirada da resposta antes de
 * devolver: o guard observa, não altera o contrato de quem consulta.
 */
export function projectTenantIdForGuard(args: unknown): {
  args: unknown;
  injected: boolean;
} {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { args, injected: false };
  }
  const record = args as Record<string, unknown>;

  const select = record.select;
  if (select && typeof select === 'object' && !Array.isArray(select)) {
    const projection = select as Record<string, unknown>;
    if (projection.tenantId === true) return { args, injected: false };
    return {
      args: { ...record, select: { ...projection, tenantId: true } },
      injected: true,
    };
  }

  const omit = record.omit;
  if (omit && typeof omit === 'object' && !Array.isArray(omit)) {
    const hidden = omit as Record<string, unknown>;
    if (hidden.tenantId !== true) return { args, injected: false };
    const kept = { ...hidden };
    delete kept.tenantId;
    const next = { ...record };
    if (Object.keys(kept).length > 0) next.omit = kept;
    else delete next.omit;
    return { args: next, injected: true };
  }

  return { args, injected: false };
}

/**
 * Operações de escrita em CONJUNTO: devolvem `{ count }` (ou linhas, no caso
 * de updateManyAndReturn), o `where` é um filtro arbitrário e o efeito é
 * destrutivo. Eram o pior buraco do guard: cruzavam tenant por id em silêncio.
 */
const SET_WRITE_OPERATIONS = new Set([
  'updateMany',
  'updateManyAndReturn',
  'deleteMany',
]);

/**
 * Escritas de linha ÚNICA (where unique): a checagem de resultado as pegava,
 * mas só DEPOIS de o banco ter gravado. O pre-flight move a decisão para antes
 * do efeito.
 */
const UNIQUE_WRITE_OPERATIONS = new Set(['update', 'delete', 'upsert']);

const UNIQUE_READ_OPERATIONS = new Set(['findUnique', 'findUniqueOrThrow']);

const FILTERED_OPERATIONS = new Set([
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

const CREATE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
]);

const RAW_SQL_OPERATIONS = new Set([
  '$queryRaw',
  '$queryRawUnsafe',
  '$executeRaw',
  '$executeRawUnsafe',
]);

/**
 * Sondas pré-efeito, executadas no client base ou na transação corrente.
 * Capability privada impede recursão quando o tx também carrega o guard.
 * Falha de sonda NUNCA derruba a query: devolve "não sei" e o guard cai no
 * comportamento antigo (checagem de resultado), que continua como rede.
 */
export type TenantGuardProbes = {
  /** Tenant dono da linha apontada por um where unique; null = não achada/indisponível. */
  readRowTenant: (model: string, where: unknown) => Promise<string | null>;
  /** O alcance deste where inclui linha FORA do tenant? false = não/indisponível. */
  hasForeignRows: (
    model: string,
    where: unknown,
    tenantId: string,
  ) => Promise<boolean>;
  /** Confirma que cada FK explícita de um filho herdado pertence ao tenant. */
  inheritedParentsBelongToTenant: (
    edges: readonly InheritedTenantScopeEdge[],
    data: unknown,
    tenantId: string,
    requireEveryEdge: boolean,
  ) => Promise<boolean>;
};

/**
 * Capability privada das sondas. Quando o client resolvido e um
 * `TransactionClient` que ja carrega esta extensao, a leitura da sonda volta a
 * passar pelo hook. Ela precisa executar uma unica vez, sem reaplicar o guard
 * sobre uma consulta que o proprio guard acabou de construir.
 *
 * O token e a funcao que o instala nao sao exportados: call sites da aplicacao
 * nao conseguem desligar o guard. O contexto dura somente durante a Promise da
 * leitura interna e nao alcanca a query original do consumidor.
 */
const INTERNAL_PROBE_CAPABILITY = Symbol('tenant-guard-internal-probe');
const internalProbeContext = new AsyncLocalStorage<symbol>();

function runInternalProbe<TResult>(
  operation: () => Promise<TResult>,
): Promise<TResult> {
  // PrismaPromise e lazy: retornar o thenable diretamente encerraria o `run`
  // antes da assimilacao de `.then`, e a sonda reentraria no guard sem token.
  return internalProbeContext.run(
    INTERNAL_PROBE_CAPABILITY,
    async () => await operation(),
  );
}

/** Hooks standalone (unit specs) rodam sem client: sondas inertes. */
const INERT_PROBES: TenantGuardProbes = {
  readRowTenant: () => Promise.resolve(null),
  hasForeignRows: () => Promise.resolve(false),
  inheritedParentsBelongToTenant: () => Promise.resolve(true),
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resolve o client no instante da leitura. Fora de transação ele é o client
 * base; dentro de callback interativo é o próprio transaction client, para
 * enxergar pais ainda não commitados sem trocar de conexão.
 */
export function createPrismaClientProbes(
  resolveClient: () => unknown,
): TenantGuardProbes {
  const delegateFor = (model: string) => {
    // Regra do Prisma Client: propriedade = nome do modelo com a primeira
    // letra minúscula. Delegate ausente => sonda indisponível, nunca erro.
    const property = model.charAt(0).toLowerCase() + model.slice(1);
    const client = resolveClient();
    if (!isPlainObject(client)) return undefined;
    const delegate = client[property];
    return isPlainObject(delegate)
      ? (delegate as Record<string, (args: unknown) => Promise<unknown>>)
      : undefined;
  };

  return {
    async readRowTenant(model, where) {
      const delegate = delegateFor(model);
      if (typeof delegate?.findUnique !== 'function') return null;
      try {
        const row = (await runInternalProbe(() =>
          delegate.findUnique({
            where,
            select: { tenantId: true },
          }),
        )) as { tenantId?: unknown } | null;
        return typeof row?.tenantId === 'string' ? row.tenantId : null;
      } catch {
        return null;
      }
    },
    async hasForeignRows(model, where, tenantId) {
      const delegate = delegateFor(model);
      if (typeof delegate?.findFirst !== 'function') return false;
      try {
        const row = await runInternalProbe(() =>
          delegate.findFirst({
            where: {
              AND: [isPlainObject(where) ? where : {}, { NOT: { tenantId } }],
            },
            select: { tenantId: true },
          }),
        );
        return row !== null && row !== undefined;
      } catch {
        return false;
      }
    },
    async inheritedParentsBelongToTenant(
      edges,
      data,
      tenantId,
      requireEveryEdge,
    ) {
      if (!isPlainObject(data)) return !requireEveryEdge;
      for (const edge of edges) {
        const foreignId = inheritedForeignId(data, edge);
        if (!foreignId) {
          if (requireEveryEdge) return false;
          continue;
        }
        const delegate = delegateFor(edge.target);
        if (typeof delegate?.findFirst !== 'function') return false;
        try {
          const parent = await runInternalProbe(() =>
            delegate.findFirst({
              where: { id: foreignId, tenantId },
              select: { id: true },
            }),
          );
          if (!parent) return false;
        } catch {
          return false;
        }
      }
      return true;
    },
  };
}

function inheritedForeignId(
  data: Record<string, unknown>,
  edge: InheritedTenantScopeEdge,
): string | null {
  const scalar = data[edge.foreignKey];
  if (typeof scalar === 'string' && scalar.trim()) return scalar.trim();
  const relation = data[edge.relation];
  if (!isPlainObject(relation) || !isPlainObject(relation.connect)) return null;
  const connect = relation.connect;
  if (typeof connect.id === 'string' && connect.id.trim()) {
    return connect.id.trim();
  }
  for (const value of Object.values(connect)) {
    if (!isPlainObject(value)) continue;
    if (typeof value.id === 'string' && value.id.trim()) return value.id.trim();
  }
  return null;
}

/**
 * Reescopa o `where` de uma operação de conjunto por construção:
 * `AND: [where original, { tenantId }]`. Dentro do próprio tenant o resultado
 * é idêntico; linha de outro tenant simplesmente sai do alcance do efeito.
 */
export function withTenantScopedWhere(
  args: unknown,
  tenantId: string,
): unknown {
  const record = isPlainObject(args) ? { ...args } : {};
  const where = isPlainObject(record.where) ? record.where : {};
  return { ...record, where: { AND: [where, { tenantId }] } };
}

/**
 * `findUnique`/`update`/`delete` exigem que ao menos uma chave única permaneça
 * no topo do `where`. Mesclar `tenantId` (em vez de embrulhar tudo em `AND`)
 * preserva essa forma e transforma id real de B em "não encontrado"/P2025,
 * nunca em leitura ou efeito cross-tenant.
 */
export function withTenantScopedUniqueWhere(
  args: unknown,
  tenantId: string,
): unknown {
  const record = isPlainObject(args) ? { ...args } : {};
  const where = isPlainObject(record.where) ? record.where : {};
  return { ...record, where: { ...where, tenantId } };
}

function inheritedRelationFilters(
  edges: readonly InheritedTenantScopeEdge[],
  tenantId: string,
) {
  return edges.map((edge) => ({
    [edge.relation]: { tenantId },
  }));
}

export function withInheritedTenantScopedWhere(
  args: unknown,
  edges: readonly InheritedTenantScopeEdge[],
  tenantId: string,
): unknown {
  const record = isPlainObject(args) ? { ...args } : {};
  const where = isPlainObject(record.where) ? record.where : {};
  return {
    ...record,
    where: { AND: [where, ...inheritedRelationFilters(edges, tenantId)] },
  };
}

export function withInheritedTenantScopedUniqueWhere(
  args: unknown,
  edges: readonly InheritedTenantScopeEdge[],
  tenantId: string,
): unknown {
  const record = isPlainObject(args) ? { ...args } : {};
  const where = isPlainObject(record.where) ? record.where : {};
  const andValue: unknown = where.AND;
  const existingAnd: unknown[] = Array.isArray(andValue)
    ? (andValue as unknown[])
    : andValue === undefined
      ? []
      : [andValue];
  return {
    ...record,
    where: {
      ...where,
      AND: [...existingAnd, ...inheritedRelationFilters(edges, tenantId)],
    },
  };
}

type RawSqlStatement = { text: string; values: unknown[] };

export type TenantRawSqlIntent =
  | 'advisory-lock'
  | 'local-statement-timeout'
  | 'local-lock-timeout'
  | 'read-only-transaction'
  | 'savepoint'
  | 'tenant-predicate';

function rawSqlStatement(
  operation: string,
  args: unknown,
): RawSqlStatement | null {
  if (operation.endsWith('Unsafe')) {
    if (!Array.isArray(args) || typeof args[0] !== 'string') return null;
    const values = args.slice(1);
    return {
      text: args[0].replace(/\$(\d+)/g, (_match, ordinal: string) => {
        const index = Number(ordinal) - 1;
        return index >= 0 && index < values.length
          ? rawMarker(index)
          : '__INVALID_PARAM__';
      }),
      values,
    };
  }

  const rawArgs: unknown[] | null = Array.isArray(args)
    ? (args as unknown[])
    : null;
  const candidate: unknown = rawArgs?.length === 1 ? rawArgs[0] : args;
  if (isPlainObject(candidate)) {
    const strings = candidate.strings;
    const values = candidate.values;
    if (Array.isArray(strings) && Array.isArray(values)) {
      return interleaveRawSql(strings, values);
    }
  }
  if (rawArgs && Array.isArray(rawArgs[0])) {
    return interleaveRawSql(rawArgs[0] as unknown[], rawArgs.slice(1));
  }
  return null;
}

function interleaveRawSql(
  strings: readonly unknown[],
  values: readonly unknown[],
): RawSqlStatement | null {
  if (
    strings.length !== values.length + 1 ||
    strings.some((entry) => typeof entry !== 'string')
  ) {
    return null;
  }
  let text = '';
  for (let index = 0; index < strings.length; index += 1) {
    text += strings[index] as string;
    if (index < values.length) text += rawMarker(index);
  }
  return { text, values: [...values] };
}

function rawMarker(index: number) {
  return `__TENANT_RAW_PARAM_${index}__`;
}

function normalizeRawSql(text: string) {
  return text.trim().replace(/\s+/g, ' ');
}

/**
 * COMENTARIO DE SQL NAO E SQL — e o classificador tratava os dois como a mesma
 * coisa.
 *
 * O QUE ACONTECEU. `cancelDelivery` de qualquer entrega com conta morria com
 * `RawSqlTenantScopeError`, um erro SEM mapeamento HTTP: o operador recebia 500
 * opaco onde o dominio tinha um 409 com codigo pronto para ele. A causa nao era
 * corrida nem falta de escopo — o SELECT de `PaymentCharge` que decide se o
 * cancelamento exige estorno PROVA seu tenant (`"tenantId" = <parametro igual ao
 * TenantScope ativo>`), mas carrega cinco linhas de comentario `--` explicando a
 * escolha dos trilhos. `hasTenantPredicate` recusava o statement inteiro por
 * causa delas, e a prova de tenant, que estava la, nunca era lida.
 *
 * POR QUE A RECUSA EXISTIA E POR QUE ELA NAO PODE SIMPLESMENTE SAIR.
 * `normalizeRawSql` troca `\n` por espaco. Depois disso um `-- x` parece
 * comentar o RESTO DO TEXTO, quando no PostgreSQL ele acaba no fim da LINHA.
 * Ou seja: o texto normalizado MENTE sobre o que esta comentado, e quem
 * classificasse em cima dele erraria para os dois lados. Recusar tudo era a
 * saida honesta enquanto ninguem soubesse separar codigo de comentario.
 *
 * POR QUE ISTO NAO AFROUXA NADA. Esta funcao devolve o que o PostgreSQL
 * REALMENTE executaria, e as verificacoes seguintes (`;`, `OR`/`UNION`,
 * predicado de tenant) continuam identicas, aplicadas a esse texto. Um `OR TRUE`
 * escondido num comentario deixa de reprovar (ele nunca executou); um `OR TRUE`
 * de verdade continua reprovando. Statement sem comentario nenhum sai daqui
 * byte a byte igual ao que entrou — o comportamento de hoje.
 *
 * FECHA FECHADO no que nao sabe tokenizar: literal ou bloco sem fechamento, e
 * `$` (dollar-quoting, ou parametro que sobrou solto). `null` significa "nao
 * classifico", e quem chama ja trata isso como recusa.
 */
function stripSqlComments(text: string): string | null {
  if (!text.includes('--') && !text.includes('/*')) return text;

  let output = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    // Literal e identificador citado sao TEXTO: `'--'` e `"a--b"` nao abrem
    // comentario nenhum, e apagar dali dentro inventaria um SQL que ninguem
    // escreveu. O escape das duas formas e a aspa dobrada.
    if (char === "'" || char === '"') {
      output += char;
      index += 1;
      let closed = false;
      while (index < text.length) {
        if (text[index] === char) {
          if (text[index + 1] === char) {
            output += char + char;
            index += 2;
            continue;
          }
          output += char;
          index += 1;
          closed = true;
          break;
        }
        output += text[index];
        index += 1;
      }
      if (!closed) return null;
      continue;
    }
    if (char === '$') return null;
    if (char === '-' && text[index + 1] === '-') {
      while (index < text.length && text[index] !== '\n') index += 1;
      // Espaco no lugar do comentario: sem ele `a--x\nAND b` viraria `aAND b` e
      // dois tokens separados no banco chegariam colados ao classificador.
      output += ' ';
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      // Bloco do PostgreSQL ANINHA; contar profundidade e o unico jeito de achar
      // o fechamento certo de `/* a /* b */ c */`.
      let depth = 0;
      while (index < text.length) {
        if (text[index] === '/' && text[index + 1] === '*') {
          depth += 1;
          index += 2;
          continue;
        }
        if (text[index] === '*' && text[index + 1] === '/') {
          depth -= 1;
          index += 2;
          if (depth === 0) break;
          continue;
        }
        index += 1;
      }
      if (depth !== 0) return null;
      output += ' ';
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

function isAdvisoryLockOnly(text: string): boolean {
  const normalized = normalizeRawSql(text);
  if (normalized.includes(';')) return false;
  const parameter = '__TENANT_RAW_PARAM_\\d+__(?:::[A-Za-z0-9_]+)?';
  const hashed = `hashtextextended\\(\\s*${parameter}\\s*,\\s*0\\s*\\)`;
  const key = `(?:${hashed}|${parameter})`;
  return (
    new RegExp(
      `^SELECT pg_(?:try_)?advisory_(?:xact_)?lock\\s*\\(\\s*${key}\\s*\\)` +
        `(?: IS NULL)?(?: AS (?:"?locked"?|"?acquired"?))?$`,
      'i',
    ).test(normalized) ||
    new RegExp(
      `^SELECT TRUE AS "?locked"? FROM pg_advisory_xact_lock\\s*\\(\\s*${key}\\s*\\)$`,
      'i',
    ).test(normalized)
  );
}

/**
 * Teto de tempo LOCAL à transação corrente (statement_timeout/lock_timeout), e nada além disso. As duas formas
 * aceitas (`SET LOCAL statement_timeout = '<duração literal>'` e
 * `SELECT set_config('statement_timeout', <duração>, true)`) não leem nem
 * escrevem linha de tenant nenhum. O nome do GUC é exigido no TEXTO do
 * statement: um `set_config` com nome dinâmico (p.ex. `search_path`)
 * redirecionaria tabelas inteiras e continua falhando fechado.
 */
function isLocalStatementTimeoutOnly(statement: RawSqlStatement): boolean {
  const normalized = normalizeRawSql(statement.text);
  if (normalized.includes(';')) return false;
  const duration = `\\d+(?:\\.\\d+)?\\s*(?:us|ms|s|min|h|d)?`;
  if (
    new RegExp(
      `^SET LOCAL (?:statement|lock)_timeout = '${duration}'$`,
      'i',
    ).test(normalized)
  ) {
    return true;
  }
  const match = new RegExp(
    `^SELECT set_config\\(\\s*'(?:statement|lock)_timeout'\\s*,\\s*` +
      `(?:'${duration}'|__TENANT_RAW_PARAM_(\\d+)__)\\s*,\\s*true\\s*\\)` +
      `(?: AS "?[A-Za-z_][A-Za-z0-9_]*"?)?$`,
    'i',
  ).exec(normalized);
  if (!match) return false;
  if (match[1] === undefined) return true;
  const value = statement.values[Number(match[1])];
  return (
    typeof value === 'string' &&
    new RegExp(`^${duration}$`, 'i').test(value.trim())
  );
}

/**
 * Controle de SAVEPOINT da transacao corrente, e nada alem disso.
 *
 * `SAVEPOINT x`, `RELEASE SAVEPOINT x` e `ROLLBACK TO SAVEPOINT x` nao leem nem
 * escrevem linha nenhuma: marcam um ponto da PROPRIA transacao e voltam a ele.
 * O que o `ROLLBACK TO` desfaz sao escritas que esta mesma transacao fez, cada
 * uma ja filtrada por este guard — a mesma leitura que libera
 * `SET TRANSACTION READ ONLY`.
 *
 * Existe pelo H-1 (16/11/2026): `writeChannelOrderIsolated` grava cada pedido
 * de canal num SAVEPOINT para que a falha de UM nao derrube o lote, e o webhook
 * do parceiro chega em TenantScope. Sem esta forma, o SAVEPOINT era recusado
 * ali e NENHUM pedido do webhook virava venda.
 *
 * Fecha fechado: nome literal (identificador simples, sem aspas e sem
 * parametro) e uma instrucao so. `ROLLBACK` e `COMMIT` sem `TO SAVEPOINT`
 * encerrariam a transacao inteira por baixo do Prisma e continuam recusados.
 */
function isSavepointControlOnly(statement: RawSqlStatement): boolean {
  if (statement.values.length > 0) return false;
  return /^(?:SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) [A-Za-z_][A-Za-z0-9_]*$/i.test(
    normalizeRawSql(statement.text),
  );
}

function hasTenantPredicate(statement: RawSqlStatement, tenantId: string) {
  const normalized = normalizeRawSql(statement.text);
  // Um classificador textual não deve fingir que entende álgebra SQL arbitrária.
  // Múltiplas instruções, comentários e operadores de conjunto são recusados.
  // `OR` também é fail-closed: mesmo com `tenantId = scope`, ele poderia abrir
  // um segundo ramo sem tenant (`tenantId = $1 OR TRUE`). Call sites que
  // precisam de disjunção devem mantê-la dentro do ORM ou de SystemScope.
  if (
    /;|--|\/\*|\*\//.test(normalized) ||
    /\b(?:OR|UNION|INTERSECT|EXCEPT)\b/i.test(normalized)
  ) {
    return false;
  }
  for (let index = 0; index < statement.values.length; index += 1) {
    if (statement.values[index] !== tenantId) continue;
    const marker = rawMarker(index);
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const column = '(?:(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)\\.)?"tenantId"';
    if (
      new RegExp(`${column}\\s*=\\s*${escaped}`, 'i').test(statement.text) ||
      new RegExp(`${escaped}\\s*=\\s*${column}`, 'i').test(statement.text)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Contrato explícito do SQL cru. Locks consultivos são aceitos somente quando
 * o statement inteiro é a chamada de lock; `statement_timeout` local segue a
 * mesma regra (o statement inteiro é o ajuste do teto de tempo desta
 * transação); SQL de dados precisa provar um predicado
 * `tenantId = <parâmetro exatamente igual ao TenantScope>`.
 * Um parâmetro decorativo ou um predicado anulável por OR/UNION nunca constitui
 * prova; composições que o classificador não demonstra seguras falham fechadas.
 */
export function resolveTenantRawSqlIntent(
  operation: string,
  args: unknown,
  tenantId: string,
): TenantRawSqlIntent | null {
  const parsed = rawSqlStatement(operation, args);
  if (!parsed) return null;
  // Os TRES classificadores enxergam o mesmo texto: o que o banco executa. Um
  // comentario tambem quebrava as ancoras `^...$` do advisory lock e do
  // statement_timeout, entao a limpeza mora aqui e nao dentro de um deles.
  const sanitizedText = stripSqlComments(parsed.text);
  if (sanitizedText === null) return null;
  const statement: RawSqlStatement = {
    text: sanitizedText,
    values: parsed.values,
  };
  if (isAdvisoryLockOnly(statement.text)) return 'advisory-lock';
  if (isLocalStatementTimeoutOnly(statement)) {
    return /\block_timeout\b/i.test(statement.text)
      ? 'local-lock-timeout'
      : 'local-statement-timeout';
  }
  // Narrowing the current transaction to read-only cannot change a tenant's
  // data. READ WRITE, session defaults, multi-statements and dynamic GUCs remain closed.
  if (
    normalizeRawSql(statement.text).toUpperCase() ===
    'SET TRANSACTION READ ONLY'
  )
    return 'read-only-transaction';
  if (isSavepointControlOnly(statement)) return 'savepoint';
  if (hasTenantPredicate(statement, tenantId)) return 'tenant-predicate';
  return null;
}

/**
 * Varredura recursiva do resultado atrás de QUALQUER objeto com `tenantId` de
 * outro tenant — o fechamento do include a partir de modelo global. Para no
 * primeiro achado; profundidade limitada porque resultado do Prisma é árvore.
 */
export function findForeignTenantId(
  value: unknown,
  tenantId: string,
  depth = 0,
): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  // Folhas conhecidas: Date não tem entradas; TypedArray/Buffer iteraria byte
  // a byte à toa.
  if (value instanceof Date || ArrayBuffer.isView(value)) return false;
  if (Array.isArray(value)) {
    return value.some((item) => findForeignTenantId(item, tenantId, depth + 1));
  }
  const record = value as Record<string, unknown>;
  if (typeof record.tenantId === 'string' && record.tenantId !== tenantId) {
    return true;
  }
  for (const entry of Object.values(record)) {
    if (findForeignTenantId(entry, tenantId, depth + 1)) return true;
  }
  return false;
}

export type QueryHookArgs = {
  model?: string;
  operation: string;
  args: unknown;
  query: (args: unknown) => Promise<unknown>;
};

export type TenantGuardOptions = {
  tenantContext: TenantContextService;
  mode: TenantGuardMode;
  scopedModels: Set<string>;
  inheritedScopes?: InheritedTenantScopes;
  logger?: Pick<Logger, 'error' | 'warn'>;
  /** Sondas pré-efeito; a extensão real injeta as do client/tx corrente. */
  probes?: TenantGuardProbes;
  /** Resolve o tx corrente somente para as sondas internas do guard. */
  probeClient?: () => unknown;
};

/** Exportado para os specs exercitarem o hook sem um PrismaClient real. */
export function createTenantGuardHook(options: TenantGuardOptions) {
  const { tenantContext, mode, scopedModels } = options;
  const inheritedScopes: InheritedTenantScopes =
    options.inheritedScopes ??
    new Map<string, readonly InheritedTenantScopeEdge[]>();
  const logger = options.logger ?? new Logger('TenantGuard');

  const violation = (
    model: string,
    operation: string,
    kind: TenantGuardViolationKind,
  ) => {
    // Conta ANTES de decidir o desfecho: em `enforce` a excecao interrompe o
    // fluxo, e a metrica precisa registrar a violacao nos dois modos para que a
    // serie temporal nao mude de significado quando o modo mudar.
    recordTenantGuardViolation(model, operation, kind);
    // Contador de PROCESSO (acima) alimenta metrica; contador de REQUISICAO
    // (abaixo) e o unico que um handler pode consultar sobre si mesmo. O
    // primeiro nao serve para isso: e compartilhado, tem teto de series e sob
    // concorrencia atribui a violacao a quem nao a causou.
    tenantContext.recordIsolationViolation();
    const action = tenantContext.shouldEnforce() ? 'enforce' : 'observe';
    recordTenantGuardAction(action);

    // `enforce` global vale para todo mundo; em `canary`, somente a selecao
    // imutavel calculada pela policy decide. A superficie publica anonima e
    // sempre forçada a `enforce` pela propria policy, nunca por override do
    // caller.
    if (mode === 'enforce' || action === 'enforce') {
      throw new TenantIsolationViolationError(model, operation, kind);
    }
    logger.error(
      JSON.stringify({
        event: 'tenant_guard_violation',
        model,
        operation,
        kind,
        mode,
      }),
    );
  };

  const probes = options.probes ?? INERT_PROBES;

  const guard = async ({ model, operation, args, query }: QueryHookArgs) => {
    // Somente `runInternalProbe`, fechado neste modulo, instala este token. A
    // sonda ja foi tenant-scoped pelo guard chamador e precisa chegar ao mesmo
    // tx sem recursar pela extensao. A query original nunca herda o contexto.
    if (internalProbeContext.getStore() === INTERNAL_PROBE_CAPABILITY) {
      return query(args);
    }

    // Fora de produção, `off` é um desligamento real e explícito. Produção
    // nunca alcança este ramo: `resolveTenantGuardMode` aceita apenas `canary`
    // ou `enforce` durante o boot de produção.
    if (mode === 'off') return query(args);

    const context = tenantContext.current();

    if (!model) {
      if (!RAW_SQL_OPERATIONS.has(operation)) return query(args);
      if (context?.scope?.kind === 'system') {
        return query(args);
      }
      const tenantId =
        context?.scope?.kind === 'tenant' ? context.scope.tenantId : null;
      if (!tenantId) {
        recordTenantGuardViolation('$raw', operation, 'scope');
        tenantContext.recordIsolationViolation();
        throw new RawSqlTenantScopeError(
          operation,
          'nenhum TenantScope ou SystemScope está ativo',
        );
      }
      if (!resolveTenantRawSqlIntent(operation, args, tenantId)) {
        recordTenantGuardViolation('$raw', operation, 'raw');
        tenantContext.recordIsolationViolation();
        throw new RawSqlTenantScopeError(
          operation,
          'o statement não declarou um intent raw seguro para o TenantScope ativo',
        );
      }
      return query(args);
    }

    const inheritedEdges = inheritedScopes.get(model);
    if (inheritedEdges) {
      if (context?.scope?.kind === 'system') {
        return query(args);
      }
      if (!context?.tenantId || context.scope?.kind !== 'tenant') {
        recordTenantGuardViolation(model, operation, 'scope');
        tenantContext.recordIsolationViolation();
        throw new TenantScopeRequiredError(model, operation);
      }

      let effectiveArgs = args;
      if (CREATE_OPERATIONS.has(operation)) {
        const record = isPlainObject(args) ? args : {};
        const entries =
          operation === 'create'
            ? [record.data]
            : Array.isArray(record.data)
              ? record.data
              : [record.data];
        for (const entry of entries) {
          if (
            !(await probes.inheritedParentsBelongToTenant(
              inheritedEdges,
              entry,
              context.tenantId,
              true,
            ))
          ) {
            recordTenantGuardViolation(model, operation, 'args');
            tenantContext.recordIsolationViolation();
            throw new InheritedTenantScopeError(model, operation);
          }
        }
      } else if (SET_WRITE_OPERATIONS.has(operation)) {
        effectiveArgs = withInheritedTenantScopedWhere(
          args,
          inheritedEdges,
          context.tenantId,
        );
        const data = isPlainObject(args) ? args.data : undefined;
        if (
          isPlainObject(data) &&
          inheritedEdges.some(
            (edge) => edge.foreignKey in data || edge.relation in data,
          ) &&
          !(await probes.inheritedParentsBelongToTenant(
            inheritedEdges,
            data,
            context.tenantId,
            false,
          ))
        ) {
          recordTenantGuardViolation(model, operation, 'args');
          tenantContext.recordIsolationViolation();
          throw new InheritedTenantScopeError(model, operation);
        }
      } else if (
        UNIQUE_WRITE_OPERATIONS.has(operation) ||
        UNIQUE_READ_OPERATIONS.has(operation)
      ) {
        effectiveArgs = withInheritedTenantScopedUniqueWhere(
          args,
          inheritedEdges,
          context.tenantId,
        );
        const record = isPlainObject(args) ? args : {};
        if (
          operation === 'upsert' &&
          !(await probes.inheritedParentsBelongToTenant(
            inheritedEdges,
            record.create,
            context.tenantId,
            true,
          ))
        ) {
          recordTenantGuardViolation(model, operation, 'args');
          tenantContext.recordIsolationViolation();
          throw new InheritedTenantScopeError(model, operation);
        }
        const data = operation === 'upsert' ? record.update : record.data;
        if (
          isPlainObject(data) &&
          inheritedEdges.some(
            (edge) => edge.foreignKey in data || edge.relation in data,
          ) &&
          !(await probes.inheritedParentsBelongToTenant(
            inheritedEdges,
            data,
            context.tenantId,
            false,
          ))
        ) {
          recordTenantGuardViolation(model, operation, 'args');
          tenantContext.recordIsolationViolation();
          throw new InheritedTenantScopeError(model, operation);
        }
      } else if (FILTERED_OPERATIONS.has(operation)) {
        effectiveArgs = withInheritedTenantScopedWhere(
          args,
          inheritedEdges,
          context.tenantId,
        );
      } else {
        recordTenantGuardViolation(model, operation, 'scope');
        tenantContext.recordIsolationViolation();
        throw new TenantScopeRequiredError(model, operation);
      }
      return query(effectiveArgs);
    }

    if (!scopedModels.has(model)) {
      // Modelo global/herdado no TOPO da query: a linha dele não tem tenantId,
      // mas um include/select pode carregar filhos tenant-scoped de outro
      // tenant (Tenant.findUnique({ include: { users } })). Sem projeção de
      // relação não há o que vazar; com ela, o resultado é varrido.
      if (context?.scope?.kind === 'system') return query(args);
      if (!context?.tenantId || context.scope?.kind !== 'tenant') {
        recordTenantGuardViolation(model, operation, 'scope');
        tenantContext.recordIsolationViolation();
        throw new TenantScopeRequiredError(model, operation);
      }
      if (
        !isPlainObject(args) ||
        (args.include === undefined && args.select === undefined)
      ) {
        return query(args);
      }
      const result = await query(args);
      if (findForeignTenantId(result, context.tenantId)) {
        violation(model, operation, 'result');
      }
      return result;
    }

    if (context?.scope?.kind === 'system') {
      return query(args);
    }

    if (!context?.tenantId || context.scope?.kind !== 'tenant') {
      recordTenantGuardViolation(model, operation, 'scope');
      tenantContext.recordIsolationViolation();
      throw new TenantScopeRequiredError(model, operation);
    }

    for (const explicit of collectExplicitTenantIds(args)) {
      if (explicit !== context.tenantId) violation(model, operation, 'args');
    }

    const where = isPlainObject(args) ? args.where : undefined;
    // `where.tenantId` no topo é ANDed pelo Prisma: já escopado por construção,
    // a sonda seria custo puro. (A contradição explícita já passou acima.)
    const alreadyScoped =
      isPlainObject(where) && where.tenantId === context.tenantId;

    let effectiveArgs = args;
    // Evita dupla contagem: quem foi flagrado no pre-flight e mesmo assim
    // executou (modo log entrega) não deve contar de novo no resultado.
    let flaggedBeforeEffect = false;

    if (SET_WRITE_OPERATIONS.has(operation)) {
      // Pre-flight do CONJUNTO: o alcance do where inclui linha de outro
      // tenant? Em enforce/strict a violação lança AQUI — efeito zero, mesmo
      // fora de $transaction.
      if (
        !alreadyScoped &&
        (await probes.hasForeignRows(model, where, context.tenantId))
      ) {
        flaggedBeforeEffect = true;
        violation(model, operation, 'write');
      }
      // Sempre, inclusive em `log`: observar não autoriza efeito cross-tenant.
      effectiveArgs = withTenantScopedWhere(args, context.tenantId);
    } else if (
      UNIQUE_WRITE_OPERATIONS.has(operation) ||
      UNIQUE_READ_OPERATIONS.has(operation)
    ) {
      if (!alreadyScoped) {
        // Pre-flight da linha ÚNICA: identifica uso de um ID real de B antes da
        // consulta/efeito; o filtro estrutural abaixo fecha corrida e sonda cega.
        const owner = await probes.readRowTenant(model, where);
        if (typeof owner === 'string' && owner !== context.tenantId) {
          flaggedBeforeEffect = true;
          violation(
            model,
            operation,
            UNIQUE_WRITE_OPERATIONS.has(operation) ? 'write' : 'result',
          );
        }
      }
      effectiveArgs = withTenantScopedUniqueWhere(args, context.tenantId);
    } else if (FILTERED_OPERATIONS.has(operation)) {
      effectiveArgs = withTenantScopedWhere(args, context.tenantId);
    }

    // A projeção do chamador não pode decidir se o guard enxerga ou não.
    const projection = ROW_RETURNING_OPERATIONS.has(operation)
      ? projectTenantIdForGuard(effectiveArgs)
      : { args: effectiveArgs, injected: false };

    const result = await query(projection.args);

    // Linhas de outro tenant nunca saem do data layer numa requisição
    // autenticada. Checagem no topo do resultado; filhos de include herdam a
    // validade do pai pelas FKs compostas do contrato de schema.
    const rows = Array.isArray(result) ? result : [result];
    for (const row of rows) {
      if (row === null || typeof row !== 'object') continue;
      const candidate = row as { tenantId?: unknown };
      if (
        typeof candidate.tenantId === 'string' &&
        candidate.tenantId !== context.tenantId &&
        !flaggedBeforeEffect
      ) {
        violation(model, operation, 'result');
      }
      // Só depois de conferir: devolve a linha exatamente como foi pedida.
      if (projection.injected) delete candidate.tenantId;
    }
    return result;
  };

  return guard;
}

export function createTenantGuardExtension(options: TenantGuardOptions) {
  // A forma funcional entrega o client base como fallback. Em callback
  // interativo `probeClient` resolve o transaction client corrente; a
  // capability privada acima impede recursão pelo próprio guard.
  return Prisma.defineExtension((client) => {
    const guard = createTenantGuardHook({
      ...options,
      inheritedScopes: options.inheritedScopes ?? loadInheritedTenantScopes(),
      probes:
        options.probes ??
        createPrismaClientProbes(options.probeClient ?? (() => client)),
    });
    return client.$extends({
      name: 'tenant-guard',
      query: {
        $queryRaw: guard,
        $queryRawUnsafe: guard,
        $executeRaw: guard,
        $executeRawUnsafe: guard,
        $allModels: {
          $allOperations: guard,
        },
      },
    });
  });
}
