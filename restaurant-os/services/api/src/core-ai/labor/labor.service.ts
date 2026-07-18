import { Injectable } from '@nestjs/common';
import { ForecastService } from '../patterns/forecast.service';
import { buildLaborPlan, type LaborPlan } from './labor-scheduling';

/**
 * A4 — plano de equipe sugerido para as próximas 2h, derivado do forecast de
 * ocupação vivo. Sem forecast (filial recém-criada, sem histórico) → null e o
 * chamador mostra estado vazio; nunca inventa escala.
 */
@Injectable()
export class LaborService {
  constructor(private readonly forecast: ForecastService) {}

  async plan(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<LaborPlan | null> {
    const occupancy = await this.forecast.latest(tenantId, branchId, now);
    if (!occupancy) return null;
    return buildLaborPlan(occupancy, { now });
  }
}
