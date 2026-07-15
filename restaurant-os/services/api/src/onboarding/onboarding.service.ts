import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  OnboardingRunStatus,
  OnboardingStepStatus,
  Prisma,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { EntitlementsService } from '../commercial/entitlements.service';

export const STANDARD_ONBOARDING_STEPS = [
  { key: 'business_profile', label: 'Perfil do restaurante', required: true },
  { key: 'branch_operations', label: 'Operacao da filial', required: true },
  { key: 'catalog', label: 'Cardapio e estoque', required: true },
  { key: 'team_access', label: 'Equipe e permissoes', required: true },
  {
    key: 'pos_integration',
    label: 'Integracao PDV em modo sombra',
    required: false,
  },
  { key: 'impact_baseline', label: 'Baseline de impacto', required: true },
  { key: 'go_live_review', label: 'Revisao de go-live', required: true },
] as const;

export function deriveRunStatus(
  steps: Array<{ required: boolean; status: OnboardingStepStatus }>,
) {
  if (
    steps.some(
      (step) => step.required && step.status === OnboardingStepStatus.BLOCKED,
    )
  ) {
    return OnboardingRunStatus.BLOCKED;
  }
  if (
    steps.every(
      (step) =>
        !step.required || step.status === OnboardingStepStatus.COMPLETED,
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
        where: { id: run.id },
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
      return started;
    });
  }

  current(tenantId: string, branchId?: string | null) {
    return this.prisma.onboardingRun.findFirst({
      where: { tenantId, branchId: branchId ?? null },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  platformSummary(tenantId: string) {
    return this.prisma.onboardingRun.findMany({
      where: { tenantId },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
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
      if (step.required && input.status === OnboardingStepStatus.SKIPPED) {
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
      const evidence =
        input.evidence !== undefined
          ? normalizeOnboardingEvidence(input.evidence)
          : input.status === OnboardingStepStatus.COMPLETED &&
              step.status === OnboardingStepStatus.COMPLETED &&
              step.evidence !== null
            ? normalizeOnboardingEvidence(step.evidence)
            : undefined;
      if (input.status === OnboardingStepStatus.COMPLETED && !evidence) {
        throw invalidEvidence();
      }
      const blockedReason = input.blockedReason?.trim();
      if (blockedReason && blockedReason.length > 500) {
        throw new BadRequestException(
          'O motivo do bloqueio excede o limite de 500 caracteres.',
        );
      }
      const updatedStep = await tx.onboardingStep.update({
        where: { id: step.id },
        data: {
          status: input.status,
          evidence,
          blockedReason:
            input.status === OnboardingStepStatus.BLOCKED
              ? blockedReason
              : null,
          completedAt:
            input.status === OnboardingStepStatus.COMPLETED ? new Date() : null,
          completedBy:
            input.status === OnboardingStepStatus.COMPLETED
              ? input.actorId
              : null,
        },
      });
      const steps = await tx.onboardingStep.findMany({
        where: { runId: run.id },
        orderBy: { sortOrder: 'asc' },
      });
      const status = deriveRunStatus(steps);
      const updated = await tx.onboardingRun.update({
        where: { id: run.id },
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
      return { ...updated, steps };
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
      if (run.status === OnboardingRunStatus.COMPLETED) return run;
      if (run.status === OnboardingRunStatus.CANCELLED) {
        throw new ConflictException('O onboarding foi cancelado.');
      }
      if (deriveRunStatus(run.steps) !== OnboardingRunStatus.READY) {
        throw new ConflictException(
          'Ainda existem etapas obrigatorias pendentes.',
        );
      }
      const completed = await tx.onboardingRun.update({
        where: { id: run.id },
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
      return completed;
    });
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
  if (typeof value === 'string') {
    const normalized = value.trim();
    if (!normalized || normalized.length > 2_000) throw invalidEvidence();
    return normalized;
  }
  if (!value || Array.isArray(value) || typeof value !== 'object') {
    throw invalidEvidence();
  }
  const evidence = JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
  if (Object.keys(evidence).length === 0) throw invalidEvidence();
  const serialized = JSON.stringify(evidence);
  if (Buffer.byteLength(serialized, 'utf8') > 16_384) {
    throw new BadRequestException('A evidencia excede o limite de 16 KiB.');
  }
  return evidence;
}

function invalidEvidence() {
  return new BadRequestException(
    'Informe uma evidencia verificavel (texto ou objeto nao vazio) para concluir a etapa.',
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
