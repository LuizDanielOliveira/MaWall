import {
  fiscalTaxIssues,
  type FiscalTaxContext,
  type FiscalTaxIssue,
} from './fiscal-tax-rules';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import {
  effectiveFiscalCodes,
  missingFiscalFields,
  pickFiscalCodes,
  type FiscalCodeField,
  type FiscalCodes,
  type ProductFiscalCodes,
} from './fiscal-codes';

/**
 * O CARDAPIO DA FILIAL COM OS CODIGOS FISCAIS, lido de uma vez (nota fiscal,
 * passo F1). A lista de codigos, a ficha do produto, a prontidao e o CSV do
 * contador leem daqui, para que "herdado", "falta" e "pronto" sejam a MESMA
 * conta em toda tela.
 *
 * Tudo filtrado por tenant E filial: a categoria e o produto de outra filial
 * nao existem para esta.
 */

type Db = PrismaService | Prisma.TransactionClient;

export type FiscalCodeSource = 'MANUAL' | 'SUGGESTED' | 'CSV_IMPORT';

export type StoredCodeRow = FiscalCodes & {
  source: FiscalCodeSource;
  confirmedAt: Date | null;
  updatedAt: Date;
};

export type StoredProductCodeRow = StoredCodeRow & { gtin: string | null };

export type CatalogCategory = {
  id: string;
  name: string;
  isActive: boolean;
  codes: StoredCodeRow | null;
};

export type CatalogProduct = {
  id: string;
  name: string;
  sku: string | null;
  categoryId: string | null;
  isActive: boolean;
  codes: StoredProductCodeRow | null;
};

export type FiscalCatalog = {
  taxRegime: number | null;
  state?: string | null;
  categories: CatalogCategory[];
  products: CatalogProduct[];
};

const CODE_SELECT = {
  ncm: true,
  cfop: true,
  csosn: true,
  cstIcms: true,
  cest: true,
  origin: true,
  unit: true,
  cClassTrib: true,
  cstIbsCbs: true,
  icmsRate: true,
  icmsBaseReduction: true,
  fcpRate: true,
  fcpBaseReduction: true,
  icmsBenefitCode: true,
  pisCst: true,
  pisRate: true,
  cofinsCst: true,
  cofinsRate: true,
  pisCofinsBaseMode: true,
  ibsUfRate: true,
  ibsMunRate: true,
  cbsRate: true,
  ibsReduction: true,
  cbsReduction: true,
  source: true,
  confirmedAt: true,
  updatedAt: true,
} as const;

function storedRow(
  row: {
    source: string;
    confirmedAt: Date | null;
    updatedAt: Date;
  } & Partial<Record<FiscalCodeField, unknown>>,
): StoredCodeRow {
  return {
    ...pickFiscalCodes(row),
    source: row.source as FiscalCodeSource,
    confirmedAt: row.confirmedAt,
    updatedAt: row.updatedAt,
  };
}

export async function loadFiscalCatalog(
  db: Db,
  scope: { tenantId: string; branchId: string },
  filter: { productIds?: string[]; categoryIds?: string[] } = {},
): Promise<FiscalCatalog> {
  // `tenantId` escrito em cada query (e nao numa variavel): a catraca
  // check:tenant-query-scoping le o argumento da chamada.
  const productIds = filter.productIds ? { in: filter.productIds } : undefined;
  const categoryIds = filter.categoryIds
    ? { in: filter.categoryIds }
    : undefined;
  const [profile, categories, products, categoryCodes, productCodes] =
    await Promise.all([
      db.branchFiscalProfile.findUnique({
        where: {
          tenantId_branchId: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
          },
        },
        select: { taxRegime: true, state: true },
      }),
      db.category.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: categoryIds,
        },
        select: { id: true, name: true, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      db.product.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: productIds,
        },
        select: {
          id: true,
          name: true,
          sku: true,
          categoryId: true,
          isActive: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      db.categoryFiscalCode.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          categoryId: categoryIds,
        },
        select: { categoryId: true, ...CODE_SELECT },
      }),
      db.productFiscalCode.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          productId: productIds,
        },
        select: { productId: true, gtin: true, ...CODE_SELECT },
      }),
    ]);

  const byCategory = new Map(
    categoryCodes.map((row) => [row.categoryId, storedRow(row)]),
  );
  const byProduct = new Map(
    productCodes.map((row) => [
      row.productId,
      { ...storedRow(row), gtin: row.gtin?.trim() || null },
    ]),
  );
  return {
    taxRegime: profile?.taxRegime ?? null,
    state: profile?.state ?? null,
    categories: categories.map((category) => ({
      ...category,
      codes: byCategory.get(category.id) ?? null,
    })),
    products: products.map((product) => ({
      ...product,
      codes: byProduct.get(product.id) ?? null,
    })),
  };
}

export type ProductFiscalView = {
  productId: string;
  name: string;
  sku: string | null;
  isActive: boolean;
  categoryId: string | null;
  categoryName: string | null;
  /** O que o produto guarda (excecao). `null` = herda tudo. */
  own: (ProductFiscalCodes & { source: FiscalCodeSource }) | null;
  /** O que a nota leva: o proprio, e o vazio vindo da categoria. */
  effective: ProductFiscalCodes;
  inherited: FiscalCodeField[];
  missing: FiscalCodeField[];
  taxIssues: FiscalTaxIssue[];
  /** Algum codigo efetivo veio de sugestao ainda nao confirmada. */
  toConfirm: boolean;
};

export function productFiscalView(
  product: CatalogProduct,
  category: CatalogCategory | null,
  taxRegime: number | null,
  context: FiscalTaxContext = {},
): ProductFiscalView {
  const { codes, inherited } = effectiveFiscalCodes(
    product.codes,
    category?.codes,
  );
  const fromUnconfirmedCategory =
    inherited.length > 0 && unconfirmed(category?.codes ?? null);
  return {
    productId: product.id,
    name: product.name,
    sku: product.sku,
    isActive: product.isActive,
    categoryId: product.categoryId,
    categoryName: category?.name ?? null,
    own: product.codes
      ? {
          ...pickFiscalCodes(product.codes),
          gtin: product.codes.gtin,
          source: product.codes.source,
        }
      : null,
    effective: { ...codes, gtin: product.codes?.gtin ?? null },
    inherited,
    missing: missingFiscalFields(codes, taxRegime),
    taxIssues: fiscalTaxIssues(codes, taxRegime, context),
    toConfirm: unconfirmed(product.codes) || fromUnconfirmedCategory,
  };
}

/** A sugestao do MaWall que o contador ainda nao confirmou (D7). */
export function unconfirmed(row: StoredCodeRow | null | undefined) {
  return Boolean(row && row.source === 'SUGGESTED' && !row.confirmedAt);
}

export function productViews(
  catalog: FiscalCatalog,
  date: Date = new Date(),
): ProductFiscalView[] {
  const categories = new Map(
    catalog.categories.map((category) => [category.id, category]),
  );
  return catalog.products.map((product) =>
    productFiscalView(
      product,
      product.categoryId ? (categories.get(product.categoryId) ?? null) : null,
      catalog.taxRegime,
      { state: catalog.state, date },
    ),
  );
}
