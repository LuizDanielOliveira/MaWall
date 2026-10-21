import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { defer, lastValueFrom } from 'rxjs';
import type { PrismaService } from '../database/prisma.service';
import { TerminalOrdersGrantsController } from '../payments/terminal-orders-grants.controller';
import { TerminalOrdersGrantsService } from '../payments/terminal-orders-grants.service';
import type { AuditLogService } from './audit.service';
import { PlatformReadAuditInterceptor } from './platform-read-audit.interceptor';
import type { PlatformReadAuditService } from './platform-read-audit.service';

const SUBJECT_TENANT = 'tenant-being-read';
const BRANCH = 'branch-being-read';
const ROUTE =
  'GET /platform/tenants/:tenantId/branches/:branchId/terminal-orders-grants';

function fixture() {
  const grant = {
    id: 'grant-id',
    tenantId: SUBJECT_TENANT,
    branchId: BRANCH,
    grantedBy: 'private-issuer-id',
    revokedBy: 'private-revoker-id',
    reason: 'Private evidence explaining the operational decision',
    evidenceRef: 'Private legacy evidence text',
    grantedAt: new Date('2026-10-01T00:00:00Z'),
    expiresAt: new Date('2026-10-20T00:00:00Z'),
    revokedAt: new Date('2026-10-10T00:00:00Z'),
  };
  const prisma = {
    branch: {
      findFirst: jest.fn().mockResolvedValue({ tenantId: SUBJECT_TENANT }),
    },
    paymentProviderAccount: { findFirst: jest.fn().mockResolvedValue(null) },
    terminalOrdersGrant: { findMany: jest.fn().mockResolvedValue([grant]) },
  };
  const service = new TerminalOrdersGrantsService(
    prisma as unknown as PrismaService,
    {} as AuditLogService,
    new ConfigService({ TERMINAL_ORDERS_CERTIFICATION_STATE: 'UNVERIFIED' }),
  );
  const controller = new TerminalOrdersGrantsController(service);
  const record = jest.fn().mockResolvedValue(undefined);
  const interceptor = new PlatformReadAuditInterceptor(new Reflector(), {
    record,
  } as unknown as PlatformReadAuditService);
  const context = {
    getType: () => 'http',
    getClass: () => TerminalOrdersGrantsController,
    getHandler: () =>
      (
        TerminalOrdersGrantsController.prototype as unknown as Record<
          string,
          unknown
        >
      ).overview,
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'GET',
        authUser: { id: 'platform-reader', tenantId: 'platform-account' },
      }),
    }),
  } as unknown as ExecutionContext;
  const read = () =>
    lastValueFrom(
      interceptor.intercept(context, {
        handle: () => defer(() => controller.overview(SUBJECT_TENANT, BRANCH)),
      }),
    );
  return { prisma, record, read, grant };
}

describe('auditoria da leitura das liberacoes Smart/Pro', () => {
  it('aguarda o registro na conta lida e grava nomes de campos, nunca os valores pessoais', async () => {
    const { prisma, record, read, grant } = fixture();
    let finishAudit!: () => void;
    record.mockImplementation(
      () => new Promise<void>((resolve) => (finishAudit = resolve)),
    );
    let emitted = false;
    const response = read().then((payload) => {
      emitted = true;
      return payload;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(record).toHaveBeenCalledTimes(1);
    expect(emitted).toBe(false);
    expect(prisma.branch.findFirst).toHaveBeenCalledWith({
      where: { tenantId: SUBJECT_TENANT, id: BRANCH },
      select: { tenantId: true },
    });
    expect(record).toHaveBeenCalledWith({
      actorUserId: 'platform-reader',
      actorTenantId: 'platform-account',
      subjectTenantId: SUBJECT_TENANT,
      route: ROUTE,
      purpose: expect.any(String) as unknown,
      records: [
        'terminalOrdersGrant.grantedBy',
        'terminalOrdersGrant.revokedBy',
        'terminalOrdersGrant.reason',
        'terminalOrdersGrant.evidenceRef',
        'terminalOrdersGrant.evidence',
      ],
    });
    const auditPayload = JSON.stringify(record.mock.calls);
    for (const value of [
      grant.grantedBy,
      grant.revokedBy,
      grant.reason,
      grant.evidenceRef,
    ]) {
      expect(auditPayload).not.toContain(value);
    }
    finishAudit();
    await expect(response).resolves.toEqual({
      tenantId: SUBJECT_TENANT,
      certificationConfigured: false,
      grants: [{ ...grant, evidence: null, live: false }],
    });
  });

  it('nao entrega os dados se a persistencia da auditoria falhar', async () => {
    const { record, read } = fixture();
    record.mockRejectedValue(new Error('audit storage unavailable'));
    await expect(read()).rejects.toThrow('audit storage unavailable');
  });

  it('filial ausente ou de outra conta nao le grants nem inventa acesso pessoal', async () => {
    const { prisma, record, read } = fixture();
    prisma.branch.findFirst.mockResolvedValue(null);
    await expect(read()).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.terminalOrdersGrant.findMany).not.toHaveBeenCalled();
    expect(prisma.paymentProviderAccount.findFirst).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('historico vazio usa a filial verificada, sem depender do primeiro grant', async () => {
    const { prisma, record, read } = fixture();
    prisma.terminalOrdersGrant.findMany.mockResolvedValue([]);
    await expect(read()).resolves.toEqual({
      tenantId: SUBJECT_TENANT,
      certificationConfigured: false,
      grants: [],
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        subjectTenantId: SUBJECT_TENANT,
        route: ROUTE,
      }),
    );
  });
});
