import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type IntegrationConnection } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { IFOOD_GRANT_MAX_DAYS } from './ifood-production-grant-expiry';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import type {
  AdapterContext,
  HttpRequest,
} from './contracts/integration-adapter';
import {
  assertIfoodOrdersRequest,
  ifoodCredentialFingerprint,
  IfoodProductionDenied,
  readIfoodCredentials,
  type IfoodCredentials,
  type IfoodProductionAuthorization,
} from './ifood-production-policy';
import {
  IFOOD_MERCHANT_MODULE_REFUSED,
  IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE,
  IFOOD_MERCHANT_WAIVER_REQUIRED,
  ifoodMerchantProbeDto,
  normalizeMerchantProbeWaiver,
  type MerchantProbeWaiverInput,
} from './ifood-merchant-probe';

export interface IssueIfoodProductionGrant {
  tenantId: string;
  branchId: string;
  publicId: string;
  actorId: string;
  expectedExecutionRevision: number;
  clientId: string;
  merchantId: string;
  expiresAt: string;
  applicationApprovalEvidence: string;
  merchantAuthorizationEvidence: string;
  reason: string;
  /**
   * Dispensa da sonda de merchants. So e aceita quando o Verificar acesso da
   * conexao respondeu IFOOD_MERCHANT_MODULE_REFUSED (o app nao tem o modulo
   * Merchant) — no rascunho ou na conexao viva; fora desse estado a rota
   * recusa com IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE. Ver ifood-merchant-probe.ts.
   */
  merchantProbeWaiver?: MerchantProbeWaiverInput | null;
}

/** O grant vivo com a dispensa, como o quadro do console mostra. */
function merchantProbeWaiverView(grant: {
  merchantProbeWaiverReason: string | null;
  merchantProbeWaiverAt: Date | null;
}) {
  return grant.merchantProbeWaiverReason && grant.merchantProbeWaiverAt
    ? {
        reason: grant.merchantProbeWaiverReason,
        grantedAt: grant.merchantProbeWaiverAt.toISOString(),
      }
    : null;
}

@Injectable()
export class IfoodProductionGrantsService implements IfoodProductionAuthorization {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
    private readonly audit: AuditLogService,
  ) {}

  private async identity(
    connection: Pick<
      IntegrationConnection,
      'tenantId' | 'branchId' | 'provider' | 'secretRef' | 'config'
    >,
  ) {
    if (!connection.secretRef || connection.provider !== 'ifood')
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_SOURCE_INVALID');
    const raw = await this.secrets.resolve(connection.secretRef, {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      provider: 'ifood',
    });
    const config = (connection.config ?? {}) as Record<string, unknown>;
    const credentials = readIfoodCredentials(raw, config);
    const merchantId =
      typeof config.merchantId === 'string' ? config.merchantId.trim() : '';
    if (!merchantId)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_MERCHANT_MISSING');
    return {
      clientId: credentials.clientId,
      merchantId,
      credentialFingerprint: this.fingerprint(credentials),
    };
  }

  private fingerprint(credentials: IfoodCredentials) {
    return ifoodCredentialFingerprint(
      credentials,
      this.config.get<string>('IFOOD_PRODUCTION_GRANT_KEY', ''),
    );
  }

  async hasGrant(
    connection: Pick<
      IntegrationConnection,
      | 'id'
      | 'tenantId'
      | 'branchId'
      | 'provider'
      | 'secretRef'
      | 'config'
      | 'adapterVersion'
      | 'executionRevision'
    >,
    workCreatedAt?: Date,
  ): Promise<boolean> {
    try {
      const identity = await this.identity(connection);
      return Boolean(
        await this.prisma.integrationProductionGrant.findFirst({
          where: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            provider: 'ifood',
            adapterVersion: connection.adapterVersion,
            executionRevision: connection.executionRevision,
            ...identity,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            ...(workCreatedAt ? { grantedAt: { lte: workCreatedAt } } : {}),
          },
          select: { id: true },
        }),
      );
    } catch {
      return false;
    }
  }

  async assertRequest(
    context: AdapterContext,
    credentials: IfoodCredentials,
    request: HttpRequest,
  ) {
    if (this.config.get<string>('NODE_ENV') !== 'production') return;
    const diagnostic = context.ifoodConnectionTest === true;
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        id: context.connectionId,
        tenantId: context.tenantId,
        branchId: context.branchId,
        provider: 'ifood',
      },
    });
    if (
      !connection ||
      connection.executionRevision !== context.executionRevision ||
      connection.adapterVersion !== context.adapterVersion ||
      ['PAUSED', 'DISCONNECTED'].includes(connection.status)
    ) {
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_SOURCE_CHANGED');
    }
    const currentConfig = (connection.config ?? {}) as Record<string, unknown>;
    const merchantId =
      typeof currentConfig.merchantId === 'string'
        ? currentConfig.merchantId.trim()
        : '';
    if (merchantId !== context.config.merchantId)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_MERCHANT_MISMATCH');
    assertIfoodOrdersRequest(request, merchantId, diagnostic);
    // Diagnostic token + merchant listing does not need a grant or production key.
    if (diagnostic) {
      if (connection.secretRef !== context.secretRef)
        throw new IfoodProductionDenied('IFOOD_PRODUCTION_SOURCE_CHANGED');
      return;
    }
    if (
      !resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
        .IFOOD_ORDERS_ENABLED ||
      !['ACTIVE', 'DEGRADED'].includes(connection.status)
    ) {
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_DISABLED');
    }
    const identity = await this.identity(connection);
    if (identity.credentialFingerprint !== this.fingerprint(credentials))
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_CREDENTIAL_CHANGED');
    const grant = await this.prisma.integrationProductionGrant.findFirst({
      where: {
        tenantId: context.tenantId,
        branchId: context.branchId,
        connectionId: connection.id,
        provider: 'ifood',
        adapterVersion: connection.adapterVersion,
        executionRevision: connection.executionRevision,
        ...identity,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, grantedAt: true },
    });
    if (!grant)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED');
    if (
      new URL(request.url).pathname === '/events/v1.0/events/acknowledgment'
    ) {
      let ids: string[] = [];
      try {
        const body: unknown = JSON.parse(request.body ?? 'null');
        if (Array.isArray(body))
          ids = body.map((item: unknown) =>
            item &&
            typeof item === 'object' &&
            'id' in item &&
            typeof item.id === 'string'
              ? item.id
              : '',
          );
      } catch {
        /* denied below */
      }
      if (!ids.length || ids.some((id) => !id))
        throw new IfoodProductionDenied('IFOOD_PRODUCTION_ACK_UNPROVEN');
      const receipts = await this.prisma.providerCommandJournal.findMany({
        where: {
          tenantId: context.tenantId,
          branchId: context.branchId,
          connectionId: connection.id,
          merchantRef: merchantId,
          executionRevision: connection.executionRevision,
          type: 'ACKNOWLEDGE_EVENTS',
          status: { in: ['PENDING', 'IN_FLIGHT'] },
          payload: { path: ['productionGrantId'], equals: grant.id },
        },
        select: { payload: true },
      });
      const proven = new Set(
        receipts.flatMap(({ payload }) => {
          const events =
            payload && typeof payload === 'object' && !Array.isArray(payload)
              ? payload.eventIds
              : null;
          return Array.isArray(events)
            ? events.filter((id): id is string => typeof id === 'string')
            : [];
        }),
      );
      if (ids.some((id) => !proven.has(id)))
        throw new IfoodProductionDenied('IFOOD_PRODUCTION_ACK_UNPROVEN');
    }
    if (request.method === 'POST') {
      const path = new URL(request.url).pathname;
      let orderId = /^\/order\/v1\.0\/orders\/([^/]+)\//.exec(path)?.[1];
      const disputeId = /^\/order\/v1\.0\/disputes\/([^/]+)\//.exec(path)?.[1];
      if (disputeId) {
        const dispute = await this.prisma.channelOrderDispute.findFirst({
          where: {
            tenantId: context.tenantId,
            branchId: context.branchId,
            connectionId: connection.id,
            disputeId: decodeURIComponent(disputeId),
            createdAt: { gte: grant.grantedAt },
          },
          select: { externalId: true },
        });
        if (!dispute)
          throw new IfoodProductionDenied(
            'IFOOD_PRODUCTION_ORDER_SOURCE_UNVERIFIED',
          );
        orderId = encodeURIComponent(dispute.externalId);
      }
      if (orderId) {
        const source = await this.prisma.integrationExternalRecord.findFirst({
          where: {
            tenantId: context.tenantId,
            branchId: context.branchId,
            connectionId: connection.id,
            entityType: 'ORDER',
            externalId: decodeURIComponent(orderId),
            adapterVersion: connection.adapterVersion,
            executionRevision: connection.executionRevision,
            committedAt: { not: null },
            ingestedAt: { gte: grant.grantedAt },
          },
          select: { id: true },
        });
        if (!source)
          throw new IfoodProductionDenied(
            'IFOOD_PRODUCTION_ORDER_SOURCE_UNVERIFIED',
          );
      }
    }
  }

  async mayProcessOrder(input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    externalId: string;
    merchantRef?: string;
  }): Promise<boolean> {
    if (this.config.get<string>('NODE_ENV') !== 'production') return true;
    if (
      !resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
        .IFOOD_ORDERS_ENABLED
    )
      return false;
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        id: input.connectionId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: 'ifood',
        status: { in: ['ACTIVE', 'DEGRADED'] },
      },
    });
    if (!connection || !(await this.hasGrant(connection))) return false;
    if (
      input.merchantRef &&
      input.merchantRef !==
        (connection.config as Record<string, unknown>)?.merchantId
    )
      return false;
    const grant = await this.prisma.integrationProductionGrant.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        connectionId: connection.id,
        executionRevision: connection.executionRevision,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { grantedAt: true },
    });
    if (!grant) return false;
    return Boolean(
      await this.prisma.integrationExternalRecord.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          entityType: 'ORDER',
          externalId: input.externalId,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          committedAt: { not: null },
          ingestedAt: { gte: grant.grantedAt },
        },
        select: { id: true },
      }),
    );
  }

  async acknowledgementGrantId(
    connection: IntegrationConnection,
    workCreatedAt: Date,
  ) {
    const identity = await this.identity(connection);
    const grant = await this.prisma.integrationProductionGrant.findFirst({
      where: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        provider: 'ifood',
        adapterVersion: connection.adapterVersion,
        executionRevision: connection.executionRevision,
        ...identity,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        grantedAt: { lte: workCreatedAt },
      },
      select: { id: true },
    });
    if (!grant)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED');
    return grant.id;
  }

  /**
   * O quadro do console da plataforma: cada conexao iFood da conta, a
   * identidade EFETIVA que o grant precisa repetir (aplicativo da credencial
   * selada e loja), e o grant vivo mais recente com o veredito de `hasGrant`.
   *
   * Existe porque emitir, renovar e revogar so tinham rota. O grant vale no
   * maximo 30 dias e, vencido, o polling para e a loja fica offline no iFood;
   * sem este quadro nao havia como ver a validade antes de vencer. So leitura:
   * nenhuma chamada ao iFood e nenhum segredo na resposta (o `clientId` e o
   * identificador publico do aplicativo).
   */
  async overview(tenantId: string, now = new Date()) {
    const connections = await this.prisma.integrationConnection.findMany({
      where: { tenantId, provider: 'ifood' },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        publicId: true,
        displayName: true,
        provider: true,
        status: true,
        secretRef: true,
        config: true,
        adapterVersion: true,
        executionRevision: true,
        ifoodMerchantProbe: true,
        merchantAuthorizationConfirmedAt: true,
        branch: { select: { name: true } },
      },
      orderBy: [{ branchId: 'asc' }, { createdAt: 'asc' }],
    });
    const rows = [];
    for (const connection of connections) {
      let identity: Awaited<ReturnType<typeof this.identity>> | null = null;
      let identityError: string | null = null;
      try {
        identity = await this.identity(connection);
      } catch (error) {
        identityError =
          error instanceof IfoodProductionDenied
            ? error.code
            : 'IFOOD_PRODUCTION_SOURCE_INVALID';
      }
      const config = (connection.config ?? {}) as Record<string, unknown>;
      const grant = await this.prisma.integrationProductionGrant.findFirst({
        where: {
          tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          provider: 'ifood',
          revokedAt: null,
        },
        orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }],
      });
      const valid = Boolean(
        grant &&
        identity &&
        grant.expiresAt > now &&
        grant.clientId === identity.clientId &&
        grant.merchantId === identity.merchantId &&
        grant.credentialFingerprint === identity.credentialFingerprint &&
        grant.adapterVersion === connection.adapterVersion &&
        grant.executionRevision === connection.executionRevision,
      );
      const probe = ifoodMerchantProbeDto(connection);
      rows.push({
        branchId: connection.branchId,
        branchName: connection.branch?.name ?? null,
        publicId: connection.publicId,
        displayName: connection.displayName,
        status: connection.status,
        executionRevision: connection.executionRevision,
        adapterVersion: connection.adapterVersion,
        merchantProbe: probe.merchantProbe,
        merchantAuthorizationConfirmedAt:
          probe.merchantAuthorizationConfirmedAt?.toISOString() ?? null,
        merchantId:
          identity?.merchantId ??
          (typeof config.merchantId === 'string' && config.merchantId.trim()
            ? config.merchantId.trim()
            : null),
        clientId: identity?.clientId ?? null,
        identityError,
        grant: grant
          ? {
              id: grant.id,
              grantedAt: grant.grantedAt.toISOString(),
              expiresAt: grant.expiresAt.toISOString(),
              valid,
              expired: grant.expiresAt <= now,
              clientId: grant.clientId,
              merchantId: grant.merchantId,
              executionRevision: grant.executionRevision,
              adapterVersion: grant.adapterVersion,
              applicationApprovalEvidence: grant.applicationApprovalEvidence,
              merchantAuthorizationEvidence:
                grant.merchantAuthorizationEvidence,
              reason: grant.reason,
              merchantProbeWaiver: merchantProbeWaiverView(grant),
            }
          : null,
      });
    }
    return { generatedAt: now.toISOString(), connections: rows };
  }

  /** Called only after a fresh successful, revision-fenced connection probe. */
  async issue(input: IssueIfoodProductionGrant) {
    if (this.config.get<string>('NODE_ENV') !== 'production')
      throw new BadRequestException(
        'Grant produtivo exige ambiente production.',
      );
    for (const field of [
      'applicationApprovalEvidence',
      'merchantAuthorizationEvidence',
      'reason',
    ] as const) {
      if (
        typeof input[field] !== 'string' ||
        input[field].trim().length < 12 ||
        input[field].length > 2000
      )
        throw new BadRequestException(`Evidencia obrigatoria: ${field}`);
    }
    const expiresAt = new Date(input.expiresAt);
    const now = new Date();
    if (
      !Number.isSafeInteger(input.expectedExecutionRevision) ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt <= now ||
      expiresAt.getTime() > now.getTime() + IFOOD_GRANT_MAX_DAYS * 86400000
    )
      throw new BadRequestException(
        'Revisao e validade de ate 30 dias obrigatorias.',
      );
    let waiver: { reason: string } | null;
    try {
      waiver = normalizeMerchantProbeWaiver(input.merchantProbeWaiver);
    } catch (error) {
      throw new BadRequestException({
        code: IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<IntegrationConnection[]>(Prisma.sql`
        SELECT * FROM "IntegrationConnection" WHERE "tenantId"=${input.tenantId} AND "branchId"=${input.branchId} AND "publicId"=${input.publicId} FOR UPDATE
      `);
      const connection = rows[0];
      if (
        !connection ||
        connection.provider !== 'ifood' ||
        connection.executionRevision !== input.expectedExecutionRevision ||
        ['PAUSED', 'DISCONNECTED'].includes(connection.status)
      )
        throw new ConflictException(
          'Fonte alterada ou inativa; teste a conexao novamente.',
        );
      /*
       * ===== DISPENSA DA SONDA DE MERCHANTS (26/09/2026) =====
       *
       * O app de producao so tem Order e Events. Quando o Verificar acesso
       * respondeu IFOOD_MERCHANT_MODULE_REFUSED, a posse da loja nao pode
       * ser provada pela lista de merchants: nem no rascunho (DRAFT com esse
       * `lastErrorCode`) nem numa conexao viva cuja sonda acabou de ser
       * recusada por modulo — inclusive a linha legada (sonda nula) que a
       * rota do grant sondou pela primeira vez e que `test()` degradou. Nos
       * dois casos o grant so entra COM a dispensa: a posse passa a ser
       * atestada pela evidencia humana (`merchantAuthorizationEvidence`,
       * obrigatoria como sempre) e confirmada pela primeira leitura de
       * eventos (integration-sync). A unica excecao e a RENOVACAO de uma
       * conexao viva sob grant que JA tem a dispensa: o modulo nao voltou por
       * conta propria, e a dispensa gravada continua valendo. Fora desse
       * estado a dispensa e recusada — um grant com a sonda positiva nao
       * precisa dela, e aceitar a dispensa numa conexao que nem foi sondada
       * abriria a porta que INT-IFOOD-001 fechou.
       */
      const moduleRefused =
        connection.lastErrorCode === IFOOD_MERCHANT_MODULE_REFUSED ||
        connection.ifoodMerchantProbe === 'MODULE_REFUSED';
      if (waiver && !moduleRefused)
        throw new BadRequestException({
          code: IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE,
          message:
            'A dispensa da sonda so vale para conexao cujo Verificar acesso respondeu IFOOD_MERCHANT_MODULE_REFUSED.',
        });
      const identity = await this.identity(connection);
      if (
        identity.clientId !== input.clientId ||
        identity.merchantId !== input.merchantId
      )
        throw new ConflictException(
          'Aplicativo ou merchant diverge da credencial testada.',
        );
      const continuingGrant = await tx.integrationProductionGrant.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          provider: 'ifood',
          ...identity,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          revokedAt: null,
          expiresAt: { gt: now },
        },
      });
      // Sair do DRAFT e sempre um ato explicito do dono; na conexao viva, so
      // a renovacao sob grant ja dispensado passa sem dispensa nova.
      const renewingWaivedGrant =
        connection.status !== 'DRAFT' &&
        Boolean(continuingGrant?.merchantProbeWaiverAt);
      if (!waiver && moduleRefused && !renewingWaivedGrant)
        throw new BadRequestException({
          code: IFOOD_MERCHANT_WAIVER_REQUIRED,
          message:
            'O app nao tem o modulo Merchant: o grant desta conexao exige merchantProbeWaiver com o motivo do dono.',
        });
      if (!continuingGrant)
        await tx.integrationProductionGrant.updateMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            connectionId: connection.id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            revokedBy: input.actorId,
            revocationReason: 'Substituido por novo grant explicito.',
          },
        });
      // A dispensa fica no grant (motivo e instante). Numa renovacao sem
      // dispensa nova, a que ja existia continua valendo — o modulo nao
      // voltou por conta propria.
      const waiverColumns = waiver
        ? {
            merchantProbeWaiverReason: waiver.reason,
            merchantProbeWaiverAt: now,
          }
        : {};
      const grant = continuingGrant
        ? await tx.integrationProductionGrant.update({
            where: {
              id: continuingGrant.id,
              tenantId: input.tenantId,
              branchId: input.branchId,
            },
            data: {
              expiresAt,
              applicationApprovalEvidence:
                input.applicationApprovalEvidence.trim(),
              merchantAuthorizationEvidence:
                input.merchantAuthorizationEvidence.trim(),
              reason: input.reason.trim(),
              ...waiverColumns,
            },
          })
        : await tx.integrationProductionGrant.create({
            data: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              connectionId: connection.id,
              provider: 'ifood',
              ...identity,
              adapterVersion: connection.adapterVersion,
              executionRevision: connection.executionRevision,
              applicationApprovalEvidence:
                input.applicationApprovalEvidence.trim(),
              merchantAuthorizationEvidence:
                input.merchantAuthorizationEvidence.trim(),
              reason: input.reason.trim(),
              grantedBy: input.actorId,
              expiresAt,
              ...waiverColumns,
            },
          });
      // Com a dispensa, o grant faz o que o Verificar acesso positivo
      // faria: a conexao fica ACTIVE sem o `lastErrorCode` da recusa de
      // modulo, e a confirmacao da autorizacao volta a ser "ainda nao" ate
      // a primeira leitura de eventos sob ESTE grant. A renovacao sob grant
      // ja dispensado nao prova nada de novo: a conexao fica como esta
      // (DEGRADED por IFOOD_MERCHANT_NOT_AUTHORIZED, por exemplo, so volta a
      // ACTIVE pela proxima leitura boa do polling).
      const connectionData = waiver
        ? {
            status: 'ACTIVE' as const,
            lastErrorCode: null,
            merchantAuthorizationConfirmedAt: null,
          }
        : moduleRefused
          ? null
          : { status: 'ACTIVE' as const };
      if (connectionData)
        await tx.integrationConnection.updateMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            id: connection.id,
            executionRevision: connection.executionRevision,
          },
          data: connectionData,
        });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        userId: input.actorId,
        action: continuingGrant
          ? 'ifood.production.renewed'
          : 'ifood.production.granted',
        entity: 'IntegrationProductionGrant',
        entityId: grant.id,
        metadata: {
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          merchantId: identity.merchantId,
          modules: ['ORDER', 'EVENTS'],
          expiresAt: expiresAt.toISOString(),
          applicationApprovalEvidence: input.applicationApprovalEvidence,
          merchantAuthorizationEvidence: input.merchantAuthorizationEvidence,
          reason: input.reason,
          // A dispensa e parte da decisao auditada: quem le a trilha precisa
          // saber que a posse NAO veio da lista de merchants — a dada agora
          // ou a que o grant renovado ja tinha.
          merchantProbeWaiver: merchantProbeWaiverView(grant),
        },
      });
      return {
        renewed: Boolean(continuingGrant),
        id: grant.id,
        executionRevision: grant.executionRevision,
        expiresAt: grant.expiresAt,
        modules: ['ORDER', 'EVENTS'],
        merchantProbeWaiver: merchantProbeWaiverView(grant),
      };
    });
  }

  async revoke(input: {
    tenantId: string;
    branchId: string;
    grantId: string;
    actorId: string;
    reason: string;
  }) {
    if (
      !input.reason ||
      input.reason.trim().length < 12 ||
      input.reason.length > 2000
    )
      throw new BadRequestException('Informe o motivo da revogacao.');
    return this.prisma.$transaction(async (tx) => {
      const grant = await tx.integrationProductionGrant.findFirst({
        where: {
          id: input.grantId,
          tenantId: input.tenantId,
          branchId: input.branchId,
        },
      });
      if (!grant) throw new BadRequestException('Grant nao encontrado.');
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "IntegrationConnection" WHERE "id"=${grant.connectionId} AND "tenantId"=${input.tenantId} AND "branchId"=${input.branchId} FOR UPDATE`,
      );
      await tx.integrationProductionGrant.updateMany({
        where: {
          id: grant.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
          revokedBy: input.actorId,
          revocationReason: input.reason.trim(),
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        userId: input.actorId,
        action: 'ifood.production.revoked',
        entity: 'IntegrationProductionGrant',
        entityId: grant.id,
        metadata: { reason: input.reason, connectionId: grant.connectionId },
      });
      return { revoked: true };
    });
  }
}
