import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import {
  AccountActionTokenType,
  OnboardingRunStatus,
  Prisma,
  ProvisionAttemptStatus,
  SubscriptionStatus,
} from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import { IdentityActionService } from '../auth/identity-action.service';
import { privilegedPasswordVerdict } from '../auth/password-policy';
import { commercialOperationFingerprint } from '../commercial/commercial-idempotency';
import { CommercialProvisioningService } from '../commercial/commercial-provisioning.service';
import { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { subscriptionAccess } from '../commercial/subscription-access';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { lockTenantAuthorityWithin } from '../database/tenant-authority-lock';
import { seedDefaultFloorMap } from '../floor-maps/default-floor-map';
import { MailService } from '../mail/mail.service';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import { ensureBranchSettingsWithin } from '../settings/ensure-branch-settings';
import {
  cloneTemplateRoles,
  type TemplateRoleToClone,
} from './clone-template-roles';
import { resolveFactoryRoles } from './factory-roles';
import { tenantAccountState } from './tenant-account-state';

type ProvisionTenantInput = {
  name: string;
  ownerName: string;
  ownerEmail: string;
  branchName?: string;
  /**
   * Chave de operacao do run de onboarding. Replay com a mesma chave devolve o
   * tenant original em vez de provisionar de novo. Quando ausente, uma chave e
   * gerada e devolvida na resposta (rollback e journal continuam possiveis).
   */
  onboardingRunId?: string;
  /** Senha inicial do dono. Ausente = convite de uso unico, como sempre. */
  ownerPassword?: string;
  /** "Exigir troca no primeiro acesso". Ausente = LIGADO. */
  ownerPasswordRequireChange?: boolean;
};

/** Entrada do journal do run: cada etapa carrega timestamp e ator. */
type ProvisionJournalEntry = {
  step: string;
  at: string;
  actor: string;
  details?: Prisma.InputJsonObject;
};

const PROVISION_ATTEMPT_SELECT = {
  id: true,
  onboardingRunId: true,
  tenantId: true,
  operationFingerprint: true,
  status: true,
  requestedBy: true,
  ownerEmail: true,
  tenantName: true,
  tenantSlug: true,
  journal: true,
  completedAt: true,
  rolledBackAt: true,
  rolledBackBy: true,
  rollbackReason: true,
  createdAt: true,
} satisfies Prisma.ProvisionAttemptSelect;

type ProvisionAttemptRecord = Prisma.ProvisionAttemptGetPayload<{
  select: typeof PROVISION_ATTEMPT_SELECT;
}>;

function journalEntry(
  actor: string,
  step: string,
  details?: Prisma.InputJsonObject,
): ProvisionJournalEntry {
  return {
    step,
    at: new Date().toISOString(),
    actor,
    ...(details ? { details } : {}),
  };
}

function journalJson(entries: ProvisionJournalEntry[]): Prisma.InputJsonValue {
  return entries;
}

function appendJournal(
  existing: Prisma.JsonValue,
  entries: ProvisionJournalEntry[],
): Prisma.InputJsonValue {
  const base = Array.isArray(existing) ? existing : [];
  return [...base, ...entries];
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/**
 * Conflito TRANSITORIO de provisionamento: duas conexoes colidiram num indice
 * unico (slug ou e-mail) sem que o run desta chamada tenha materializado nada.
 * O unico 409 de `provision` que uma nova tentativa resolve — e por isso ele
 * precisa de codigo proprio, para que quem classifica nao dependa da ausencia
 * de codigo (fail-open) nem da mensagem.
 */
export const PROVISION_CONCURRENT_RETRY = 'PROVISION_CONCURRENT_RETRY';

function provisionRunRolledBack() {
  return new ConflictException({
    code: 'PROVISION_RUN_ROLLED_BACK',
    message:
      'Este run de onboarding foi revertido; use uma chave nova para provisionar de novo.',
  });
}

/**
 * Sentinela interna da reemissao de convite: aborta a transacao (revertendo o
 * token recem-criado) sem virar erro HTTP — o replay devolve o tenant sem
 * activation, como no caminho ja-ativado.
 */
class ReissueAbortedError extends Error {
  constructor() {
    super('Reemissao abortada: o titular ja ativou a conta.');
  }
}

function slugify(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'conta'
  );
}

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly commercialProvisioning: CommercialProvisioningService,
    private readonly capacity: ResourceCapacityService,
    private readonly identityActions: IdentityActionService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    /*
     * `@Optional()` para que os harnesses e specs de integracao continuem
     * construindo com seis argumentos. A costura real e cobrada em
     * `auth/credential-mail-wiring.spec.ts`.
     */
    @Optional() private readonly mail: MailService | null = null,
    /*
     * Entra so para a chave do pseudonimo da trilha (`identityRef`, no fim
     * desta classe). Com valor padrao pelo mesmo motivo de `tenantContext`
     * acima: o Nest resolve `ConfigService` (o ConfigModule e global) e os
     * specs que constroem este servico a mao continuam valendo sem argumento
     * novo. A mesma costura ja esta em `SelfSignupService`.
     */
    private readonly config: ConfigService = new ConfigService(),
  ) {}

  private readonly logger = new Logger(TenantsService.name);

  /**
   * O CONVITE SAI PELO CORREIO, e nao mais na mao do operador.
   *
   * Ate 29/08/2026 o provisionamento assistido devolvia o `actionUrl` na
   * resposta HTTP e ali a automacao acabava: o dono da plataforma copiava o
   * link e o repassava por fora. O funil PUBLICO de signup ja fazia o certo
   * desde MAIL-001 — mesmo template, mesmo journal — e esta desligado, entao o
   * unico caminho em uso era justamente o manual.
   *
   * Best-effort de proposito: a conta ja existe e o link ja esta na resposta.
   * Falha de correio nao pode desfazer um provisionamento — ela vira desfecho
   * na resposta, e o operador repassa o link como fazia antes.
   */
  private async deliverOwnerInvite(input: {
    tenantId: string;
    tenantName: string;
    branch: { locale: string; timezone: string };
    recipient: string;
    recipientName: string;
    actionUrl: string;
    expiresAt: Date;
  }): Promise<{ status: string; recipient: string }> {
    if (!this.mail?.isEnabled()) {
      return { status: 'SKIPPED_DISABLED', recipient: input.recipient };
    }
    try {
      const outcome = await this.tenantContext.runWithTenant(
        input.tenantId,
        () =>
          this.mail!.send({
            tenantId: input.tenantId,
            recipient: input.recipient,
            // O vencimento entra na chave: cada REEMISSAO de convite gera um
            // envio novo, enquanto o retry do mesmo convite continua
            // deduplicado pelo journal de e-mail.
            referenceId: `assisted-provision:${input.tenantId}:${input.expiresAt.getTime()}`,
            template: 'owner-invite',
            data: {
              tenantName: input.tenantName,
              recipientName: input.recipientName,
              actionUrl: input.actionUrl,
              expiresAt: input.expiresAt,
            },
            regionalization: {
              locale: input.branch.locale,
              timeZone: input.branch.timezone,
            },
          }),
      );
      return { status: outcome.status, recipient: input.recipient };
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'tenant.owner_invite_mail_failed',
          tenantId: input.tenantId,
          error: error instanceof Error ? error.message : 'unknown',
        }),
      );
      return { status: 'FAILED', recipient: input.recipient };
    }
  }

  async findCurrent(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        updatedAt: true,
        branches: {
          select: {
            id: true,
            name: true,
            slug: true,
            timezone: true,
            currency: true,
          },
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    if (!tenant) {
      throw new NotFoundException('Empresa não encontrada');
    }

    return tenant;
  }

  /**
   * Lista todas as contas (somente super-admin da plataforma).
   *
   * INCLUSIVA POR PADRAO e com o estado do portao EXPLICITO. Nenhuma conta e
   * filtrada por status de assinatura: suspensa, vencida e cancelada aparecem
   * como qualquer outra, carregando `subscription.state` e se a reativacao
   * conserta a assinatura atual (`repairable`) ou exige plano novo. Sumir do
   * painel e perder o caminho de volta — e a regra do dono e que o portao
   * fecha e reabre, nunca apaga a conta.
   */
  async listAll() {
    const tenants = await this.prisma.tenant.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        lifecycleStatus: true,
        lifecycleChangedAt: true,
        anonymizedAt: true,
        _count: { select: { users: true, branches: true } },
      },
    });
    if (tenants.length === 0) return [];
    const states = await this.subscriptionStates(
      tenants.map((tenant) => tenant.id),
    );
    return tenants.map((tenant) => {
      const subscription = states.get(tenant.id) ?? null;
      return {
        ...tenant,
        subscription,
        account: tenantAccountState({
          lifecycleStatus: tenant.lifecycleStatus,
          subscription,
        }),
      };
    });
  }

  /**
   * Estado comercial por conta em UMA consulta (nunca N+1). A assinatura
   * escolhida e a mesma que o painel administra: a corrente mais recente e,
   * quando so restam canceladas, a ultima cancelada.
   */
  private async subscriptionStates(tenantIds: string[]) {
    const rows = await this.prisma.tenantSubscription.findMany({
      where: { tenantId: { in: tenantIds } },
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        tenantId: true,
        status: true,
        startsAt: true,
        trialEndsAt: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
        graceEndsAt: true,
        planVersion: { select: { plan: { select: { code: true } } } },
      },
    });
    const now = new Date();
    const byTenant = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const chosen = byTenant.get(row.tenantId);
      // CANCELLED so vence se nao houver nenhuma corrente; entre iguais, a
      // mais recente (a lista ja chega ordenada por createdAt desc).
      if (!chosen) {
        byTenant.set(row.tenantId, row);
        continue;
      }
      /*
       * O DESEMPATE SO SABE QUE `CANCELLED` PERDE — e isso basta por causa de
       * uma garantia que mora no BANCO, nao aqui: o indice unico parcial
       * `TenantSubscription_one_current_per_tenant_key` admite no maximo UMA
       * linha viva por conta. Havendo duas, a escolha passaria a depender do
       * `orderBy createdAt desc` da consulta, que nao e regra nenhuma.
       *
       * Ao acrescentar os degraus `LIMITED` e `SUSPENSION_SCHEDULED` em
       * 25/08/2026, o predicado daquele indice foi alargado junto — se nao
       * fosse, os dois estados novos ficariam de fora da unicidade e este
       * desempate viraria ordenacao em silencio.
       */
      if (
        chosen.status === SubscriptionStatus.CANCELLED &&
        row.status !== SubscriptionStatus.CANCELLED
      ) {
        byTenant.set(row.tenantId, row);
      }
    }
    return new Map(
      [...byTenant.entries()].map(([tenantId, row]) => [
        tenantId,
        {
          id: row.id,
          status: row.status,
          planCode: row.planVersion.plan.code,
          periodStart: row.currentPeriodStart,
          periodEnd: row.currentPeriodEnd,
          trialEndsAt: row.trialEndsAt,
          graceEndsAt: row.graceEndsAt,
          ...subscriptionAccess(row, now),
        },
      ]),
    );
  }

  /** Relatório geral: contagens agregadas de toda a plataforma. */
  async platformOverview() {
    const [tenants, users, branches, openSessions, openRegisters] =
      await Promise.all([
        this.prisma.tenant.count(),
        this.prisma.user.count(),
        this.prisma.branch.count(),
        this.prisma.tableSession.count({ where: { status: 'OPEN' } }),
        this.prisma.cashRegister.count({ where: { status: 'OPEN' } }),
      ]);

    return { tenants, users, branches, openSessions, openRegisters };
  }

  /** Drill-down de um cliente: dados, usuários (com cargos), filiais e stats. */
  async tenantDetail(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        branches: { select: { id: true, name: true } },
        users: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
            createdAt: true,
            roles: { select: { role: { select: { name: true } } } },
          },
        },
      },
    });

    if (!tenant) throw new NotFoundException('Cliente não encontrado.');

    const [openSessions, openRegisters] = await Promise.all([
      this.prisma.tableSession.count({
        where: { tenantId: id, status: 'OPEN' },
      }),
      this.prisma.cashRegister.count({
        where: { tenantId: id, status: 'OPEN' },
      }),
    ]);

    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      createdAt: tenant.createdAt,
      branches: tenant.branches,
      users: tenant.users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        status: u.status,
        createdAt: u.createdAt,
        roles: u.roles.map((r) => r.role.name),
      })),
      stats: {
        users: tenant.users.length,
        branches: tenant.branches.length,
        openSessions,
        openRegisters,
      },
    };
  }

  /** Super-admin redefine a senha de QUALQUER usuário (cross-tenant). Auditado. */
  platformResetPasswordLink(actorEmail: string, userId: string) {
    return this.identityActions.issuePlatformResetLink(actorEmail, userId);
  }

  /**
   * Super-admin DEFINE a senha de qualquer usuário, na hora. Ver
   * `IdentityActionService.setPlatformPassword` para as quatro amarras que
   * separam isto de um sequestro de conta.
   */
  platformSetPassword(
    actorEmail: string,
    userId: string,
    input: { password: string; reason: string; confirmation: string },
  ) {
    return this.identityActions.setPlatformPassword(actorEmail, userId, input);
  }

  /** Super-admin troca o e-mail (login) de qualquer usuário. Auditado. */
  async platformUpdateEmail(actorEmail: string, userId: string, email: string) {
    const normalized = (email ?? '').trim().toLowerCase();
    if (!/.+@.+\..+/.test(normalized)) {
      throw new BadRequestException('E-mail inválido.');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, branchId: true, email: true },
    });
    if (!user) throw new NotFoundException('Usuário não encontrado.');

    const clash = await this.prisma.user.findFirst({
      where: { email: normalized, id: { not: userId } },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException('Já existe um usuário com este e-mail.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.user.update({
        where: { id: userId },
        data: { email: normalized, authVersion: { increment: 1 } },
      });
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.accountActionToken.updateMany({
        where: { userId, consumedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return result;
    });

    await this.auditLogService
      .create({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId,
        action: 'platform.user_email_changed',
        entity: 'User',
        entityId: userId,
        /*
         * OS TRES SAO PSEUDONIMO, INCLUSIVE O `to` — e este foi o unico ponto
         * em que valeu a pena parar para decidir.
         *
         * O argumento a favor do valor legivel e serio: o registro DE QUE o
         * e-mail de login mudou e, aqui, a prova do que mudou. Ele nao se
         * sustenta. A trilha continua respondendo as duas perguntas que
         * justificam ela existir: "por onde este login passou" (o `toEmailRef`
         * de hoje e o `fromEmailRef` da proxima troca — o pseudonimo e
         * deterministico, entao a corrente encadeia sozinha) e "foi este
         * endereco?" (quem tem `LOG_PSEUDONYM_KEY` recalcula e compara). O que
         * se perde e apenas LER o endereco sem ter a pergunta.
         *
         * E o que se perderia do outro lado e definitivo: `AuditLog` e
         * ARCHIVE_ONLY por 1.825 dias e `purge()` recusa a classe inteira. O
         * e-mail cru gravado aqui sobreviveria por cinco anos ao titular que
         * pedisse eliminacao amanha — e sobreviveria, em particular, a
         * anonimizacao da propria conta, que existe para apaga-lo.
         *
         * O DOMINIO ficou de fora de proposito: `to` mudar de um dominio
         * corporativo para um provedor gratuito e sinal util de sequestro de
         * conta, mas guardar dominio e uma decisao de politica nova, e nao a
         * correcao de um vazamento. Esta escrita no relatorio como proposta.
         */
        metadata: {
          actorEmailRef: this.identityRef(actorEmail),
          fromEmailRef: this.identityRef(user.email),
          toEmailRef: this.identityRef(normalized),
        },
      })
      .catch(() => undefined);

    return { id: updated.id, email: updated.email };
  }

  /**
   * Cria uma conta nova (tenant) completa: clona os cargos+permissões da
   * conta-modelo, cria a filial e o usuário dono. Tudo numa transação.
   *
   * Idempotente por `onboardingRunId`: o indice unico de `ProvisionAttempt` e
   * quem decide a corrida no banco — duas conexoes com a mesma chave convergem
   * para UM tenant (a perdedora reverte a transacao inteira, sem orfaos, e o
   * replay devolve o tenant original). Cada etapa fica registrada no journal
   * do run com timestamp e ator.
   */
  async provision(input: ProvisionTenantInput, actorEmail: string) {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'tenant-provisioning',
        owner: 'TenantsService.provision',
        reason: 'Provisionar atomicamente um novo tenant e sua identidade dona',
      },
      () => this.provisionWithinSystemScope(input, actorEmail),
    );
  }

  private async provisionWithinSystemScope(
    input: ProvisionTenantInput,
    actorEmail: string,
  ) {
    const email = input.ownerEmail.trim().toLowerCase();
    const name = input.name.trim();
    if (name.length < 2) {
      throw new BadRequestException('Nome da conta muito curto.');
    }

    /*
     * A POLITICA DE SENHA VEM ANTES DE QUALQUER TRABALHO.
     *
     * Ela fica aqui, e nao junto do hash la embaixo, por duas razoes: recusar
     * cedo evita resolver cargos de fabrica e disputar slug para um pedido que
     * ja esta morto; e, mais importante, a mensagem que o operador recebe passa
     * a ser sobre a SENHA, e nao sobre o que quer que tenha falhado primeiro no
     * caminho.
     *
     * O dono de restaurante e conta PRIVILEGIADA: a senha entregue por terceiro
     * nao pode passar por uma regra mais frouxa do que a que o convite ja cobra
     * do proprio titular (`identity-action.complete`). Mesma funcao, mesma
     * mensagem, mesma lista de requisitos.
     */
    const initialPassword = input.ownerPassword?.trim();
    if (initialPassword) {
      const verdict = privilegedPasswordVerdict(initialPassword, [
        email,
        input.ownerName,
        name,
      ]);
      if (verdict) {
        throw new BadRequestException({
          statusCode: 400,
          code: verdict.code,
          message: verdict.message,
          requirements: verdict.requirements,
        });
      }
    }

    const branchName = (input.branchName ?? 'Matriz').trim() || 'Matriz';
    const onboardingRunId = input.onboardingRunId?.trim() || randomUUID();
    const fingerprint = commercialOperationFingerprint({
      operation: 'tenant-provision',
      name,
      ownerName: input.ownerName.trim(),
      ownerEmail: email,
      branchName,
    });

    const priorAttempt = await this.findAttempt(onboardingRunId);
    if (priorAttempt) {
      return this.replayProvision(priorAttempt, fingerprint, actorEmail);
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, tenantId: true },
    });
    if (existingUser) {
      // Codigo estavel de proposito: o funil publico de signup (ONB-SELF-001)
      // precisa distinguir "e-mail ja em uso" (desfecho terminal, REJECTED no
      // journal) de conflito transitorio de corrida — sem casar mensagem.
      throw await this.ownerEmailTakenConflict(existingUser.tenantId);
    }

    // Fábrica de cargos: `SEED_ROLES` versionado, NUNCA o tenant mais antigo
    // que por acaso tenha cargos. Ver `factory-roles.ts` para o defeito que
    // essa consulta escondia (conta de cliente real virando molde da
    // plataforma inteira).
    const template = await resolveFactoryRoles(this.prisma);
    const ownerRoleTemplate = template.ownerRoleTemplate;

    let slug = slugify(name);
    if (await this.prisma.tenant.findUnique({ where: { slug } })) {
      slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
    }

    /*
     * DUAS FORMAS DE NASCER, e a segunda entrou por decisao do dono em
     * 29/08/2026.
     *
     * SEM `ownerPassword` (o caminho de sempre): a senha e uma SENTINELA
     * aleatoria e desconhecida por todos. `passwordConfiguredAt` nulo e
     * `provisionalPasswordAt` nulo mantem a porta fechada, e o titular define a
     * propria credencial ao consumir o convite de uso unico — que agora tambem
     * sai por e-mail.
     *
     * COM `ownerPassword`: o operador entrega a credencial de viva-voz na mesma
     * conversa em que abriu a conta. A senha ainda precisa passar pela politica
     * de conta privilegiada (o dono E privilegiado), e por padrao ela nasce
     * PROVISORIA — `provisionalPasswordAt` preenchida, com prazo. O convite
     * continua sendo emitido: sao caminhos que coexistem, nao substitutos.
     *
     * A politica de senha ja foi cobrada no topo desta funcao.
     */
    const requireChange = input.ownerPasswordRequireChange !== false;
    const passwordHash = await argon2.hash(
      initialPassword || randomBytes(48).toString('hex'),
    );
    const now = new Date();
    const credentialTimestamps = initialPassword
      ? {
          passwordConfiguredAt: requireChange ? null : now,
          provisionalPasswordAt: requireChange ? now : null,
        }
      : { passwordConfiguredAt: null, provisionalPasswordAt: null };

    const journal: ProvisionJournalEntry[] = [
      journalEntry(actorEmail, 'run.accepted', {
        onboardingRunId,
        ownerEmail: email,
      }),
    ];

    try {
      const result = await this.prisma.$transaction(
        async (tx) =>
          this.provisionWithin(tx, {
            name,
            slug,
            branchName,
            email,
            ownerName: input.ownerName,
            passwordHash,
            credentialTimestamps,
            template,
            ownerRoleTemplate,
            actorEmail,
            onboardingRunId,
            fingerprint,
            journal,
          }),
        { maxWait: 10_000, timeout: 20_000 },
      );
      const actionUrl = this.identityActions.actionUrl(
        result.invite,
        AccountActionTokenType.OWNER_INVITE,
      );
      const notice = await this.deliverOwnerInvite({
        tenantId: result.tenant.id,
        tenantName: result.tenant.name,
        branch: result.branch,
        recipient: email,
        recipientName: result.owner.name,
        actionUrl,
        expiresAt: result.invite.expiresAt,
      });
      return {
        id: result.tenant.id,
        name: result.tenant.name,
        slug: result.tenant.slug,
        ownerEmail: email,
        // O id do dono passa a viajar na resposta para que a tela possa
        // encadear "criar conta" e "definir senha" sem um segundo GET. Sem
        // ele, o unico jeito de descobrir o usuario recem-criado era reabrir o
        // detalhe do tenant e procurar pelo e-mail.
        ownerUserId: result.owner.id,
        onboardingRunId,
        replayed: false as const,
        activation: {
          expiresAt: result.invite.expiresAt,
          actionUrl,
          notice,
        },
      };
    } catch (error) {
      // Corrida entre conexoes: a perdedora colide em um indice unico (chave
      // do run, e-mail do dono ou slug). Se o vencedor gravou o MESMO run,
      // devolve o tenant original; caso contrario e conflito genuino.
      if (isUniqueViolation(error)) {
        const attempt = await this.findAttempt(onboardingRunId);
        if (attempt) {
          return this.replayProvision(attempt, fingerprint, actorEmail);
        }
        // Codigo explicito: o funil publico classificava conflito por AUSENCIA
        // de code, entao QUALQUER 409 novo em `provision` caia, por padrao, no
        // ramo "transitorio, responde sucesso" e a solicitacao ficava presa em
        // RECEIVED para sempre. Com o code, o default do funil vira fail-closed.
        throw new ConflictException({
          code: PROVISION_CONCURRENT_RETRY,
          message: 'Provisionamento concorrente detectado; tente novamente.',
        });
      }
      throw error;
    }
  }

  private async provisionWithin(
    tx: Prisma.TransactionClient,
    input: {
      name: string;
      slug: string;
      branchName: string;
      email: string;
      ownerName: string;
      passwordHash: string;
      /**
       * O par que decide o estado da credencial recem-nascida. Ver o bloco
       * "DUAS FORMAS DE NASCER" em `provisionWithinSystemScope`.
       */
      credentialTimestamps: {
        passwordConfiguredAt: Date | null;
        provisionalPasswordAt: Date | null;
      };
      template: { roles: readonly TemplateRoleToClone[] };
      ownerRoleTemplate: { id: string };
      actorEmail: string;
      onboardingRunId: string;
      fingerprint: string;
      journal: ProvisionJournalEntry[];
    },
  ) {
    const { actorEmail, email } = input;
    const record = (step: string, details?: Prisma.InputJsonObject) =>
      input.journal.push(journalEntry(actorEmail, step, details));
    const tenant = await tx.tenant.create({
      data: { name: input.name, slug: input.slug },
    });
    record('tenant.created', { tenantId: tenant.id, slug: tenant.slug });

    const subscription = await this.commercialProvisioning.provisionTrialWithin(
      tx,
      tenant.id,
      actorEmail,
    );
    record('trial.provisioned', {
      subscriptionId: subscription.id,
      trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
    });

    await this.capacity.assertBranchCreationAllowedWithin(tx, tenant.id);

    const branch = await tx.branch.create({
      data: {
        tenantId: tenant.id,
        name: input.branchName,
        slug: slugify(input.branchName),
      },
    });
    record('branch.created', { branchId: branch.id, name: branch.name });

    // A linha operacional da filial nasce COM a conta, na mesma transacao e com
    // a mesma receita de `ensureBranchSettings`. Antes disso ela so aparecia
    // quando alguem abria uma tela que a criava sob demanda, e ate la os
    // verificadores de onboarding (`branch_operations`, `payments_setup`)
    // cobravam um pre-requisito que o provisionamento nunca tinha criado.
    const branchSettings = await ensureBranchSettingsWithin(tx, {
      tenantId: tenant.id,
      branchId: branch.id,
    });
    record('branch_settings.created', {
      branchSettingsId: branchSettings.id,
      timezone: branchSettings.timezone,
      currency: branchSettings.currency,
      locale: branchSettings.locale,
    });

    // Conta nova já nasce operacional: estações + mapa do salão padrão.
    await seedDefaultFloorMap(tx, tenant.id, branch.id);
    record('floor_map.seeded', { branchId: branch.id });

    // Materializa cada cargo de FÁBRICA (`SEED_ROLES`, resolvido em
    // `factory-roles.ts`) + suas permissões para o novo tenant, retendo as
    // chaves cuja postura de fábrica é "não" (segregação de função no caixa).
    // Ver `clone-template-roles.ts`.
    const { ownerRoleId, withheld } = await cloneTemplateRoles(tx, {
      tenantId: tenant.id,
      roles: input.template.roles,
      ownerRoleTemplateId: input.ownerRoleTemplate.id,
    });
    record('roles.cloned', {
      count: input.template.roles.length,
      ownerRoleId: ownerRoleId || null,
      // Fica no journal do run: quem auditar a conta amanhã lê que a chave não
      // "sumiu", foi retida por decisão de produto — e qual.
      withheld,
    });

    await this.capacity.assertUserActivationAllowedWithin(tx, tenant.id);
    const owner = await tx.user.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: input.ownerName.trim() || input.name,
        email,
        passwordHash: input.passwordHash,
        ...input.credentialTimestamps,
        status: 'ACTIVE',
      },
    });
    record('owner.created', {
      userId: owner.id,
      email,
      // Fica no journal do run: quem auditar a conta amanha le se ela nasceu
      // esperando o convite ou ja com credencial entregue pelo operador — e se
      // essa credencial era provisoria.
      credentialDelivery: input.credentialTimestamps.provisionalPasswordAt
        ? 'PLATFORM_PROVISIONAL'
        : input.credentialTimestamps.passwordConfiguredAt
          ? 'PLATFORM_PERMANENT'
          : 'INVITE_ONLY',
    });
    // Fail-closed: `if (ownerRoleId)` deixava nascer conta com dono SEM cargo,
    // em silencio — a conta abria e nenhum botao respondia. A transacao inteira
    // reverte em vez de entregar uma conta mutilada.
    if (!ownerRoleId) {
      throw new BadRequestException(
        'O cargo de dono nao foi criado para esta conta; provisionamento abortado.',
      );
    }
    await tx.userRole.create({
      data: {
        tenantId: tenant.id,
        userId: owner.id,
        roleId: ownerRoleId,
      },
    });
    record('owner_role.assigned', { roleId: ownerRoleId });

    const invite = await this.identityActions.issueWithin(tx, {
      userId: owner.id,
      type: AccountActionTokenType.OWNER_INVITE,
      createdBy: actorEmail,
    });
    record('invite.issued', { expiresAt: invite.expiresAt.toISOString() });

    // Provisionamento e auditoria formam uma unica unidade: se o registro
    // obrigatorio falhar, a conta e o convite tambem sao revertidos.
    await this.auditLogService.createWithin(tx, {
      tenantId: tenant.id,
      branchId: branch.id,
      userId: owner.id,
      action: 'platform.tenant_provisioned',
      entity: 'Tenant',
      entityId: tenant.id,
      metadata: {
        name: tenant.name,
        ownerEmail: email,
        actorEmailRef: this.identityRef(actorEmail),
        onboardingRunId: input.onboardingRunId,
        inviteExpiresAt: invite.expiresAt.toISOString(),
      },
    });
    record('run.completed', { tenantId: tenant.id });

    // A escrita que decide a corrida: o indice unico de onboardingRunId so
    // deixa UMA transacao materializar este run.
    await tx.provisionAttempt.create({
      data: {
        onboardingRunId: input.onboardingRunId,
        tenantId: tenant.id,
        operationFingerprint: input.fingerprint,
        status: ProvisionAttemptStatus.COMPLETED,
        requestedBy: actorEmail,
        ownerEmail: email,
        tenantName: tenant.name,
        tenantSlug: tenant.slug,
        journal: journalJson(input.journal),
        completedAt: new Date(),
      },
    });

    return { tenant, branch, owner, invite };
  }

  /**
   * 409 de e-mail ja em uso — carregando o run que criou aquela conta.
   *
   * O caso real: o POST anterior estourou o tempo do CLIENTE e commitou no
   * SERVIDOR. O operador repete o formulario e, ate esta onda, recebia so "ja
   * existe um usuario com esse e-mail" — nada ligava esse e-mail a uma conta
   * que ele acredita nao existir, e a chave do run tinha ido embora junto com a
   * resposta descartada. Devolver a chave transforma a repeticao em caminho de
   * recuperacao: o mesmo POST com `onboardingRunId` faz o replay (tenant
   * original + convite novo, sem duplicar nada) e
   * `POST /platform/provision-runs/:id/rollback` desfaz.
   *
   * Sem oraculo de enumeracao: a rota e de super-admin com step-up, e o funil
   * publico de signup converte este erro no recibo generico antes de responder.
   */
  private async ownerEmailTakenConflict(tenantId: string) {
    const attempt = await this.prisma.provisionAttempt.findUnique({
      where: { tenantId },
      select: {
        onboardingRunId: true,
        status: true,
        tenantName: true,
        createdAt: true,
      },
    });
    if (!attempt) {
      return new ConflictException({
        code: 'PROVISION_OWNER_EMAIL_TAKEN',
        message: 'Já existe um usuário com esse e-mail.',
      });
    }
    return new ConflictException({
      code: 'PROVISION_OWNER_EMAIL_TAKEN',
      message: `Já existe um usuário com esse e-mail: a conta "${attempt.tenantName}" foi criada pelo run de onboarding ${attempt.onboardingRunId}. Reenvie com esse onboardingRunId para retomar o run, ou faça o rollback dele.`,
      onboardingRunId: attempt.onboardingRunId,
      tenantId,
      tenantName: attempt.tenantName,
      runStatus: attempt.status,
      provisionedAt: attempt.createdAt.toISOString(),
    });
  }

  /** Journal do run de onboarding: etapas com timestamp e ator. */
  async provisionRun(onboardingRunId: string) {
    const attempt = await this.findAttempt(onboardingRunId);
    if (!attempt) {
      throw new NotFoundException('Run de provisionamento nao encontrado.');
    }
    return attempt;
  }

  /**
   * Replay: a mesma chave devolve o tenant original, sem duplicar nada.
   *
   * Se o dono ainda nao ativou a conta, o convite e reemitido (revogando o
   * anterior): o caso tipico de replay e o super-admin que perdeu a resposta
   * original e precisa do link de ativacao. As leituras daqui sao apenas
   * fast-path SEM lock: a decisao final de reemitir acontece dentro da
   * transacao de `reissueInvite`, com o estado revalidado sob o advisory lock.
   */
  private async replayProvision(
    attempt: ProvisionAttemptRecord,
    fingerprint: string,
    actorEmail: string,
  ) {
    if (attempt.operationFingerprint !== fingerprint) {
      throw new ConflictException({
        code: 'PROVISION_IDEMPOTENCY_KEY_REUSED',
        message: 'A chave do run de onboarding ja foi usada com outro payload.',
      });
    }
    if (attempt.status === ProvisionAttemptStatus.ROLLED_BACK) {
      throw provisionRunRolledBack();
    }
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: attempt.tenantId },
      select: { id: true, name: true, slug: true },
    });
    if (!tenant) {
      throw new ConflictException(
        'O tenant deste run nao existe mais; execute o rollback do run para reconciliar o registro.',
      );
    }
    const owner = await this.prisma.user.findFirst({
      where: { tenantId: attempt.tenantId, email: attempt.ownerEmail },
      select: {
        id: true,
        name: true,
        branchId: true,
        passwordConfiguredAt: true,
      },
    });

    let activation: {
      expiresAt: Date;
      actionUrl: string;
      notice: { status: string; recipient: string };
    } | null = null;
    if (owner && !owner.passwordConfiguredAt) {
      const invite = await this.reissueInvite(attempt, owner, actorEmail);
      if (invite) {
        const actionUrl = this.identityActions.actionUrl(
          invite,
          AccountActionTokenType.OWNER_INVITE,
        );
        // O replay e o caminho do operador que PERDEU a resposta original —
        // exatamente quem mais precisa do convite chegando sozinho.
        const branch = await this.prisma.branch.findFirst({
          where: {
            tenantId: attempt.tenantId,
            ...(owner.branchId ? { id: owner.branchId } : {}),
          },
          orderBy: { createdAt: 'asc' },
          select: { locale: true, timezone: true },
        });
        activation = {
          expiresAt: invite.expiresAt,
          actionUrl,
          notice: await this.deliverOwnerInvite({
            tenantId: tenant.id,
            tenantName: tenant.name,
            branch: branch ?? {
              locale: 'pt-BR',
              timezone: 'America/Sao_Paulo',
            },
            recipient: attempt.ownerEmail,
            recipientName: owner.name,
            actionUrl,
            expiresAt: invite.expiresAt,
          }),
        };
      }
    }

    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      ownerEmail: attempt.ownerEmail,
      ownerUserId: owner?.id ?? null,
      onboardingRunId: attempt.onboardingRunId,
      replayed: true as const,
      activation,
    };
  }

  /**
   * Reemite o convite do dono sob o advisory lock do run, revalidando o que a
   * decisao pre-transacao leu SEM lock (TOCTOU):
   *
   *  - o attempt precisa continuar COMPLETED — um rollback concorrente que
   *    venceu o lock primeiro vira o 409 mapeado, nunca P2003 cru;
   *  - o dono precisa continuar sem senha propria. A releitura acontece DEPOIS
   *    do issue de proposito: o revoke do convite antigo disputa a MESMA linha
   *    de token que o complete() do titular consome, entao uma ativacao
   *    commitada e necessariamente visivel nesta releitura. Se o dono ativou,
   *    a transacao inteira e revertida e o token novo nunca chega a existir —
   *    um link stale jamais sobrevive a ativacao para tomar a senha do dono.
   *
   * Devolve `null` quando a reemissao foi abortada (conta ja ativada): o
   * chamador responde com o mesmo shape do caminho ja-ativado, sem activation.
   */
  private async reissueInvite(
    attempt: ProvisionAttemptRecord,
    owner: { id: string; branchId: string | null },
    actorEmail: string,
  ) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await lockProvisionRun(tx, attempt.onboardingRunId);
          const current = await tx.provisionAttempt.findUnique({
            where: { onboardingRunId: attempt.onboardingRunId },
            select: { status: true, journal: true, tenantId: true },
          });
          if (!current || current.status !== ProvisionAttemptStatus.COMPLETED) {
            throw provisionRunRolledBack();
          }
          let issued: Awaited<ReturnType<IdentityActionService['issueWithin']>>;
          try {
            issued = await this.identityActions.issueWithin(tx, {
              userId: owner.id,
              type: AccountActionTokenType.OWNER_INVITE,
              createdBy: actorEmail,
            });
          } catch (error) {
            if (
              error instanceof Prisma.PrismaClientKnownRequestError &&
              error.code === 'P2003'
            ) {
              // O dono deste run ja nao existe (removido por outro caminho):
              // trate como run revertido em vez de vazar um erro cru.
              throw provisionRunRolledBack();
            }
            throw error;
          }
          const freshOwner = await tx.user.findUnique({
            where: {
              tenantId_id: { tenantId: attempt.tenantId, id: owner.id },
            },
            select: { passwordConfiguredAt: true },
          });
          if (!freshOwner || freshOwner.passwordConfiguredAt) {
            throw new ReissueAbortedError();
          }
          await tx.provisionAttempt.update({
            where: {
              onboardingRunId: attempt.onboardingRunId,
              tenantId: attempt.tenantId,
            },
            data: {
              journal: appendJournal(current.journal, [
                journalEntry(actorEmail, 'invite.reissued', {
                  expiresAt: issued.expiresAt.toISOString(),
                }),
              ]),
            },
          });
          await this.auditLogService.createWithin(tx, {
            tenantId: attempt.tenantId,
            branchId: owner.branchId,
            userId: owner.id,
            action: 'platform.tenant_provision_replayed',
            entity: 'Tenant',
            entityId: attempt.tenantId,
            metadata: {
              actorEmailRef: this.identityRef(actorEmail),
              onboardingRunId: attempt.onboardingRunId,
              inviteExpiresAt: issued.expiresAt.toISOString(),
            },
          });
          return issued;
        },
        { maxWait: 10_000, timeout: 20_000 },
      );
    } catch (error) {
      if (error instanceof ReissueAbortedError) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Rollback de um provisionamento nunca ativado. Fail-closed: qualquer sinal
   * de vida (dono ativado, onboarding concluido, dado operacional) recusa a
   * remocao. Idempotente por onboardingRunId; o journal registra o desfecho.
   */
  async rollbackProvision(
    onboardingRunId: string,
    actorEmail: string,
    reason?: string,
  ) {
    const trimmedReason = reason?.trim() || null;
    if (trimmedReason && trimmedReason.length > 500) {
      throw new BadRequestException(
        'O motivo do rollback excede o limite de 500 caracteres.',
      );
    }
    return this.tenantContext.runWithSystemScope(
      {
        name: 'tenant-provisioning',
        owner: 'TenantsService.rollbackProvision',
        reason: 'Reverter com segurança um tenant ainda não ativado',
      },
      () =>
        this.prisma.$transaction(
          async (tx) => {
            await lockProvisionRun(tx, onboardingRunId);
            const attempt = await tx.provisionAttempt.findUnique({
              where: { onboardingRunId },
              select: { ...PROVISION_ATTEMPT_SELECT, tenantId: true },
            });
            if (!attempt) {
              throw new NotFoundException(
                'Run de provisionamento nao encontrado.',
              );
            }
            // Ordem global: lock do run identifica o tenant; o lock comum vem
            // antes de qualquer remocao de User/Role por cascade.
            await lockTenantAuthorityWithin(tx, attempt.tenantId);
            if (attempt.status === ProvisionAttemptStatus.ROLLED_BACK) {
              return {
                onboardingRunId,
                tenantId: attempt.tenantId,
                status: attempt.status,
                rolledBackAt: attempt.rolledBackAt,
                alreadyRolledBack: true as const,
                deleted: null,
              };
            }
            const now = new Date();
            const tenant = await tx.tenant.findUnique({
              where: { id: attempt.tenantId },
              select: { id: true },
            });
            if (!tenant) {
              // Reconciliacao: o tenant desapareceu por outro caminho. O registro
              // do run e fechado sem apagar nada.
              const reconciled = await tx.provisionAttempt.update({
                where: { onboardingRunId, tenantId: attempt.tenantId },
                data: {
                  status: ProvisionAttemptStatus.ROLLED_BACK,
                  rolledBackAt: now,
                  rolledBackBy: actorEmail,
                  rollbackReason: trimmedReason,
                  journal: appendJournal(attempt.journal, [
                    journalEntry(actorEmail, 'rollback.reconciled', {
                      reason: trimmedReason,
                    }),
                  ]),
                },
              });
              return {
                onboardingRunId,
                tenantId: attempt.tenantId,
                status: reconciled.status,
                rolledBackAt: reconciled.rolledBackAt,
                alreadyRolledBack: false as const,
                deleted: null,
              };
            }

            const [activatedUsers, completedRuns, orders, bills] =
              await Promise.all([
                tx.user.count({
                  where: {
                    tenantId: attempt.tenantId,
                    passwordConfiguredAt: { not: null },
                  },
                }),
                tx.onboardingRun.count({
                  where: {
                    tenantId: attempt.tenantId,
                    status: OnboardingRunStatus.COMPLETED,
                  },
                }),
                tx.order.count({ where: { tenantId: attempt.tenantId } }),
                tx.bill.count({ where: { tenantId: attempt.tenantId } }),
              ]);
            if (activatedUsers > 0) {
              throw new ConflictException(
                'Rollback recusado: o titular ja ativou a conta.',
              );
            }
            if (completedRuns > 0) {
              throw new ConflictException(
                'Rollback recusado: existe onboarding concluido para este tenant.',
              );
            }
            if (orders > 0 || bills > 0) {
              throw new ConflictException(
                'Rollback recusado: o tenant possui dados operacionais.',
              );
            }

            const branches = await tx.branch.count({
              where: { tenantId: attempt.tenantId },
            });
            // O invariante real (a checagem acima e so mensagem amigavel): apenas
            // usuarios NUNCA ativados sao removiveis. Se alguem ativou entre a
            // checagem e o delete, a linha sobrevive e o rollback aborta aqui.
            const deletedUsers = await tx.user.deleteMany({
              where: { tenantId: attempt.tenantId, passwordConfiguredAt: null },
            });
            const survivors = await tx.user.count({
              where: { tenantId: attempt.tenantId },
            });
            if (survivors > 0) {
              throw new ConflictException(
                'Rollback recusado: o titular ja ativou a conta.',
              );
            }
            const deletedRuns = await tx.onboardingRun.deleteMany({
              where: { tenantId: attempt.tenantId },
            });
            const deletedSubscriptions = await tx.tenantSubscription.deleteMany(
              {
                where: { tenantId: attempt.tenantId },
              },
            );
            try {
              await tx.tenant.delete({ where: { id: attempt.tenantId } });
            } catch (error) {
              if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2003'
              ) {
                throw new ConflictException(
                  'Rollback recusado: o tenant possui registros que impedem a remocao.',
                );
              }
              throw error;
            }

            const deleted = {
              users: deletedUsers.count,
              onboardingRuns: deletedRuns.count,
              subscriptions: deletedSubscriptions.count,
              branches,
            };
            const updated = await tx.provisionAttempt.update({
              where: { onboardingRunId, tenantId: attempt.tenantId },
              data: {
                status: ProvisionAttemptStatus.ROLLED_BACK,
                rolledBackAt: now,
                rolledBackBy: actorEmail,
                rollbackReason: trimmedReason,
                journal: appendJournal(attempt.journal, [
                  journalEntry(actorEmail, 'rollback.requested', {
                    reason: trimmedReason,
                  }),
                  journalEntry(actorEmail, 'rollback.completed', { deleted }),
                ]),
              },
            });
            // AuditLog nao tem FK para Tenant: a trilha sobrevive a remocao.
            await this.auditLogService.createWithin(tx, {
              tenantId: attempt.tenantId,
              branchId: null,
              userId: null,
              action: 'platform.tenant_provision_rolled_back',
              entity: 'Tenant',
              entityId: attempt.tenantId,
              metadata: {
                actorEmailRef: this.identityRef(actorEmail),
                onboardingRunId,
                reason: trimmedReason,
                ownerEmail: attempt.ownerEmail,
                deleted,
              },
            });
            return {
              onboardingRunId,
              tenantId: attempt.tenantId,
              status: updated.status,
              rolledBackAt: updated.rolledBackAt,
              alreadyRolledBack: false as const,
              deleted,
            };
          },
          { maxWait: 10_000, timeout: 20_000 },
        ),
    );
  }

  private findAttempt(onboardingRunId: string) {
    return this.prisma.provisionAttempt.findUnique({
      where: { onboardingRunId },
      select: { ...PROVISION_ATTEMPT_SELECT, tenantId: true },
    });
  }

  /**
   * O E-MAIL QUE A TRILHA GUARDA SEM GUARDAR.
   *
   * A rede de redacao de `AuditLog` decide pelo NOME do campo, e faz isso bem:
   * `ownerEmail` se entrega sozinho. `by`, `from` e `to` nao — os mesmos tres
   * nomes carregam um status de entregador em `courier.status_changed`. Nao ha
   * regra por nome que separe os dois casos; quem sabe o que a variavel contem
   * e quem escreve a linha, e esta funcao e a resposta desse lado.
   *
   * COPIA DELIBERADA DE `auth/**` — `auth.service.ts`, `identity-action.service.ts`
   * e `mfa.service.ts` tem exatamente este metodo, e e dele que saem
   * `actorEmailRef`, `subjectEmailRef` e `targetEmailRef`, os campos que a
   * propria rede de redacao lista como "isto ja e o pseudonimo". Um segundo
   * mecanismo faria os dois lados da mesma pessoa deixarem de casar.
   *
   * DETERMINISTICO E O QUE FAZ A TRILHA CONTINUAR VALENDO: o HMAC e sobre o
   * valor normalizado, entao o mesmo e-mail sempre da a mesma referencia, e o
   * `to` de uma troca reencontra o `from` da troca seguinte. Em producao a
   * chave existe por obrigacao — `production-deploy-preflight.ts` recusa o
   * deploy sem `LOG_PSEUDONYM_KEY`, e o schema exige 32 caracteres, que e o
   * piso que `pseudonymousOperationalRef` cobra para nao cair na chave
   * efemera de processo.
   */
  private identityRef(value: string) {
    return pseudonymousOperationalRef(
      value,
      this.config.get<string>('LOG_PSEUDONYM_KEY'),
    );
  }
}

/** Serializa replay/rollback do mesmo run: a chave e o proprio runId. */
async function lockProvisionRun(
  tx: Prisma.TransactionClient,
  onboardingRunId: string,
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant-provision:${onboardingRunId}`}, 0)) IS NULL AS "locked"`,
  );
}
