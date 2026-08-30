import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  CashRegisterStatus,
  Prisma,
  TenantLifecycleStatus,
  UserStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { RETENTION_POLICY_VERSION } from '../data-retention/retention-policy';
import { TENANT_ANONYMIZATION_MARKER } from '../data-retention/tenant-offboarding-plan';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  tenantLifecycleConfirmation,
  TenantLifecycleService,
} from './tenant-lifecycle.service';

jest.setTimeout(120_000);

/**
 * A ESCADA DO ENCERRAMENTO CONTRA BANCO REAL.
 *
 * O spec unitario prova a DECISAO (quem recusa, em que ordem, com que
 * confirmacao). Este prova o que so o Postgres pode provar, e que um mock
 * sempre confirmaria por educacao:
 *
 *  (A) CAIXA ABERTO recusa de verdade, com uma linha OPEN de verdade.
 *  (B) A TRANCA e exata: o funcionario que o PROPRIO restaurante desativou
 *      antes nao volta na reativacao. Num mock isto e uma asserção sobre um
 *      `where`; aqui e uma linha que ou voltou ou nao voltou.
 *  (C) A ANONIMIZACAO escreve mesmo — e o `email` de CADA usuario continua
 *      unico, que e a restricao GLOBAL que derrubaria a transacao inteira se o
 *      marcador fosse repetido. Toda conta real tem mais de um usuario, entao
 *      este e o caminho normal, e nao a borda.
 *  (D) `ANONYMIZED` e terminal NO BANCO: o CHECK recusa a volta mesmo por SQL
 *      cru, que e o unico jeito de a garantia valer para quem nao passa pelo
 *      servico.
 */

const ACTOR = {
  actorEmail: 'dono@mawall.com.br',
  actorUserId: null as unknown as string,
};
const REASON = 'Encerramento contratado, solicitado pelo titular por escrito.';

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'TENANT_GUARD_MODE') return 'off';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}

describe('escada de encerramento (banco real)', () => {
  let prisma: PrismaService;
  let service: TenantLifecycleService;
  const disconnected: string[] = [];
  const created: string[] = [];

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
    prisma = new PrismaService(configService(databaseUrl));
    await prisma.onModuleInit();

    const realtime = {
      disconnectUser: (userId: string) => disconnected.push(userId),
    } as unknown as RealtimeService;

    service = new TenantLifecycleService(
      prisma,
      new AuditLogService(prisma),
      new TenantContextService(),
      realtime,
      () => new Date(),
    );
  });

  afterAll(async () => {
    for (const tenantId of created) {
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.$executeRaw`
        UPDATE "Tenant"
           SET "lifecycleStatus" = 'ACTIVE',
               "anonymizedAt" = NULL,
               "anonymizedPolicyVersion" = NULL
         WHERE "id" = ${tenantId}
      `;
      await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => null);
    }
    await prisma.onModuleDestroy();
  });

  async function seedTenant() {
    const suffix = randomUUID().slice(0, 8);
    const tenant = await prisma.tenant.create({
      data: { name: `Conta ${suffix}`, slug: `conta-${suffix}` },
    });
    created.push(tenant.id);

    const branch = await prisma.branch.create({
      data: { tenantId: tenant.id, name: 'Matriz', slug: `matriz-${suffix}` },
    });

    // Uma gerente ATIVA e um garcom que o PROPRIO restaurante ja desativou.
    const manager = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Gerente Ana',
        email: `ana-${suffix}@example.com`,
        passwordHash: 'x',
        status: UserStatus.ACTIVE,
      },
    });
    const dismissed = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Garcom Demitido',
        email: `demitido-${suffix}@example.com`,
        passwordHash: 'x',
        status: UserStatus.INACTIVE,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Joana Ribeiro',
        phone: '11988887777',
        email: 'joana@example.com',
      },
    });
    const reservation = await prisma.reservation.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Joana Ribeiro',
        phone: '11988887777',
        partySize: 4,
        startsAt: new Date(),
      },
    });

    return { tenant, branch, manager, dismissed, customer, reservation };
  }

  function command(
    tenantId: string,
    action: 'SUSPEND' | 'RESUME' | 'DEACTIVATE' | 'ANONYMIZE',
    tenant: { id: string; slug: string },
  ) {
    return {
      tenantId,
      actorEmail: ACTOR.actorEmail,
      actorUserId: ACTOR.actorUserId,
      confirmation: tenantLifecycleConfirmation(action, tenant),
      reason: REASON,
    };
  }

  it('(A) recusa suspender com CAIXA ABERTO de verdade, e aceita depois de fechado', async () => {
    const { tenant, branch } = await seedTenant();
    const register = await prisma.cashRegister.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Caixa 1',
        status: CashRegisterStatus.OPEN,
        openedAt: new Date(),
      },
    });

    await expect(
      service.suspend(command(tenant.id, 'SUSPEND', tenant)),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_LIFECYCLE_OPEN_CASH_REGISTER' },
    });

    // A recusa nao pode ter mexido no degrau.
    const intocado = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenant.id },
    });
    expect(intocado.lifecycleStatus).toBe(TenantLifecycleStatus.ACTIVE);

    await prisma.cashRegister.update({
      where: { id: register.id },
      data: { status: CashRegisterStatus.CLOSED, closedAt: new Date() },
    });

    const resultado = await service.suspend(
      command(tenant.id, 'SUSPEND', tenant),
    );
    expect(resultado.lifecycleStatus).toBe(TenantLifecycleStatus.SUSPENDED);
  });

  it('(B) a volta devolve acesso SO a quem a plataforma trancou', async () => {
    const { tenant, manager, dismissed } = await seedTenant();

    await service.suspend(command(tenant.id, 'SUSPEND', tenant));

    const trancados = await prisma.user.findMany({
      where: { tenantId: tenant.id },
      orderBy: { name: 'asc' },
    });
    expect(trancados.every((u) => u.status === UserStatus.INACTIVE)).toBe(true);
    // O demitido NAO recebe o carimbo: ele nao foi trancado aqui.
    expect(
      trancados.find((u) => u.id === dismissed.id)?.platformSuspendedAt,
    ).toBeNull();
    expect(
      trancados.find((u) => u.id === manager.id)?.platformSuspendedAt,
    ).not.toBeNull();

    await service.resume(command(tenant.id, 'RESUME', tenant));

    const gerente = await prisma.user.findUniqueOrThrow({
      where: { id: manager.id },
    });
    const demitido = await prisma.user.findUniqueOrThrow({
      where: { id: dismissed.id },
    });
    expect(gerente.status).toBe(UserStatus.ACTIVE);
    expect(gerente.platformSuspendedAt).toBeNull();
    // O DEFEITO QUE ESTE CASO IMPEDE: o demitido voltando a entrar porque
    // alguem religou o cliente.
    expect(demitido.status).toBe(UserStatus.INACTIVE);
  });

  it('(C) anonimiza de verdade — e o e-mail de cada usuario continua unico', async () => {
    const { tenant, customer, reservation, manager, dismissed } =
      await seedTenant();

    await service.suspend(command(tenant.id, 'SUSPEND', tenant));
    await service.deactivate(command(tenant.id, 'DEACTIVATE', tenant));

    const relatorio = await service.anonymize(
      command(tenant.id, 'ANONYMIZE', tenant),
    );
    expect(relatorio.policyVersion).toBe(RETENTION_POLICY_VERSION);
    expect(relatorio.affectedRows.User).toBe(2);

    const fichaCliente = await prisma.customer.findUniqueOrThrow({
      where: { id: customer.id },
    });
    expect(fichaCliente.name).toBe(TENANT_ANONYMIZATION_MARKER);
    expect(fichaCliente.phone).toBeNull();
    expect(fichaCliente.email).toBeNull();

    const reserva = await prisma.reservation.findUniqueOrThrow({
      where: { id: reservation.id },
    });
    expect(reserva.name).toBe(TENANT_ANONYMIZATION_MARKER);
    expect(reserva.phone).toBeNull();
    // A reserva SOBREVIVE redigida: quantas pessoas e que horas continuam
    // sendo historico operacional que nao identifica ninguem.
    expect(reserva.partySize).toBe(4);

    const usuarios = await prisma.user.findMany({
      where: { tenantId: tenant.id },
    });
    const emails = usuarios.map((u) => u.email);
    expect(new Set(emails).size).toBe(2);
    expect(emails).toEqual(
      expect.arrayContaining([
        `anonimizado+${manager.id}@invalido.invalid`,
        `anonimizado+${dismissed.id}@invalido.invalid`,
      ]),
    );
    expect(usuarios.every((u) => u.name === TENANT_ANONYMIZATION_MARKER)).toBe(
      true,
    );

    // A TRILHA SOBREVIVE, e nao carrega dado pessoal.
    const trilha = await prisma.auditLog.findMany({
      where: { tenantId: tenant.id, action: 'platform.tenant_anonymized' },
    });
    expect(trilha).toHaveLength(1);
    expect(JSON.stringify(trilha[0].metadata)).not.toContain('joana');
  });

  it('(D) ANONYMIZED e terminal NO BANCO — o CHECK recusa a volta ate por SQL cru', async () => {
    const { tenant } = await seedTenant();

    await service.suspend(command(tenant.id, 'SUSPEND', tenant));
    await service.deactivate(command(tenant.id, 'DEACTIVATE', tenant));
    await service.anonymize(command(tenant.id, 'ANONYMIZE', tenant));

    // Pelo servico: recusa nomeada.
    await expect(
      service.resume(command(tenant.id, 'RESUME', tenant)),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_LIFECYCLE_TERMINAL' },
    });

    /*
     * POR SQL CRU: o banco recusa igual. Esta e a unica prova que vale para
     * quem NAO passa pelo servico — um `psql` apressado numa madrugada, uma
     * migracao futura, um script de suporte. Sem o CHECK, a conta voltaria a
     * ACTIVE e o sistema apresentaria como viva uma conta cujo cadastro de
     * clientes ja nao existe.
     */
    await expect(
      prisma.$executeRaw`
        UPDATE "Tenant" SET "lifecycleStatus" = 'ACTIVE' WHERE "id" = ${tenant.id}
      `,
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);

    const ainda = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenant.id },
    });
    expect(ainda.lifecycleStatus).toBe(TenantLifecycleStatus.ANONYMIZED);
    expect(ainda.anonymizedPolicyVersion).toBe(RETENTION_POLICY_VERSION);
  });
});
