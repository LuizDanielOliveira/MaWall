import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import { MetricsService } from './metrics.service';
import { PublicRoute } from '../auth/decorators/public-route.decorator';

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

@PublicRoute(
  'Scrape do Prometheus, que nao carrega sessao de usuario. Autenticado por ' +
    'METRICS_TOKEN com comparacao timing-safe em assertEnabledAndAuthorized.',
)
@Controller('metrics')
@SkipThrottle()
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  scrape(
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.assertEnabledAndAuthorized(authorization);
    response.setHeader(
      'content-type',
      'text/plain; version=0.0.4; charset=utf-8',
    );
    response.setHeader('cache-control', 'no-store');
    return this.metrics.renderPrometheus();
  }

  private assertEnabledAndAuthorized(authorization: string | undefined) {
    if (this.config.get<string>('METRICS_ENABLED', 'true') !== 'true') {
      throw new NotFoundException();
    }

    const configuredToken = this.config.get<string>('METRICS_TOKEN', '').trim();
    if (!configuredToken) {
      if (this.config.get<string>('NODE_ENV', 'development') === 'production') {
        // Em produção o endpoint falha fechado se o segredo não foi configurado.
        throw new NotFoundException();
      }
      return;
    }

    const providedToken = authorization?.match(/^Bearer (.+)$/i)?.[1] ?? '';
    if (!timingSafeEqual(digest(providedToken), digest(configuredToken))) {
      throw new NotFoundException();
    }
  }
}
