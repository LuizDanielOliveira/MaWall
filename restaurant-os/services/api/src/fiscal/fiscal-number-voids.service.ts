import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type FiscalNumberVoid, type Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { activeBranchRequired } from './fiscal-errors';
import { readFiscalIssuanceCeiling } from './fiscal-issuance-ceiling';
import { type FiscalNumberVoidDto } from './dto/fiscal-number-void.dto';
import {
  FISCAL_ISSUER,
  FISCAL_XML_STORE,
} from './emission/fiscal-emission.service';
import {
  FISCAL_ISSUER_CREDENTIALS,
  type FiscalIssuerCredentials,
} from './emission/fiscal-issuer-credentials';
import {
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusNfeCredential,
  type FocusNfeEnvironment,
  type FocusNumberVoidSnapshot,
} from './emission/focus-nfe.port';
import {
  buildFiscalVoidXmlKey,
  type FiscalXmlStore,
} from './documents/fiscal-xml-storage';
import { validateNumberVoidXml } from './documents/fiscal-number-void-xml';

const LEASE_MS = 90_000;
export type FiscalNumberVoidStatus =
  'PROCESSING' | 'UNKNOWN' | 'AUTHORIZED' | 'REJECTED';
export type FiscalNumberVoidView = {
  id: string;
  year: number;
  series: number;
  firstNumber: number;
  lastNumber: number;
  environment: FocusNfeEnvironment;
  status: FiscalNumberVoidStatus;
  statusCode: string | null;
  statusMessage: string | null;
  protocol: string | null;
  xmlStored: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Faixa duravel antes da rede. Pedido incerto so e consultado, nunca reenviado. */
@Injectable()
export class FiscalNumberVoidsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
    @Inject(FISCAL_ISSUER) private readonly issuer: FiscalIssuerPort,
    @Inject(FISCAL_ISSUER_CREDENTIALS)
    private readonly credentials: FiscalIssuerCredentials,
    @Inject(FISCAL_XML_STORE) private readonly store: FiscalXmlStore,
  ) {}

  async list(user: JwtPayload) {
    const scope = scopeOf(user);
    const rows = await this.prisma.fiscalNumberVoid.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 101,
    });
    return {
      items: rows.slice(0, 100).map(view),
      truncated: rows.length > 100,
    };
  }

  async request(
    user: JwtPayload,
    input: FiscalNumberVoidDto,
  ): Promise<FiscalNumberVoidView> {
    validateInput(input);
    const scope = scopeOf(user);
    const profile = await this.prisma.branchFiscalProfile.findUnique({
      where: { tenantId_branchId: scope },
    });
    if (
      !profile?.issuerCompanyRef ||
      !profile.cnpj ||
      !profile.certificateValidUntil ||
      profile.certificateValidUntil <= new Date()
    )
      throw unavailable();
    const cnpj = profile.cnpj;
    const companyRef = profile.issuerCompanyRef;
    const environment = asEnvironment(profile.sefazEnvironment);
    this.checkCeiling(environment);
    if (this.store.driver === 'disabled') throw unavailable();
    const credential = await this.credentials.tokenFor({
      companyRef: profile.issuerCompanyRef,
      environment,
      expectedCnpj: profile.cnpj,
    });
    if (!credential) throw unavailable();
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId: scope.tenantId, id: scope.branchId },
      select: { timezone: true },
    });
    const year = Number(
      new Intl.DateTimeFormat('en', {
        timeZone: branch?.timezone || 'America/Sao_Paulo',
        year: 'numeric',
      }).format(new Date()),
    );
    const leaseToken = randomUUID();
    const claim = await this.prisma.$transaction(async (tx) => {
      // Mesmo lock para todas faixas desta filial. UPDATE segura a linha ate commit.
      const locked = await tx.branchFiscalProfile.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          cnpj: profile.cnpj,
          issuerCompanyRef: profile.issuerCompanyRef,
          sefazEnvironment: environment,
          certificateValidUntil: { gt: new Date() },
        },
        data: { updatedAt: new Date() },
      });
      if (locked.count !== 1) throw unavailable();
      const existing = await tx.fiscalNumberVoid.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          cnpj,
          sefazEnvironment: environment,
          year,
          series: input.series,
          firstNumber: input.firstNumber,
          lastNumber: input.lastNumber,
        },
      });
      if (existing) return { row: existing, send: false };
      const overlapping = await tx.fiscalNumberVoid.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          cnpj,
          sefazEnvironment: environment,
          year,
          series: input.series,
          firstNumber: { lte: input.lastNumber },
          lastNumber: { gte: input.firstNumber },
        },
      });
      if (overlapping)
        throw new ConflictException({
          code: 'FISCAL_NUMBER_VOID_OVERLAP',
          message:
            'Existe uma solicitacao para parte desta faixa. Consulte seu resultado antes de continuar.',
        });
      const used = await tx.fiscalDocument.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          sefazEnvironment: environment,
          series: input.series,
          number: { gte: input.firstNumber, lte: input.lastNumber },
          accessKey: {
            startsWith: `${profile.cityIbgeCode?.slice(0, 2) ?? ''}${String(year).slice(2)}`,
          },
        },
        select: { id: true },
      });
      if (used)
        throw new ConflictException({
          code: 'FISCAL_NUMBER_VOID_NUMBER_USED',
          message: 'A faixa inclui numero de nota fiscal ja registrado.',
        });
      const row = await tx.fiscalNumberVoid.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          issuerCompanyRef: companyRef,
          cnpj,
          sefazEnvironment: environment,
          year,
          series: input.series,
          firstNumber: input.firstNumber,
          lastNumber: input.lastNumber,
          reason: input.reason.trim(),
          requestedBy: user.sub,
          leaseToken,
          leaseExpiresAt: new Date(Date.now() + LEASE_MS),
        },
      });
      await this.auditWithin(tx, user, row, 'fiscal.number-void.requested');
      return { row, send: true };
    });
    if (!claim.send) return view(claim.row);
    let snapshot: FocusNumberVoidSnapshot;
    try {
      snapshot = await this.issuer.voidNfceNumbers(credential, environment, {
        cnpj: claim.row.cnpj,
        series: input.series,
        firstNumber: input.firstNumber,
        lastNumber: input.lastNumber,
        reason: input.reason.trim(),
      });
    } catch (error) {
      const rejected =
        error instanceof FocusNfeError &&
        [
          'INVALID_REQUEST',
          'UNAUTHORIZED',
          'FORBIDDEN',
          'NOT_CONFIGURED',
          'CERTIFICATE_REJECTED',
          'VALIDATION',
        ].includes(error.kind);
      return this.finish(
        user,
        claim.row,
        leaseToken,
        rejected ? 'REJECTED' : 'UNKNOWN',
        rejected ? 'PROVIDER_REFUSED' : 'OUTCOME_UNKNOWN',
      );
    }
    // A resposta do POST ja chegou. Uma falha posterior ao baixar ou guardar
    // a prova nao e recusa da inutilizacao e nunca pode liberar outro envio.
    try {
      return await this.accept(
        user,
        claim.row,
        snapshot,
        credential,
        leaseToken,
      );
    } catch {
      return this.finish(
        user,
        claim.row,
        leaseToken,
        'UNKNOWN',
        'OUTCOME_UNKNOWN',
      );
    }
  }

  async reconcile(user: JwtPayload, id: string): Promise<FiscalNumberVoidView> {
    const row = await this.find(user, id);
    if (row.status === 'AUTHORIZED') return view(row);
    const environment = asEnvironment(row.sefazEnvironment);
    this.checkCeiling(environment);
    if (this.store.driver === 'disabled') throw unavailable();
    const credential = await this.credentials.tokenFor({
      companyRef: row.issuerCompanyRef,
      environment,
      expectedCnpj: row.cnpj,
    });
    if (!credential) throw unavailable();
    const leaseToken = randomUUID();
    const claim = await this.prisma.fiscalNumberVoid.updateMany({
      where: {
        tenantId: user.tenantId,
        branchId: user.branchId!,
        id,
        status: { not: 'AUTHORIZED' },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: new Date() } }],
      },
      data: { leaseToken, leaseExpiresAt: new Date(Date.now() + LEASE_MS) },
    });
    if (claim.count !== 1) return view(await this.find(user, id));
    try {
      const rows = await this.issuer.listNfceNumberVoids(
        credential,
        environment,
        {
          cnpj: row.cnpj,
          series: row.series,
          firstNumber: row.firstNumber,
          lastNumber: row.lastNumber,
          year: row.year,
        },
      );
      const matching = rows.filter((candidate) => matches(row, candidate));
      // Sem ano no JSON: nenhuma resposta autorizada vale sem XML correspondente.
      for (const candidate of matching.filter(
        (candidate) => candidate.status === 'AUTHORIZED',
      )) {
        try {
          return await this.accept(
            user,
            row,
            candidate,
            credential,
            leaseToken,
          );
        } catch {
          /* outra resposta da mesma faixa pode ser de outro ano */
        }
      }
      return this.finish(
        user,
        row,
        leaseToken,
        row.status === 'REJECTED' ? 'REJECTED' : 'UNKNOWN',
        matching.length ? 'XML_NOT_VERIFIED' : 'PROVIDER_NOT_FOUND',
      );
    } catch {
      return this.finish(
        user,
        row,
        leaseToken,
        'UNKNOWN',
        'LOOKUP_UNAVAILABLE',
      );
    }
  }

  async retry(user: JwtPayload, id: string): Promise<FiscalNumberVoidView> {
    const row = await this.find(user, id);
    if (row.status !== 'REJECTED')
      throw new ConflictException({
        code: 'FISCAL_NUMBER_VOID_RETRY_NOT_ALLOWED',
        message:
          'So uma recusa confirmada pode ser reenviada. Consulte as solicitacoes pendentes.',
      });
    if (row.attempts >= 100)
      throw new ConflictException({
        code: 'FISCAL_NUMBER_VOID_ATTEMPTS_EXHAUSTED',
        message: 'O limite de tentativas foi atingido. Fale com o suporte.',
      });
    const scope = scopeOf(user);
    const environment = asEnvironment(row.sefazEnvironment);
    this.checkCeiling(environment);
    if (this.store.driver === 'disabled') throw unavailable();
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId: scope.tenantId, id: scope.branchId },
      select: { timezone: true },
    });
    const year = Number(
      new Intl.DateTimeFormat('en', {
        timeZone: branch?.timezone || 'America/Sao_Paulo',
        year: 'numeric',
      }).format(new Date()),
    );
    if (year !== row.year)
      throw new ConflictException({
        code: 'FISCAL_NUMBER_VOID_YEAR_CLOSED',
        message: 'Esta faixa pertence a outro ano. Consulte seu contador.',
      });
    const credential = await this.credentials.tokenFor({
      companyRef: row.issuerCompanyRef,
      environment,
      expectedCnpj: row.cnpj,
    });
    if (!credential) throw unavailable();
    const leaseToken = randomUUID();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.branchFiscalProfile.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          cnpj: row.cnpj,
          issuerCompanyRef: row.issuerCompanyRef,
          sefazEnvironment: environment,
          certificateValidUntil: { gt: new Date() },
        },
        data: { updatedAt: new Date() },
      });
      if (locked.count !== 1)
        throw new ConflictException({
          code: 'FISCAL_NUMBER_VOID_PROFILE_CHANGED',
          message:
            'Confira o emitente, ambiente e certificado antes de repetir a solicitacao.',
        });
      const used = await tx.fiscalDocument.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          sefazEnvironment: environment,
          series: row.series,
          number: { gte: row.firstNumber, lte: row.lastNumber },
          createdAt: { gte: new Date(Date.UTC(year, 0, 1)) },
        },
        select: { id: true },
      });
      if (used)
        throw new ConflictException({
          code: 'FISCAL_NUMBER_VOID_NUMBER_USED',
          message: 'A faixa inclui numero de nota fiscal ja registrado.',
        });
      const updated = await tx.fiscalNumberVoid.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id,
          status: 'REJECTED',
          attempts: { lt: 100 },
          OR: [
            { leaseExpiresAt: null },
            { leaseExpiresAt: { lte: new Date() } },
          ],
        },
        data: {
          status: 'PROCESSING',
          statusCode: null,
          statusMessage: null,
          attempts: { increment: 1 },
          leaseToken,
          leaseExpiresAt: new Date(Date.now() + LEASE_MS),
        },
      });
      if (updated.count)
        await this.auditWithin(tx, user, row, 'fiscal.number-void.retried');
      return updated.count === 1;
    });
    if (!claimed) return view(await this.find(user, id));
    let snapshot: FocusNumberVoidSnapshot;
    try {
      snapshot = await this.issuer.voidNfceNumbers(credential, environment, {
        cnpj: row.cnpj,
        series: row.series,
        firstNumber: row.firstNumber,
        lastNumber: row.lastNumber,
        reason: row.reason,
      });
    } catch (error) {
      const rejected =
        error instanceof FocusNfeError &&
        [
          'INVALID_REQUEST',
          'UNAUTHORIZED',
          'FORBIDDEN',
          'NOT_CONFIGURED',
          'CERTIFICATE_REJECTED',
          'VALIDATION',
        ].includes(error.kind);
      return this.finish(
        user,
        row,
        leaseToken,
        rejected ? 'REJECTED' : 'UNKNOWN',
        rejected ? 'PROVIDER_REFUSED' : 'OUTCOME_UNKNOWN',
      );
    }
    // Mesmo no retry, so a recusa do POST permite outra tentativa explicita.
    // Falha de XML/persistencia depois da resposta exige consulta do resultado.
    try {
      return await this.accept(user, row, snapshot, credential, leaseToken);
    } catch {
      return this.finish(user, row, leaseToken, 'UNKNOWN', 'OUTCOME_UNKNOWN');
    }
  }

  async xml(user: JwtPayload, id: string) {
    const row = await this.find(user, id);
    if (row.status !== 'AUTHORIZED' || !row.xmlStorageKey || !row.xmlSha256)
      throw new ConflictException({
        code: 'FISCAL_NUMBER_VOID_XML_PENDING',
        message: 'O XML da inutilizacao ainda nao foi confirmado.',
      });
    try {
      return {
        filename: `inutilizacao-${row.year}-${row.series}-${row.firstNumber}-${row.lastNumber}.xml`,
        content: await this.store.get(
          scopeOf(user),
          row.xmlStorageKey,
          row.xmlSha256,
        ),
      };
    } catch {
      throw new ServiceUnavailableException({
        code: 'FISCAL_NUMBER_VOID_XML_UNAVAILABLE',
        message: 'Nao foi possivel conferir o XML. Tente novamente.',
      });
    }
  }

  private async accept(
    user: JwtPayload,
    row: FiscalNumberVoid,
    candidate: FocusNumberVoidSnapshot,
    credential: FocusNfeCredential,
    lease: string,
  ) {
    if (!matches(row, candidate))
      throw new Error('FISCAL_NUMBER_VOID_MISMATCH');
    if (candidate.status === 'REJECTED')
      return this.finish(
        user,
        row,
        lease,
        'REJECTED',
        candidate.sefazStatus ?? 'PROVIDER_REFUSED',
      );
    if (!candidate.xmlUrl) throw new Error('FISCAL_NUMBER_VOID_XML_MISSING');
    const bytes = await this.issuer.downloadXml(
      credential,
      asEnvironment(row.sefazEnvironment),
      candidate.xmlUrl,
    );
    const proof = validateNumberVoidXml(bytes, row);
    if (candidate.protocol && candidate.protocol !== proof.protocol)
      throw new Error('FISCAL_NUMBER_VOID_PROTOCOL_MISMATCH');
    const stored = await this.store.put(
      scopeOf(user),
      buildFiscalVoidXmlKey(scopeOf(user), row.year, row.id),
      bytes,
    );
    return this.finish(user, row, lease, 'AUTHORIZED', '102', {
      protocol: proof.protocol,
      xmlStorageKey: stored.key,
      xmlSha256: stored.sha256,
    });
  }

  private async finish(
    user: JwtPayload,
    row: FiscalNumberVoid,
    leaseToken: string,
    status: FiscalNumberVoidStatus,
    code: string,
    proof:
      | { protocol: string; xmlStorageKey: string; xmlSha256: string }
      | Record<string, never> = {},
  ) {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.fiscalNumberVoid.updateMany({
        where: {
          tenantId: row.tenantId,
          branchId: row.branchId,
          id: row.id,
          leaseToken,
          status: { not: 'AUTHORIZED' },
        },
        data: {
          status,
          statusCode: code,
          statusMessage: message(status, code),
          ...proof,
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      if (updated.count)
        await this.auditWithin(tx, user, row, 'fiscal.number-void.result', {
          status,
          code,
          xmlStored: status === 'AUTHORIZED',
        });
      const current = await tx.fiscalNumberVoid.findFirstOrThrow({
        where: { tenantId: row.tenantId, branchId: row.branchId, id: row.id },
      });
      return view(current);
    });
  }

  private checkCeiling(environment: FocusNfeEnvironment) {
    const ceiling = readFiscalIssuanceCeiling(this.config);
    if (
      !ceiling.open ||
      (environment === 'PRODUCAO' && !ceiling.productionAllowed)
    )
      throw new ConflictException({
        code: 'FISCAL_NUMBER_VOID_DISABLED',
        message: 'As operacoes fiscais estao fechadas neste ambiente.',
      });
  }
  private async find(user: JwtPayload, id: string) {
    const scope = scopeOf(user);
    const row = await this.prisma.fiscalNumberVoid.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, id },
    });
    if (!row)
      throw new NotFoundException({
        code: 'FISCAL_NUMBER_VOID_NOT_FOUND',
        message: 'Solicitacao nao encontrada.',
      });
    return row;
  }
  private auditWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    row: FiscalNumberVoid,
    action: string,
    extra: Prisma.InputJsonObject = {},
  ) {
    return this.audit.createWithin(tx, {
      tenantId: row.tenantId,
      branchId: row.branchId,
      userId: user.sub,
      entity: 'FiscalNumberVoid',
      entityId: row.id,
      action,
      metadata: {
        year: row.year,
        series: row.series,
        firstNumber: row.firstNumber,
        lastNumber: row.lastNumber,
        environment: row.sefazEnvironment,
        ...extra,
      },
    });
  }
}

function matches(row: FiscalNumberVoid, candidate: FocusNumberVoidSnapshot) {
  return (
    candidate.cnpj === row.cnpj &&
    candidate.model === 65 &&
    candidate.series === row.series &&
    candidate.firstNumber === row.firstNumber &&
    candidate.lastNumber === row.lastNumber
  );
}
function unavailable() {
  return new ServiceUnavailableException({
    code: 'FISCAL_NUMBER_VOID_UNAVAILABLE',
    message:
      'Confira o certificado e a configuracao fiscal antes de inutilizar numeros.',
  });
}
function scopeOf(user: JwtPayload) {
  if (!user.branchId) throw activeBranchRequired();
  return { tenantId: user.tenantId, branchId: user.branchId };
}
function asEnvironment(value: string): FocusNfeEnvironment {
  if (value !== 'HOMOLOGACAO' && value !== 'PRODUCAO') throw unavailable();
  return value;
}
function validateInput(input: FiscalNumberVoidDto) {
  if (
    !input ||
    !Number.isInteger(input.series) ||
    input.series < 1 ||
    input.series > 999 ||
    !Number.isInteger(input.firstNumber) ||
    !Number.isInteger(input.lastNumber) ||
    input.firstNumber < 1 ||
    input.lastNumber < input.firstNumber ||
    input.lastNumber > 999_999_999 ||
    typeof input.reason !== 'string' ||
    input.reason.trim().length < 15 ||
    input.reason.trim().length > 255 ||
    [...input.reason].some((char) => char.charCodeAt(0) < 32)
  )
    throw new BadRequestException({
      code: 'FISCAL_NUMBER_VOID_INVALID',
      message:
        'Confira a serie, os numeros inicial e final e o motivo (15 a 255 caracteres).',
    });
}
function message(status: FiscalNumberVoidStatus, code: string) {
  if (status === 'AUTHORIZED')
    return 'Inutilizacao autorizada pela SEFAZ. XML conferido e guardado.';
  if (status === 'REJECTED')
    return `Inutilizacao recusada (${code}). Confira com o contador antes de outra solicitacao.`;
  return 'O resultado ainda nao foi confirmado. Atualize a consulta; nao envie outra faixa para substituir esta.';
}
function view(row: FiscalNumberVoid): FiscalNumberVoidView {
  return {
    id: row.id,
    year: row.year,
    series: row.series,
    firstNumber: row.firstNumber,
    lastNumber: row.lastNumber,
    environment: asEnvironment(row.sefazEnvironment),
    status: row.status as FiscalNumberVoidStatus,
    statusCode: row.statusCode,
    statusMessage: row.statusMessage,
    protocol: row.protocol,
    xmlStored: Boolean(row.xmlStorageKey && row.xmlSha256),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
