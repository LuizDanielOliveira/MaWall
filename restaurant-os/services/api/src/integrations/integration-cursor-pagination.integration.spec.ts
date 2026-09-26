import { createHash, createHmac, randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  IntegrationMode,
  IntegrationSyncRunStatus,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import {
  OpaqueCursorCodec,
  type CursorPosition,
  type CursorScope,
  type PreparedCursorRequest,
} from '../common/pagination/cursor-page';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationSyncService } from './integration-sync.service';

jest.setTimeout(120_000);

const CURSOR_SECRET = 'integration-cursor-pagination-secret-32-bytes!!';
const RUNS_PER_TENANT = 1_000;
const SIDE_LIST_ROWS = 150;
const PAGE_LIMIT = 50;

type Scoped = {
  tenantId: string;
  branchId: string;
  connectionId: string;
  publicId: string;
};

/**
 * INT-CURSOR-001 — paginacao por cursor das listas de integracao com BANCO
 * REAL, CONCORRENCIA e AUTORIZACAO NEGATIVA.
 *
 * O que esta em jogo: o Hub pagina execucoes (`IntegrationSyncRun`), recibos
 * de webhook (`IntegrationWebhookReceipt`) e comandos ao provedor
 * (`ProviderCommandJournal`) por um cursor opaco assinado (HMAC, versionado,
 * amarrado ao escopo tenant/filial/conexao/recurso/filtros) sobre a ordem
 * `(createdAt DESC, id DESC)` com `asOf` congelado na primeira pagina.
 *
 *   REAL_DATABASE + CONCURRENCY — ~2.000 execucoes em dois tenants (com
 *   timestamps EMPATADOS para forcar o desempate por id); uma conexao
 *   separada insere sem parar enquanto a leitura pagina. Prova: o conjunto
 *   lido e exatamente o conjunto semeado (sem duplicata, sem pulo), a ordem e
 *   estritamente decrescente, `asOf` nao muda entre paginas, nada posterior
 *   ao `asOf` entra, e uma linha que chega ATRAS da posicao corrente (mais
 *   antiga que o cursor) aparece exatamente uma vez.
 *
 *   REAL_DATABASE — cursor adulterado (assinatura, posicao, versao, validade)
 *   e recusado com 400 e com o MESMO corpo de erro em todos os casos.
 *
 *   NEGATIVE_AUTH — cursor do tenant B no tenant A, cursor da filial 1 na
 *   filial 2, `publicId` de outro tenant/filial: recusados com a MESMA resposta
 *   de um cursor/publicId inexistente (nao vaza existencia). A consulta paginada
 *   e escopada por tenant+filial no WHERE, entao mesmo um `connectionId`
 *   forjado devolve zero linhas.
 */
describe('INT-CURSOR-001: paginacao por cursor das listas de integracao', () => {
  let prisma: PrismaService;
  let inserter: PrismaService;
  let sync: IntegrationSyncService;
  let connections: IntegrationConnectionsService;
  let codec: OpaqueCursorCodec;
  let tenantA: Scoped;
  let tenantA2: Scoped;
  let tenantB: Scoped;
  let seededRunsA: string[];
  let seededRunsB: string[];
  let activeTenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(activeTenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(configService(databaseUrl));
    inserter = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    await inserter.onModuleInit();

    sync = new IntegrationSyncService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    connections = new IntegrationConnectionsService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    codec = new OpaqueCursorCodec({
      getOrThrow: () => CURSOR_SECRET,
    } as unknown as ConfigService);

    const tenantAId = randomUUID();
    const tenantBId = randomUUID();
    tenantA = await seedScope(tenantAId, 'A1');
    tenantA2 = await seedScope(tenantAId, 'A2', tenantA);
    tenantB = await seedScope(tenantBId, 'B1');
    activeTenantId = tenantA.tenantId;

    // Quatro linhas por timestamp: o desempate (createdAt, id) e exercitado
    // em TODAS as fronteiras de pagina, nao so por acaso.
    const base = Date.now() - 60 * 60_000;
    seededRunsA = await harness.runInTenant(tenantA.tenantId, () =>
      seedRuns(prisma, tenantA, RUNS_PER_TENANT, base),
    );
    seededRunsB = await harness.runInTenant(tenantB.tenantId, () =>
      seedRuns(prisma, tenantB, RUNS_PER_TENANT, base),
    );
    await harness.runInTenant(tenantA.tenantId, async () => {
      await seedReceipts(prisma, tenantA, SIDE_LIST_ROWS, base);
      await seedCommands(prisma, tenantA, SIDE_LIST_ROWS, base);
    });
  });

  afterAll(async () => {
    for (const tenantId of new Set([tenantA?.tenantId, tenantB?.tenantId])) {
      if (!tenantId) continue;
      await harness.runInTenant(tenantId, async () => {
        await prisma.integrationConnection.deleteMany({ where: { tenantId } });
        await prisma.branch.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    await inserter?.onModuleDestroy();
    await prisma?.onModuleDestroy();
  });

  async function seedScope(
    tenantId: string,
    label: string,
    sibling?: Scoped,
  ): Promise<Scoped> {
    const branchId = randomUUID();
    const connectionId = randomUUID();
    const publicId = randomUUID();
    await harness.runInTenant(tenantId, async () => {
      if (!sibling) {
        await harness.createTenant(prisma, {
          data: {
            id: tenantId,
            name: `Cursor tenant ${label}`,
            slug: `cursor-tenant-${label.toLowerCase()}-${randomUUID()}`,
          },
        });
      }
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: `Filial ${label}`,
          slug: `cursor-branch-${label.toLowerCase()}-${randomUUID()}`,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId,
          tenantId,
          branchId,
          provider: 'webhook-products',
          displayName: `Conexao ${label}`,
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: {},
        },
      });
    });
    return { tenantId, branchId, connectionId, publicId };
  }

  function runsScope(scope: Scoped): CursorScope {
    return {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
      resource: 'integration-runs',
    };
  }

  const byCreatedId = ({ createdAt, id }: { createdAt: Date; id: string }) => ({
    createdAt,
    id,
  });

  describe('banco real + concorrencia', () => {
    ti(
      'banco real + concorrencia: pagina 1.000 execucoes do tenant A enquanto outra conexao insere sem parar — sem duplicata, sem pulo, ordem estavel, asOf congelado',
      async () => {
        let stop = false;
        let insertedDuringWalk = 0;
        const concurrentIds = new Set<string>();
        // O asOf da leitura e congelado AQUI, antes de o escritor disparar, e
        // entregue a primeira pagina: assim nenhuma linha concorrente pode
        // empatar com o snapshot (o predicado do codec e createdAt <= asOf).
        const asOfFrozen = new Date();
        // Escritor concorrente: conexao propria, linhas com createdAt
        // estritamente posteriores ao asOf (asOf + 1 ms no minimo), sem pausa
        // entre inserts.
        const writer = (async () => {
          while (!stop) {
            const id = randomUUID();
            await inserter.integrationSyncRun.create({
              data: runRow(
                tenantA,
                id,
                new Date(Math.max(Date.now(), asOfFrozen.getTime() + 1)),
              ),
            });
            concurrentIds.add(id);
            insertedDuringWalk += 1;
          }
        })();

        let backdatedId: string | null = null;
        let backdatedCreatedAt: Date | null = null;
        const walked = await walk(
          codec,
          runsScope(tenantA),
          (request) =>
            sync.listRunsPage(
              tenantA.tenantId,
              tenantA.branchId,
              tenantA.connectionId,
              request,
            ),
          byCreatedId,
          async (pageIndex, page) => {
            if (pageIndex !== 3) return;
            // Linha que chega ATRAS da posicao corrente: mais antiga que o
            // ultimo item lido (e anterior ao asOf). O cursor de posicao deve
            // entrega-la exatamente uma vez nas paginas seguintes.
            const last = page.at(-1)!;
            backdatedId = randomUUID();
            backdatedCreatedAt = new Date(last.createdAt.getTime() - 1);
            await inserter.integrationSyncRun.create({
              data: runRow(tenantA, backdatedId, backdatedCreatedAt),
            });
          },
          asOfFrozen,
        );
        stop = true;
        await writer;

        const ids = walked.items.map((row) => row.id);
        const seeded = new Set(seededRunsA);
        // Sem duplicata.
        expect(new Set(ids).size).toBe(ids.length);
        // Sem pulo: tudo que foi semeado antes do asOf foi lido.
        for (const id of seeded) expect(ids).toContain(id);
        // A linha atrasada apareceu exatamente uma vez.
        expect(backdatedId).not.toBeNull();
        expect(ids.filter((id) => id === backdatedId)).toHaveLength(1);
        // O asOf carregado pelo cursor e exatamente o instante congelado antes
        // de o escritor disparar.
        expect(walked.asOf).toBe(asOfFrozen.toISOString());
        // Nada posterior ao asOf entrou: os inserts concorrentes sao
        // estritamente posteriores ao asOf (asOf + 1 ms no minimo), logo
        // invisiveis para esta leitura por construcao do snapshot.
        expect(insertedDuringWalk).toBeGreaterThan(0);
        expect(ids.filter((id) => concurrentIds.has(id))).toEqual([]);
        expect(ids).toHaveLength(seeded.size + 1);
        // Ordem estritamente decrescente por (createdAt, id).
        assertStrictlyDescending(walked.items);
        // Tenant B nunca vaza para a leitura do tenant A.
        const seededB = new Set(seededRunsB);
        for (const id of ids) expect(seededB.has(id)).toBe(false);
        expect(walked.pages).toBe(Math.ceil((seeded.size + 1) / PAGE_LIMIT));

        console.log(
          JSON.stringify({
            cursorConcurrency: {
              seeded: seeded.size,
              read: ids.length,
              pages: walked.pages,
              insertedDuringWalk,
              backdatedSeenOnce: true,
            },
          }),
        );
      },
    );

    ti(
      'banco real: recibos de webhook e comandos ao provedor paginam com o mesmo contrato — sem duplicata, sem pulo, ordem estavel',
      async () => {
        const receipts = await walk(
          codec,
          {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            connectionId: tenantA.connectionId,
            resource: 'integration-webhook-receipts',
          },
          (request) =>
            sync.listReceiptsPage(
              tenantA.tenantId,
              tenantA.branchId,
              tenantA.connectionId,
              request,
            ),
          ({ receivedAt, id }) => ({ createdAt: receivedAt, id }),
        );
        const receiptIds = receipts.items.map((row) => row.id);
        expect(new Set(receiptIds).size).toBe(SIDE_LIST_ROWS);
        assertStrictlyDescending(
          receipts.items.map((row) => ({
            createdAt: row.receivedAt,
            id: row.id,
          })),
        );
        expect(receipts.pages).toBe(Math.ceil(SIDE_LIST_ROWS / PAGE_LIMIT));

        const commands = await walk(
          codec,
          {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            connectionId: tenantA.connectionId,
            resource: 'integration-provider-commands',
          },
          (request) =>
            sync.listCommandsPage(
              tenantA.tenantId,
              tenantA.branchId,
              tenantA.connectionId,
              request,
            ),
          byCreatedId,
        );
        const commandIds = commands.items.map((row) => row.id);
        expect(new Set(commandIds).size).toBe(SIDE_LIST_ROWS);
        assertStrictlyDescending(commands.items);
        expect(commands.pages).toBe(Math.ceil(SIDE_LIST_ROWS / PAGE_LIMIT));
        // A listagem de comandos nao expoe payload nem idempotencyKey.
        for (const row of commands.items) {
          expect(row).not.toHaveProperty('payload');
          expect(row).not.toHaveProperty('idempotencyKey');
        }
      },
    );

    ti(
      'banco real: cursor adulterado (assinatura, posicao, versao, validade) e recusado com 400 e a resposta nao distingue o motivo',
      async () => {
        const scope = runsScope(tenantA);
        const first = codec.prepare({ limit: PAGE_LIMIT }, scope);
        const rows = await sync.listRunsPage(
          tenantA.tenantId,
          tenantA.branchId,
          tenantA.connectionId,
          first,
        );
        const page = codec.page(rows, first, byCreatedId);
        const valid = page.nextCursor!;
        const [payload, signature] = valid.split('.');
        const decoded = JSON.parse(
          Buffer.from(payload, 'base64url').toString('utf8'),
        ) as Record<string, unknown>;

        // O cursor integro continua valido (controle do experimento).
        expect(() => codec.prepare({ cursor: valid }, scope)).not.toThrow();

        const reference = errorBody(() =>
          codec.prepare({ cursor: 'nao-e-um-cursor' }, scope),
        );
        expect(reference).toMatchObject({
          status: 400,
          title: 'Cursor invalido',
        });

        const tamperedSignature = tamperBase64UrlBytes(signature);
        // Controle do teste: a adulteracao precisa mudar os bytes que o codec
        // compara, nao apenas a grafia base64url. Trocar o ultimo caractere e
        // loteria porque os bits excedentes sem padding podem ser descartados.
        expect(Buffer.from(tamperedSignature, 'base64url')).not.toEqual(
          Buffer.from(signature, 'base64url'),
        );

        const tampered: Record<string, string> = {
          assinatura: `${payload}.${tamperedSignature}`,
          // Posicao movida para outro id, assinatura original mantida.
          posicao: `${encode({ ...decoded, i: rows[0].id })}.${signature}`,
          // Versao 2 ASSINADA com o segredo certo: a versao e checada mesmo
          // com assinatura valida.
          versao: signed({ ...decoded, v: 2 }),
          // Cursor vencido, tambem assinado corretamente.
          validade: signed({ ...decoded, e: Date.now() - 1 }),
          // Escopo trocado para o recurso de recibos, assinado corretamente.
          escopo: signed({
            ...decoded,
            s: scopeHashFor({
              ...scope,
              resource: 'integration-webhook-receipts',
            }),
          }),
          // Posicao alem do asOf (createdAt > asOf), assinada corretamente.
          futuro: signed({
            ...decoded,
            c: new Date(
              new Date(decoded.a as string).getTime() + 1,
            ).toISOString(),
          }),
        };
        for (const [label, cursor] of Object.entries(tampered)) {
          const body = errorBody(() => codec.prepare({ cursor }, scope));
          expect({ label, body }).toEqual({ label, body: reference });
        }
      },
    );
  });

  describe('autorizacao negativa', () => {
    ti(
      'negative auth: cursor do tenant B no tenant A e cursor da filial 1 na filial 2 sao recusados com a mesma resposta de um cursor inexistente',
      async () => {
        const cursorB = await firstCursor(tenantB);
        const cursorA1 = await firstCursor(tenantA);
        const reference = errorBody(() =>
          codec.prepare({ cursor: 'nao-e-um-cursor' }, runsScope(tenantA)),
        );

        // Tenant A apresenta o cursor do tenant B.
        expect(
          errorBody(() =>
            codec.prepare({ cursor: cursorB }, runsScope(tenantA)),
          ),
        ).toEqual(reference);
        // Filial A2 apresenta o cursor da filial A1 (mesmo tenant).
        expect(
          errorBody(() =>
            codec.prepare({ cursor: cursorA1 }, runsScope(tenantA2)),
          ),
        ).toEqual(reference);
        // Mesmo tenant/filial, outra conexao.
        expect(
          errorBody(() =>
            codec.prepare(
              { cursor: cursorA1 },
              { ...runsScope(tenantA), connectionId: tenantB.connectionId },
            ),
          ),
        ).toEqual(reference);
        // Controle: o cursor de B continua valido para B.
        expect(() =>
          codec.prepare({ cursor: cursorB }, runsScope(tenantB)),
        ).not.toThrow();
      },
    );

    ti(
      'negative auth: publicId de conexao de outro tenant ou de outra filial responde igual a um publicId inexistente, e um connectionId forjado devolve zero linhas',
      async () => {
        const missing = await rejection(() =>
          connections.findScoped(
            tenantA.tenantId,
            tenantA.branchId,
            randomUUID(),
          ),
        );
        expect(missing).toBeInstanceOf(BadRequestException);

        const crossTenant = await rejection(() =>
          connections.findScoped(
            tenantA.tenantId,
            tenantA.branchId,
            tenantB.publicId,
          ),
        );
        const crossBranch = await rejection(() =>
          connections.findScoped(
            tenantA.tenantId,
            tenantA2.branchId,
            tenantA.publicId,
          ),
        );
        expect(crossTenant).toBeInstanceOf(BadRequestException);
        expect(crossBranch).toBeInstanceOf(BadRequestException);
        expect((crossTenant as BadRequestException).getResponse()).toEqual(
          (missing as BadRequestException).getResponse(),
        );
        expect((crossBranch as BadRequestException).getResponse()).toEqual(
          (missing as BadRequestException).getResponse(),
        );
        // Controle: o proprio tenant/filial encontra a conexao.
        await expect(
          connections.findScoped(
            tenantA.tenantId,
            tenantA.branchId,
            tenantA.publicId,
          ),
        ).resolves.toMatchObject({ id: tenantA.connectionId });

        // Mesmo com o id interno da conexao do tenant B em maos, a consulta
        // paginada do tenant A nao devolve nada: tenant e filial estao no WHERE.
        const forged = codec.prepare(
          { limit: PAGE_LIMIT },
          { ...runsScope(tenantA), connectionId: tenantB.connectionId },
        );
        const rows = await sync.listRunsPage(
          tenantA.tenantId,
          tenantA.branchId,
          tenantB.connectionId,
          forged,
        );
        expect(rows).toHaveLength(0);
        const forgedBranch = codec.prepare(
          { limit: PAGE_LIMIT },
          { ...runsScope(tenantA2), connectionId: tenantA.connectionId },
        );
        const branchRows = await sync.listRunsPage(
          tenantA.tenantId,
          tenantA2.branchId,
          tenantA.connectionId,
          forgedBranch,
        );
        expect(branchRows).toHaveLength(0);
      },
    );
  });

  async function firstCursor(scope: Scoped): Promise<string> {
    return harness.runInTenant(scope.tenantId, async () => {
      const request = codec.prepare({ limit: PAGE_LIMIT }, runsScope(scope));
      const rows = await sync.listRunsPage(
        scope.tenantId,
        scope.branchId,
        scope.connectionId,
        request,
      );
      const page = codec.page(rows, request, byCreatedId);
      expect(page.nextCursor).not.toBeNull();
      return page.nextCursor!;
    });
  }

  function signed(payload: Record<string, unknown>): string {
    const encoded = encode(payload);
    const signature = createHmac('sha256', CURSOR_SECRET)
      .update('restaurant-os:internal-cursor:v1:', 'utf8')
      .update(encoded, 'utf8')
      .digest('base64url');
    return `${encoded}.${signature}`;
  }
});

async function walk<T>(
  codec: OpaqueCursorCodec,
  scope: CursorScope,
  fetch: (request: PreparedCursorRequest) => Promise<T[]>,
  position: (row: T) => CursorPosition,
  onPage?: (pageIndex: number, page: T[]) => Promise<void>,
  firstNow?: Date,
) {
  const items: T[] = [];
  let cursor: string | undefined;
  let asOf: string | undefined;
  let pages = 0;
  do {
    // `firstNow` fixa o asOf da primeira pagina (o codec ja aceita `now`);
    // as paginas seguintes herdam o asOf pelo cursor.
    const request = codec.prepare(
      { limit: PAGE_LIMIT, cursor, pagination: 'cursor' },
      scope,
      cursor ? new Date() : (firstNow ?? new Date()),
    );
    const rows = await fetch(request);
    const page = codec.page(rows, request, position);
    pages += 1;
    if (asOf === undefined) asOf = page.asOf;
    // asOf congelado na primeira pagina e carregado pelo cursor.
    expect(page.asOf).toBe(asOf);
    expect(page.items.length).toBeLessThanOrEqual(PAGE_LIMIT);
    if (page.hasMore) expect(page.items).toHaveLength(PAGE_LIMIT);
    items.push(...page.items);
    await onPage?.(pages, page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return { items, pages, asOf: asOf };
}

function assertStrictlyDescending(
  rows: ReadonlyArray<{ createdAt: Date; id: string }>,
) {
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1];
    const current = rows[index];
    const byDate = previous.createdAt.getTime() - current.createdAt.getTime();
    const ordered =
      byDate > 0 || (byDate === 0 && previous.id.localeCompare(current.id) > 0);
    if (!ordered) {
      throw new Error(
        `Ordem quebrada na posicao ${index}: ${previous.createdAt.toISOString()}/${previous.id} antes de ${current.createdAt.toISOString()}/${current.id}`,
      );
    }
  }
}

function errorBody(attempt: () => unknown): unknown {
  try {
    attempt();
  } catch (error) {
    if (error instanceof BadRequestException) return error.getResponse();
    throw error;
  }
  throw new Error('Esperava BadRequestException');
}

async function rejection(attempt: () => Promise<unknown>): Promise<unknown> {
  try {
    await attempt();
  } catch (error) {
    return error;
  }
  throw new Error('Esperava rejeicao');
}

function encode(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function tamperBase64UrlBytes(value: string): string {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length === 0) throw new Error('Assinatura vazia');
  bytes[0] ^= 0x01;
  return bytes.toString('base64url');
}

/** Replica do hash de escopo do codec (sha256 do JSON canonico). */
function scopeHashFor(scope: CursorScope): string {
  const stable = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
        .join(',')}}`;
    }
    return JSON.stringify(value);
  };
  return createHash('sha256').update(stable(scope), 'utf8').digest('hex');
}

function runRow(scope: Scoped, id: string, createdAt: Date) {
  return {
    id,
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    connectionId: scope.connectionId,
    stream: 'products',
    trigger: 'integration-test',
    status: IntegrationSyncRunStatus.SUCCEEDED,
    // O check de estado exige finishedAt em toda execucao concluida.
    finishedAt: createdAt,
    createdAt,
  };
}

async function seedRuns(
  prisma: PrismaService,
  scope: Scoped,
  count: number,
  base: number,
): Promise<string[]> {
  const ids: string[] = [];
  const rows = Array.from({ length: count }, (_, index) => {
    const id = randomUUID();
    ids.push(id);
    return runRow(scope, id, new Date(base - Math.floor(index / 4) * 1_000));
  });
  for (let offset = 0; offset < rows.length; offset += 500) {
    await prisma.integrationSyncRun.createMany({
      data: rows.slice(offset, offset + 500),
    });
  }
  return ids;
}

async function seedReceipts(
  prisma: PrismaService,
  scope: Scoped,
  count: number,
  base: number,
) {
  await prisma.integrationWebhookReceipt.createMany({
    data: Array.from({ length: count }, (_, index) => {
      const receivedAt = new Date(base - Math.floor(index / 3) * 1_000);
      return {
        id: randomUUID(),
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: scope.connectionId,
        providerEventId: `event-${index}`,
        bodyHash: `hash-${index}`,
        // O check de estado exige attempts > 0 e processedAt em PROCESSED.
        status: 'PROCESSED',
        attempts: 1,
        processedAt: receivedAt,
        receivedAt,
      };
    }),
  });
}

async function seedCommands(
  prisma: PrismaService,
  scope: Scoped,
  count: number,
  base: number,
) {
  await prisma.providerCommandJournal.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      id: randomUUID(),
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
      merchantRef: 'merchant-1',
      externalId: `order-${index}`,
      type: ProviderCommandType.ACCEPT_ORDER,
      status: ProviderCommandStatus.SUCCEEDED,
      idempotencyKey: `cmd-${index}-${randomUUID()}`,
      createdAt: new Date(base - Math.floor(index / 3) * 1_000),
    })),
  });
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
