import { fiscalTaxIssues, type FiscalTaxContext } from './fiscal-tax-rules';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import type {
  FiscalCategoryCodesDto,
  FiscalProductCodesDto,
} from './dto/fiscal-codes.dto';
import type { FiscalCodesImportDto } from './dto/fiscal-import.dto';
import {
  loadFiscalCatalog,
  productFiscalView,
  productViews,
  unconfirmed,
  type CatalogCategory,
  type CatalogProduct,
  type FiscalCatalog,
  type StoredCodeRow,
} from './fiscal-catalog';
import {
  changedFiscalFields,
  FISCAL_CODE_FIELDS,
  hasAnyFiscalCode,
  pickFiscalCodes,
  readFiscalCodes,
  requiredFiscalFields,
  type ProductFiscalField,
} from './fiscal-codes';
import {
  FISCAL_CSV_MAX_LISTED_ERRORS,
  foldName,
  parseFiscalCodesCsv,
  type FiscalCsvIssue,
  type FiscalCsvParse,
  type FiscalCsvRow,
} from './fiscal-codes-csv';
import {
  activeBranchRequired,
  categoryNotFound,
  codesConflict,
  codesInvalid,
  csvChanged,
  csvInvalid,
  productNotFound,
  rethrowFiscalCodesWriteError,
} from './fiscal-errors';
import {
  beginFiscalConfigurationChange,
  recordFiscalConfigurationChange,
} from './fiscal-configuration';

const PRODUCT_CODE_FIELDS = [...FISCAL_CODE_FIELDS, 'gtin'] as const;

type CodeValues = Partial<Record<ProductFiscalField, string | number | null>>;

/** O que uma linha (da tela ou do CSV) faz com o que esta gravado. */
export type FiscalCodeAction = 'CREATE' | 'UPDATE' | 'CLEAR' | 'UNCHANGED';

type PlannedChange = {
  line: number;
  kind: 'CATEGORY' | 'PRODUCT';
  id: string;
  name: string;
  action: FiscalCodeAction;
  changedFields: ProductFiscalField[];
  next: CodeValues;
  /** O que estava gravado antes (a trilha guarda o valor anterior). */
  before: CodeValues | null;
  /** A sugestao pendente que o arquivo nao cobriu inteira segue pendente. */
  keepsPending: boolean;
};

type ImportPlan = {
  parse: FiscalCsvParse;
  errors: FiscalCsvIssue[];
  changes: PlannedChange[];
};

type ActionCounts = Record<FiscalCodeAction, number>;

/** Quantas linhas planejadas a previa lista (as contagens vem sempre). */
const PREVIEW_LISTED_ITEMS = 300;

/**
 * Mudancas por linha de auditoria da importacao. A trilha guarda TODAS (id,
 * acao, campos, valor anterior e novo), em paginas deste tamanho, para nenhuma
 * linha da trilha passar de ~100 KB num arquivo no teto.
 */
const AUDIT_ITEMS_PER_ROW = 250;

/** Quantos ids o aviso de realtime leva; o resto a tela recarrega. */
const REALTIME_LISTED_IDS = 200;

/**
 * OS CODIGOS FISCAIS DA CATEGORIA E DO PRODUTO, e o CSV do contador (nota
 * fiscal, passo F1, D7).
 *
 * O contador confirma uma vez por categoria e cada produto herda, campo a
 * campo; o produto so guarda a EXCECAO. Gravar pela tela ou pelo CSV conta
 * como confirmado (quem grava e quem atesta): so a sugestao do MaWall
 * (`SUGGESTED`) fica "a confirmar", e o CSV so a confirma quando traz cada
 * coluna que conta (as exigidas pelo regime e as que a sugestao preencheu).
 *
 * A importacao NAO pede segundo fator. Decisao pelo "100% simplificado" do
 * dono: o CSV so grava codigos (nao move dinheiro, nao liga a nota), passa
 * pela previa, e o que entrou fica na trilha com o hash do arquivo. O recibo
 * HTTP cobre o duplo clique; o arquivo repetido nao muda nada (as linhas
 * iguais ficam `UNCHANGED` e nada e escrito).
 *
 * Toda gravacao de codigos da filial (tela e CSV) passa pela mesma trava
 * (`lockBranchFiscalCodes`) antes de ler o que esta gravado: duas abas
 * importando o mesmo arquivo, ou a tela salvando no meio da importacao,
 * fazem uma esperar a outra, e o plano de cada uma enxerga o que a anterior
 * gravou. O que escapa da trava (o cardapio apagando a categoria no meio)
 * volta 409 `FISCAL_CODES_CONFLICT`, nunca 500 nem relatorio falso.
 */
@Injectable()
export class FiscalCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  /** As categorias com seus codigos e os produtos com o efetivo e o que falta. */
  async listCodes(user: JwtPayload) {
    const scope = scopeOf(user);
    const catalog = await loadFiscalCatalog(this.prisma, scope);
    const productCount = new Map<string, number>();
    for (const product of catalog.products) {
      if (!product.categoryId) continue;
      productCount.set(
        product.categoryId,
        (productCount.get(product.categoryId) ?? 0) + 1,
      );
    }
    return {
      taxRegime: catalog.taxRegime,
      categories: catalog.categories.map((category) => ({
        ...categoryView(category, catalog.taxRegime, {
          state: catalog.state,
          date: new Date(),
        }),
        productCount: productCount.get(category.id) ?? 0,
      })),
      products: productViews(catalog),
    };
  }

  async getProductCodes(user: JwtPayload, productId: string) {
    const scope = scopeOf(user);
    const catalog = await loadFiscalCatalog(this.prisma, scope, {
      productIds: [productId],
    });
    const product = catalog.products[0];
    if (!product) throw productNotFound();
    return this.productView(catalog, product);
  }

  async putCategoryCodes(
    user: JwtPayload,
    categoryId: string,
    dto: FiscalCategoryCodesDto,
  ) {
    const scope = scopeOf(user);
    const read = readFiscalCodes(
      dto as Partial<Record<(typeof FISCAL_CODE_FIELDS)[number], unknown>>,
      FISCAL_CODE_FIELDS,
    );
    if (read.errors.length > 0) throw codesInvalid(read.errors);

    const outcome = await this.prisma.$transaction(async (tx) => {
      await beginFiscalConfigurationChange(tx, scope, {
        actorId: user.sub,
        reason: 'CATEGORY_CODES_EDITED',
      });
      const category = await tx.category.findFirst({
        where: {
          id: categoryId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { id: true, name: true },
      });
      if (!category) throw categoryNotFound();
      const current = await tx.categoryFiscalCode.findUnique({
        where: {
          tenantId_branchId_categoryId: { ...scope, categoryId },
        },
      });
      const action = planAction(current, read.codes, FISCAL_CODE_FIELDS);
      if (action.action === 'UNCHANGED') return action;
      await writeCategoryCodes(tx, scope, categoryId, action, 'MANUAL', user);
      await recordFiscalConfigurationChange(
        tx,
        scope,
        {
          actorId: user.sub,
          reason:
            action.action === 'CLEAR'
              ? 'CATEGORY_CODES_CLEARED'
              : 'CATEGORY_CODES_EDITED',
        },
        { categoryIds: [categoryId], productIds: [] },
      );
      await this.auditLogService.createWithin(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: user.sub,
        action: 'fiscal.category_codes.updated',
        entity: 'CategoryFiscalCode',
        entityId: categoryId,
        before: toJson(current ? pickFiscalCodes(current) : null),
        after: toJson(action.action === 'CLEAR' ? null : read.codes),
        metadata: toJson({
          changedFields: action.changedFields,
          cleared: action.action === 'CLEAR',
        }),
      });
      return action;
    });

    if (outcome.action !== 'UNCHANGED') {
      this.afterCommit(() =>
        this.realtimeService.emitToBranch(
          scope.tenantId,
          scope.branchId,
          'category.fiscal_codes_updated',
          { categoryIds: [categoryId], changedFields: outcome.changedFields },
        ),
      );
    }
    const catalog = await loadFiscalCatalog(this.prisma, scope, {
      productIds: [],
    });
    const category = catalog.categories.find((row) => row.id === categoryId);
    return {
      action: outcome.action,
      ...categoryView(
        category ?? { id: categoryId, name: '', isActive: true, codes: null },
        catalog.taxRegime,
        { state: catalog.state, date: new Date() },
      ),
    };
  }

  async putProductCodes(
    user: JwtPayload,
    productId: string,
    dto: FiscalProductCodesDto,
  ) {
    const read = readFiscalCodes(
      dto as Partial<Record<ProductFiscalField, unknown>>,
      PRODUCT_CODE_FIELDS,
    );
    if (read.errors.length > 0) throw codesInvalid(read.errors);
    return this.writeProduct(user, productId, read.codes);
  }

  /** Volta a herdar tudo da categoria. Repetir nao muda nada. */
  async clearProductCodes(user: JwtPayload, productId: string) {
    return this.writeProduct(user, productId, {});
  }

  private async writeProduct(
    user: JwtPayload,
    productId: string,
    codes: CodeValues,
  ) {
    const scope = scopeOf(user);
    const outcome = await this.prisma.$transaction(async (tx) => {
      await beginFiscalConfigurationChange(tx, scope, {
        actorId: user.sub,
        reason: 'PRODUCT_CODES_EDITED',
      });
      const product = await tx.product.findFirst({
        where: {
          id: productId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { id: true },
      });
      if (!product) throw productNotFound();
      const current = await tx.productFiscalCode.findUnique({
        where: { tenantId_branchId_productId: { ...scope, productId } },
      });
      const action = planAction(current, codes, PRODUCT_CODE_FIELDS);
      if (action.action === 'UNCHANGED') return action;
      await writeProductCodes(tx, scope, productId, action, 'MANUAL', user);
      await recordFiscalConfigurationChange(
        tx,
        scope,
        {
          actorId: user.sub,
          reason:
            action.action === 'CLEAR'
              ? 'PRODUCT_CODES_CLEARED'
              : 'PRODUCT_CODES_EDITED',
        },
        { productIds: [productId], categoryIds: [] },
      );
      await this.auditLogService.createWithin(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: user.sub,
        action:
          action.action === 'CLEAR'
            ? 'fiscal.product_codes.cleared'
            : 'fiscal.product_codes.updated',
        entity: 'ProductFiscalCode',
        entityId: productId,
        before: toJson(
          current
            ? {
                ...pickFiscalCodes(current),
                gtin: current.gtin?.trim() || null,
              }
            : null,
        ),
        after: toJson(action.action === 'CLEAR' ? null : codes),
        metadata: toJson({ changedFields: action.changedFields }),
      });
      return action;
    });

    if (outcome.action !== 'UNCHANGED') {
      this.afterCommit(() =>
        this.realtimeService.emitToBranch(
          scope.tenantId,
          scope.branchId,
          'product.fiscal_codes_updated',
          { productIds: [productId], changedFields: outcome.changedFields },
        ),
      );
    }
    const catalog = await loadFiscalCatalog(this.prisma, scope, {
      productIds: [productId],
    });
    const product = catalog.products[0];
    if (!product) throw productNotFound();
    return { action: outcome.action, ...this.productView(catalog, product) };
  }

  /**
   * A PREVIA: o que o arquivo faria, sem gravar nada. Mesmo crivo e mesmo
   * plano da importacao, entao o que a previa mostra e exatamente o que a
   * importacao grava.
   */
  async previewImport(user: JwtPayload, dto: FiscalCodesImportDto) {
    const scope = scopeOf(user);
    const plan = await this.plan(this.prisma, scope, dto.csv);
    return importReport(plan, false);
  }

  /** Tudo ou nada: uma linha recusada e nada e gravado. */
  async importCodes(user: JwtPayload, dto: FiscalCodesImportDto) {
    const scope = scopeOf(user);
    const outcome = await this.prisma.$transaction(async (tx) => {
      await beginFiscalConfigurationChange(tx, scope, {
        actorId: user.sub,
        reason: 'CODES_CSV_IMPORTED',
      });
      const plan = await this.plan(tx, scope, dto.csv);
      if (
        dto.expectedSha256 != null &&
        dto.expectedSha256 !== plan.parse.sha256
      ) {
        throw csvChanged();
      }
      if (plan.errors.length > 0) {
        throw csvInvalid(
          plan.errors.slice(0, FISCAL_CSV_MAX_LISTED_ERRORS),
          plan.errors.length,
        );
      }
      const applied = plan.changes.filter(
        (change) => change.action !== 'UNCHANGED',
      );
      await writeImportedCodes(tx, scope, applied, user);
      if (applied.length > 0) {
        await recordFiscalConfigurationChange(
          tx,
          scope,
          {
            actorId: user.sub,
            reason: 'CODES_CSV_IMPORTED',
          },
          {
            categoryIds: applied
              .filter((change) => change.kind === 'CATEGORY')
              .map((change) => change.id),
            productIds: applied
              .filter((change) => change.kind === 'PRODUCT')
              .map((change) => change.id),
          },
        );
        const report = importReport(plan, true);
        // A trilha guarda cada mudanca (id, acao, campos, antes e depois), em
        // paginas: o arquivo nao fica guardado, entao o hash sozinho nao
        // reconstroi o que um CSV limpou ou sobrescreveu.
        const pages = chunked(applied, AUDIT_ITEMS_PER_ROW);
        for (const [index, page] of pages.entries()) {
          await this.auditLogService.createWithin(tx, {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            userId: user.sub,
            action: 'fiscal.codes.imported',
            entity: 'FiscalCodesImport',
            entityId: plan.parse.sha256,
            metadata: toJson({
              sha256: plan.parse.sha256,
              columns: plan.parse.columns,
              rows: plan.parse.rows.length,
              categories: report.summary.categories,
              products: report.summary.products,
              page: index + 1,
              pages: pages.length,
              items: page.map(auditItem),
            }),
          });
        }
      }
      return { plan, applied };
    });

    const listed = (kind: PlannedChange['kind']) => {
      const ids = outcome.applied
        .filter((change) => change.kind === kind)
        .map((change) => change.id);
      // O aviso vai para todo aparelho da filial: leva poucos ids e a
      // contagem; com a lista cortada, a tela recarrega `GET /fiscal/codes`.
      return {
        ids: ids.slice(0, REALTIME_LISTED_IDS),
        count: ids.length,
        truncated: ids.length > REALTIME_LISTED_IDS,
      };
    };
    const categories = listed('CATEGORY');
    const products = listed('PRODUCT');
    const sha256 = outcome.plan.parse.sha256;
    this.afterCommit(() => {
      if (categories.count > 0) {
        this.realtimeService.emitToBranch(
          scope.tenantId,
          scope.branchId,
          'category.fiscal_codes_updated',
          {
            categoryIds: categories.ids,
            count: categories.count,
            truncated: categories.truncated,
            source: 'CSV_IMPORT',
            sha256,
          },
        );
      }
      if (products.count > 0) {
        this.realtimeService.emitToBranch(
          scope.tenantId,
          scope.branchId,
          'product.fiscal_codes_updated',
          {
            productIds: products.ids,
            count: products.count,
            truncated: products.truncated,
            source: 'CSV_IMPORT',
            sha256,
          },
        );
      }
    });
    return importReport(outcome.plan, true);
  }

  private async plan(
    db: PrismaService | Prisma.TransactionClient,
    scope: Scope,
    csv: string,
  ): Promise<ImportPlan> {
    const parse = parseFiscalCodesCsv(csv);
    // Nenhuma linha legivel (arquivo vazio, cabecalho recusado, tamanho,
    // aspas abertas, ou toda linha recusada no formato): nada a casar.
    if (parse.rows.length === 0) {
      return { parse, errors: parse.errors, changes: [] };
    }
    const catalog = await loadFiscalCatalog(db, scope);
    const resolver = new CatalogResolver(catalog);
    const errors: FiscalCsvIssue[] = [...parse.errors];
    const changes: PlannedChange[] = [];
    const seen = new Set<string>();
    const required = new Set<ProductFiscalField>(
      requiredFiscalFields(catalog.taxRegime),
    );

    for (const row of parse.rows) {
      const target = resolver.resolve(row);
      if ('code' in target) {
        errors.push({
          line: row.line,
          code: target.code,
          column: target.column,
        });
        continue;
      }
      const key = `${row.kind}:${target.id}`;
      if (seen.has(key)) {
        errors.push({ line: row.line, code: 'CSV_DUPLICATE_TARGET' });
        continue;
      }
      seen.add(key);
      const fields =
        row.kind === 'CATEGORY' ? FISCAL_CODE_FIELDS : PRODUCT_CODE_FIELDS;
      // Coluna ausente no cabecalho mantem o gravado; presente, manda.
      const before = target.codes ? storedValues(target.codes, fields) : null;
      const next: CodeValues = {};
      for (const field of fields) {
        next[field] =
          field in row.codes
            ? (row.codes[field] ?? null)
            : (before?.[field] ?? null);
      }
      // A sugestao pendente so vira confirmada se o contador viu cada campo
      // que conta: os exigidos pelo regime e os que a sugestao preencheu. Com
      // menos colunas, grava o que veio e a linha segue "a confirmar".
      const confirms =
        !unconfirmed(target.codes) ||
        fields.every(
          (field) =>
            field in row.codes ||
            (!required.has(field) && (before?.[field] ?? null) === null),
        );
      const action = planAction(target.codes, next, fields, confirms);
      changes.push({
        line: row.line,
        kind: row.kind,
        id: target.id,
        name: target.name,
        ...action,
        before,
        keepsPending: action.action === 'UPDATE' && !confirms,
      });
    }
    errors.sort((left, right) => left.line - right.line);
    return { parse, errors, changes };
  }

  private productView(catalog: FiscalCatalog, product: CatalogProduct) {
    const category = product.categoryId
      ? (catalog.categories.find((row) => row.id === product.categoryId) ??
        null)
      : null;
    return {
      taxRegime: catalog.taxRegime,
      ...productFiscalView(product, category, catalog.taxRegime, {
        state: catalog.state,
        date: new Date(),
      }),
      category: category
        ? categoryView(category, catalog.taxRegime, {
            state: catalog.state,
            date: new Date(),
          })
        : null,
    };
  }

  private afterCommit(effect: () => void) {
    if (!this.prisma.deferAfterCommitIfActive(effect)) effect();
  }
}

type Scope = { tenantId: string; branchId: string };

function scopeOf(user: JwtPayload): Scope {
  if (!user.branchId) throw activeBranchRequired();
  return { tenantId: user.tenantId, branchId: user.branchId };
}

function categoryView(
  category: CatalogCategory,
  regime: number | null,
  context: FiscalTaxContext,
) {
  return {
    categoryId: category.id,
    name: category.name,
    isActive: category.isActive,
    codes: category.codes ? pickFiscalCodes(category.codes) : null,
    taxIssues: category.codes
      ? fiscalTaxIssues(pickFiscalCodes(category.codes), regime, context)
      : [],
    source: category.codes?.source ?? null,
    confirmedAt: category.codes?.confirmedAt ?? null,
    toConfirm: unconfirmed(category.codes),
    updatedAt: category.codes?.updatedAt ?? null,
  };
}

/** Os codigos gravados de `fields`, normalizados (o GTIN so o produto tem). */
function storedValues(
  codes: StoredCodeRow & { gtin?: string | null },
  fields: readonly ProductFiscalField[],
): CodeValues {
  const picked: CodeValues = {
    ...pickFiscalCodes(codes),
    gtin: codes.gtin?.trim() || null,
  };
  const values: CodeValues = {};
  for (const field of fields) values[field] = picked[field] ?? null;
  return values;
}

/** Uma mudanca aplicada, como a trilha guarda: so os campos que mudaram. */
function auditItem(change: PlannedChange) {
  const only = (values: CodeValues | null) =>
    Object.fromEntries(
      change.changedFields.map((field) => [field, values?.[field] ?? null]),
    );
  return {
    kind: change.kind,
    id: change.id,
    action: change.action,
    changedFields: change.changedFields,
    before: only(change.before),
    after: only(change.action === 'CLEAR' ? null : change.next),
    ...(change.keepsPending ? { keepsPending: true } : {}),
  };
}

/**
 * O que gravar: nada (UNCHANGED), apagar a linha (CLEAR: tudo vazio), criar
 * ou atualizar. Os mesmos codigos ja confirmados nao mudam nada; os mesmos
 * codigos de uma SUGESTAO ainda nao confirmada mudam (a gravacao confirma),
 * a menos que `confirms` diga que quem grava nao viu a sugestao inteira (o
 * CSV com menos colunas): ai so a mudanca de valor conta.
 */
function planAction<F extends ProductFiscalField>(
  current:
    | (Partial<Record<F, unknown>> & {
        source: string;
        confirmedAt: Date | null;
      })
    | null,
  next: CodeValues,
  fields: readonly F[],
  confirms = true,
): { action: FiscalCodeAction; changedFields: F[]; next: CodeValues } {
  const changedFields = changedFiscalFields(
    current,
    next as Partial<Record<F, unknown>>,
    fields,
  );
  if (!hasAnyFiscalCode(next)) {
    return {
      action: current ? 'CLEAR' : 'UNCHANGED',
      changedFields: current ? changedFields : [],
      next,
    };
  }
  if (!current) return { action: 'CREATE', changedFields, next };
  const pending =
    confirms && current.source === 'SUGGESTED' && !current.confirmedAt;
  if (changedFields.length === 0 && !pending) {
    return { action: 'UNCHANGED', changedFields, next };
  }
  return { action: 'UPDATE', changedFields, next };
}

type WriteSource = 'MANUAL' | 'CSV_IMPORT';

function codeData(
  change: { next: CodeValues },
  fields: readonly ProductFiscalField[],
) {
  const data: Record<string, string | number | null> = {};
  for (const field of fields) data[field] = change.next[field] ?? null;
  return data;
}

async function writeCategoryCodes(
  tx: Prisma.TransactionClient,
  scope: Scope,
  categoryId: string,
  change: { action: FiscalCodeAction; next: CodeValues },
  source: WriteSource,
  user: JwtPayload,
) {
  if (change.action === 'CLEAR') {
    await tx.categoryFiscalCode.deleteMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        categoryId,
      },
    });
    return;
  }
  const data = {
    ...codeData(change, FISCAL_CODE_FIELDS),
    source,
    confirmedAt: new Date(),
    confirmedBy: user.sub,
  } as Prisma.CategoryFiscalCodeUncheckedUpdateInput;
  await tx.categoryFiscalCode
    .upsert({
      where: { tenantId_branchId_categoryId: { ...scope, categoryId } },
      create: {
        ...(data as Prisma.CategoryFiscalCodeUncheckedCreateInput),
        ...scope,
        categoryId,
      },
      update: data,
    })
    .catch(rethrowFiscalCodesWriteError);
}

async function writeProductCodes(
  tx: Prisma.TransactionClient,
  scope: Scope,
  productId: string,
  change: { action: FiscalCodeAction; next: CodeValues },
  source: WriteSource,
  user: JwtPayload,
) {
  if (change.action === 'CLEAR') {
    await tx.productFiscalCode.deleteMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, productId },
    });
    return;
  }
  const data = {
    ...codeData(change, PRODUCT_CODE_FIELDS),
    source,
    confirmedAt: new Date(),
    confirmedBy: user.sub,
  } as Prisma.ProductFiscalCodeUncheckedUpdateInput;
  await tx.productFiscalCode
    .upsert({
      where: { tenantId_branchId_productId: { ...scope, productId } },
      create: {
        ...(data as Prisma.ProductFiscalCodeUncheckedCreateInput),
        ...scope,
        productId,
      },
      update: data,
    })
    .catch(rethrowFiscalCodesWriteError);
}

/** Linhas por comando na gravacao em lote do CSV. */
const IMPORT_WRITE_CHUNK = 500;

function chunked<T>(rows: T[], size = IMPORT_WRITE_CHUNK) {
  const chunks: T[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    chunks.push(rows.slice(start, start + size));
  }
  return chunks;
}

/**
 * Cada comando do lote tem que tocar exatamente as linhas do plano. Menos
 * linhas quer dizer que alguem fora da trava mudou a tabela no meio (o
 * cardapio apagou a categoria, e a cascata levou os codigos): o relatorio e a
 * trilha diriam "gravado" sem ter gravado. Recusa a importacao inteira.
 */
function expectRows(affected: number, planned: number) {
  if (affected !== planned) throw codesConflict();
}

/**
 * GRAVA O CSV EM LOTE, dentro da transacao do recibo HTTP (30 s). Linha a
 * linha, um arquivo no teto (`FISCAL_CSV_MAX_ROWS`) levava 12 s no Postgres
 * local, e na Railway a rede multiplica cada ida e volta. Em lote sao poucos
 * comandos por arquivo: apaga o que limpou, cria o novo com `createMany`, e o
 * que mudou vai num `UPDATE ... FROM (VALUES ...)` por pedaco, seguido do
 * `updateMany` que carimba origem, confirmacao e `updatedAt` pelo Prisma (a
 * sugestao que segue pendente so ganha o `updatedAt`).
 */
async function writeImportedCodes(
  tx: Prisma.TransactionClient,
  scope: Scope,
  changes: PlannedChange[],
  user: JwtPayload,
) {
  const confirmedAt = new Date();
  const stamp = { source: 'CSV_IMPORT', confirmedAt, confirmedBy: user.sub };
  const of = (kind: PlannedChange['kind'], action: FiscalCodeAction) =>
    changes.filter(
      (change) => change.kind === kind && change.action === action,
    );
  const ids = (rows: PlannedChange[]) => rows.map((change) => change.id);

  const clearedCategories = ids(of('CATEGORY', 'CLEAR'));
  if (clearedCategories.length > 0) {
    const deleted = await tx.categoryFiscalCode.deleteMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        categoryId: { in: clearedCategories },
      },
    });
    expectRows(deleted.count, clearedCategories.length);
  }
  for (const chunk of chunked(of('CATEGORY', 'CREATE'))) {
    await tx.categoryFiscalCode
      .createMany({
        data: chunk.map((change) => ({
          ...codeData(change, FISCAL_CODE_FIELDS),
          ...stamp,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          categoryId: change.id,
        })),
      })
      .catch(rethrowFiscalCodesWriteError);
  }
  for (const chunk of chunked(of('CATEGORY', 'UPDATE'))) {
    await updateCodesInBatch(tx, scope, 'CATEGORY', chunk);
    const confirmed = ids(chunk.filter((change) => !change.keepsPending));
    const pending = ids(chunk.filter((change) => change.keepsPending));
    if (confirmed.length > 0) {
      const stamped = await tx.categoryFiscalCode.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          categoryId: { in: confirmed },
        },
        data: stamp,
      });
      expectRows(stamped.count, confirmed.length);
    }
    if (pending.length > 0) {
      const touched = await tx.categoryFiscalCode.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          categoryId: { in: pending },
        },
        data: { updatedAt: confirmedAt },
      });
      expectRows(touched.count, pending.length);
    }
  }

  const clearedProducts = ids(of('PRODUCT', 'CLEAR'));
  if (clearedProducts.length > 0) {
    const deleted = await tx.productFiscalCode.deleteMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        productId: { in: clearedProducts },
      },
    });
    expectRows(deleted.count, clearedProducts.length);
  }
  for (const chunk of chunked(of('PRODUCT', 'CREATE'))) {
    await tx.productFiscalCode
      .createMany({
        data: chunk.map((change) => ({
          ...codeData(change, PRODUCT_CODE_FIELDS),
          ...stamp,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          productId: change.id,
        })),
      })
      .catch(rethrowFiscalCodesWriteError);
  }
  for (const chunk of chunked(of('PRODUCT', 'UPDATE'))) {
    await updateCodesInBatch(tx, scope, 'PRODUCT', chunk);
    const confirmed = ids(chunk.filter((change) => !change.keepsPending));
    const pending = ids(chunk.filter((change) => change.keepsPending));
    if (confirmed.length > 0) {
      const stamped = await tx.productFiscalCode.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          productId: { in: confirmed },
        },
        data: stamp,
      });
      expectRows(stamped.count, confirmed.length);
    }
    if (pending.length > 0) {
      const touched = await tx.productFiscalCode.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          productId: { in: pending },
        },
        data: { updatedAt: confirmedAt },
      });
      expectRows(touched.count, pending.length);
    }
  }
}

/** Tabela, chave e colunas de cada tipo de linha. Identificadores fixos. */
const BATCH_TARGET = {
  CATEGORY: {
    table: Prisma.raw('"CategoryFiscalCode"'),
    key: Prisma.raw('"categoryId"'),
    fields: FISCAL_CODE_FIELDS,
  },
  PRODUCT: {
    table: Prisma.raw('"ProductFiscalCode"'),
    key: Prisma.raw('"productId"'),
    fields: PRODUCT_CODE_FIELDS,
  },
} as const;

/**
 * Os codigos de varias linhas num comando so. Cada valor vai como parametro
 * (nunca texto do arquivo dentro do SQL); a origem e numero, o resto texto,
 * e a CHECK do banco continua valendo (23514 vira `FISCAL_STORAGE_REJECTED`).
 */
async function updateCodesInBatch(
  tx: Prisma.TransactionClient,
  scope: Scope,
  kind: PlannedChange['kind'],
  chunk: PlannedChange[],
) {
  const target = BATCH_TARGET[kind];
  const fields: readonly ProductFiscalField[] = target.fields;
  const column = (field: string) => Prisma.raw(`"${field}"`);
  const rows = chunk.map((change) => {
    const values = fields.map((field) =>
      field === 'origin'
        ? Prisma.sql`${change.next.origin ?? null}::integer`
        : Prisma.sql`${change.next[field] ?? null}::text`,
    );
    return Prisma.sql`(${change.id}::text, ${Prisma.join(values)})`;
  });
  const affected = await tx.$executeRaw`
    UPDATE ${target.table} AS t
    SET ${Prisma.join(
      fields.map((field) => Prisma.sql`${column(field)} = v.${column(field)}`),
    )}
    FROM (VALUES ${Prisma.join(rows)})
      AS v("targetId", ${Prisma.join(fields.map(column))})
    WHERE t."tenantId" = ${scope.tenantId}
      AND t."branchId" = ${scope.branchId}
      AND t.${target.key} = v."targetId"
  `.catch(rethrowFiscalCodesWriteError);
  expectRows(affected, chunk.length);
}

type ResolvedTarget = {
  id: string;
  name: string;
  codes: (StoredCodeRow & { gtin?: string | null }) | null;
};

type ResolveFailure = {
  code: FiscalCsvIssue['code'];
  column?: FiscalCsvIssue['column'];
};

/**
 * CASA A LINHA DO CSV COM O CARDAPIO. Categoria pelo nome; produto pelo SKU
 * quando vem e casa, senao pelo nome (com a categoria da linha para
 * desempatar). O nome compara sem acento e sem caixa. Duas ativas com o mesmo
 * nome e ambiguidade (o contador acrescenta o SKU); entre uma ativa e uma
 * inativa, vale a ativa.
 *
 * Nunca grava codigo no produto errado: o que a linha diz e o produto casado
 * tem que concordar. O SKU que casa com um produto de OUTRO nome (a planilha
 * numerada 1..N do contador contra o SKU "12" do pudim) e a CATEGORIA da
 * linha que nao e a do produto casado recusam a linha, com a coluna que
 * discorda. O contador corrige a celula ou a esvazia.
 */
class CatalogResolver {
  private readonly categoriesByName = new Map<string, CatalogCategory[]>();
  private readonly productsByName = new Map<string, CatalogProduct[]>();
  private readonly productsBySku = new Map<string, CatalogProduct[]>();
  private readonly categoryById = new Map<string, CatalogCategory>();

  constructor(catalog: FiscalCatalog) {
    for (const category of catalog.categories) {
      this.categoryById.set(category.id, category);
      push(this.categoriesByName, foldName(category.name), category);
    }
    for (const product of catalog.products) {
      push(this.productsByName, foldName(product.name), product);
      if (product.sku?.trim()) {
        push(this.productsBySku, product.sku.trim().toUpperCase(), product);
      }
    }
  }

  resolve(row: FiscalCsvRow): ResolvedTarget | ResolveFailure {
    if (row.kind === 'CATEGORY') {
      const found = preferActive(
        this.categoriesByName.get(foldName(row.categoryName ?? '')) ?? [],
      );
      if (found.length === 0)
        return { code: 'CSV_CATEGORY_NOT_FOUND', column: 'CATEGORIA' };
      if (found.length > 1)
        return { code: 'CSV_CATEGORY_AMBIGUOUS', column: 'CATEGORIA' };
      const [category] = found;
      return { id: category.id, name: category.name, codes: category.codes };
    }

    const name = row.productName ? foldName(row.productName) : null;
    const bySku = row.sku
      ? (this.productsBySku.get(row.sku.trim().toUpperCase()) ?? [])
      : [];
    let candidates: CatalogProduct[];
    let column: 'SKU' | 'PRODUTO';
    if (bySku.length > 0) {
      // O SKU casou: com PRODUTO na linha, o nome tem que ser o do produto.
      column = 'SKU';
      candidates = name
        ? bySku.filter((product) => foldName(product.name) === name)
        : bySku;
      if (candidates.length === 0) {
        return { code: 'CSV_PRODUCT_MISMATCH', column: 'SKU' };
      }
    } else if (name) {
      // O SKU que nao casa com nada nao recusa a linha se o PRODUTO casa: a
      // coluna "Codigo" da planilha do contador quase sempre e o codigo
      // interno DELE, e a maioria dos produtos do MaWall nem tem SKU.
      column = 'PRODUTO';
      candidates = this.productsByName.get(name) ?? [];
    } else {
      return { code: 'CSV_PRODUCT_NOT_FOUND', column: 'SKU' };
    }
    if (candidates.length === 0) {
      return { code: 'CSV_PRODUCT_NOT_FOUND', column };
    }
    if (row.categoryName) {
      // A categoria da linha desempata entre homonimos e confere o casado.
      const wanted = foldName(row.categoryName);
      candidates = candidates.filter((product) => {
        const category = product.categoryId
          ? this.categoryById.get(product.categoryId)
          : undefined;
        return category ? foldName(category.name) === wanted : false;
      });
      if (candidates.length === 0) {
        return { code: 'CSV_CATEGORY_MISMATCH', column: 'CATEGORIA' };
      }
    }
    candidates = preferActive(candidates);
    if (candidates.length === 0) {
      return { code: 'CSV_PRODUCT_NOT_FOUND', column };
    }
    if (candidates.length > 1) {
      return { code: 'CSV_PRODUCT_AMBIGUOUS', column };
    }
    const [product] = candidates;
    return { id: product.id, name: product.name, codes: product.codes };
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function preferActive<T extends { isActive: boolean }>(rows: T[]) {
  const active = rows.filter((row) => row.isActive);
  return active.length > 0 ? active : rows;
}

function emptyCounts(): ActionCounts {
  return { CREATE: 0, UPDATE: 0, CLEAR: 0, UNCHANGED: 0 };
}

function importReport(plan: ImportPlan, applied: boolean) {
  const categories = emptyCounts();
  const products = emptyCounts();
  for (const change of plan.changes) {
    (change.kind === 'CATEGORY' ? categories : products)[change.action] += 1;
  }
  const changed = plan.changes.filter(
    (change) => change.action !== 'UNCHANGED',
  ).length;
  const firstLine = plan.errors.find((issue) => issue.line > 0)?.line ?? null;
  return {
    sha256: plan.parse.sha256,
    applied: applied && plan.errors.length === 0 && changed > 0,
    delimiter: plan.parse.delimiter,
    columns: plan.parse.columns,
    ignoredColumns: plan.parse.ignoredColumns,
    rowCount: plan.parse.dataRows,
    errorCount: plan.errors.length,
    firstErrorLine: firstLine,
    errors: plan.errors.slice(0, FISCAL_CSV_MAX_LISTED_ERRORS),
    /** Pode importar: sem erro e com alguma linha que muda algo. */
    importable: plan.errors.length === 0 && changed > 0,
    summary: { categories, products },
    items: plan.changes.slice(0, PREVIEW_LISTED_ITEMS).map((change) => ({
      line: change.line,
      kind: change.kind,
      id: change.id,
      name: change.name,
      action: change.action,
      changedFields: change.changedFields,
    })),
    itemsTruncated: plan.changes.length > PREVIEW_LISTED_ITEMS,
  };
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}
