import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { FiscalDocumentRepository } from './documents/fiscal-document.repository';
import { focusRefForDocument } from './documents/fiscal-document-keys';
import { buildFiscalXmlKey } from './documents/fiscal-xml-storage';

jest.setTimeout(60_000);

/**
 * O DOCUMENTO FISCAL CONTRA O POSTGRES DE VERDADE (nota fiscal, passo F2).
 *
 * Nenhum servico emite ainda: o que protege a nota de uma linha ruim sao as
 * CHECKs, os indices parciais e as chaves compostas, e as duas guardas do
 * repositorio que o F3 vai usar. Aqui se prova, no banco:
 *
 *   - UMA NOTA ABERTA por conta (D6): a segunda abertura devolve a mesma; a
 *     rejeitada continua segurando a conta e volta para o reenvio com o
 *     mesmo `ref` (sem nota nova); so a denegada, a cancelada e a descartada
 *     (a rejeitada abandonada) liberam; duas aberturas ao mesmo tempo na
 *     mesma conta terminam em CREATED + EXISTING, com um so evento CREATED;
 *   - a CHAVE IDEMPOTENTE e por conta: repetir a chave devolve a mesma
 *     tentativa, e o banco recusa chave de outra conta;
 *   - UMA TENTATIVA VIVA por conta, inclusive com duas aberturas ao mesmo
 *     tempo (uma abre, a outra volta BUSY);
 *   - ISOLAMENTO: a FK composta recusa a conta de outra filial e de outro
 *     tenant, a tentativa presa a conta errada e o evento com tentativa de
 *     outra nota; a leitura de outra filial nao enxerga nada; apagar a conta
 *     com nota e recusado (RESTRICT, 5 anos de guarda);
 *   - SITUACAO INVALIDA RECUSADA pela CHECK que a nomeia (situacao fora da
 *     lista, autorizada sem protocolo, serie e numero que nao sao os da chave,
 *     justificativa curta, XML fora da forma exata do caminho privado, QR
 *     com esquema estranho...). O QR por http de UF que o publica assim
 *     (PR) e aceito.
 */
describe('o documento fiscal no banco (integracao, nota fiscal F2)', () => {
  let prisma: PrismaService;
  let repository: FiscalDocumentRepository;
  let db: Client;
  let tenantId: string;
  let otherTenantId: string;
  let f: Fixture;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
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
    await prisma.onModuleInit();
    repository = new FiscalDocumentRepository(prisma);
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    await db.query('SET search_path TO public');
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await harness.createTenant(prisma, {
        data: { id, name: 'Documento fiscal', slug: `documento-fiscal-${id}` },
      });
    }
    f = await seed(prisma, harness, tenantId, otherTenantId);
  });

  afterEach(async () => {
    // A nota e RESTRICT de proposito: sai antes, pelo fundo do diario, para
    // o tenant descartavel poder ir embora.
    const ids = [tenantId, otherTenantId];
    await db.query(
      `DELETE FROM "FiscalDocumentEvent" WHERE "tenantId" = ANY($1::text[])`,
      [ids],
    );
    await db.query(
      `DELETE FROM "FiscalDocumentAttempt" WHERE "tenantId" = ANY($1::text[])`,
      [ids],
    );
    await db.query(
      `DELETE FROM "FiscalDocument" WHERE "tenantId" = ANY($1::text[])`,
      [ids],
    );
    for (const id of ids) {
      await harness.runInTenant(id, () =>
        prisma.tenant.deleteMany({ where: { id } }),
      );
    }
  });

  afterAll(async () => {
    await db.end();
    await prisma.onModuleDestroy();
  });

  const escopo = () => ({ tenantId: f.tenantId, branchId: f.branchId });

  /** Abre a nota pelo repositorio. Sem corrida, `RETRY` nao acontece. */
  const abrirNota = async (
    scope: { tenantId: string; branchId: string },
    input: ReturnType<typeof abertura>,
  ) => {
    const aberta = await repository.openDocument(scope, input);
    if (aberta.outcome === 'RETRY') throw new Error('abertura sem desfecho');
    return aberta;
  };

  ti(
    'as FKs sao compostas e RESTRICT, e os indices vivos sao parciais',
    async () => {
      const fks = await db.query<{ name: string; action: string; def: string }>(
        `SELECT conname AS name, confdeltype AS action,
              pg_get_constraintdef(oid) AS def
         FROM pg_constraint
        WHERE contype = 'f'
          AND conrelid IN ('"FiscalDocument"'::regclass,
                           '"FiscalDocumentAttempt"'::regclass,
                           '"FiscalDocumentEvent"'::regclass)
        ORDER BY conname`,
      );
      expect(fks.rows.map(({ name, action }) => ({ name, action }))).toEqual([
        { name: 'FiscalDocumentAttempt_document_scope_fkey', action: 'r' },
        { name: 'FiscalDocumentEvent_attempt_scope_fkey', action: 'r' },
        { name: 'FiscalDocumentEvent_document_scope_fkey', action: 'r' },
        { name: 'FiscalDocument_bill_scope_fkey', action: 'r' },
        { name: 'FiscalDocument_branch_scope_fkey', action: 'r' },
      ]);
      // Toda FK comeca pelo tenant e pela filial.
      for (const { def } of fks.rows) {
        expect(def).toMatch(/^FOREIGN KEY \("tenantId", "branchId"/);
      }

      const vivos = await db.query<{ name: string; def: string }>(
        `SELECT indexname AS name, indexdef AS def FROM pg_indexes
        WHERE indexname IN ('FiscalDocument_one_open_per_bill',
                            'FiscalDocumentAttempt_one_live_per_bill')
        ORDER BY indexname`,
      );
      expect(vivos.rows.map(({ name }) => name)).toEqual([
        'FiscalDocumentAttempt_one_live_per_bill',
        'FiscalDocument_one_open_per_bill',
      ]);
      for (const { def } of vivos.rows) {
        expect(def).toMatch(/^CREATE UNIQUE INDEX/);
        expect(def).toContain('("tenantId", "branchId", "billId")');
        expect(def).toContain('WHERE');
      }
    },
  );

  ti(
    'uma nota aberta por conta: a segunda abertura devolve a mesma, a rejeitada volta para o reenvio e so a denegada libera',
    async () => {
      const primeira = await abrirNota(escopo(), abertura(f.billId));
      expect(primeira.outcome).toBe('CREATED');
      expect(primeira.document.providerRef).toBe(
        focusRefForDocument(primeira.document.id),
      );
      expect(primeira.document.issuerProvider).toBe('FOCUS_NFE');

      const segunda = await abrirNota(escopo(), abertura(f.billId));
      expect({ outcome: segunda.outcome, id: segunda.document.id }).toEqual({
        outcome: 'EXISTING',
        id: primeira.document.id,
      });
      // So a nota nova ganhou o evento CREATED.
      const diario = await repository.listEvents(
        escopo(),
        primeira.document.id,
      );
      expect(diario.map(({ type, toStatus }) => [type, toStatus])).toEqual([
        ['CREATED', 'PENDING'],
      ]);

      // Por fora do repositorio, o indice parcial recusa a segunda aberta.
      expect(
        await refused(insertDocument(db, f, { billId: f.billId })),
      ).toEqual({
        code: '23505',
        constraint: 'FiscalDocument_one_open_per_bill',
      });

      // A REJEITADA continua segurando a conta: a abertura devolve a MESMA
      // nota, com o mesmo `ref`, para o reenvio; nenhuma nota nova nasce.
      await db.query(
        `UPDATE "FiscalDocument" SET "status" = 'REJECTED', "statusCode" = '539'
        WHERE "id" = $1`,
        [primeira.document.id],
      );
      const reenvio = await abrirNota(escopo(), abertura(f.billId));
      expect({
        outcome: reenvio.outcome,
        id: reenvio.document.id,
        ref: reenvio.document.providerRef,
      }).toEqual({
        outcome: 'RESUBMIT',
        id: primeira.document.id,
        ref: primeira.document.providerRef,
      });
      expect(
        await refused(insertDocument(db, f, { billId: f.billId })),
      ).toEqual({
        code: '23505',
        constraint: 'FiscalDocument_one_open_per_bill',
      });
      expect(await repository.listByBill(escopo(), f.billId)).toHaveLength(1);

      // REJECTED -> PROCESSING na mesma nota: nenhum indice reclama, porque
      // nao ha outra aberta na conta.
      await db.query(
        `UPDATE "FiscalDocument" SET "status" = 'PROCESSING' WHERE "id" = $1`,
        [primeira.document.id],
      );
      expect((await repository.findLiveByBill(escopo(), f.billId))?.id).toBe(
        primeira.document.id,
      );

      // A DENEGADA gastou o numero e libera a conta: so entao nasce outra
      // nota, com `ref` novo.
      await db.query(
        `UPDATE "FiscalDocument" SET "status" = 'DENIED', "statusCode" = '302'
        WHERE "id" = $1`,
        [primeira.document.id],
      );
      const outra = await abrirNota(escopo(), abertura(f.billId));
      expect(outra.outcome).toBe('CREATED');
      expect(outra.document.id).not.toBe(primeira.document.id);
      expect(outra.document.providerRef).not.toBe(
        primeira.document.providerRef,
      );
      expect(
        (await repository.listByBill(escopo(), f.billId)).map(
          ({ status }) => status,
        ),
      ).toEqual(['PENDING', 'DENIED']);
      expect((await repository.findOpenByBill(escopo(), f.billId))?.id).toBe(
        outra.document.id,
      );
    },
  );

  ti(
    'duas replicas abrindo a nota da mesma conta ao mesmo tempo: uma cria, a outra recebe a mesma, com um so evento CREATED',
    async () => {
      const [a, b] = await Promise.all([
        repository.openDocument(escopo(), abertura(f.raceBillId)),
        repository.openDocument(escopo(), abertura(f.raceBillId)),
      ]);
      expect([a.outcome, b.outcome].sort()).toEqual(['CREATED', 'EXISTING']);
      const ids = [a, b].map((item) =>
        item.outcome === 'RETRY' ? null : item.document.id,
      );
      expect(ids[0]).not.toBeNull();
      expect(ids[1]).toBe(ids[0]);

      const notas = await repository.listByBill(escopo(), f.raceBillId);
      expect(notas.map(({ id }) => id)).toEqual([ids[0]]);
      const diario = await repository.listEvents(escopo(), notas[0].id);
      expect(diario.map(({ type }) => type)).toEqual(['CREATED']);
    },
  );

  ti(
    'a rejeitada abandonada e descartada: libera a conta, guarda o codigo da recusa e nunca foi autorizada',
    async () => {
      const primeira = await abrirNota(escopo(), abertura(f.billId));
      await db.query(
        `UPDATE "FiscalDocument" SET "status" = 'REJECTED', "statusCode" = '539'
        WHERE "id" = $1`,
        [primeira.document.id],
      );
      // Rejeitada segura a conta; descartada, nao.
      expect((await abrirNota(escopo(), abertura(f.billId))).outcome).toBe(
        'RESUBMIT',
      );
      await db.query(
        `UPDATE "FiscalDocument" SET "status" = 'DISCARDED' WHERE "id" = $1`,
        [primeira.document.id],
      );
      await repository.appendEvent(escopo(), {
        documentId: primeira.document.id,
        type: 'DISCARDED',
        fromStatus: 'REJECTED',
        toStatus: 'DISCARDED',
        actorId: f.userRef,
        detail: { reason: 'BILL_REFUNDED' },
      });
      expect(await repository.findOpenByBill(escopo(), f.billId)).toBeNull();

      const nova = await abrirNota(escopo(), abertura(f.billId));
      expect(nova.outcome).toBe('CREATED');
      expect(nova.document.providerRef).not.toBe(primeira.document.providerRef);
      expect(
        (await repository.listByBill(escopo(), f.billId)).map(
          ({ status }) => status,
        ),
      ).toEqual(['PENDING', 'DISCARDED']);
      expect(
        (await repository.listEvents(escopo(), primeira.document.id)).map(
          ({ type, fromStatus, toStatus, actorId }) => [
            type,
            fromStatus,
            toStatus,
            actorId,
          ],
        ),
      ).toEqual([
        ['CREATED', null, 'PENDING', null],
        ['DISCARDED', 'REJECTED', 'DISCARDED', f.userRef],
      ]);
    },
  );

  ti(
    'a chave idempotente e por conta: repetir devolve a mesma tentativa, e chave de outra conta e recusada',
    async () => {
      const { document } = await abrirNota(escopo(), abertura(f.billId));
      const aberta = await repository.openAttempt(escopo(), {
        documentId: document.id,
        kind: 'ISSUE',
        sequence: 1,
        requestedBy: f.userRef,
      });
      expect(aberta.outcome).toBe('OPENED');
      if (aberta.outcome !== 'OPENED') return;
      expect(aberta.attempt.idempotencyKey).toBe(`nfce-issue:${f.billId}:1`);
      expect(aberta.attempt.billId).toBe(f.billId);

      // O fechamento e o despacho chegando juntos: a mesma chave, a mesma
      // tentativa, nenhuma linha a mais.
      const repetida = await repository.openAttempt(escopo(), {
        documentId: document.id,
        kind: 'ISSUE',
        sequence: 1,
      });
      expect({
        outcome: repetida.outcome,
        id: repetida.outcome === 'REPLAYED' ? repetida.attempt.id : null,
      }).toEqual({ outcome: 'REPLAYED', id: aberta.attempt.id });
      expect(await repository.listAttempts(escopo(), document.id)).toHaveLength(
        1,
      );

      // O banco nao aceita chave escrita a mao, nem a de outra conta.
      for (const idempotencyKey of [
        `nfce-issue:${f.otherBillId}:2`,
        `nfce-issue:${f.billId}:3`,
        'chave-livre',
      ]) {
        expect(
          await refused(
            insertAttempt(db, f, {
              documentId: document.id,
              billId: f.billId,
              sequence: 2,
              idempotencyKey,
              status: 'FAILED',
              finishedAt: new Date(),
            }),
          ),
        ).toEqual({
          code: '23514',
          constraint: 'FiscalDocumentAttempt_shape_check',
        });
      }
      // A mesma chave duas vezes, mesmo terminada, e recusada pelo unico.
      await db.query(
        `UPDATE "FiscalDocumentAttempt" SET "status" = 'FAILED', "finishedAt" = now()
        WHERE "id" = $1`,
        [aberta.attempt.id],
      );
      expect(
        await refused(
          insertAttempt(db, f, {
            documentId: document.id,
            billId: f.billId,
            sequence: 1,
            idempotencyKey: `nfce-issue:${f.billId}:1`,
            status: 'FAILED',
            finishedAt: new Date(),
          }),
        ),
      ).toEqual({
        code: '23505',
        constraint:
          'FiscalDocumentAttempt_tenantId_branchId_idempotencyKey_key',
      });
    },
  );

  ti(
    'uma tentativa viva por conta, tambem com duas aberturas ao mesmo tempo',
    async () => {
      const { document } = await abrirNota(escopo(), abertura(f.billId));
      const primeira = await repository.openAttempt(escopo(), {
        documentId: document.id,
        kind: 'ISSUE',
        sequence: 1,
      });
      expect(primeira.outcome).toBe('OPENED');
      if (primeira.outcome !== 'OPENED') return;

      // Outra chave da mesma conta, emitir ou cancelar: perde no indice.
      for (const pedido of [
        { kind: 'ISSUE' as const, sequence: 2 },
        { kind: 'CANCEL' as const, sequence: 1 },
      ]) {
        const ocupada = await repository.openAttempt(escopo(), {
          documentId: document.id,
          ...pedido,
        });
        expect({
          outcome: ocupada.outcome,
          live: ocupada.outcome === 'BUSY' ? ocupada.live.id : null,
        }).toEqual({ outcome: 'BUSY', live: primeira.attempt.id });
      }
      expect(await repository.listAttempts(escopo(), document.id)).toHaveLength(
        1,
      );

      // Em SENDING continua viva; terminada, libera a conta.
      await db.query(
        `UPDATE "FiscalDocumentAttempt" SET "status" = 'SENDING', "startedAt" = now()
        WHERE "id" = $1`,
        [primeira.attempt.id],
      );
      expect(
        (
          await repository.openAttempt(escopo(), {
            documentId: document.id,
            kind: 'ISSUE',
            sequence: 2,
          })
        ).outcome,
      ).toBe('BUSY');
      await db.query(
        `UPDATE "FiscalDocumentAttempt" SET "status" = 'FAILED', "finishedAt" = now()
        WHERE "id" = $1`,
        [primeira.attempt.id],
      );
      expect(
        (
          await repository.openAttempt(escopo(), {
            documentId: document.id,
            kind: 'ISSUE',
            sequence: 2,
          })
        ).outcome,
      ).toBe('OPENED');

      // A CORRIDA: duas aberturas com chaves diferentes, ao mesmo tempo, numa
      // conta livre. O indice decide; uma abre e a outra volta BUSY com ela.
      const corrida = await abrirNota(escopo(), abertura(f.raceBillId));
      const [a, b] = await Promise.all([
        repository.openAttempt(escopo(), {
          documentId: corrida.document.id,
          kind: 'ISSUE',
          sequence: 1,
        }),
        repository.openAttempt(escopo(), {
          documentId: corrida.document.id,
          kind: 'ISSUE',
          sequence: 2,
        }),
      ]);
      const desfechos = [a.outcome, b.outcome].sort();
      expect(desfechos).toEqual(['BUSY', 'OPENED']);
      const vencedora = [a, b].find((item) => item.outcome === 'OPENED');
      const perdedora = [a, b].find((item) => item.outcome === 'BUSY');
      expect(
        perdedora?.outcome === 'BUSY' && vencedora?.outcome === 'OPENED'
          ? perdedora.live.id === vencedora.attempt.id
          : false,
      ).toBe(true);
      const vivas = await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM "FiscalDocumentAttempt"
        WHERE "billId" = $1 AND "status" IN ('PENDING', 'SENDING')`,
        [f.raceBillId],
      );
      expect(vivas.rows[0].n).toBe('1');
    },
  );

  ti(
    'isolamento: conta de outra filial ou de outro tenant, tentativa e evento cruzados sao recusados',
    async () => {
      // A FK composta: a conta e da MESMA filial e do MESMO tenant.
      for (const [nome, extra] of [
        ['conta de outra filial', { billId: f.otherBranchBillId }],
        ['conta de outro tenant', { billId: f.otherTenantBillId }],
      ] as const) {
        expect({
          nome,
          ...(await refused(insertDocument(db, f, extra))),
        }).toEqual({
          nome,
          code: '23503',
          constraint: 'FiscalDocument_bill_scope_fkey',
        });
      }

      const { document } = await abrirNota(escopo(), abertura(f.billId));
      // A tentativa leva a conta da propria nota: presa a outra conta, e recusada.
      expect(
        await refused(
          insertAttempt(db, f, {
            documentId: document.id,
            billId: f.otherBillId,
            sequence: 1,
            idempotencyKey: `nfce-issue:${f.otherBillId}:1`,
          }),
        ),
      ).toEqual({
        code: '23503',
        constraint: 'FiscalDocumentAttempt_document_scope_fkey',
      });

      // O evento que cita uma tentativa cita uma tentativa da MESMA nota.
      const outra = await abrirNota(escopo(), abertura(f.otherBillId));
      const tentativa = await repository.openAttempt(escopo(), {
        documentId: outra.document.id,
        kind: 'ISSUE',
        sequence: 1,
      });
      if (tentativa.outcome !== 'OPENED')
        throw new Error('tentativa nao abriu');
      expect(
        await refused(
          db.query(
            `INSERT INTO "FiscalDocumentEvent"
             ("id", "tenantId", "branchId", "documentId", "attemptId", "type")
           VALUES ($1, $2, $3, $4, $5, 'SUBMITTED')`,
            [
              randomUUID(),
              f.tenantId,
              f.branchId,
              document.id,
              tentativa.attempt.id,
            ],
          ),
        ),
      ).toEqual({
        code: '23503',
        constraint: 'FiscalDocumentEvent_attempt_scope_fkey',
      });

      // A leitura de outra filial nao enxerga nada, nem pelo id.
      const outraFilial = { tenantId: f.tenantId, branchId: f.otherBranchId };
      expect(await repository.findById(outraFilial, document.id)).toBeNull();
      expect(await repository.findLiveByBill(outraFilial, f.billId)).toBeNull();
      expect(await repository.listByBill(outraFilial, f.billId)).toEqual([]);
      expect(await repository.listEvents(outraFilial, document.id)).toEqual([]);
      expect(
        await repository.openAttempt(outraFilial, {
          documentId: document.id,
          kind: 'ISSUE',
          sequence: 1,
        }),
      ).toEqual({ outcome: 'DOCUMENT_NOT_FOUND' });

      // Nem o outro tenant, dentro do proprio escopo dele.
      const doOutroTenant = await harness.runInTenant(otherTenantId, () =>
        repository.findById(
          { tenantId: otherTenantId, branchId: f.otherTenantBranchId },
          document.id,
        ),
      );
      expect(doOutroTenant).toBeNull();

      // RESTRICT: a conta com nota nao some (5 anos de guarda).
      const apagar = await refused(
        db.query(`DELETE FROM "Bill" WHERE "id" = $1`, [f.billId]),
      );
      expect(['23001', '23503']).toContain(apagar.code);
      expect(apagar.constraint).toBe('FiscalDocument_bill_scope_fkey');
    },
  );

  ti('a nota do pedido e achada pela conta do pedido', async () => {
    const { document } = await abrirNota(escopo(), abertura(f.orderBillId, 4));
    expect((await repository.findLiveByOrder(escopo(), f.orderId))?.id).toBe(
      document.id,
    );
    expect(await repository.findLiveByOrder(escopo(), randomUUID())).toBeNull();
    expect(document.presenceIndicator).toBe(4);
  });

  ti('a lista do dia respeita a janela e a filial', async () => {
    const { document } = await abrirNota(escopo(), abertura(f.billId));
    await harness.runInTenant(f.tenantId, () =>
      abrirNota(
        { tenantId: f.tenantId, branchId: f.otherBranchId },
        abertura(f.otherBranchBillId),
      ),
    );
    const agora = Date.now();
    const janela = {
      from: new Date(agora - 60 * 60_000),
      to: new Date(agora + 60 * 60_000),
    };
    expect(
      (await repository.listCreatedBetween(escopo(), janela)).map(
        ({ id }) => id,
      ),
    ).toEqual([document.id]);
    expect(
      await repository.listCreatedBetween(escopo(), {
        from: new Date(agora - 3 * 60 * 60_000),
        to: new Date(agora - 2 * 60 * 60_000),
      }),
    ).toEqual([]);
  });

  ti(
    'as situacoes validas sao aceitas: autorizada, em contingencia e cancelada',
    async () => {
      const autorizadaEm = new Date('2026-10-16T15:00:00.000Z');
      const prazo = new Date('2026-10-16T15:30:00.000Z');
      const aceitas: Array<[string, Record<string, unknown>]> = [
        ['autorizada', autorizada(autorizadaEm, prazo, 123)],
        [
          'autorizada com protocolo17',
          {
            ...autorizada(autorizadaEm, prazo, 129),
            authorizationProtocol: '13526000000000001',
          },
        ],
        [
          'autorizada com XML privado, DANFE e CNPJ alfanumerico',
          {
            ...autorizada(autorizadaEm, prazo, 124),
            recipientTaxId: '12ABC34501DE35',
            xmlStorageKey: chaveDoXml(f, chave(124), 'AUTHORIZATION'),
            xmlSha256: 'a'.repeat(64),
            danfeUrl: 'https://homologacao.focusnfe.com.br/arquivos/danfe.html',
            qrCodeUrl:
              'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode?p=1',
          },
        ],
        [
          // O QR do PR e http por definicao da SEFAZ da UF, e vem do XML
          // autorizado sem reescrita: a nota autorizada com ele e gravada.
          'autorizada com o QR por http da SEFAZ do PR',
          {
            ...autorizada(autorizadaEm, prazo, 127),
            qrCodeUrl:
              'http://www.fazenda.pr.gov.br/nfce/qrcode?p=41261011222333000181650010000001271123456789|2|1|1|ABC',
          },
        ],
        [
          'em contingencia, sem protocolo ainda',
          {
            status: 'CONTINGENCY',
            series: 1,
            number: 125,
            accessKey: chave(125),
          },
        ],
        [
          'cancelada no prazo, com justificativa',
          {
            ...autorizada(autorizadaEm, prazo, 126),
            status: 'CANCELLED',
            cancelledAt: new Date('2026-10-16T15:10:00.000Z'),
            cancelReason: 'Cliente desistiu da compra no caixa',
            xmlStorageKey: chaveDoXml(f, chave(126), 'AUTHORIZATION'),
            xmlSha256: 'c'.repeat(64),
            cancellationXmlStorageKey: chaveDoXml(
              f,
              chave(126),
              'CANCELLATION',
            ),
            cancellationXmlSha256: 'd'.repeat(64),
          },
        ],
        ['rejeitada com codigo', { status: 'REJECTED', statusCode: '539' }],
        [
          'descartada com o codigo da recusa',
          { status: 'DISCARDED', statusCode: '539' },
        ],
        [
          // A rejeitada que veio da contingencia ja tem chave e numero.
          'descartada vinda da contingencia, com chave e sem protocolo',
          {
            status: 'DISCARDED',
            statusCode: '539',
            series: 1,
            number: 128,
            accessKey: chave(128),
          },
        ],
      ];
      // Uma por vez: e uma nota viva por conta.
      for (const [nome, extra] of aceitas) {
        const id = await insertDocument(db, f, extra);
        const lida = await db.query<{ status: string }>(
          `SELECT "status" FROM "FiscalDocument" WHERE "id" = $1`,
          [id],
        );
        expect({ nome, status: lida.rows[0]?.status }).toEqual({
          nome,
          status: extra.status ?? 'PENDING',
        });
        await db.query(`DELETE FROM "FiscalDocument" WHERE "id" = $1`, [id]);
      }
    },
  );

  ti('situacao invalida e recusada pela CHECK que a nomeia', async () => {
    const autorizadaEm = new Date('2026-10-16T15:00:00.000Z');
    const prazo = new Date('2026-10-16T15:30:00.000Z');
    const ok = autorizada(autorizadaEm, prazo, 200);
    const recusas: Array<[string, Record<string, unknown>, string]> = [
      [
        'situacao fora da lista',
        { status: 'EMITIDA' },
        'FiscalDocument_status_check',
      ],
      [
        'autorizada sem protocolo',
        { ...ok, authorizationProtocol: null },
        'FiscalDocument_status_check',
      ],
      ...[14, 16, 18].map(
        (length): [string, Record<string, unknown>, string] => [
          `protocolo com ${length} digitos`,
          { ...ok, authorizationProtocol: '1'.repeat(length) },
          'FiscalDocument_shape_check',
        ],
      ),
      [
        'autorizada sem prazo de cancelamento',
        { ...ok, cancellableUntil: null },
        'FiscalDocument_status_check',
      ],
      [
        'prazo de cancelamento antes da autorizacao',
        { ...ok, cancellableUntil: new Date('2026-10-16T14:59:00.000Z') },
        'FiscalDocument_status_check',
      ],
      [
        'numero que nao e o da chave',
        { ...ok, number: 201 },
        'FiscalDocument_status_check',
      ],
      [
        'serie que nao e a da chave',
        { ...ok, series: 2 },
        'FiscalDocument_status_check',
      ],
      [
        'cancelada com justificativa curta',
        {
          ...ok,
          status: 'CANCELLED',
          cancelledAt: new Date('2026-10-16T15:10:00.000Z'),
          cancelReason: 'desistiu',
        },
        'FiscalDocument_status_check',
      ],
      [
        'cancelamento numa nota que nao foi cancelada',
        { ...ok, cancelledAt: new Date('2026-10-16T15:10:00.000Z') },
        'FiscalDocument_status_check',
      ],
      [
        'rejeitada sem codigo',
        { status: 'REJECTED' },
        'FiscalDocument_status_check',
      ],
      [
        'descartada sem o codigo da recusa',
        { status: 'DISCARDED' },
        'FiscalDocument_status_check',
      ],
      [
        // So a recusa e descartada; a autorizada e cancelada, nunca descartada.
        'descartada com protocolo de autorizacao',
        { ...ok, status: 'DISCARDED', statusCode: '539' },
        'FiscalDocument_status_check',
      ],
      [
        'contingencia sem chave',
        { status: 'CONTINGENCY', series: 1, number: 9 },
        'FiscalDocument_status_check',
      ],
      [
        'chave de NF-e (modelo 55)',
        {
          ...ok,
          accessKey: `${chave(200).slice(0, 20)}55${chave(200).slice(22)}`,
        },
        'FiscalDocument_shape_check',
      ],
      [
        'XML no caminho do bucket publico',
        {
          xmlStorageKey: `tenants/${f.tenantId}/branches/${f.branchId}/x.xml`,
          xmlSha256: 'b'.repeat(64),
        },
        'FiscalDocument_shape_check',
      ],
      [
        'XML sem hash',
        { ...ok, xmlStorageKey: chaveDoXml(f, chave(200), 'AUTHORIZATION') },
        'FiscalDocument_shape_check',
      ],
      [
        'XML com `..` no caminho',
        {
          ...ok,
          xmlStorageKey: `fiscal-xml/../tenants/${f.tenantId}/x.xml`,
          xmlSha256: 'b'.repeat(64),
        },
        'FiscalDocument_shape_check',
      ],
      [
        'XML na pasta de outro tenant',
        {
          ...ok,
          xmlStorageKey: chaveDoXml(
            { tenantId: f.otherTenantId, branchId: f.branchId },
            chave(200),
            'AUTHORIZATION',
          ),
          xmlSha256: 'b'.repeat(64),
        },
        'FiscalDocument_shape_check',
      ],
      [
        'XML de outra nota',
        {
          ...ok,
          xmlStorageKey: chaveDoXml(f, chave(201), 'AUTHORIZATION'),
          xmlSha256: 'b'.repeat(64),
        },
        'FiscalDocument_shape_check',
      ],
      [
        'XML do cancelamento no lugar do XML da nota',
        {
          ...ok,
          xmlStorageKey: chaveDoXml(f, chave(200), 'CANCELLATION'),
          xmlSha256: 'b'.repeat(64),
        },
        'FiscalDocument_shape_check',
      ],
      [
        'XML sem chave de acesso',
        {
          xmlStorageKey: chaveDoXml(f, chave(200), 'AUTHORIZATION'),
          xmlSha256: 'b'.repeat(64),
        },
        'FiscalDocument_shape_check',
      ],
      [
        'CPF com mascara',
        { recipientTaxId: '123.456.789-09' },
        'FiscalDocument_shape_check',
      ],
      [
        'indPres que a NFC-e nao aceita',
        { presenceIndicator: 2 },
        'FiscalDocument_shape_check',
      ],
      ['total negativo', { totalCents: -1 }, 'FiscalDocument_shape_check'],
      [
        'ambiente desconhecido',
        { sefazEnvironment: 'SANDBOX' },
        'FiscalDocument_shape_check',
      ],
      [
        // A lista fechada de emissores mora no vocabulario TS; o banco
        // confere a forma da palavra.
        'provedor fora da forma',
        { issuerProvider: 'focus-nfe' },
        'FiscalDocument_shape_check',
      ],
      [
        'DANFE por http',
        { danfeUrl: 'http://x.example/danfe' },
        'FiscalDocument_shape_check',
      ],
      [
        'QR com esquema javascript',
        { qrCodeUrl: 'javascript:alert(1)' },
        'FiscalDocument_shape_check',
      ],
      [
        'QR por ftp',
        { qrCodeUrl: 'ftp://www.fazenda.pr.gov.br/nfce/qrcode' },
        'FiscalDocument_shape_check',
      ],
    ];
    for (const [nome, extra, constraint] of recusas) {
      expect({
        nome,
        ...(await refused(insertDocument(db, f, extra))),
      }).toEqual({
        nome,
        code: '23514',
        constraint,
      });
    }

    // A tentativa e o diario tambem recusam a situacao fora da lista.
    const { document } = await abrirNota(escopo(), abertura(f.billId));
    for (const [nome, extra] of [
      ['situacao da tentativa', { status: 'DONE' }],
      ['viva com hora do fim', { status: 'PENDING', finishedAt: new Date() }],
      ['terminada sem hora do fim', { status: 'SUCCEEDED' }],
      ['enviando sem hora do inicio', { status: 'SENDING' }],
    ] as const) {
      expect({
        nome,
        ...(await refused(
          insertAttempt(db, f, {
            documentId: document.id,
            billId: f.billId,
            sequence: 7,
            idempotencyKey: `nfce-issue:${f.billId}:7`,
            ...extra,
          }),
        )),
      }).toEqual({
        nome,
        code: '23514',
        constraint: 'FiscalDocumentAttempt_shape_check',
      });
    }
    for (const [nome, type, toStatus] of [
      ['tipo de evento desconhecido', 'EMITIDO', null],
      ['evento para situacao desconhecida', 'AUTHORIZED', 'EMITIDA'],
    ] as const) {
      expect({
        nome,
        ...(await refused(
          db.query(
            `INSERT INTO "FiscalDocumentEvent"
               ("id", "tenantId", "branchId", "documentId", "type", "toStatus")
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [randomUUID(), f.tenantId, f.branchId, document.id, type, toStatus],
          ),
        )),
      }).toEqual({
        nome,
        code: '23514',
        constraint: 'FiscalDocumentEvent_shape_check',
      });
    }
  });
});

type Fixture = {
  tenantId: string;
  otherTenantId: string;
  branchId: string;
  otherBranchId: string;
  otherTenantBranchId: string;
  billId: string;
  otherBillId: string;
  raceBillId: string;
  orderId: string;
  orderBillId: string;
  otherBranchBillId: string;
  otherTenantBillId: string;
  userRef: string;
};

function abertura(billId: string, presenceIndicator: 1 | 4 | 5 = 1) {
  return {
    billId,
    environment: 'HOMOLOGACAO' as const,
    totalCents: 5_900,
    presenceIndicator,
    recipientTaxId: '12345678909',
  };
}

/** A chave do XML como o armazenamento privado a gera. */
function chaveDoXml(
  scope: { tenantId: string; branchId: string },
  accessKey: string,
  kind: 'AUTHORIZATION' | 'CANCELLATION',
): string {
  return buildFiscalXmlKey({ scope, accessKey, kind });
}

/** UF 35, AAMM 2610, CNPJ, modelo 65, serie 001, o numero, emissao 1. */
function chave(numero: number): string {
  return `35261011222333000181650010${String(numero).padStart(8, '0')}1123456789`;
}

function autorizada(
  authorizedAt: Date,
  cancellableUntil: Date,
  numero: number,
): Record<string, unknown> {
  return {
    status: 'AUTHORIZED',
    series: 1,
    number: numero,
    accessKey: chave(numero),
    authorizationProtocol: '135260000000001',
    authorizedAt,
    cancellableUntil,
  };
}

async function insertRow(
  db: Client,
  table: string,
  row: Record<string, unknown>,
): Promise<string> {
  const names = Object.keys(row);
  await db.query(
    `INSERT INTO "${table}" (${names
      .map((name) => `"${name}"`)
      .join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    names.map((name) => row[name]),
  );
  return row.id as string;
}

function insertDocument(
  db: Client,
  f: Pick<Fixture, 'tenantId' | 'branchId' | 'billId'>,
  extra: Record<string, unknown>,
): Promise<string> {
  const id = randomUUID();
  return insertRow(db, 'FiscalDocument', {
    id,
    tenantId: f.tenantId,
    branchId: f.branchId,
    billId: f.billId,
    providerRef: focusRefForDocument(id),
    sefazEnvironment: 'HOMOLOGACAO',
    totalCents: 5_900,
    presenceIndicator: 1,
    updatedAt: new Date(),
    ...extra,
  });
}

function insertAttempt(
  db: Client,
  f: Pick<Fixture, 'tenantId' | 'branchId'>,
  extra: Record<string, unknown>,
): Promise<string> {
  return insertRow(db, 'FiscalDocumentAttempt', {
    id: randomUUID(),
    tenantId: f.tenantId,
    branchId: f.branchId,
    kind: 'ISSUE',
    status: 'PENDING',
    updatedAt: new Date(),
    ...extra,
  });
}

async function refused(
  promise: Promise<unknown>,
): Promise<{ code: string; constraint: string }> {
  try {
    await promise;
  } catch (error) {
    const pg = error as { code?: string; constraint?: string };
    return { code: pg.code ?? '', constraint: pg.constraint ?? '' };
  }
  throw new Error('a escrita deveria ter sido recusada');
}

/**
 * Tenant A com duas filiais e tenant B com uma. Na filial principal: duas
 * contas de mesa, uma conta livre para a corrida e a conta de um pedido de
 * delivery. Uma conta em cada filial alheia: o alvo das escritas cruzadas.
 */
async function seed(
  prisma: PrismaService,
  harness: TenantIntegrationHarness,
  tenantId: string,
  otherTenantId: string,
): Promise<Fixture> {
  const filial = (owner: string) =>
    harness.runInTenant(owner, async () => {
      const branch = await prisma.branch.create({
        data: {
          tenantId: owner,
          name: 'Filial da nota',
          slug: `filial-nota-${randomUUID()}`,
        },
      });
      // Toda conta tem mesa ou pedido (`Bill_origin_check`): a de balcao
      // nasce do pedido para viagem, como no caixa.
      const conta = async () => {
        const order = await prisma.order.create({
          data: {
            tenantId: owner,
            branchId: branch.id,
            channel: 'TAKEAWAY',
            createdBy: randomUUID(),
            totalCents: 5_900,
          },
        });
        const bill = await prisma.bill.create({
          data: {
            tenantId: owner,
            branchId: branch.id,
            orderId: order.id,
            channel: 'TAKEAWAY',
            totalCents: 5_900,
          },
        });
        return bill.id;
      };
      return { branchId: branch.id, conta };
    });
  const principal = await filial(tenantId);
  const outraFilial = await filial(tenantId);
  const outroTenant = await filial(otherTenantId);

  const pedido = await harness.runInTenant(tenantId, async () => {
    const order = await prisma.order.create({
      data: {
        tenantId,
        branchId: principal.branchId,
        channel: 'DELIVERY',
        createdBy: randomUUID(),
        totalCents: 5_900,
      },
    });
    const bill = await prisma.bill.create({
      data: {
        tenantId,
        branchId: principal.branchId,
        orderId: order.id,
        channel: 'DELIVERY',
        totalCents: 5_900,
      },
    });
    return { orderId: order.id, billId: bill.id };
  });

  return {
    tenantId,
    otherTenantId,
    branchId: principal.branchId,
    otherBranchId: outraFilial.branchId,
    otherTenantBranchId: outroTenant.branchId,
    billId: await harness.runInTenant(tenantId, principal.conta),
    otherBillId: await harness.runInTenant(tenantId, principal.conta),
    raceBillId: await harness.runInTenant(tenantId, principal.conta),
    orderId: pedido.orderId,
    orderBillId: pedido.billId,
    otherBranchBillId: await harness.runInTenant(tenantId, outraFilial.conta),
    otherTenantBillId: await harness.runInTenant(
      otherTenantId,
      outroTenant.conta,
    ),
    userRef: randomUUID(),
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
