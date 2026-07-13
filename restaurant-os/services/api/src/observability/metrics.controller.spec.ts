import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

function config(values: Record<string, string>) {
  return {
    get: (key: string, fallback: string) => values[key] ?? fallback,
  } as ConfigService;
}

describe('MetricsController', () => {
  const response = () => ({ setHeader: jest.fn() }) as unknown as Response;

  it('fica disponível sem token apenas fora de produção', () => {
    const controller = new MetricsController(
      new MetricsService(),
      config({ NODE_ENV: 'development' }),
    );

    expect(controller.scrape(undefined, response())).toContain(
      'restaurant_os_process_uptime_seconds',
    );
  });

  it('falha fechado em produção quando o token não foi configurado', () => {
    const controller = new MetricsController(
      new MetricsService(),
      config({ NODE_ENV: 'production' }),
    );

    expect(() => controller.scrape(undefined, response())).toThrow(
      NotFoundException,
    );
  });

  it('usa bearer token em comparação constante quando configurado', () => {
    const token = 'a'.repeat(32);
    const controller = new MetricsController(
      new MetricsService(),
      config({ NODE_ENV: 'production', METRICS_TOKEN: token }),
    );

    expect(() => controller.scrape('Bearer errado', response())).toThrow(
      NotFoundException,
    );
    expect(controller.scrape(`Bearer ${token}`, response())).toContain(
      'restaurant_os_http_requests_total',
    );
  });
});
