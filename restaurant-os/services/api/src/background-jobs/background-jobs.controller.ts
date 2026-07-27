import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { BackgroundJobsService } from './background-jobs.service';

@PublicRoute(
  'Sonda de saude da fila, lida pelo orquestrador para decidir reinicio. ' +
    'Responde apenas modo/pronto/motivo, sem URL, credencial, payload ou tenant.',
)
@Controller('health/background-jobs')
export class BackgroundJobsController {
  constructor(private readonly backgroundJobs: BackgroundJobsService) {}

  /** Estado operacional sem URL, credencial, payload ou identificador de tenant. */
  @Get()
  status(@Res({ passthrough: true }) response: Response) {
    const status = this.backgroundJobs.status();
    const unsafeProductionFallback =
      status.reason === 'production-missing-redis' ||
      status.reason === 'production-inline-blocked';
    const degraded =
      (status.mode === 'queue' && !status.ready) || unsafeProductionFallback;
    response.status(degraded ? 503 : 200);
    response.setHeader('cache-control', 'no-store');
    return status;
  }
}
