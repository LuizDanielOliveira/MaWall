import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { EntitlementsService } from '../commercial/entitlements.service';
import { PrismaService } from '../database/prisma.service';
import { ImpactAggregationService } from './impact-aggregation.service';
import type { ImpactQueryDto } from './dto/impact-query.dto';
import { IMPACT_METRIC_DEFINITIONS, buildImpactMetric } from './impact-metrics';
import type { ImpactCockpitResponse } from './impact.types';
import { resolveImpactWindows, type ImpactWindow } from './impact-window';

@Injectable()
export class ImpactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly aggregation: ImpactAggregationService,
  ) {}

  async cockpit(
    user: JwtPayload,
    query: ImpactQueryDto,
    now = new Date(),
  ): Promise<ImpactCockpitResponse> {
    const entitlement = await this.entitlements.resolve(
      user.tenantId,
      'impact.analytics',
      now,
    );
    if (!entitlement.enabled) {
      throw new ForbiddenException(
        'Cockpit de Impacto indisponível no plano atual.',
      );
    }
    const branchId = this.resolveBranchId(user, query.branchId);
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId: user.tenantId },
      select: { id: true, timezone: true },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada.');

    const windows = resolveImpactWindows({
      from: query.from,
      to: query.to,
      timezone: branch.timezone,
      now,
    });
    const currentEndAt = new Date(
      Math.min(windows.current.endExclusiveAt.getTime(), now.getTime()),
    );
    const elapsedMs = Math.max(
      0,
      currentEndAt.getTime() - windows.current.startAt.getTime(),
    );
    const baselineEndAt = new Date(
      Math.min(
        windows.baseline.endExclusiveAt.getTime(),
        windows.baseline.startAt.getTime() + elapsedMs,
      ),
    );
    const observations = await this.aggregation.observe({
      tenantId: user.tenantId,
      branchId,
      current: windows.current,
      baseline: windows.baseline,
      currentEndAt,
      baselineEndAt,
    });
    const metrics = IMPACT_METRIC_DEFINITIONS.map((definition) =>
      buildImpactMetric({
        definition,
        ...observations[definition.key],
        windows,
      }),
    );
    const comparable = metrics.filter(
      (metric) => metric.quality.grade !== 'INSUFFICIENT',
    );

    return {
      generatedAt: now.toISOString(),
      tenantId: user.tenantId,
      branchId,
      timezone: branch.timezone,
      window: serializeWindow(windows.current),
      baselineWindow: serializeWindow(windows.baseline),
      dataCoverage: {
        currentEndExclusiveAt: currentEndAt.toISOString(),
        baselineEndExclusiveAt: baselineEndAt.toISOString(),
        isCurrentPartial:
          currentEndAt.getTime() < windows.current.endExclusiveAt.getTime(),
        comparisonBasis: 'MATCHED_ELAPSED_TIME',
      },
      semantics: {
        impactLabel: 'ESTIMATE_AND_OBSERVATIONAL_ASSOCIATION',
        causalClaim: false,
        note: 'Comparações são observacionais. O valor da Sinapse é uma estimativa conservadora, não um efeito causal comprovado.',
      },
      summary: {
        improved: metrics.filter(
          (metric) => metric.comparison?.direction === 'IMPROVED',
        ).length,
        worsened: metrics.filter(
          (metric) => metric.comparison?.direction === 'WORSENED',
        ).length,
        stable: metrics.filter(
          (metric) => metric.comparison?.direction === 'STABLE',
        ).length,
        insufficient: metrics.filter(
          (metric) => metric.quality.grade === 'INSUFFICIENT',
        ).length,
        averageQualityScore:
          comparable.length > 0
            ? Math.round(
                comparable.reduce(
                  (total, metric) => total + metric.quality.score,
                  0,
                ) / comparable.length,
              )
            : 0,
      },
      metrics,
    };
  }

  private resolveBranchId(user: JwtPayload, requested?: string): string {
    if (user.branchId && requested && requested !== user.branchId) {
      throw new ForbiddenException(
        'O usuário não pode consultar outra filial.',
      );
    }
    const branchId = user.branchId ?? requested;
    if (!branchId) {
      throw new BadRequestException(
        'Selecione uma filial para abrir o Cockpit de Impacto.',
      );
    }
    return branchId;
  }
}

function serializeWindow(window: ImpactWindow) {
  return {
    from: window.from,
    to: window.to,
    days: window.days,
    startAt: window.startAt.toISOString(),
    endExclusiveAt: window.endExclusiveAt.toISOString(),
  };
}
