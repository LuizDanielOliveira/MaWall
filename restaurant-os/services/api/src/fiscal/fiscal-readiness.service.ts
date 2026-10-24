import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import {
  fiscalTaxIssues,
  fiscalTaxRulesValidity,
  isFiscalTaxPeriodIssue,
  type FiscalTaxIssue,
} from './fiscal-tax-rules';
import type { FiscalTaxPeriodBlocker } from './fiscal-tax-period';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { FiscalSefazEnvironment } from './documents/fiscal-document.vocabulary';
import { validateAuthorizationXml } from './documents/fiscal-authorization-xml';
import {
  resolveFiscalXmlStorage,
  type FiscalXmlStore,
} from './documents/fiscal-xml-storage';
import { FISCAL_XML_STORE } from './emission/fiscal-emission.service';
import {
  EnvFiscalIssuerCredentials,
  FISCAL_ISSUER_CREDENTIALS,
  focusTokenVariable,
  type FiscalIssuerCredentials,
} from './emission/fiscal-issuer-credentials';
import { loadFiscalCatalog, productViews, unconfirmed } from './fiscal-catalog';
import {
  missingFiscalFields,
  pickFiscalCodes,
  type FiscalCodeField,
} from './fiscal-codes';
import { activeBranchRequired } from './fiscal-errors';
import {
  readFiscalIssuanceCeiling,
  type FiscalIssuanceCeiling,
} from './fiscal-issuance-ceiling';
import {
  missingProfileFields,
  NON_PRODUCT_LINES,
  type NonProductLineKey,
} from './fiscal-profile-rules';

/** Quantos produtos a lista do "o que falta" traz; o total vem sempre. */
export const READINESS_LISTED_PRODUCTS = 100;
/** Bound private-storage reads even if a branch has a large test history. */
const READINESS_HOMOLOGATION_PROOFS = 5;

/**
 * O QUE FALTA, e de quem:
 *   BRANCH  o restaurante resolve (cadastro, codigos, certificado);
 *   MAWALL  a equipe do MaWall resolve (empresa na Focus, teto global D9).
 * A tela separa os dois para nunca pedir ao restaurante o que nao e dele.
 */
export type FiscalBlocker =
  | { code: 'PROFILE_INCOMPLETE'; owner: 'BRANCH'; fields: string[] }
  | { code: 'NO_ACTIVE_PRODUCTS'; owner: 'BRANCH' }
  | { code: 'PRODUCTS_WITHOUT_CODES'; owner: 'BRANCH'; count: number }
  | {
      code: 'CODES_TO_CONFIRM';
      owner: 'BRANCH';
      /** O que o contador confirma: `categories` + `products`. */
      count: number;
      /** Categorias sugeridas que valem para a nota (D7). */
      categories: number;
      /** Produtos com excecao propria sugerida. */
      products: number;
      /** Produtos ativos que sairiam com codigo nao confirmado. */
      affectedProducts: number;
    }
  | {
      code: 'NON_PRODUCT_LINE_CODES_MISSING';
      owner: 'BRANCH';
      lines: NonProductLineGap[];
    }
  | {
      code: 'TAX_CONFIGURATION_INVALID';
      owner: 'BRANCH';
      count: number;
      products: Array<{
        productId: string;
        name: string;
        issues: FiscalTaxIssue[];
      }>;
      lines: Array<{ line: NonProductLineKey; issues: FiscalTaxIssue[] }>;
      truncated: boolean;
    }
  | { code: 'CERTIFICATE_MISSING'; owner: 'BRANCH' }
  | { code: 'CERTIFICATE_EXPIRED'; owner: 'BRANCH' }
  | { code: 'PROVIDER_COMPANY_MISSING'; owner: 'BRANCH' }
  /**
   * A empresa existe na Focus, mas o token de emissao dela no ambiente da
   * filial nao esta nas variaveis (`FOCUS_NFE_TOKEN_<AMBIENTE>_<id>`): nada
   * sairia. A equipe do MaWall preenche; `variable` e so o nome.
   */
  | { code: 'PROVIDER_TOKEN_MISSING'; owner: 'MAWALL'; variable: string }
  | { code: 'XML_STORAGE_UNAVAILABLE'; owner: 'MAWALL' }
  | { code: 'HOMOLOGATION_REQUIRED'; owner: 'BRANCH' }
  | {
      code: FiscalTaxPeriodBlocker['reason'];
      owner: FiscalTaxPeriodBlocker['owner'];
    }
  | { code: 'GLOBAL_CEILING_CLOSED'; owner: 'MAWALL' }
  | { code: 'PRODUCTION_NOT_RELEASED'; owner: 'MAWALL' };

/** A linha sem produto (taxa de servico, entrega, residuo) que sai como item. */
export type NonProductLineGap = {
  line: NonProductLineKey;
  missingFields: FiscalCodeField[];
};

export type FiscalReadinessState =
  'ENABLED' | 'READY_TO_ENABLE' | 'NOT_ENABLED';

export type MissingProduct = {
  productId: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  /** Sem categoria e sem codigo proprio, nao ha de onde herdar. */
  reason: 'NO_CATEGORY' | 'MISSING_FIELDS';
  missingFields: FiscalCodeField[];
};

/**
 * A PRONTIDAO DA NOTA DA FILIAL (nota fiscal, passo F1; trava do F1 na
 * decisao do dono): a filial so liga a nota quando todo produto ATIVO tiver
 * codigo, proprio ou herdado da categoria, e a tela lista o que falta.
 *
 * Tres estados, compartilhados com o onboarding na mesma transacao:
 *   ENABLED          a nota esta ligada;
 *   READY_TO_ENABLE  nada falta: o assistente do F6 pode ligar;
 *   NOT_ENABLED      falta algo (ver `blockers`).
 * `cadastroComplete` diz se a parte do RESTAURANTE no cadastro (emitente e
 * codigos) esta feita, independentemente do certificado e da liberacao.
 *
 * Leitura pura: nada e gravado aqui.
 */
@Injectable()
export class FiscalReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @Inject(FISCAL_ISSUER_CREDENTIALS)
    private readonly credentials?: FiscalIssuerCredentials,
    @Optional()
    @Inject(FISCAL_XML_STORE)
    private readonly xmlStore?: FiscalXmlStore,
  ) {}

  async readiness(user: JwtPayload, now: Date = new Date()) {
    if (!user.branchId) throw activeBranchRequired();
    return this.readinessWithin(
      this.prisma,
      { tenantId: user.tenantId, branchId: user.branchId },
      now,
    );
  }

  async readinessWithin(
    db: PrismaService | Prisma.TransactionClient,
    scope: { tenantId: string; branchId: string },
    now: Date = new Date(),
  ) {
    const [profile, catalog] = await Promise.all([
      db.branchFiscalProfile.findUnique({
        where: { tenantId_branchId: scope },
      }),
      loadFiscalCatalog(db, scope),
    ]);
    const ceiling = readFiscalIssuanceCeiling(this.configService);

    const active = productViews(catalog, now).filter((view) => view.isActive);
    const missing: MissingProduct[] = active
      .filter((view) => view.missing.length > 0)
      .map((view) => ({
        productId: view.productId,
        name: view.name,
        categoryId: view.categoryId,
        categoryName: view.categoryName,
        reason:
          !view.own && view.categoryName === null
            ? ('NO_CATEGORY' as const)
            : ('MISSING_FIELDS' as const),
        missingFields: view.missing,
      }));
    // A sugestao que o contador ainda nao confirmou (D7), contada uma vez por
    // linha a confirmar: a categoria (ativa, ou inativa mas ainda herdada por
    // produto ativo) e a excecao propria do produto ativo. Os produtos que
    // herdam da categoria sugerida vem a parte, em `affectedProducts`.
    const inheritedFrom = new Set(
      active
        .filter((view) => view.inherited.length > 0 && view.categoryId)
        .map((view) => view.categoryId),
    );
    const categoriesToConfirm = catalog.categories.filter(
      (category) =>
        unconfirmed(category.codes) &&
        (category.isActive || inheritedFrom.has(category.id)),
    ).length;
    const productsToConfirm = catalog.products.filter(
      (product) => product.isActive && unconfirmed(product.codes),
    ).length;
    const affectedProducts = active.filter((view) => view.toConfirm).length;
    const lineGaps = nonProductLineGaps(profile);

    const blockers: FiscalBlocker[] = [];
    const profileFields = missingProfileFields(profile);
    if (profileFields.length > 0) {
      blockers.push({
        code: 'PROFILE_INCOMPLETE',
        owner: 'BRANCH',
        fields: profileFields,
      });
    }
    if (active.length === 0) {
      blockers.push({ code: 'NO_ACTIVE_PRODUCTS', owner: 'BRANCH' });
    }
    if (missing.length > 0) {
      blockers.push({
        code: 'PRODUCTS_WITHOUT_CODES',
        owner: 'BRANCH',
        count: missing.length,
      });
    }
    if (categoriesToConfirm + productsToConfirm > 0) {
      blockers.push({
        code: 'CODES_TO_CONFIRM',
        owner: 'BRANCH',
        count: categoriesToConfirm + productsToConfirm,
        categories: categoriesToConfirm,
        products: productsToConfirm,
        affectedProducts,
      });
    }
    if (lineGaps.length > 0) {
      blockers.push({
        code: 'NON_PRODUCT_LINE_CODES_MISSING',
        owner: 'BRANCH',
        lines: lineGaps,
      });
    }
    const taxProducts = active
      .map((view) => ({
        productId: view.productId,
        name: view.name,
        issues: view.taxIssues.filter(
          (issue) => !isFiscalTaxPeriodIssue(issue.reason),
        ),
      }))
      .filter((view) => view.issues.length > 0);
    const taxLines: Array<{
      line: NonProductLineKey;
      issues: FiscalTaxIssue[];
    }> = [];
    if (profile) {
      const stored =
        profile.nonProductLineCodes &&
        typeof profile.nonProductLineCodes === 'object' &&
        !Array.isArray(profile.nonProductLineCodes)
          ? (profile.nonProductLineCodes as Record<string, unknown>)
          : {};
      for (const [mode, line] of Object.entries(NON_PRODUCT_LINES) as Array<
        [keyof typeof NON_PRODUCT_LINES, NonProductLineKey]
      >) {
        if (profile[mode] !== 'ITEM') continue;
        const raw = stored[line];
        const issues = fiscalTaxIssues(
          pickFiscalCodes(raw && typeof raw === 'object' ? raw : null),
          profile.taxRegime,
          { state: profile.state, date: now },
        ).filter((issue) => !isFiscalTaxPeriodIssue(issue.reason));
        if (issues.length > 0) taxLines.push({ line, issues });
      }
    }
    if (taxProducts.length + taxLines.length > 0)
      blockers.push({
        code: 'TAX_CONFIGURATION_INVALID',
        owner: 'BRANCH',
        count: taxProducts.length + taxLines.length,
        products: taxProducts.slice(0, READINESS_LISTED_PRODUCTS),
        lines: taxLines,
        truncated: taxProducts.length > READINESS_LISTED_PRODUCTS,
      });
    const cadastroComplete = blockers.length === 0;
    const taxRules = fiscalTaxRulesValidity({
      state: profile?.state,
      date: now,
      taxRegime: profile?.taxRegime,
    });
    for (const blocker of taxRules.blockers)
      blockers.push({ code: blocker.reason, owner: blocker.owner });

    if (!profile?.certificateValidUntil) {
      blockers.push({ code: 'CERTIFICATE_MISSING', owner: 'BRANCH' });
    } else if (profile.certificateValidUntil.getTime() <= now.getTime()) {
      blockers.push({ code: 'CERTIFICATE_EXPIRED', owner: 'BRANCH' });
    }
    if (!profile?.issuerCompanyRef) {
      blockers.push({ code: 'PROVIDER_COMPANY_MISSING', owner: 'BRANCH' });
    } else {
      const environment = (profile.sefazEnvironment ??
        'HOMOLOGACAO') as FiscalSefazEnvironment;
      const credentials =
        this.credentials ??
        new EnvFiscalIssuerCredentials((key) => this.configService?.get(key));
      if (
        !(await credentials.tokenFor({
          companyRef: profile.issuerCompanyRef,
          environment,
          expectedCnpj: profile.cnpj,
        }))
      ) {
        blockers.push({
          code: 'PROVIDER_TOKEN_MISSING',
          owner: 'MAWALL',
          variable: focusTokenVariable(profile.issuerCompanyRef, environment),
        });
      }
    }
    blockers.push(...ceilingBlockers(ceiling, profile?.sefazEnvironment));
    const storageDriver =
      this.xmlStore?.driver ??
      resolveFiscalXmlStorage((key) => this.configService?.get(key)).driver;
    if (storageDriver === 'disabled') {
      blockers.push({ code: 'XML_STORAGE_UNAVAILABLE', owner: 'MAWALL' });
    }
    // Homologacao precisa poder ligar para produzir a prova. Producao so
    // liga depois de uma nota autorizada e guardada, da mesma filial/CNPJ.
    if (profile?.sefazEnvironment === 'PRODUCAO') {
      const proofs = profile.cnpj
        ? await db.fiscalDocument.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              sefazEnvironment: 'HOMOLOGACAO',
              status: { in: ['AUTHORIZED', 'CANCELLED'] },
              accessKey: { contains: profile.cnpj },
              authorizationProtocol: { not: null },
              xmlStorageKey: { not: null },
              xmlSha256: { not: null },
            },
            select: {
              accessKey: true,
              sefazEnvironment: true,
              authorizationProtocol: true,
              number: true,
              series: true,
              totalCents: true,
              recipientTaxId: true,
              xmlStorageKey: true,
              xmlSha256: true,
            },
            orderBy: [{ authorizedAt: 'desc' }, { id: 'desc' }],
            take: READINESS_HOMOLOGATION_PROOFS,
          })
        : [];
      let hasProof = false;
      const store = this.xmlStore;
      if (store && store.driver !== 'disabled') {
        try {
          // Legacy rows may point to HTML or another note despite having a
          // stored key/hash. Readiness must prove the bytes, not just the row.
          // This is read-only: transport/integrity failures never quarantine
          // an object or change the document while enabling fiscal issuance.
          // The bounded reads run together: a valid proof need not wait for an
          // unavailable earlier object or accumulate storage timeout budgets.
          hasProof = await Promise.any(
            proofs.map(async (proof) => {
              if (
                proof.accessKey?.slice(6, 20) !== profile.cnpj ||
                !proof.xmlStorageKey ||
                !proof.xmlSha256
              )
                throw new Error('FISCAL_HOMOLOGATION_PROOF_UNVERIFIED');
              const bytes = await store.get(
                scope,
                proof.xmlStorageKey,
                proof.xmlSha256,
              );
              validateAuthorizationXml(bytes, proof);
              return true;
            }),
          );
        } catch {
          // No usable proof; never expose XML or storage diagnostics to the UI.
        }
      }
      if (!hasProof)
        blockers.push({ code: 'HOMOLOGATION_REQUIRED', owner: 'BRANCH' });
    }

    const state: FiscalReadinessState =
      profile?.issuanceEnabledAt && blockers.length === 0
        ? 'ENABLED'
        : blockers.length === 0
          ? 'READY_TO_ENABLE'
          : 'NOT_ENABLED';

    return {
      state,
      cadastroComplete,
      blockers,
      taxRules,
      profile: {
        exists: profile !== null,
        missingFields: profileFields,
        taxRegime: profile?.taxRegime ?? null,
        sefazEnvironment: profile?.sefazEnvironment ?? 'HOMOLOGACAO',
        certificateValidUntil: profile?.certificateValidUntil ?? null,
        issuanceEnabledAt: profile?.issuanceEnabledAt ?? null,
      },
      products: {
        active: active.length,
        covered: active.filter(
          (view) => view.missing.length === 0 && view.taxIssues.length === 0,
        ).length,
        missingCount: missing.length,
        missing: missing.slice(0, READINESS_LISTED_PRODUCTS),
        truncated: missing.length > READINESS_LISTED_PRODUCTS,
      },
      categories: {
        total: catalog.categories.length,
        withCodes: catalog.categories.filter((category) => category.codes)
          .length,
        toConfirm: categoriesToConfirm,
      },
      ceiling,
    };
  }
}

/**
 * A linha sem produto que sai como ITEM precisa dos mesmos codigos que o
 * produto, pelo regime da filial: sem CFOP, CSOSN ou CST, unidade e origem a
 * primeira nota com taxa de servico seria recusada.
 */
function nonProductLineGaps(
  profile: {
    taxRegime: number | null;
    serviceFeeMode: string;
    deliveryFeeMode: string;
    residualLineMode: string;
    nonProductLineCodes: unknown;
  } | null,
): NonProductLineGap[] {
  if (!profile) return [];
  const stored =
    profile.nonProductLineCodes &&
    typeof profile.nonProductLineCodes === 'object' &&
    !Array.isArray(profile.nonProductLineCodes)
      ? (profile.nonProductLineCodes as Record<string, unknown>)
      : {};
  const gaps: NonProductLineGap[] = [];
  for (const [modeField, line] of Object.entries(NON_PRODUCT_LINES) as Array<
    [keyof typeof NON_PRODUCT_LINES, NonProductLineKey]
  >) {
    if (profile[modeField] !== 'ITEM') continue;
    const raw = stored[line];
    const codes = pickFiscalCodes(raw && typeof raw === 'object' ? raw : null);
    const missingFields = missingFiscalFields(codes, profile.taxRegime);
    if (missingFields.length > 0) gaps.push({ line, missingFields });
  }
  return gaps;
}

function ceilingBlockers(
  ceiling: FiscalIssuanceCeiling,
  environment: string | undefined,
): FiscalBlocker[] {
  if (!ceiling.open)
    return [{ code: 'GLOBAL_CEILING_CLOSED', owner: 'MAWALL' }];
  if (environment === 'PRODUCAO' && !ceiling.productionAllowed) {
    return [{ code: 'PRODUCTION_NOT_RELEASED', owner: 'MAWALL' }];
  }
  return [];
}
