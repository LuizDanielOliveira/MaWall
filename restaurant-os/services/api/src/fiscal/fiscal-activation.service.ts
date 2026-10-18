import { createHash } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BranchFiscalProfile } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import type { FiscalSefazEnvironment } from './documents/fiscal-document.vocabulary';
import { FISCAL_ISSUER } from './emission/fiscal-emission.service';
import {
  FISCAL_ISSUER_CREDENTIALS,
  focusTokenVariable,
  type FiscalIssuerCredentials,
} from './emission/fiscal-issuer-credentials';
import {
  buildFocusCompanyBody,
  type FocusCsc,
} from './emission/focus-nfe.client';
import {
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusCompanySnapshot,
} from './emission/focus-nfe.port';
import { activeBranchRequired } from './fiscal-errors';
import { FiscalReadinessService } from './fiscal-readiness.service';

/**
 * LIGAR A NOTA FISCAL (nota fiscal, passo F6), em tres gestos do dono:
 *
 *   1. CADASTRAR NA FOCUS: o certificado A1, a senha e o CSC vao direto para
 *      a API de empresas da Focus, com o token principal da conta do MaWall
 *      (`FOCUS_NFE_MAIN_TOKEN`). Nada disso e guardado aqui: so o id da
 *      empresa, a validade e a impressao digital (sha-256) do certificado. A
 *      simulacao (`dryRun`) valida o cadastro sem criar nada;
 *   2. LIGAR: so com a prontidao inteira (`FiscalReadinessService`) sem
 *      pendencia, e entao `issuanceEnabledAt` e o dia a partir do qual a venda
 *      vira nota (venda anterior nunca vira, `soldBeforeEnabled`);
 *   3. DESLIGAR: a venda nova para de virar nota; a nota no meio termina.
 *
 * O TOKEN DE EMISSAO DA EMPRESA e resolvido pela conta principal em memoria
 * privada (`fiscal-issuer-credentials.ts`), sem cadastro manual por filial.
 * Variavel explicita continua compativel. A resposta leva somente o estado
 * da conexao e o nome legado da variavel, nunca os valores dos segredos.
 *
 * Cadastrar fala com a Focus (ate 30 s), entao nao roda dentro de transacao:
 * o id e gravado depois, por CAS sobre o id anterior. Repetir o cadastro de
 * uma filial que ja tem id atualiza a mesma empresa (PUT), nunca cria outra.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export const FOCUS_NFE_MAIN_TOKEN_VARIABLE = 'FOCUS_NFE_MAIN_TOKEN';
/** O A1 (PFX) tipico tem 3-8 KB; acima de 64 KB nao e um certificado. */
export const FISCAL_CERTIFICATE_MAX_BYTES = 64 * 1024;

export type RegisterFiscalCompanyInput = {
  certificateBase64: string;
  certificatePassword: string;
  cscHomologation?: FocusCsc | null;
  cscProduction?: FocusCsc | null;
  nextHomologationNumber?: number | null;
  nextProductionNumber?: number | null;
  dryRun?: boolean;
};

export type RegisterFiscalCompanyResult = {
  dryRun: boolean;
  companyRef: string | null;
  certificateValidUntil: string | null;
  /** O certificado e de outra raiz de CNPJ: matriz e filiais compartilham A1. */
  certificateCnpjMismatch: boolean;
  /** As variaveis que a equipe do MaWall preenche, e se ja estao la. */
  tokenVariables: Array<{
    environment: FiscalSefazEnvironment;
    name: string;
    configured: boolean;
  }>;
};

const MAIN_TOKEN = /^[A-Za-z0-9_-]{8,200}$/u;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;

@Injectable()
export class FiscalActivationService {
  private readonly logger = new Logger(FiscalActivationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly readiness: FiscalReadinessService,
    @Inject(FISCAL_ISSUER) private readonly issuer: FiscalIssuerPort,
    @Inject(FISCAL_ISSUER_CREDENTIALS)
    private readonly credentials: FiscalIssuerCredentials,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async registerCompany(
    user: JwtPayload,
    input: RegisterFiscalCompanyInput,
  ): Promise<RegisterFiscalCompanyResult> {
    const scope = scopeOf(user);
    const dryRun = input.dryRun === true;
    const certificateBase64 = String(input.certificateBase64 ?? '').replace(
      /\s+/gu,
      '',
    );
    const certificate = BASE64.test(certificateBase64)
      ? Buffer.from(certificateBase64, 'base64')
      : null;
    if (
      !certificate ||
      certificate.byteLength === 0 ||
      certificate.byteLength > FISCAL_CERTIFICATE_MAX_BYTES
    ) {
      throw invalid(['certificate'], 'Envie o arquivo .pfx do certificado A1.');
    }
    const password = String(input.certificatePassword ?? '');
    if (password.length === 0 || password.length > 128) {
      throw invalid(['certificatePassword'], 'Digite a senha do certificado.');
    }

    const master = this.mainToken();
    const profile = await this.prisma.branchFiscalProfile.findUnique({
      where: { tenantId_branchId: scope },
    });
    if (!profile) {
      throw invalid(['profile'], 'Preencha o emitente antes de cadastrar.');
    }

    let body;
    try {
      body = buildFocusCompanyBody(
        profile,
        {
          certificate: { base64: certificateBase64, password },
          csc: {
            homologation: input.cscHomologation ?? null,
            production: input.cscProduction ?? null,
          },
        },
        {
          nextHomologationNumber: input.nextHomologationNumber ?? null,
          nextProductionNumber: input.nextProductionNumber ?? null,
        },
      );
    } catch (error) {
      if (error instanceof FocusNfeError) {
        throw invalid(
          [...error.fields],
          'Confira os campos marcados antes de cadastrar na Focus.',
        );
      }
      throw error;
    }

    let snapshot: FocusCompanySnapshot;
    try {
      snapshot = profile.issuerCompanyRef
        ? await this.issuer.updateCompany(
            master,
            profile.issuerCompanyRef,
            body,
            { dryRun },
          )
        : await this.issuer.createCompany(master, body, { dryRun });
    } catch (error) {
      throw this.providerError(error);
    }

    const certificateCnpjMismatch = Boolean(
      snapshot.certificateCnpj &&
      profile.cnpj &&
      snapshot.certificateCnpj.slice(0, 8) !== profile.cnpj.slice(0, 8),
    );
    const companyRef = snapshot.id ?? profile.issuerCompanyRef ?? null;
    const validUntil = snapshot.certificateValidUntil
      ? new Date(snapshot.certificateValidUntil)
      : null;

    if (!dryRun && companyRef) {
      await this.saveCompany(user, profile, {
        companyRef,
        validUntil: certificateCnpjMismatch ? null : validUntil,
        fingerprint: createHash('sha256').update(certificate).digest('hex'),
      });
    }

    return {
      dryRun,
      companyRef,
      certificateValidUntil: validUntil?.toISOString() ?? null,
      certificateCnpjMismatch,
      tokenVariables: companyRef
        ? await this.tokenVariables(companyRef, profile.cnpj)
        : [],
    };
  }

  /** Liga a nota da filial, so com a prontidao sem pendencia. */
  async enable(user: JwtPayload, now: Date = new Date()) {
    const scope = scopeOf(user);
    // Capture before readiness: a concurrent edit must never enable a profile
    // whose environment, issuer or certificate was not checked by this request.
    const checked = await this.prisma.branchFiscalProfile.findUnique({
      where: { tenantId_branchId: scope },
    });
    const state = await this.readiness.readiness(user, now);
    if (state.state === 'ENABLED') return state;
    if (state.state !== 'READY_TO_ENABLE' || !checked) {
      throw new ConflictException({
        code: 'FISCAL_NOT_READY',
        message: 'Resolva as pendencias antes de ligar a nota fiscal.',
        blockers: state.blockers,
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.branchFiscalProfile.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          issuanceEnabledAt: null,
          updatedAt: checked.updatedAt,
          cnpj: checked.cnpj,
          sefazEnvironment: checked.sefazEnvironment,
          taxRegime: checked.taxRegime,
          issuerCompanyRef: checked.issuerCompanyRef,
          certificateFingerprint: checked.certificateFingerprint,
          certificateValidUntil: checked.certificateValidUntil,
        },
        data: { issuanceEnabledAt: now },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'FISCAL_NOT_READY',
          message:
            'O cadastro fiscal mudou. Confira as pendencias antes de ligar a nota.',
          blockers: [],
        });
      }
      if (moved.count === 1) {
        await this.auditLogService.createWithin(tx, {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          userId: user.sub,
          action: 'settings.fiscal.issuance.enabled',
          entity: 'BranchFiscalProfile',
          entityId: scope.branchId,
          after: { issuanceEnabledAt: now.toISOString() },
        });
      }
    });
    return this.readiness.readiness(user, now);
  }

  /** Desliga: a venda nova para de virar nota; a nota no meio termina. */
  async disable(user: JwtPayload, now: Date = new Date()) {
    const scope = scopeOf(user);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.branchFiscalProfile.findUnique({
        where: { tenantId_branchId: scope },
        select: { issuanceEnabledAt: true },
      });
      if (!before?.issuanceEnabledAt) return;
      const moved = await tx.branchFiscalProfile.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          issuanceEnabledAt: before.issuanceEnabledAt,
        },
        data: { issuanceEnabledAt: null },
      });
      if (moved.count === 1) {
        await this.auditLogService.createWithin(tx, {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          userId: user.sub,
          action: 'settings.fiscal.issuance.disabled',
          entity: 'BranchFiscalProfile',
          entityId: scope.branchId,
          before: {
            issuanceEnabledAt: before.issuanceEnabledAt.toISOString(),
          },
        });
      }
    });
    return this.readiness.readiness(user, now);
  }

  private mainToken() {
    const raw = this.configService?.get<unknown>(FOCUS_NFE_MAIN_TOKEN_VARIABLE);
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (!MAIN_TOKEN.test(token)) {
      throw new ServiceUnavailableException({
        code: 'FISCAL_PROVIDER_ACCOUNT_MISSING',
        message:
          'A conta do MaWall na Focus ainda nao esta configurada. Fale com o suporte.',
      });
    }
    return { token };
  }

  private async tokenVariables(
    companyRef: string,
    expectedCnpj: string | null,
  ) {
    return Promise.all(
      (['HOMOLOGACAO', 'PRODUCAO'] as const).map(async (environment) => ({
        environment,
        name: focusTokenVariable(companyRef, environment),
        configured: Boolean(
          await this.credentials.tokenFor({
            companyRef,
            environment,
            expectedCnpj,
          }),
        ),
      })),
    );
  }

  private async saveCompany(
    user: JwtPayload,
    profile: BranchFiscalProfile,
    input: { companyRef: string; validUntil: Date | null; fingerprint: string },
  ) {
    const scope = scopeOf(user);
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.branchFiscalProfile.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          issuerCompanyRef: profile.issuerCompanyRef,
        },
        data: {
          issuerCompanyRef: input.companyRef,
          certificateFingerprint: input.fingerprint,
          // Nunca manter a validade do certificado antigo quando o novo
          // nao pode assinar por esta empresa (ou nao informa validade).
          certificateValidUntil: input.validUntil,
          ...(!input.validUntil || input.validUntil.getTime() <= Date.now()
            ? { issuanceEnabledAt: null }
            : {}),
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'FISCAL_COMPANY_CHANGED',
          message: 'O cadastro na Focus mudou agora. Recarregue e confira.',
        });
      }
      await this.auditLogService.createWithin(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: user.sub,
        action: 'settings.fiscal.company.registered',
        entity: 'BranchFiscalProfile',
        entityId: profile.id,
        before: {
          issuerCompanyRef: profile.issuerCompanyRef,
          certificateValidUntil:
            profile.certificateValidUntil?.toISOString() ?? null,
        },
        after: {
          issuerCompanyRef: input.companyRef,
          certificateValidUntil: input.validUntil?.toISOString() ?? null,
        },
      });
    });
  }

  /** A recusa da Focus em frase do dono; nunca o corpo do provedor. */
  private providerError(error: unknown) {
    if (!(error instanceof FocusNfeError)) {
      this.logger.error(
        JSON.stringify({
          event: 'fiscal_company_register_failed',
          error: safeErrorDescriptor(error),
        }),
      );
      return new ServiceUnavailableException({
        code: 'FISCAL_PROVIDER_UNAVAILABLE',
        message: 'Nao deu para falar com a Focus agora. Tente de novo.',
      });
    }
    switch (error.kind) {
      case 'CERTIFICATE_REJECTED':
        return new UnprocessableEntityException({
          code: 'FISCAL_CERTIFICATE_REJECTED',
          message:
            'A Focus recusou o certificado. Confira o arquivo e a senha, e se ele esta dentro da validade.',
          fields: [...error.fields],
        });
      case 'VALIDATION':
      case 'INVALID_REQUEST':
        return new UnprocessableEntityException({
          code: 'FISCAL_COMPANY_INVALID',
          message: 'A Focus recusou o cadastro. Confira os campos marcados.',
          fields: [...error.fields],
        });
      case 'UNAUTHORIZED':
      case 'FORBIDDEN':
        return new ServiceUnavailableException({
          code: 'FISCAL_PROVIDER_ACCOUNT_REJECTED',
          message:
            'A Focus recusou a conta do MaWall para cadastrar empresas. Fale com o suporte.',
        });
      default:
        return new ServiceUnavailableException({
          code: 'FISCAL_PROVIDER_UNAVAILABLE',
          message: 'Nao deu para falar com a Focus agora. Tente de novo.',
        });
    }
  }
}

function scopeOf(user: JwtPayload) {
  if (!user.branchId) throw activeBranchRequired();
  return { tenantId: user.tenantId, branchId: user.branchId };
}

function invalid(fields: string[], message: string) {
  return new UnprocessableEntityException({
    code: 'FISCAL_COMPANY_INVALID',
    message,
    fields,
  });
}
