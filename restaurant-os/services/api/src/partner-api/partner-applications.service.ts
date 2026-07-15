import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { EntitlementsService } from '../commercial/entitlements.service';
import { PrismaService } from '../database/prisma.service';
import type {
  CreatePartnerApplicationDto,
  CreatePartnerCredentialDto,
} from './dto/partner-application.dto';
import {
  digestPartnerApiKey,
  generatePartnerApiKey,
  type PartnerApiKeyEnvironment,
} from './partner-api.crypto';

const PARTNER_CREDENTIAL_TOTAL_HARD_CAP = 10_000;

@Injectable()
export class PartnerApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async list(user: JwtPayload) {
    const applications = await this.prisma.partnerApplication.findMany({
      where: {
        tenantId: user.tenantId,
        ...(user.branchId ? { branchId: user.branchId } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        name: true,
        description: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        credentials: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            name: true,
            prefix: true,
            scopes: true,
            expiresAt: true,
            lastUsedAt: true,
            revokedAt: true,
            createdAt: true,
          },
        },
      },
    });
    return applications.map((application) => ({
      ...application,
      credentials: application.credentials.map((credential) => ({
        ...credential,
        prefix: publicCredentialPrefix(credential.prefix),
      })),
    }));
  }

  async create(user: JwtPayload, dto: CreatePartnerApplicationDto) {
    this.assertEnabled();
    const branchId = resolveManagedBranch(user, dto.branchId);
    await this.assertBranch(user.tenantId, branchId ?? undefined);
    const environment = this.resolveEnvironment(dto.environment);
    const material = this.credentialMaterial(environment);
    const expiresAt = parseFutureDate(dto.expiresAt);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertApplicationQuota(tx, user.tenantId);
      await this.assertCredentialQuota(tx, user.tenantId);
      const application = await tx.partnerApplication.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          name: dto.name.trim(),
          description: normalizeText(dto.description),
          createdBy: user.sub,
        },
      });
      const credential = await tx.apiCredential.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          applicationId: application.id,
          name: dto.credentialName?.trim() || 'Chave inicial',
          prefix: material.databasePrefix,
          secretHash: material.secretHash,
          scopes: [...new Set(dto.scopes)],
          expiresAt,
          createdBy: user.sub,
        },
        select: { id: true, name: true, prefix: true, scopes: true },
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'partner_application.created',
        entity: 'PartnerApplication',
        entityId: application.id,
        after: {
          name: application.name,
          credentialId: credential.id,
          scopes: credential.scopes,
        },
      });
      return { application, credential };
    });
    return {
      ...created,
      credential: {
        ...created.credential,
        prefix: material.publicPrefix,
        key: material.key,
        displayedOnce: true,
      },
    };
  }

  async createCredential(
    user: JwtPayload,
    applicationId: string,
    dto: CreatePartnerCredentialDto,
  ) {
    this.assertEnabled();
    const environment = this.resolveEnvironment(dto.environment);
    const material = this.credentialMaterial(environment);
    const expiresAt = parseFutureDate(dto.expiresAt);
    const credential = await this.prisma.$transaction(async (tx) => {
      // Application status is a security boundary for every child credential.
      // Lock and re-read it in this transaction so suspension/revocation cannot
      // race a new credential into existence.
      const application = await lockActiveApplication(tx, user, applicationId);
      await this.assertCredentialQuota(tx, user.tenantId);
      const created = await tx.apiCredential.create({
        data: {
          tenantId: application.tenantId,
          branchId: application.branchId,
          applicationId,
          name: dto.name.trim(),
          prefix: material.databasePrefix,
          secretHash: material.secretHash,
          scopes: [...new Set(dto.scopes)],
          expiresAt,
          createdBy: user.sub,
        },
        select: {
          id: true,
          name: true,
          scopes: true,
          expiresAt: true,
          createdAt: true,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: application.branchId,
        userId: user.sub,
        action: 'api_credential.created',
        entity: 'ApiCredential',
        entityId: created.id,
        after: { applicationId, scopes: created.scopes },
      });
      return created;
    });
    return {
      ...credential,
      prefix: material.publicPrefix,
      key: material.key,
      displayedOnce: true,
    };
  }

  async revokeCredential(
    user: JwtPayload,
    applicationId: string,
    credentialId: string,
  ) {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const credential = await tx.apiCredential.findFirst({
        where: {
          id: credentialId,
          applicationId,
          tenantId: user.tenantId,
          ...(user.branchId ? { branchId: user.branchId } : {}),
          revokedAt: null,
        },
        select: { id: true, branchId: true },
      });
      if (!credential) throw new NotFoundException('Chave não encontrada');
      const revoked = await tx.apiCredential.updateMany({
        where: {
          id: credential.id,
          applicationId,
          tenantId: user.tenantId,
          branchId: credential.branchId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      if (revoked.count !== 1) {
        throw new NotFoundException('Chave não encontrada');
      }
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: credential.branchId,
        userId: user.sub,
        action: 'api_credential.revoked',
        entity: 'ApiCredential',
        entityId: credential.id,
        before: { revokedAt: null },
        after: { revokedAt: now.toISOString() },
      });
      return { id: credential.id, revokedAt: now };
    });
  }

  private credentialMaterial(environment: PartnerApiKeyEnvironment) {
    const pepper = this.config.get<string>('PARTNER_API_KEY_PEPPER');
    if (!pepper) {
      throw new ServiceUnavailableException('API de parceiros não configurada');
    }
    const generated = generatePartnerApiKey(environment);
    return {
      key: generated.key,
      publicPrefix: generated.prefix,
      databasePrefix: `${environment}:${generated.prefix}`,
      secretHash: digestPartnerApiKey(generated.secret, pepper),
    };
  }

  private resolveEnvironment(
    requested?: PartnerApiKeyEnvironment,
  ): PartnerApiKeyEnvironment {
    const production = this.config.get<string>('NODE_ENV') === 'production';
    if (production && requested === 'test') {
      throw new BadRequestException(
        'Chaves de teste não são emitidas em produção',
      );
    }
    return production ? 'live' : (requested ?? 'test');
  }

  private assertEnabled() {
    if (this.config.get<string>('PARTNER_API_ENABLED', 'false') !== 'true') {
      throw new ServiceUnavailableException('API de parceiros não habilitada');
    }
  }

  private async assertBranch(tenantId: string, branchId?: string) {
    if (!branchId) return;
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { id: true },
    });
    if (!branch) throw new BadRequestException('Filial inválida');
  }

  private async assertApplicationQuota(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ) {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`commercial:${tenantId}:partner-applications`}, 0)
      ) IS NULL AS "locked"
    `;
    const capability = await this.entitlements.assertEnabledWithin(
      tx,
      tenantId,
      'partner_api.applications.max',
    );
    const consumed = await tx.partnerApplication.count({ where: { tenantId } });
    if (capability.limit !== null && consumed >= capability.limit) {
      throw new ConflictException({
        code: 'PARTNER_APPLICATION_QUOTA_EXCEEDED',
        message: 'A cota de Partner Apps foi atingida.',
        limit: capability.limit,
        consumed,
      });
    }
  }

  private async assertCredentialQuota(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ) {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`commercial:${tenantId}:partner-credentials`}, 0)
      ) IS NULL AS "locked"
    `;
    const capability = await this.entitlements.assertEnabledWithin(
      tx,
      tenantId,
      'partner_api.credentials.max',
    );
    const now = new Date();
    const consumed = await tx.apiCredential.count({
      where: {
        tenantId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
    const total = await tx.apiCredential.count({ where: { tenantId } });
    if (total >= PARTNER_CREDENTIAL_TOTAL_HARD_CAP) {
      throw new ConflictException({
        code: 'PARTNER_CREDENTIAL_HARD_CAP_EXCEEDED',
        message:
          'O limite de seguranca do historico de credenciais foi atingido.',
        limit: PARTNER_CREDENTIAL_TOTAL_HARD_CAP,
        consumed: total,
      });
    }
    if (capability.limit !== null && consumed >= capability.limit) {
      throw new ConflictException({
        code: 'PARTNER_CREDENTIAL_QUOTA_EXCEEDED',
        message: 'A cota de credenciais ativas foi atingida.',
        limit: capability.limit,
        consumed,
      });
    }
  }
}

async function lockActiveApplication(
  tx: Prisma.TransactionClient,
  user: Pick<JwtPayload, 'tenantId' | 'branchId'>,
  applicationId: string,
) {
  const rows = await tx.$queryRaw<
    Array<{ id: string; tenantId: string; branchId: string | null }>
  >(Prisma.sql`
    SELECT application."id", application."tenantId", application."branchId"
    FROM "PartnerApplication" AS application
    WHERE application."id" = ${applicationId}
      AND application."tenantId" = ${user.tenantId}
      AND application."status" = 'ACTIVE'
    FOR UPDATE
  `);
  const application = rows[0];
  if (
    !application ||
    (user.branchId && application.branchId !== user.branchId)
  ) {
    throw new NotFoundException('Aplicacao nao encontrada');
  }
  return application;
}

export function resolveManagedBranch(
  user: Pick<JwtPayload, 'branchId'>,
  requested?: string,
) {
  if (!user.branchId) return requested ?? null;
  if (requested && requested !== user.branchId) {
    throw new BadRequestException('Filial fora do escopo do usuário');
  }
  return user.branchId;
}

export function publicCredentialPrefix(value: string) {
  return value.replace(/^(?:live|test):/, '');
}

function normalizeText(value?: string) {
  const normalized = value?.trim();
  return normalized || null;
}

function parseFutureDate(value?: string) {
  if (!value) return null;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed <= new Date()) {
    throw new BadRequestException('expiresAt deve estar no futuro');
  }
  return parsed;
}
