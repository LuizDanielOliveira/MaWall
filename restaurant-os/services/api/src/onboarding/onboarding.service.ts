import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  IntegrationConnectionStatus,
  OnboardingRunStatus,
  OnboardingStepStatus,
  Prisma,
  UserStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { EntitlementsService } from '../commercial/entitlements.service';
import { ensureBranchSettingsWithin } from '../settings/ensure-branch-settings';
import { saleAvailabilityWhere } from '../products/sale-availability';
import { FiscalReadinessService } from '../fiscal/fiscal-readiness.service';

import {
  canonicalStepRequired,
  STANDARD_ONBOARDING_STEPS,
} from './onboarding-steps';

export { STANDARD_ONBOARDING_STEPS };

const REQUIRED_ONBOARDING_STEP_KEYS = new Set<string>(
  STANDARD_ONBOARDING_STEPS.filter((step) => step.required).map(
    (step) => step.key,
  ),
);

type OnboardingStepState = {
  key: string;
  required: boolean;
  status: OnboardingStepStatus;
};

type SystemVerification = {
  passed: boolean;
  verifier: string;
  summary: string;
  facts: Prisma.InputJsonObject;
};

export function deriveRunStatus(steps: OnboardingStepState[]) {
  if (
    steps.some(
      (step) =>
        isRequiredStep(step) && step.status === OnboardingStepStatus.BLOCKED,
    )
  ) {
    return OnboardingRunStatus.BLOCKED;
  }
  const byKey = new Map(steps.map((step) => [step.key, step]));
  const everyCanonicalRequiredStepIsComplete = [
    ...REQUIRED_ONBOARDING_STEP_KEYS,
  ].every((key) => byKey.get(key)?.status === OnboardingStepStatus.COMPLETED);
  if (
    everyCanonicalRequiredStepIsComplete &&
    steps.every(
      (step) =>
        !isRequiredStep(step) || step.status === OnboardingStepStatus.COMPLETED,
    )
  ) {
    return OnboardingRunStatus.READY;
  }
  return OnboardingRunStatus.IN_PROGRESS;
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditLogService,
    private readonly fiscalReadiness: FiscalReadinessService,
  ) {}

  async start(input: {
    tenantId: string;
    branchId?: string | null;
    ownerId?: string | null;
    targetAt?: Date | null;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${input.branchId ?? 'tenant'}`}, 0)) IS NULL AS "locked"`,
      );
      await this.assertEnabled(tx, input.tenantId);
      const existing = await tx.onboardingRun.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId ?? null,
          status: {
            in: [
              OnboardingRunStatus.NOT_STARTED,
              OnboardingRunStatus.IN_PROGRESS,
              OnboardingRunStatus.BLOCKED,
              OnboardingRunStatus.READY,
            ],
          },
        },
        include: { steps: { orderBy: { sortOrder: 'asc' } } },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) return existing;

      if (input.branchId) {
        const branch = await tx.branch.findUnique({
          where: {
            tenantId_id: { tenantId: input.tenantId, id: input.branchId },
          },
          select: { id: true },
        });
        if (!branch)
          throw new BadRequestException('Filial nao pertence ao tenant.');
      }
      const run = await tx.onboardingRun.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId ?? null,
          ownerId: input.ownerId,
          targetAt: input.targetAt,
          status: OnboardingRunStatus.IN_PROGRESS,
          startedAt: new Date(),
        },
      });
      await tx.onboardingStep.createMany({
        data: STANDARD_ONBOARDING_STEPS.map((step, sortOrder) => ({
          tenantId: input.tenantId,
          runId: run.id,
          key: step.key,
          label: step.label,
          required: step.required,
          sortOrder,
        })),
      });
      const started = await tx.onboardingRun.findUniqueOrThrow({
        where: {
          tenantId_id: { tenantId: input.tenantId, id: run.id },
        },
        include: { steps: { orderBy: { sortOrder: 'asc' } } },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        userId: input.ownerId ?? null,
        action: 'onboarding.run.started',
        entity: 'OnboardingRun',
        entityId: run.id,
        after: auditJson({
          status: started.status,
          ownerId: started.ownerId,
          targetAt: started.targetAt,
          steps: started.steps.map((step) => ({
            key: step.key,
            required: step.required,
          })),
        }),
      });
      return withCanonicalSteps(started);
    });
  }

  async current(tenantId: string, branchId?: string | null) {
    const run = await this.prisma.onboardingRun.findFirst({
      where: { tenantId, branchId: branchId ?? null },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    return run && withCanonicalSteps(run);
  }

  async platformSummary(tenantId: string) {
    const runs = await this.prisma.onboardingRun.findMany({
      where: { tenantId },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return runs.map(withCanonicalSteps);
  }

  async setStep(input: {
    tenantId: string;
    branchId?: string | null;
    runId: string;
    key: string;
    status: OnboardingStepStatus;
    actorId: string;
    evidence?: Prisma.InputJsonValue;
    blockedReason?: string | null;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockRun(tx, input.tenantId, input.branchId, input.runId);
      await this.assertEnabled(tx, input.tenantId);
      const run = await tx.onboardingRun.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId ?? null,
          id: input.runId,
        },
        include: { steps: true },
      });
      if (!run) throw new BadRequestException('Onboarding nao encontrado.');
      if (
        run.status === OnboardingRunStatus.COMPLETED ||
        run.status === OnboardingRunStatus.CANCELLED
      ) {
        throw new ConflictException('O onboarding ja foi encerrado.');
      }
      const step = run.steps.find((entry) => entry.key === input.key);
      if (!step) throw new BadRequestException('Etapa nao encontrada.');
      if (input.status === OnboardingStepStatus.COMPLETED) {
        throw new ConflictException(
          'Conclua a etapa pelo verificador de sistema.',
        );
      }
      if (
        isRequiredStep(step) &&
        input.status === OnboardingStepStatus.SKIPPED
      ) {
        throw new ConflictException(
          'Uma etapa obrigatoria nao pode ser ignorada.',
        );
      }
      if (
        input.blockedReason !== undefined &&
        input.blockedReason !== null &&
        typeof input.blockedReason !== 'string'
      ) {
        throw new BadRequestException('Motivo do bloqueio invalido.');
      }
      if (
        input.status === OnboardingStepStatus.BLOCKED &&
        !input.blockedReason?.trim()
      ) {
        throw new BadRequestException('Informe o motivo do bloqueio.');
      }
      // Qualquer downgrade invalida o carimbo anterior. Evidencia de uma
      // verificacao concluida jamais sobrevive a BLOCKED/IN_PROGRESS/SKIPPED.
      const evidence = Prisma.JsonNull;
      const blockedReason = input.blockedReason?.trim();
      if (blockedReason && blockedReason.length > 500) {
        throw new BadRequestException(
          'O motivo do bloqueio excede o limite de 500 caracteres.',
        );
      }
      const updatedStep = await tx.onboardingStep.update({
        where: { id: step.id, tenantId: input.tenantId },
        data: {
          status: input.status,
          evidence,
          blockedReason:
            input.status === OnboardingStepStatus.BLOCKED
              ? blockedReason
              : null,
          completedAt: null,
          completedBy: null,
        },
      });
      const steps = await tx.onboardingStep.findMany({
        where: { tenantId: input.tenantId, runId: run.id },
        orderBy: { sortOrder: 'asc' },
      });
      const status = deriveRunStatus(steps);
      const updated = await tx.onboardingRun.update({
        where: {
          tenantId_id: { tenantId: input.tenantId, id: run.id },
        },
        data: { status },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        userId: input.actorId,
        action: 'onboarding.step.updated',
        entity: 'OnboardingStep',
        entityId: step.id,
        before: auditJson(step),
        after: auditJson(updatedStep),
        metadata: { runId: run.id, runStatus: status },
      });
      return withCanonicalSteps({ ...updated, steps });
    });
  }

  async complete(input: {
    tenantId: string;
    branchId?: string | null;
    runId: string;
    actorId: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockRun(tx, input.tenantId, input.branchId, input.runId);
      await this.assertEnabled(tx, input.tenantId);
      const run = await tx.onboardingRun.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId ?? null,
          id: input.runId,
        },
        include: { steps: true },
      });
      if (!run) throw new BadRequestException('Onboarding nao encontrado.');
      if (run.status === OnboardingRunStatus.COMPLETED) {
        return withCanonicalSteps(run);
      }
      if (run.status === OnboardingRunStatus.CANCELLED) {
        throw new ConflictException('O onboarding foi cancelado.');
      }
      // `deriveRunStatus` le a lista canonica, nao o `required` gravado: uma
      // execucao READY de binario antigo so conclui se as etapas obrigatorias
      // de HOJE estiverem completas. A nota fiscal nao esta entre elas desde
      // 15/10/2026 (onboarding-steps.ts), entao a conclusao nao a reavalia mais.
      if (deriveRunStatus(run.steps) !== OnboardingRunStatus.READY) {
        throw new ConflictException(
          'Ainda existem etapas obrigatorias pendentes.',
        );
      }
      const completed = await tx.onboardingRun.update({
        where: {
          tenantId_id: { tenantId: input.tenantId, id: run.id },
        },
        data: {
          status: OnboardingRunStatus.COMPLETED,
          completedAt: new Date(),
        },
        include: { steps: { orderBy: { sortOrder: 'asc' } } },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        userId: input.actorId,
        action: 'onboarding.run.completed',
        entity: 'OnboardingRun',
        entityId: run.id,
        before: auditJson(run),
        after: auditJson(completed),
      });
      return withCanonicalSteps(completed);
    });
  }

  /**
   * Conclui (ou bloqueia) uma etapa usando fatos lidos do proprio sistema.
   * A UI nao pode fabricar um carimbo generico para declarar go-live pronto.
   */
  async verifyStep(input: {
    tenantId: string;
    branchId?: string | null;
    runId: string;
    key: string;
    actorId: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockRun(tx, input.tenantId, input.branchId, input.runId);
      await this.assertEnabled(tx, input.tenantId);
      const run = await tx.onboardingRun.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId ?? null,
          id: input.runId,
        },
        include: { steps: true },
      });
      if (!run) throw new BadRequestException('Onboarding nao encontrado.');
      if (
        run.status === OnboardingRunStatus.COMPLETED ||
        run.status === OnboardingRunStatus.CANCELLED
      ) {
        throw new ConflictException('O onboarding ja foi encerrado.');
      }
      const step = run.steps.find((candidate) => candidate.key === input.key);
      if (!step) throw new BadRequestException('Etapa nao encontrada.');

      const verification = await this.systemVerification(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        key: input.key,
        steps: run.steps,
        actorId: input.actorId,
        baselineStartedAt: run.startedAt ?? run.createdAt,
      });
      const now = new Date();
      const status = verification.passed
        ? OnboardingStepStatus.COMPLETED
        : OnboardingStepStatus.BLOCKED;
      const evidence = normalizeOnboardingEvidence({
        kind: 'SYSTEM_VERIFICATION',
        verifier: verification.verifier,
        capturedAt: now.toISOString(),
        summary: verification.summary,
        facts: verification.facts,
      });
      const updatedStep = await tx.onboardingStep.update({
        where: { id: step.id, tenantId: input.tenantId },
        data: {
          status,
          evidence,
          blockedReason: verification.passed ? null : verification.summary,
          completedAt: verification.passed ? now : null,
          completedBy: verification.passed ? input.actorId : null,
        },
      });
      const steps = await tx.onboardingStep.findMany({
        where: { tenantId: input.tenantId, runId: run.id },
        orderBy: { sortOrder: 'asc' },
      });
      const runStatus = deriveRunStatus(steps);
      const updated = await tx.onboardingRun.update({
        where: {
          tenantId_id: { tenantId: input.tenantId, id: run.id },
        },
        data: { status: runStatus },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        userId: input.actorId,
        action: 'onboarding.step.system_verified',
        entity: 'OnboardingStep',
        entityId: step.id,
        before: auditJson(step),
        after: auditJson(updatedStep),
        metadata: {
          runId: run.id,
          runStatus,
          passed: verification.passed,
          verifier: verification.verifier,
        },
      });
      return withCanonicalSteps({ ...updated, steps });
    });
  }

  private async systemVerification(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string | null;
      key: string;
      steps: Array<{
        key: string;
        required: boolean;
        status: OnboardingStepStatus;
      }>;
      baselineStartedAt: Date;
      actorId?: string;
    },
  ): Promise<SystemVerification> {
    const branch = await tx.branch.findFirst({
      where: {
        tenantId: input.tenantId,
        ...(input.branchId ? { id: input.branchId } : {}),
      },
      select: { id: true, name: true, timezone: true, currency: true },
      orderBy: { createdAt: 'asc' },
    });
    const branchId = branch?.id;

    if (input.key === 'business_profile') {
      const tenant = await tx.tenant.findUnique({
        where: { id: input.tenantId },
        select: { id: true, name: true, slug: true },
      });
      const passed = Boolean(tenant?.name.trim() && tenant.slug && branchId);
      return verification(
        passed,
        'tenant.profile.v1',
        passed
          ? 'Perfil da empresa e filial principal confirmados.'
          : 'Complete o nome da empresa e crie ao menos uma filial.',
        {
          tenantId: tenant?.id ?? null,
          tenantSlug: tenant?.slug ?? null,
          branchId: branchId ?? null,
        },
      );
    }

    if (input.key === 'branch_operations') {
      // `ensure` e nao `find`: a linha de BranchSettings e criada sob demanda
      // por praticamente todo o resto do sistema (conta, pedido, estoque,
      // alertas), entao a ausencia dela nunca disse nada sobre a filial — dizia
      // so em que ordem alguem abriu as telas. Conta nova ja nasce com a linha
      // no proprio provisionamento; aqui e a reconciliacao das que nasceram
      // antes disso, para o verificador nao cobrar um pre-requisito que o
      // cliente nao tem como ter deixado de cumprir.
      const settings = branchId
        ? await ensureBranchSettingsWithin(tx, {
            tenantId: input.tenantId,
            branchId,
          })
        : null;
      const floorMap = branchId
        ? await tx.floorMap.findFirst({
            where: { tenantId: input.tenantId, branchId },
            select: { id: true, version: true },
          })
        : null;
      const passed = Boolean(branchId && settings && floorMap);
      // Uma frase por causa: "nao existe filial" e "existe filial sem planta"
      // exigem gestos diferentes de quem le.
      const summary = passed
        ? 'Configuracoes operacionais e mapa do salao encontrados.'
        : !branchId
          ? 'Nenhuma filial encontrada para esta conta: crie a filial principal antes de continuar.'
          : 'Filial configurada, mas sem mapa do salao salvo: desenhe e salve a planta da filial.';
      return verification(passed, 'branch.operations.v2', summary, {
        branchId: branchId ?? null,
        settingsConfigured: Boolean(settings),
        floorMapId: floorMap?.id ?? null,
        floorMapVersion: floorMap?.version ?? null,
      });
    }

    if (input.key === 'catalog') {
      const actor = input.actorId
        ? await tx.user.findFirst({
            where: { id: input.actorId, tenantId: input.tenantId },
            select: { operationalView: true },
          })
        : null;
      const streetSale = actor?.operationalView === 'STREET';
      // Sem praca propria o produto vai para a padrao: so trava se a filial nao
      // tem nenhuma praca ativa, a mesma leitura de quem cria o pedido.
      const activeStations = branchId
        ? await tx.kitchenStation.count({
            where: { tenantId: input.tenantId, branchId, isActive: true },
          })
        : 0;
      const [products, categories] = branchId
        ? await Promise.all([
            tx.product.count({
              where: {
                tenantId: input.tenantId,
                branchId,
                ...saleAvailabilityWhere(streetSale, activeStations > 0),
              },
            }),
            tx.category.count({
              where: { tenantId: input.tenantId, branchId, isActive: true },
            }),
          ])
        : [0, 0];
      const passed = products > 0;
      return verification(
        passed,
        'catalog.availability.v2',
        passed
          ? `${products} produtos ativos e disponiveis; ${categories} categorias ativas. Preco, complementos e estoque serao revalidados no pedido.`
          : 'Ative e disponibilize um produto; confira a categoria e tenha uma praca ativa. Servicos e venda STREET dispensam praca quando nao vinculada.',
        {
          branchId: branchId ?? null,
          products,
          categories,
          channel: streetSale ? 'STREET' : 'STANDARD',
        },
      );
    }

    if (input.key === 'team_access') {
      const [activatedUsers, assignedUsers, roles] = await Promise.all([
        tx.user.count({
          where: {
            tenantId: input.tenantId,
            status: UserStatus.ACTIVE,
            passwordConfiguredAt: { not: null },
          },
        }),
        tx.user.count({
          where: {
            tenantId: input.tenantId,
            status: UserStatus.ACTIVE,
            passwordConfiguredAt: { not: null },
            roles: { some: {} },
          },
        }),
        tx.role.count({ where: { tenantId: input.tenantId } }),
      ]);
      const passed = assignedUsers > 0 && roles > 0;
      return verification(
        passed,
        'team.access.v1',
        passed
          ? `${assignedUsers} usuarios ativados com cargo e ${roles} cargos confirmados.`
          : 'Ative ao menos um usuario e associe um cargo antes do go-live.',
        { activatedUsers, assignedUsers, roles },
      );
    }

    if (input.key === 'payments_setup') {
      // Esta etapa pede REVISAO humana, entao o fato lido tem de ser uma
      // revisao. "A linha de BranchSettings existe" nunca provou isso — e desde
      // que o provisionamento cria a linha junto com a conta, deixou de
      // distinguir qualquer coisa: passaria sozinha no segundo zero da conta.
      // O que distingue e a gravacao registrada por `updateBranchSettings`.
      const [settings, reviews] = branchId
        ? await Promise.all([
            tx.branchSettings.findUnique({
              where: {
                tenantId_branchId: { tenantId: input.tenantId, branchId },
              },
              select: {
                allowPartialPayments: true,
                allowOverpayment: true,
                requireOpenCashRegisterForPayments: true,
              },
            }),
            tx.auditLog.count({
              where: {
                tenantId: input.tenantId,
                branchId,
                action: 'settings.branch.updated',
              },
            }),
          ])
        : [null, 0];
      const passed = Boolean(settings) && reviews > 0;
      const summary = passed
        ? 'Politicas de pagamento da filial revisadas e salvas.'
        : !branchId
          ? 'Nenhuma filial encontrada para esta conta: crie a filial principal antes de revisar os pagamentos.'
          : !settings
            ? 'A filial ainda nao tem configuracoes operacionais: abra as configuracoes da filial e salve.'
            : 'As politicas de pagamento estao nos valores de fabrica: abra as configuracoes da filial, revise e salve.';
      return verification(passed, 'payments.settings.v2', summary, {
        branchId: branchId ?? null,
        configured: Boolean(settings),
        reviewedSaves: reviews,
        allowPartialPayments: settings?.allowPartialPayments ?? null,
        allowOverpayment: settings?.allowOverpayment ?? null,
        requireOpenCashRegister:
          settings?.requireOpenCashRegisterForPayments ?? null,
      });
    }

    if (input.key === 'fiscal_setup') {
      return this.fiscalVerification(tx, input.tenantId, branchId ?? null);
    }

    if (input.key === 'pos_integration') {
      const connections = branchId
        ? await tx.integrationConnection.count({
            where: {
              tenantId: input.tenantId,
              branchId,
              status: {
                in: [
                  IntegrationConnectionStatus.ACTIVE,
                  IntegrationConnectionStatus.DEGRADED,
                ],
              },
            },
          })
        : 0;
      const passed = connections > 0;
      return verification(
        passed,
        'integration.connection.v1',
        passed
          ? `${connections} integracao operacional ativa encontrada.`
          : 'Ative uma integracao ou marque esta etapa opcional como ignorada.',
        { branchId: branchId ?? null, activeConnections: connections },
      );
    }

    if (input.key === 'impact_baseline') {
      // Um restaurante novo ainda nao possui eventos suficientes para um
      // rollup. A evidencia correta antes do go-live e ancorar a janela a
      // partir da qual os indicadores posteriores serao comparados.
      const passed = Boolean(branchId && input.baselineStartedAt);
      return verification(
        passed,
        'impact.baseline-window.v1',
        passed
          ? 'Janela inicial de baseline ancorada para comparacao pos-go-live.'
          : 'Defina uma filial para ancorar a janela inicial de baseline.',
        {
          branchId: branchId ?? null,
          baselineStartedAt: input.baselineStartedAt.toISOString(),
        },
      );
    }

    if (input.key === 'go_live_review') {
      const incomplete = new Set(
        [...REQUIRED_ONBOARDING_STEP_KEYS].filter(
          (key) =>
            key !== 'go_live_review' &&
            input.steps.find((step) => step.key === key)?.status !==
              OnboardingStepStatus.COMPLETED,
        ),
      );
      input.steps
        .filter(
          (step) =>
            step.key !== 'go_live_review' &&
            isRequiredStep(step) &&
            step.status !== OnboardingStepStatus.COMPLETED,
        )
        .forEach((step) => incomplete.add(step.key));
      // A nota fiscal entra so como fato da revisao, nunca como pendencia:
      // desde 15/10/2026 a filial vai ao ar sem ela e a liga quando quiser.
      const fiscal = await this.fiscalVerification(
        tx,
        input.tenantId,
        branchId ?? null,
      );
      const incompleteKeys = [...incomplete];
      const passed = incompleteKeys.length === 0;
      return verification(
        passed,
        'go-live.required-steps.v1',
        passed
          ? 'Todas as etapas obrigatorias possuem evidencia valida.'
          : `Etapas obrigatorias pendentes: ${incompleteKeys.join(', ')}.`,
        {
          incompleteRequiredSteps: incompleteKeys,
          fiscalVerifier: fiscal.verifier,
          fiscalReady: fiscal.passed,
        },
      );
    }

    throw new BadRequestException(
      'Esta etapa nao possui um verificador de sistema registrado.',
    );
  }

  private async fiscalVerification(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string | null,
  ): Promise<SystemVerification> {
    if (!branchId) {
      return verification(
        false,
        'fiscal.focus-readiness.v3',
        'Nota fiscal opcional: selecione uma filial para verificar o cadastro fiscal.',
        {
          branchId: null,
          provider: 'FOCUS',
          blockerCodes: ['BRANCH_REQUIRED'],
        },
      );
    }
    // A mesma autoridade do assistente fiscal, na transacao desta revisao.
    // ENABLED sozinho nao basta: certificado/token/cadastro podem ter perdido
    // validade desde a ativacao. Homologacao pronta nao significa producao.
    const readiness = await this.fiscalReadiness.readinessWithin(tx, {
      tenantId,
      branchId,
    });
    const passed = readiness.blockers.length === 0;
    const production = readiness.profile.sefazEnvironment === 'PRODUCAO';
    return verification(
      passed,
      'fiscal.focus-readiness.v3',
      passed
        ? production
          ? 'Cadastro e prontidao fiscal da filial conferidos para producao. Consulte o assistente fiscal para ativacao e acompanhamento.'
          : 'Cadastro fiscal pronto para homologacao. A autorizacao de teste ainda deve ser conferida antes da producao.'
        : 'Nota fiscal opcional: consulte as pendencias atuais no assistente fiscal. A filial pode operar sem emissao automatica.',
      {
        branchId,
        provider: 'FOCUS',
        state: readiness.state,
        environment: readiness.profile.sefazEnvironment,
        issuanceEnabled: Boolean(readiness.profile.issuanceEnabledAt),
        cadastroComplete: readiness.cadastroComplete,
        blockerCodes: readiness.blockers.map((blocker) => blocker.code),
      },
    );
  }

  private async assertEnabled(tx: Prisma.TransactionClient, tenantId: string) {
    const entitlement = await this.entitlements.resolveWithin(
      tx,
      tenantId,
      'onboarding.guided',
    );
    if (!entitlement.enabled) {
      throw new ForbiddenException({
        code: 'COMMERCIAL_CAPABILITY_DISABLED',
        message: 'Onboarding guiado nao esta disponivel no plano atual.',
        capability: 'onboarding.guided',
      });
    }
  }
}

export function normalizeOnboardingEvidence(
  value: Prisma.InputJsonValue,
): Prisma.InputJsonValue {
  if (!value || Array.isArray(value) || typeof value !== 'object') {
    throw invalidEvidence();
  }
  const evidence = JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
  if (Object.keys(evidence).length === 0) throw invalidEvidence();
  const kind = evidence.kind;
  const capturedAt = evidence.capturedAt;
  const summary = evidence.summary;
  if (
    (kind !== 'SYSTEM_VERIFICATION' && kind !== 'EXTERNAL_REFERENCE') ||
    typeof capturedAt !== 'string' ||
    !Number.isFinite(new Date(capturedAt).getTime()) ||
    typeof summary !== 'string' ||
    !summary.trim() ||
    summary.length > 2_000
  ) {
    throw invalidEvidence();
  }
  if (
    kind === 'EXTERNAL_REFERENCE' &&
    (typeof evidence.reference !== 'string' || !evidence.reference.trim())
  ) {
    throw invalidEvidence();
  }
  if (
    kind === 'SYSTEM_VERIFICATION' &&
    (typeof evidence.verifier !== 'string' ||
      !evidence.verifier.trim() ||
      evidence.verifier.length > 200 ||
      !evidence.facts ||
      Array.isArray(evidence.facts) ||
      typeof evidence.facts !== 'object')
  ) {
    throw invalidEvidence();
  }
  const serialized = JSON.stringify(evidence);
  if (Buffer.byteLength(serialized, 'utf8') > 16_384) {
    throw new BadRequestException('A evidencia excede o limite de 16 KiB.');
  }
  return evidence;
}

function isRequiredStep(step: { key: string; required: boolean }) {
  return canonicalStepRequired(step.key, step.required);
}

/**
 * O que sai pela API diz o `required` canonico, para a tela mostrar
 * "Opcional" na nota fiscal de uma execucao gravada antes de 15/10/2026.
 */
function withCanonicalSteps<
  T extends { steps: Array<{ key: string; required: boolean }> },
>(run: T): T {
  return {
    ...run,
    steps: run.steps.map((step) => ({
      ...step,
      required: canonicalStepRequired(step.key, step.required),
    })),
  };
}

function verification(
  passed: boolean,
  verifier: string,
  summary: string,
  facts: Prisma.InputJsonObject,
) {
  return { passed, verifier, summary, facts };
}

function invalidEvidence() {
  return new BadRequestException(
    'Informe uma evidencia verificavel, estruturada e atribuivel para concluir a etapa.',
  );
}

function auditJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function lockRun(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string | null | undefined,
  runId: string,
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`onboarding:${tenantId}:${branchId ?? 'tenant'}:${runId}`}, 0)) IS NULL AS "locked"`,
  );
}
