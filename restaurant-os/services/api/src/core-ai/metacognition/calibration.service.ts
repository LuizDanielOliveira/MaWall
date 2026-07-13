import { Injectable } from '@nestjs/common';
import { ForecastAccuracyService } from '../patterns/forecast-accuracy.service';
import { FeedbackService } from '../feedback/feedback.service';
import {
  assessCalibration,
  calibrationNote,
  type DomainInput,
  type SelfAssessment,
} from './calibration';

const KIND_LABEL: Record<string, string> = {
  table_service: 'Atendimento de mesa',
  table_payment: 'Fechamento de conta',
  table_dirty: 'Limpeza/giro de mesa',
  table: 'Ações de mesa',
  load: 'Carga da cozinha',
  salon: 'Sinais de salão',
  ranking: 'Fila de preparo',
  deadline_breach: 'Prazos estourados',
};

/**
 * Metacognição (Fase 9 · Salto 4) — serviço. Monta a AUTOAVALIAÇÃO da Sinapse a
 * partir do que ela JÁ mede: a mira do forecast (backtest), a resolução por tipo
 * de ação e a aceitação humana. Só leitura, zero LLM, sem persistência.
 */
@Injectable()
export class CalibrationService {
  constructor(
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly feedback: FeedbackService,
  ) {}

  async assess(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<SelfAssessment> {
    const [acc, evaluation] = await Promise.all([
      this.forecastAccuracy.latest(tenantId, branchId).catch(() => null),
      this.feedback.evaluate(tenantId, branchId).catch(() => null),
    ]);

    const inputs: DomainInput[] = [
      {
        domain: 'forecast',
        label: 'Previsão de ocupação',
        sample: acc?.samples ?? 0,
        accuracy: acc?.directionalRate ?? null,
        metricLabel: 'acerta a direção',
        detail:
          acc?.maeMesas != null ? `erra ±${acc.maeMesas} mesas` : undefined,
      },
    ];

    if (evaluation) {
      inputs.push({
        domain: 'resolution',
        label: 'Ações resolvidas no mundo real',
        sample: evaluation.resolution.observed,
        accuracy: evaluation.resolution.rate,
        metricLabel: 'resolvidas',
      });
      for (const [kind, v] of Object.entries(evaluation.resolution.byKind)) {
        inputs.push({
          domain: `rec:${kind}`,
          label: KIND_LABEL[kind] ?? kind,
          sample: v.observed,
          accuracy: v.rate,
          metricLabel: 'resolvidas',
        });
      }
      inputs.push({
        domain: 'acceptance',
        label: 'Aceitação humana',
        sample: evaluation.total,
        accuracy: evaluation.acceptanceRate,
        metricLabel: 'aceitas',
      });
    }

    return assessCalibration(inputs, now);
  }

  /** Nota curta e honesta para o prompt do Claude e o Auditor do Conselho. */
  async note(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<string | null> {
    try {
      return calibrationNote(await this.assess(tenantId, branchId, now));
    } catch {
      return null;
    }
  }
}
