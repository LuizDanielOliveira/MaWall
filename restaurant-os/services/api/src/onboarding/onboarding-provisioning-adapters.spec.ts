import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  EmailDeliveryStatus,
  Prisma,
  SignupAttemptStatus,
  SubscriptionStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import {
  BILLING_CHARGE_PROVIDER,
  BillingChargeProviderDisabledError,
  DisabledBillingChargeProvider,
  selectBillingChargeProvider,
} from '../commercial/billing-charge.port';
import {
  CommercialProvisioningService,
  DEFAULT_TRIAL_DAYS,
  DEFAULT_TRIAL_PLAN_CODE,
} from '../commercial/commercial-provisioning.service';
import { FakeBillingChargeProvider } from '../commercial/fake-billing-charge.provider';
import type { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { FakeMailerAdapter } from '../mail/fake.mailer';
import { MailSuppressionService } from '../mail/mail-suppression.service';
import {
  MailProviderUnavailableError,
  MailTimeoutError,
} from '../mail/mail-transport.errors';
import { MailService } from '../mail/mail.service';
import { PlatformController } from '../tenants/platform.controller';
import {
  controllerMetadata,
  handlerMetadata,
  handlerOf,
} from '../testing/controller-metadata';
import type { TenantsService } from '../tenants/tenants.service';
import { SELF_SIGNUP_ACTOR, SelfSignupService } from './self-signup.service';

/**
 * ONB-ASSISTED-001 / ONB-SELF-001 — perfil EXTERNAL_ADAPTER.
 *
 * A integracao EXTERNA do onboarding e o provisionamento: o convite de titular
 * sai por um provedor de e-mail (porta MAILER_PORT) e a conta nasce com um
 * gancho comercial (assinatura de trial) que vive ao lado da porta de cobranca
 * (BILLING_CHARGE_PROVIDER). Este arquivo prova as quatro familias do cartorio
 * contra os DOIS adapters fake que ja existem no repositorio — nenhum mock
 * ad-hoc de transporte:
 *
 *   FakeMailerAdapter          (src/mail/fake.mailer.ts)
 *   FakeBillingChargeProvider  (src/commercial/fake-billing-charge.provider.ts)
 *
 * A porta de cobranca e observada por INJECAO, nunca por um objeto orfao: o
 * provisionamento e resolvido de um grafo Nest onde BILLING_CHARGE_PROVIDER
 * esta ligado ao adapter fake, entao o contador so pode continuar em zero
 * enquanto o caminho de provisionamento realmente nao cobrar. O mesmo laco,
 * fechado em volta do provisionamento COMPLETO (TenantsService + Postgres),
 * esta em self-signup.integration.spec.ts.
 *
 * O que NAO esta aqui, de proposito: a convergencia para UM tenant sob banco
 * real e sob duas conexoes concorrentes, e o rollback FISICO da transacao —
 * ambos exigem Postgres e moram em self-signup.integration.spec.ts.
 */

// ---------------------------------------------------------------------------
// Duplos in-memory: SO persistencia. Nenhuma regra de negocio e reimplementada
// aqui — o servico sob prova continua sendo o de producao.
// ---------------------------------------------------------------------------

type SubscriptionRow = {
  id: string;
  tenantId: string;
  planVersionId: string;
  status: SubscriptionStatus;
  startsAt: Date;
  trialEndsAt: Date | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  externalProvider: string | null;
  externalReference: string | null;
  operationFingerprint: string | null;
  createdBy: string | null;
};

type TenantRow = { id: string; name: string };

type PlanVersionRow = {
  id: string;
  version: number;
  effectiveAt: Date;
  retiredAt: Date | null;
  plan: { code: string; isActive: boolean };
};

type PlanVersionWhere = {
  plan?: { code?: string; isActive?: boolean };
  effectiveAt?: { lte?: Date };
  OR?: Array<{ retiredAt?: null | { gt?: Date } }>;
};

/**
 * Catalogo de versoes de plano. Cada linha existe para DERRUBAR uma clausula
 * da consulta real de `provisionTrialWithin` se ela for removida:
 *
 *   pro-v9            (versao 9)  -> vence se o filtro por CODIGO do plano cair
 *   trial-v8-inativa  (versao 8)  -> vence se o filtro isActive cair
 *   trial-v7-futura   (versao 7)  -> vence se `effectiveAt <= now` cair
 *   trial-v10-retirada(versao 10) -> vence se o filtro de retirada cair
 *   trial-v1          (versao 1)  -> vence se o `orderBy: version desc` cair
 *                                    (e a PRIMEIRA elegivel na ordem de insercao)
 *   trial-v2          (versao 2)  -> vence se o OR aceitar so `retiredAt: null`
 *
 * Com a consulta INTEIRA de producao, a unica resposta possivel e
 * `plan-trial-v6-vigente`: trial ativo, ja vigente e com retirada no futuro.
 */
const PLAN_VERSION_CATALOG: readonly PlanVersionRow[] = [
  {
    id: 'plan-trial-v1',
    version: 1,
    effectiveAt: new Date('2020-01-01T00:00:00.000Z'),
    retiredAt: null,
    plan: { code: 'FOUNDATION_TRIAL', isActive: true },
  },
  {
    id: 'plan-trial-v2',
    version: 2,
    effectiveAt: new Date('2021-01-01T00:00:00.000Z'),
    retiredAt: null,
    plan: { code: 'FOUNDATION_TRIAL', isActive: true },
  },
  {
    id: 'plan-trial-v7-futura',
    version: 7,
    effectiveAt: new Date('2030-01-01T00:00:00.000Z'),
    retiredAt: null,
    plan: { code: 'FOUNDATION_TRIAL', isActive: true },
  },
  {
    id: 'plan-trial-v10-retirada',
    version: 10,
    effectiveAt: new Date('2021-01-01T00:00:00.000Z'),
    retiredAt: new Date('2022-01-01T00:00:00.000Z'),
    plan: { code: 'FOUNDATION_TRIAL', isActive: true },
  },
  {
    id: 'plan-trial-v8-inativa',
    version: 8,
    effectiveAt: new Date('2021-01-01T00:00:00.000Z'),
    retiredAt: null,
    plan: { code: 'FOUNDATION_TRIAL', isActive: false },
  },
  {
    id: 'plan-pro-v9',
    version: 9,
    effectiveAt: new Date('2021-01-01T00:00:00.000Z'),
    retiredAt: null,
    plan: { code: 'FOUNDATION_PRO', isActive: true },
  },
  {
    id: 'plan-trial-v6-vigente',
    version: 6,
    effectiveAt: new Date('2021-01-01T00:00:00.000Z'),
    retiredAt: new Date('2030-01-01T00:00:00.000Z'),
    plan: { code: 'FOUNDATION_TRIAL', isActive: true },
  },
];

const EXPECTED_TRIAL_PLAN_VERSION_ID = 'plan-trial-v6-vigente';

/** Avalia UMA clausula do OR de retirada como o Postgres avaliaria. */
function retirementClauseMatches(
  row: PlanVersionRow,
  clause: { retiredAt?: null | { gt?: Date } },
): boolean {
  if (clause.retiredAt === null) return row.retiredAt === null;
  const gt = clause.retiredAt?.gt;
  if (gt === undefined) return true;
  return row.retiredAt !== null && row.retiredAt.getTime() > gt.getTime();
}

/**
 * Store transacional do provisionamento. `runInTransaction` restaura o
 * snapshot quando o callback rejeita — e um rollback de BRINQUEDO, util so
 * para manter o estado limpo entre asserts. O rollback REAL de
 * `prisma.$transaction` e provado contra Postgres na spec de integracao; o que
 * este store observa de producao sao os contadores `created*`, que a
 * restauracao NAO desfaz e por isso revelam o que o servico chegou a mandar
 * criar antes de falhar.
 */
class ProvisioningStore {
  tenants: TenantRow[] = [];
  subscriptions: SubscriptionRow[] = [];
  /** Esvaziar simula o plano de trial indisponivel (gancho comercial fora). */
  planVersions: PlanVersionRow[] = [...PLAN_VERSION_CATALOG];
  /** Escritas TENTADAS. Nao voltam no rollback do duplo, de proposito. */
  createdTenants = 0;
  createdSubscriptions = 0;
  sequence = 0;

  async runInTransaction<T>(
    body: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const tenants = [...this.tenants];
    const subscriptions = [...this.subscriptions];
    try {
      return await body(this.client());
    } catch (error) {
      this.tenants = tenants;
      this.subscriptions = subscriptions;
      throw error;
    }
  }

  client(): Prisma.TransactionClient {
    return provisioningTxClient(this);
  }
}

/**
 * Cliente de transacao do store, como FUNCAO de modulo: o store entra por
 * parametro, entao nao existe `this` para apelidar dentro dos metodos do
 * duplo.
 */
function provisioningTxClient(
  store: ProvisioningStore,
): Prisma.TransactionClient {
  const tx = {
    tenant: {
      create(args: { data: { name: string } }): Promise<TenantRow> {
        store.sequence += 1;
        store.createdTenants += 1;
        const row = { id: `tenant-${store.sequence}`, name: args.data.name };
        store.tenants.push(row);
        return Promise.resolve(row);
      },
    },
    planVersion: {
      findFirst(args: {
        where?: PlanVersionWhere;
        orderBy?: { version?: 'asc' | 'desc' };
      }): Promise<{ id: string } | null> {
        const where = args.where ?? {};
        const eligible = store.planVersions.filter((row) => {
          if (
            where.plan?.code !== undefined &&
            row.plan.code !== where.plan.code
          ) {
            return false;
          }
          if (
            where.plan?.isActive !== undefined &&
            row.plan.isActive !== where.plan.isActive
          ) {
            return false;
          }
          const lte = where.effectiveAt?.lte;
          if (lte !== undefined && row.effectiveAt.getTime() > lte.getTime()) {
            return false;
          }
          if (
            where.OR !== undefined &&
            !where.OR.some((clause) => retirementClauseMatches(row, clause))
          ) {
            return false;
          }
          return true;
        });
        // Sem `orderBy` a ordem e a de insercao — igual ao banco, que sem
        // ORDER BY nao promete nada e devolve a primeira linha que achar.
        const direction = args.orderBy?.version;
        const ordered =
          direction === undefined
            ? eligible
            : [...eligible].sort((a, b) =>
                direction === 'asc'
                  ? a.version - b.version
                  : b.version - a.version,
              );
        const chosen = ordered[0];
        return Promise.resolve(chosen ? { id: chosen.id } : null);
      },
    },
    tenantSubscription: {
      findUnique(args: {
        where: {
          externalProvider_externalReference: {
            externalProvider: string;
            externalReference: string;
          };
        };
      }): Promise<SubscriptionRow | null> {
        const key = args.where.externalProvider_externalReference;
        return Promise.resolve(
          store.subscriptions.find(
            (row) =>
              row.externalProvider === key.externalProvider &&
              row.externalReference === key.externalReference,
          ) ?? null,
        );
      },
      create(args: {
        data: Omit<SubscriptionRow, 'id' | 'trialEndsAt'> & {
          trialEndsAt?: Date | null;
        };
      }): Promise<SubscriptionRow> {
        store.sequence += 1;
        store.createdSubscriptions += 1;
        const row: SubscriptionRow = {
          ...args.data,
          trialEndsAt: args.data.trialEndsAt ?? null,
          id: `subscription-${store.sequence}`,
        };
        store.subscriptions.push(row);
        return Promise.resolve(row);
      },
    },
  };
  return tx as unknown as Prisma.TransactionClient;
}

type MailRow = {
  id: string;
  tenantId: string;
  template: string;
  templateVersion: number;
  recipient: string;
  referenceId: string;
  idempotencyKey: string;
  status: EmailDeliveryStatus;
  claimEpoch: number;
  provider: string;
  providerMessageId: string | null;
  subject: string | null;
  error: string | null;
  sentAt: Date | null;
  updatedAt: Date;
};

type SignupRow = {
  id: string;
  clientRequestId: string;
  operationFingerprint: string;
  status: SignupAttemptStatus;
  email: string;
  restaurantName: string;
  ownerName: string;
  onboardingRunId: string;
  requestIpRef: string | null;
  rejectionReason: string | null;
  journal: Prisma.JsonValue;
  provisionedAt: Date | null;
};

function uniqueViolation(target: string) {
  return new Prisma.PrismaClientKnownRequestError('unique constraint', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target },
  });
}

function matches(row: Record<string, unknown>, where: Record<string, unknown>) {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

/** Journal de e-mail + journal de signup. So leitura/escrita, sem politica. */
class OnboardingStore {
  mail: MailRow[] = [];
  signups: SignupRow[] = [];
  sequence = 0;

  client(): PrismaService {
    return onboardingPrismaClient(this);
  }
}

/** Mesmo motivo do `provisioningTxClient`: store por parametro, sem alias. */
function onboardingPrismaClient(store: OnboardingStore): PrismaService {
  const prisma = {
    emailSuppression: {
      findUnique(): Promise<null> {
        return Promise.resolve(null);
      },
    },
    emailDeliveryAttempt: {
      create(args: {
        data: Omit<MailRow, 'id' | 'updatedAt'>;
      }): Promise<{ id: string }> {
        if (
          store.mail.some(
            (row) => row.idempotencyKey === args.data.idempotencyKey,
          )
        ) {
          return Promise.reject(
            uniqueViolation('EmailDeliveryAttempt_idempotencyKey_key'),
          );
        }
        store.sequence += 1;
        store.mail.push({
          providerMessageId: null,
          subject: null,
          error: null,
          sentAt: null,
          claimEpoch: 0,
          ...args.data,
          id: `mail-${store.sequence}`,
          updatedAt: new Date(),
        });
        return Promise.resolve({ id: `mail-${store.sequence}` });
      },
      findFirst(args: {
        where: Record<string, unknown>;
      }): Promise<MailRow | null> {
        return Promise.resolve(
          store.mail.find((row) => matches(row, args.where)) ?? null,
        );
      },
      updateMany(args: {
        where: Record<string, unknown>;
        data: Partial<MailRow>;
      }): Promise<{ count: number }> {
        const hits = store.mail.filter((row) => matches(row, args.where));
        for (const row of hits) {
          Object.assign(row, args.data, { updatedAt: new Date() });
        }
        return Promise.resolve({ count: hits.length });
      },
    },
    signupAttempt: {
      create(args: {
        data: Omit<SignupRow, 'id' | 'rejectionReason' | 'provisionedAt'>;
      }): Promise<SignupRow> {
        if (
          store.signups.some(
            (row) => row.clientRequestId === args.data.clientRequestId,
          )
        ) {
          return Promise.reject(
            uniqueViolation('SignupAttempt_clientRequestId_key'),
          );
        }
        store.sequence += 1;
        const row: SignupRow = {
          rejectionReason: null,
          provisionedAt: null,
          ...args.data,
          id: `signup-${store.sequence}`,
        };
        store.signups.push(row);
        return Promise.resolve({ ...row });
      },
      findUnique(args: {
        where: { clientRequestId?: string; id?: string };
      }): Promise<SignupRow | null> {
        const found = store.signups.find((row) =>
          args.where.id !== undefined
            ? row.id === args.where.id
            : row.clientRequestId === args.where.clientRequestId,
        );
        return Promise.resolve(found ? { ...found } : null);
      },
      update(args: {
        where: { id: string };
        data: Partial<SignupRow>;
      }): Promise<SignupRow> {
        const row = store.signups.find(
          (candidate) => candidate.id === args.where.id,
        );
        if (!row) return Promise.reject(new Error('signup nao encontrado'));
        Object.assign(row, args.data);
        return Promise.resolve({ ...row });
      },
    },
    branch: {
      findFirst(): Promise<{ locale: string; timezone: string }> {
        // MONEY-01: a regionalizacao do convite vem da filial criada no
        // mesmo run, nunca de um default do processo.
        return Promise.resolve({
          locale: 'pt-BR',
          timezone: 'America/Sao_Paulo',
        });
      },
    },
  };
  return prisma as unknown as PrismaService;
}

function mailConfig(enabled: boolean): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'MAIL_ENABLED') return enabled ? 'true' : 'false';
      if (key === 'MAIL_FROM_ADDRESS') return 'convite@mawall.invalid';
      if (key === 'MAIL_FROM_NAME') return 'Restaurant OS';
      return fallback;
    }),
  } as unknown as ConfigService;
}

const OWNER_EMAIL = 'dona.fundadora@mawall.invalid';
const ACTIVATION_TOKEN = 'TOKEN-DE-ATIVACAO-PLACEHOLDER';

/**
 * Duplo do provisionamento assistido: devolve o MESMO tenant para o mesmo
 * onboardingRunId (contrato real de `TenantsService.provision`) e reemite o
 * convite a cada replay, com vencimento novo — igual ao caminho de producao.
 */
function assistedProvisioningDouble() {
  const byRun = new Map<string, string>();
  let issued = 0;
  const provision = jest.fn(
    (
      input: {
        name: string;
        ownerName: string;
        ownerEmail: string;
        onboardingRunId: string;
      },
      actor: string,
    ) => {
      expect(actor).toBe(SELF_SIGNUP_ACTOR);
      const known = byRun.get(input.onboardingRunId);
      const tenantId = known ?? `tenant-${byRun.size + 1}`;
      byRun.set(input.onboardingRunId, tenantId);
      issued += 1;
      return Promise.resolve({
        id: tenantId,
        name: input.name,
        slug: 'cantina-da-prova',
        ownerEmail: input.ownerEmail,
        onboardingRunId: input.onboardingRunId,
        replayed: known !== undefined,
        activation: {
          expiresAt: new Date(Date.UTC(2026, 7, 30, 12, 0, issued)),
          actionUrl: `http://localhost:5173/conta/ativar?token=${ACTIVATION_TOKEN}`,
        },
      });
    },
  );
  return { provision, tenantIds: () => new Set(byRun.values()) };
}

function buildSignupStack(options?: { mailEnabled?: boolean }) {
  const store = new OnboardingStore();
  const prisma = store.client();
  const transport = new FakeMailerAdapter();
  const mail = new MailService(
    prisma,
    mailConfig(options?.mailEnabled ?? true),
    transport,
    new MailSuppressionService(prisma),
  );
  const assisted = assistedProvisioningDouble();
  const signup = new SelfSignupService(
    prisma,
    { provision: assisted.provision } as unknown as TenantsService,
    mail,
    new TenantContextService(),
  );
  return { store, transport, mail, signup, assisted };
}

function signupInput(clientRequestId = `key-${randomUUID()}`) {
  return {
    clientRequestId,
    restaurantName: 'Cantina da Prova',
    ownerName: 'Dona Fundadora',
    email: OWNER_EMAIL.toUpperCase(),
  };
}

/**
 * Grafo Nest MINIMO do provisionamento com a porta de cobranca ligada ao
 * adapter fake. E o que transforma "zero cobrancas" em afirmacao verificavel:
 * o provisionamento sai do container, entao qualquer dependencia de
 * BILLING_CHARGE_PROVIDER que o caminho venha a declarar resolve NESTE
 * contador — nao num objeto solto ao lado do teste.
 */
async function provisioningGraphWith(billing: FakeBillingChargeProvider) {
  const moduleRef = await Test.createTestingModule({
    providers: [
      CommercialProvisioningService,
      { provide: BILLING_CHARGE_PROVIDER, useValue: billing },
    ],
  }).compile();
  return moduleRef;
}

// ---------------------------------------------------------------------------
// CONTRACT
// ---------------------------------------------------------------------------

describe('onboarding — contrato do provisionamento e das portas externas', () => {
  it('CONTRACT: ONB-ASSISTED-001 provisionamento devolve ids, estado TRIAL e vinculo externo tipado', async () => {
    const store = new ProvisioningStore();
    const provisioning = new CommercialProvisioningService();
    const now = new Date('2026-08-23T09:00:00.000Z');

    const subscription = await store.runInTransaction((tx) =>
      provisioning.provisionTrialWithin(tx, 'tenant-abc', 'admin@mawall', now),
    );

    // Saida COM ids: assinatura, tenant e versao de plano resolvidos.
    expect(subscription.id).toBe('subscription-1');
    expect(subscription.tenantId).toBe('tenant-abc');
    // A REGRA de resolucao do plano, nao o que a fixture escreveu: entre sete
    // versoes concorrentes (outro plano, plano inativo, versao futura, versao
    // ja retirada e duas versoes menores) a consulta de producao so pode
    // escolher a trial ativa, vigente e ainda nao retirada, de maior versao.
    expect(subscription.planVersionId).toBe(EXPECTED_TRIAL_PLAN_VERSION_ID);
    // Estado: conta nova nasce em TRIAL. NUNCA num estado pago.
    expect(subscription.status).toBe(SubscriptionStatus.TRIAL);
    // Data LITERAL, nao a formula da producao reescrita: 23/08 + 30 dias.
    // Mudar DEFAULT_TRIAL_DAYS muda esta linha, que e o ponto.
    expect(subscription.trialEndsAt?.toISOString()).toBe(
      '2026-09-22T09:00:00.000Z',
    );
    expect(subscription.currentPeriodStart.toISOString()).toBe(
      now.toISOString(),
    );
    expect(subscription.currentPeriodEnd.toISOString()).toBe(
      '2026-09-22T09:00:00.000Z',
    );
    expect(DEFAULT_TRIAL_DAYS).toBe(30);
    // Vinculo externo deterministico: e ele que torna o replay decidivel.
    expect(subscription.externalProvider).toBe('tenant-provisioning');
    expect(subscription.externalReference).toBe('tenant-abc');
    expect(subscription.operationFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(subscription.createdBy).toBe('admin@mawall');
    expect(DEFAULT_TRIAL_PLAN_CODE).toBe('FOUNDATION_TRIAL');
  });

  it('CONTRACT: ONB-ASSISTED-001 gancho comercial indisponivel e erro TIPADO, sem PII do titular na mensagem', async () => {
    const store = new ProvisioningStore();
    // Nenhuma versao de plano elegivel: o catalogo comercial nao respondeu.
    store.planVersions = [];
    const provisioning = new CommercialProvisioningService();

    let caught: unknown;
    try {
      await store.runInTransaction((tx) =>
        provisioning.provisionTrialWithin(tx, 'tenant-abc', OWNER_EMAIL),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    // A classe do erro carrega a classe da falha; a mensagem nao carrega
    // e-mail, nome do titular nem qualquer identificador de pessoa.
    const response = (caught as BadRequestException).getResponse();
    expect(JSON.stringify(response)).not.toContain(OWNER_EMAIL);
    expect(store.subscriptions).toHaveLength(0);
  });

  it('CONTRACT: ONB-SELF-001 recibo publico tem shape fixo e o journal nunca carrega o link de ativacao', async () => {
    const { store, signup } = buildSignupStack();
    const input = signupInput();

    const receipt = await signup.signup(input, '203.0.113.9');

    expect(Object.keys(receipt).sort()).toEqual([
      'clientRequestId',
      'message',
      'status',
    ]);
    expect(receipt.status).toBe('RECEIVED');
    expect(receipt.clientRequestId).toBe(input.clientRequestId);
    const row = store.signups[0];
    // Entrada normalizada ANTES de persistir: a linha e canonica.
    expect(row.email).toBe(OWNER_EMAIL);
    expect(row.status).toBe(SignupAttemptStatus.PROVISIONED);
    /*
     * A LINHA GUARDA UM PSEUDONIMO, e NAO o endereco.
     *
     * Esta assercao dizia `expect(row.requestIp).toBe('203.0.113.9')` — ela
     * fixava o defeito: IP e dado pessoal (LGPD), e a coluna o guardava em
     * texto claro enquanto `PublicOrderTicket.sourceIpHash`, na mesma base, ja
     * fazia o contrario com um comentario explicando por que.
     *
     * A propriedade que importa nao e "existe um valor": e que o endereco NAO
     * ESTA EM LUGAR NENHUM da linha. O `journal` e um `Json` que fica ali para
     * sempre e carregava a mesma copia; consertar so a coluna teria a aparencia
     * exata de conserto.
     */
    expect(row.requestIpRef).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(row)).not.toContain('203.0.113.9');
    // Segredo de uso unico jamais entra em log persistido.
    expect(JSON.stringify(row.journal)).not.toContain(ACTIVATION_TOKEN);
    expect(JSON.stringify(store.mail)).not.toContain(ACTIVATION_TOKEN);
  });
});

// ---------------------------------------------------------------------------
// FAKE_ADAPTER
// ---------------------------------------------------------------------------

describe('onboarding — adapters fake das integracoes externas', () => {
  it('FAKE_ADAPTER: ONB-SELF-001 o convite sai pela PORTA de e-mail e o adapter fake registra a chamada', async () => {
    const { transport, signup, store } = buildSignupStack();

    await signup.signup(signupInput(), '203.0.113.9');

    expect(transport.provider).toBe('fake');
    expect(transport.sentMessages).toHaveLength(1);
    const message = transport.sentMessages[0];
    expect(message.to).toBe(OWNER_EMAIL);
    expect(message.from).toBe('convite@mawall.invalid');
    // O contrato da porta: chave de dedupe e sinal de cancelamento sempre vao.
    expect(message.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    // O sinal e um AbortSignal de verdade (o do deadline de MailService), e
    // chegou ao adapter ABERTO — teto de transporte ainda nao estourado. O
    // disparo do abort quando MAIL_SEND_TIMEOUT_MS vence e provado com
    // temporizador falso em mail.service.spec.ts; aqui prova-se que o convite
    // do onboarding viaja cancelavel, nao que o relogio funciona.
    expect(message.signal).toBeInstanceOf(AbortSignal);
    expect(message.signal.aborted).toBe(false);
    // Corpo leva o link; o assunto NAO leva (vaza em notificacao de celular).
    expect(message.text).toContain(ACTIVATION_TOKEN);
    expect(message.subject).not.toContain(ACTIVATION_TOKEN);
    // Journal do envio nasce SENT e guarda o id do provedor fake.
    expect(store.mail).toHaveLength(1);
    expect(store.mail[0].status).toBe(EmailDeliveryStatus.SENT);
    expect(store.mail[0].provider).toBe('fake');
    expect(store.mail[0].providerMessageId).toBe('fake-1');
  });

  it('FAKE_ADAPTER: ONB-ASSISTED-001 provisionar NAO cobra — no grafo em que a porta de cobranca E o adapter fake, o provisionamento nao a invoca', async () => {
    const billing = new FakeBillingChargeProvider();
    const moduleRef = await provisioningGraphWith(billing);
    try {
      // O laco fecha AQUI: a porta de cobranca deste grafo e o contador. Se o
      // provisionamento passar a injetar BILLING_CHARGE_PROVIDER, e este
      // objeto que ele recebe — o zero abaixo para de ser gratuito.
      expect(moduleRef.get(BILLING_CHARGE_PROVIDER)).toBe(billing);
      const provisioning = moduleRef.get(CommercialProvisioningService);
      const store = new ProvisioningStore();

      const subscription = await store.runInTransaction((tx) =>
        provisioning.provisionTrialWithin(tx, 'tenant-abc', 'admin@mawall'),
      );

      // Conta nova nasce em TRIAL e NENHUMA cobranca e disparada no ato.
      expect(subscription.status).toBe(SubscriptionStatus.TRIAL);
      expect(billing.calls).toBe(0);
      expect(billing.charges).toHaveLength(0);
      // Nem consulta, nem estorno: o provisionamento nao toca a porta.
      expect(billing.lookups).toBe(0);
      expect(billing.refundCalls).toBe(0);
    } finally {
      await moduleRef.close();
    }
  });

  it('FAKE_ADAPTER: ONB-ASSISTED-001 a porta de cobranca nasce DESABILITADA e recusa charge com erro tipado', async () => {
    // Sem escolha explicita de provider (o default de producao), quem sai da
    // selecao e o desabilitado — e ele recusa cobranca por REJEICAO tipada,
    // nunca simulando aprovacao. Este e o outro lado do invariante "conta nova
    // sem cobranca": mesmo que alguem chame a porta, nada e cobrado.
    const fake = new FakeBillingChargeProvider();
    const disabled = new DisabledBillingChargeProvider();

    const selected = selectBillingChargeProvider(undefined, fake, disabled);

    expect(selected).toBe(disabled);
    expect(selected.enabled).toBe(false);
    await expect(
      selected.charge({
        tenantId: 'tenant-abc',
        subscriptionId: 'subscription-1',
        externalInvoiceId: 'slc-1',
        amountCents: 12_900,
        currency: 'BRL',
        attempt: 1,
        idempotencyKey: 'k'.repeat(64),
      }),
    ).rejects.toBeInstanceOf(BillingChargeProviderDisabledError);
    // A recusa nao vazou para o fake: nenhuma cobranca foi executada em lugar
    // nenhum da selecao.
    expect(fake.calls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// FAULT_INJECTION
// ---------------------------------------------------------------------------

describe('onboarding — falha das integracoes externas', () => {
  it('FAULT_INJECTION: ONB-SELF-001 e-mail 5xx nao corrompe a conta e o convite continua re-enviavel', async () => {
    const { store, transport, signup, assisted } = buildSignupStack();
    transport.failNextWith(
      new MailProviderUnavailableError(
        'MAIL_PROVIDER_UNAVAILABLE',
        'provedor de e-mail indisponivel',
        503,
      ),
    );
    const input = signupInput();

    const receipt = await signup.signup(input, '203.0.113.9');

    // A conta ficou consistente: provisionada, com desfecho registrado.
    expect(receipt.status).toBe('RECEIVED');
    expect(store.signups).toHaveLength(1);
    expect(store.signups[0].status).toBe(SignupAttemptStatus.PROVISIONED);
    const mailStep = (
      store.signups[0].journal as Array<{
        step: string;
        details?: { outcome?: string };
      }>
    ).find((entry) => entry.step === 'verification_mail.recorded');
    expect(mailStep?.details?.outcome).toBe('FAILED');
    // O journal de envio carimba a CLASSE da falha e o veredito de retentativa.
    expect(store.mail).toHaveLength(1);
    expect(store.mail[0].status).toBe(EmailDeliveryStatus.FAILED);
    expect(store.mail[0].error).toContain('MAIL_PROVIDER_UNAVAILABLE');
    expect(store.mail[0].error).toContain('RETRYABLE');
    expect(store.mail[0].sentAt).toBeNull();

    // Convite RE-ENVIAVEL: o mesmo pedido repostado reemite e entrega.
    const replay = await signup.signup(input, '203.0.113.9');

    expect(replay).toEqual(receipt);
    expect(transport.sentMessages).toHaveLength(1);
    expect(
      store.mail.some((row) => row.status === EmailDeliveryStatus.SENT),
    ).toBe(true);
    // E o funil nao pediu uma conta nova: UMA linha de solicitacao e UM run
    // reaproveitado. (A convergencia de TENANT e contrato de
    // `TenantsService.provision`, modelado pelo duplo — a convergencia REAL,
    // sob Postgres, esta em self-signup.integration.spec.ts.)
    expect(assisted.tenantIds().size).toBe(1);
    expect(store.signups).toHaveLength(1);
  });

  it('FAULT_INJECTION: ONB-SELF-001 timeout do transporte vira desfecho tipado sem vazar destinatario nem segredo', async () => {
    const { store, transport, signup } = buildSignupStack();
    transport.failNextWith(
      new MailTimeoutError(
        'transporte de e-mail estourou o teto e foi abortado',
      ),
    );

    await signup.signup(signupInput(), '203.0.113.9');

    const row = store.mail[0];
    expect(row.status).toBe(EmailDeliveryStatus.FAILED);
    expect(row.error).toContain('MAIL_PROVIDER_TIMEOUT');
    expect(row.error).toContain('RETRYABLE');
    // O texto do desfecho e construido pelo adapter: nada de endereco do
    // destinatario, nada de token de convite.
    expect(row.error).not.toContain(OWNER_EMAIL);
    expect(row.error).not.toContain(ACTIVATION_TOKEN);
  });

  it('FAULT_INJECTION: ONB-ASSISTED-001 gancho comercial indisponivel aborta a transacao ANTES de escrever a assinatura', async () => {
    const billing = new FakeBillingChargeProvider();
    const moduleRef = await provisioningGraphWith(billing);
    try {
      const provisioning = moduleRef.get(CommercialProvisioningService);
      const store = new ProvisioningStore();
      store.planVersions = [];

      const attempt = store.runInTransaction(async (tx) => {
        // A ordem real: o tenant nasce PRIMEIRO e o gancho comercial vem logo
        // depois, dentro da MESMA transacao.
        await tx.tenant.create({ data: { name: 'Cantina da Prova' } });
        return provisioning.provisionTrialWithin(
          tx,
          'tenant-1',
          'admin@mawall',
        );
      });

      // O erro ESCAPA do corpo da transacao — e o que faz o Postgres desfazer
      // a escrita do tenant. O rollback fisico em si (tenant/usuario/run
      // inexistentes depois da falha) e provado contra banco real em
      // self-signup.integration.spec.ts; aqui a restauracao do store e do
      // duplo e nao valeria como prova.
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      // O que E de producao: a escrita do tenant foi TENTADA e a da assinatura
      // nunca — o servico falha antes de gravar, entao nao existe assinatura
      // orfa nem meia-assinatura para o rollback limpar. Os contadores nao
      // voltam no rollback do duplo, de proposito.
      expect(store.createdTenants).toBe(1);
      expect(store.createdSubscriptions).toBe(0);
      expect(store.subscriptions).toHaveLength(0);
      // E nenhuma cobranca foi disparada para uma conta que nao existe.
      expect(billing.calls).toBe(0);
    } finally {
      await moduleRef.close();
    }
  });
});

// ---------------------------------------------------------------------------
// REPLAY_IDEMPOTENCY
// ---------------------------------------------------------------------------

describe('onboarding — replay dos comandos de provisionamento', () => {
  it('REPLAY_IDEMPOTENCY: ONB-ASSISTED-001 o mesmo tenant provisionado N vezes tem UMA assinatura de trial', async () => {
    const store = new ProvisioningStore();
    const provisioning = new CommercialProvisioningService();

    const outcomes = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      outcomes.push(
        await store.runInTransaction((tx) =>
          provisioning.provisionTrialWithin(tx, 'tenant-abc', 'admin@mawall'),
        ),
      );
    }

    expect(store.subscriptions).toHaveLength(1);
    expect(new Set(outcomes.map((row) => row.id)).size).toBe(1);
    // Reexecutar em estado terminal e no-op: o replay le a linha existente.
    expect(outcomes[2].status).toBe(SubscriptionStatus.TRIAL);
    expect(outcomes[2].id).toBe(outcomes[0].id);
  });

  it('REPLAY_IDEMPOTENCY: ONB-ASSISTED-001 mesma referencia externa com payload divergente e conflito tipado', async () => {
    const store = new ProvisioningStore();
    const provisioning = new CommercialProvisioningService();
    await store.runInTransaction((tx) =>
      provisioning.provisionTrialWithin(tx, 'tenant-abc', 'admin@mawall'),
    );
    // Alguem gravou a MESMA referencia externa com outro payload.
    store.subscriptions[0].operationFingerprint = 'a'.repeat(64);

    let caught: unknown;
    try {
      await store.runInTransaction((tx) =>
        provisioning.provisionTrialWithin(tx, 'tenant-abc', 'admin@mawall'),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConflictException);
    expect((caught as ConflictException).getResponse()).toMatchObject({
      code: 'COMMERCIAL_IDEMPOTENCY_KEY_REUSED',
    });
    expect(store.subscriptions).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: ONB-SELF-001 o mesmo pedido de signup N vezes converge para UM tenant e UM run', async () => {
    const { store, signup, assisted } = buildSignupStack();
    const input = signupInput();

    const receipts = [
      await signup.signup(input, '203.0.113.9'),
      await signup.signup(input, '203.0.113.9'),
      await signup.signup(input, '203.0.113.9'),
    ];

    // Recibos identicos: replay e indistinguivel do primeiro aceite.
    expect(receipts[1]).toEqual(receipts[0]);
    expect(receipts[2]).toEqual(receipts[0]);
    // UMA linha de solicitacao e UM run. Esta e a parte do produto: a linha
    // unica sai do P2002 no cliente real e o run e reaproveitado do journal,
    // entao o provisionamento assistido recebe 3 vezes a MESMA chave.
    expect(store.signups).toHaveLength(1);
    expect(assisted.provision).toHaveBeenCalledTimes(3);
    const runs = new Set(
      assisted.provision.mock.calls.map(
        (call) => (call[0] as { onboardingRunId: string }).onboardingRunId,
      ),
    );
    expect(runs.size).toBe(1);
    // Que a MESMA chave devolva o MESMO tenant e contrato de
    // `TenantsService.provision` (indice unico de ProvisionAttempt), aqui
    // apenas modelado pelo duplo. A convergencia real, com duas conexoes
    // concorrentes contra Postgres, e provada em self-signup.integration.spec.ts.
    expect(assisted.tenantIds().size).toBe(1);
    expect(assisted.provision.mock.calls[1][0]).toEqual(
      assisted.provision.mock.calls[0][0],
    );
  });

  it('REPLAY_IDEMPOTENCY: ONB-SELF-001 reenviar o MESMO convite N vezes entrega UMA unica mensagem fisica', async () => {
    const { store, transport, mail } = buildSignupStack();
    const invite = {
      tenantId: 'tenant-1',
      recipient: OWNER_EMAIL,
      referenceId: 'self-signup:key-fixa:1790000000000',
      template: 'owner-invite' as const,
      data: {
        tenantName: 'Cantina da Prova',
        recipientName: 'Dona Fundadora',
        actionUrl: `http://localhost:5173/conta/ativar?token=${ACTIVATION_TOKEN}`,
        expiresAt: new Date('2026-08-30T12:00:00.000Z'),
      },
      regionalization: { locale: 'pt-BR', timeZone: 'America/Sao_Paulo' },
    };

    const first = await mail.send(invite);
    const second = await mail.send(invite);
    const third = await mail.send(invite);

    expect(first.status).toBe('SENT');
    // Replay em estado terminal (SENT) e no-op: nada sai de novo.
    expect(second.status).toBe('DEDUPLICATED');
    expect(third.status).toBe('DEDUPLICATED');
    expect(second.attemptId).toBe(first.attemptId);
    expect(second.providerMessageId).toBe(first.providerMessageId);
    expect(transport.sentMessages).toHaveLength(1);
    expect(store.mail).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// NEGATIVE_AUTH
// ---------------------------------------------------------------------------

describe('onboarding — autoridade do provisionamento assistido', () => {
  const provisionHandler = handlerOf(PlatformController.prototype, 'provision');

  function platformContext(request: Record<string, unknown>): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => request }),
      getClass: () => PlatformController,
      getHandler: () => provisionHandler,
    } as unknown as ExecutionContext;
  }

  it('NEGATIVE_AUTH: ONB-ASSISTED-001 criar conta e rota de super-admin — identidade comum e recusada SEM elevar escopo', () => {
    // A rota que provisiona contas declara as guardas de autoridade na classe
    // (autenticacao + allowlist de plataforma) e o degrau extra no metodo.
    const classGuards = (controllerMetadata(
      GUARDS_METADATA,
      PlatformController,
    ) ?? []) as unknown[];
    expect(classGuards).toContain(JwtAuthGuard);
    expect(classGuards).toContain(SuperAdminGuard);
    const handlerGuards = (handlerMetadata(
      GUARDS_METADATA,
      PlatformController.prototype,
      'provision',
    ) ?? []) as unknown[];
    expect(handlerGuards).toContain(StepUpGuard);

    const tenantContext = new TenantContextService();
    const elevate = jest.spyOn(tenantContext, 'elevateToPlatform');
    const guard = new SuperAdminGuard(
      {
        get: jest.fn(() => 'plataforma@mawall.invalid'),
      } as unknown as ConfigService,
      tenantContext,
    );

    // Autenticada, porem fora da allowlist: 403 — e a autoridade e lida da
    // identidade RECARREGADA (authUser), nunca da copia do e-mail no JWT.
    expect(() =>
      guard.canActivate(
        platformContext({
          user: { email: 'plataforma@mawall.invalid' },
          authUser: { email: OWNER_EMAIL },
        }),
      ),
    ).toThrow(ForbiddenException);
    // Sem identidade recarregada: 401, fail-closed (nao "passa por omissao").
    expect(() =>
      guard.canActivate(
        platformContext({ user: { email: 'plataforma@mawall.invalid' } }),
      ),
    ).toThrow(UnauthorizedException);
    // E, recusando, o escopo de plataforma NUNCA foi aberto: uma recusa que
    // elevasse antes de checar deixaria a porta cross-tenant escancarada.
    expect(elevate).not.toHaveBeenCalled();
  });
});
