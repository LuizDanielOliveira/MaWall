import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  parsePartnerApiKey,
  verifyPartnerApiKeyDigest,
} from './partner-api.crypto';
import {
  normalizePartnerScopes,
  type PartnerAuthenticatedRequest,
} from './partner-api.types';

@Injectable()
export class PartnerApiKeyGuard implements CanActivate {
  private readonly tenantContext: TenantContextService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    // Fallback real construído com o MESMO ConfigService: specs antigos
    // constroem o guard com dois argumentos e o contexto continua funcional
    // (bind vira no-op sem store aberto) sem herdar env global mutada.
    @Optional() tenantContext?: TenantContextService,
  ) {
    this.tenantContext = tenantContext ?? new TenantContextService(config);
  }

  async canActivate(context: ExecutionContext) {
    if (this.config.get<string>('PARTNER_API_ENABLED', 'false') !== 'true') {
      throw new ServiceUnavailableException({
        type: 'https://restaurant-os.dev/problems/capability-disabled',
        title: 'API de parceiros indisponível',
        status: 503,
        detail: 'A capacidade não está habilitada neste ambiente.',
      });
    }

    const request = context.switchToHttp().getRequest<Request>();
    const candidate = this.extractCredential(request);
    const parsed = candidate ? parsePartnerApiKey(candidate) : null;
    if (!parsed) throw invalidCredential();

    const nodeEnvironment = this.config.get<string>('NODE_ENV', 'development');
    if (nodeEnvironment === 'production' && parsed.environment !== 'live') {
      throw invalidCredential();
    }

    // A credencial é resolvida por prefixo GLOBAL antes de o tenant ser
    // conhecido — mesmo desenho do `identity-resolution` do login por senha.
    // O SystemScope allowlisted cobre somente esta leitura; o restante da
    // requisição roda vinculado ao tenant da credencial (bind abaixo).
    const credential = await this.tenantContext.runWithSystemScope(
      {
        name: 'partner-credential-resolution',
        owner: 'PartnerApiKeyGuard.canActivate',
        reason: 'Resolver a credencial global da Partner API antes do tenant',
      },
      () =>
        this.prisma.apiCredential.findUnique({
          where: { prefix: `${parsed.environment}:${parsed.prefix}` },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            applicationId: true,
            secretHash: true,
            scopes: true,
            expiresAt: true,
            revokedAt: true,
            lastUsedAt: true,
            application: { select: { status: true } },
          },
        }),
    );
    const pepper = this.config.get<string>('PARTNER_API_KEY_PEPPER');
    if (
      !credential ||
      !pepper ||
      credential.revokedAt ||
      credential.application.status !== 'ACTIVE' ||
      (credential.expiresAt && credential.expiresAt <= new Date()) ||
      !verifyPartnerApiKeyDigest(parsed.secret, pepper, credential.secretHash)
    ) {
      throw invalidCredential();
    }

    const authenticatedRequest = request as PartnerAuthenticatedRequest;
    authenticatedRequest.partner = {
      credentialId: credential.id,
      applicationId: credential.applicationId,
      tenantId: credential.tenantId,
      branchId: credential.branchId,
      scopes: normalizePartnerScopes(credential.scopes),
    };

    // Liga o enforcement runtime de isolamento (tenant-guard do Prisma) ao
    // tenant DA CREDENCIAL — o espelho do bind que o JwtAuthGuard faz para
    // sessões de usuário.
    this.tenantContext.bindPartnerApiTenant(
      credential.tenantId,
      credential.branchId,
    );

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000);
    if (!credential.lastUsedAt || credential.lastUsedAt < fiveMinutesAgo) {
      await this.prisma.apiCredential.updateMany({
        where: {
          id: credential.id,
          OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: fiveMinutesAgo } }],
        },
        data: { lastUsedAt: new Date() },
      });
    }
    return true;
  }

  private extractCredential(request: Request) {
    const headerKey = request.header('x-api-key')?.trim();
    const authorization = request.header('authorization')?.trim();
    const bearer = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length).trim()
      : undefined;
    if (headerKey && bearer && headerKey !== bearer) {
      throw invalidCredential();
    }
    return headerKey ?? bearer;
  }
}

function invalidCredential() {
  return new UnauthorizedException({
    type: 'https://restaurant-os.dev/problems/invalid-api-credential',
    title: 'Credencial inválida',
    status: 401,
    detail: 'A credencial está ausente, expirada, revogada ou inválida.',
  });
}
