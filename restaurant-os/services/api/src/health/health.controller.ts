import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { performance } from 'node:perf_hooks';
import { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../observability/metrics.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

  /** Liveness: responde sem tocar no banco (barato, para load balancers). */
  @Get()
  check() {
    return {
      status: 'ok',
      service: 'restaurant-os-api',
      timestamp: new Date().toISOString(),
    };
  }

  /** Readiness: confirma a conexão com o banco. */
  @Get('ready')
  async ready() {
    const startedAt = performance.now();
    const timeoutMs = this.config.get<number>(
      'HEALTH_DATABASE_TIMEOUT_MS',
      2_000,
    );
    try {
      await this.withTimeout(this.prisma.$queryRaw`SELECT 1`, timeoutMs);
    } catch {
      this.metrics.observeDependency(
        'database',
        false,
        (performance.now() - startedAt) / 1000,
      );
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'unavailable',
      });
    }

    const durationMs = performance.now() - startedAt;
    this.metrics.observeDependency('database', true, durationMs / 1000);

    return {
      status: 'ok',
      service: 'restaurant-os-api',
      database: 'connected',
      checks: {
        database: {
          status: 'up',
          durationMs: Number(durationMs.toFixed(2)),
        },
      },
      timestamp: new Date().toISOString(),
    };
  }

  private async withTimeout<T>(operation: Promise<T>, timeoutMs: number) {
    let timeout: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('database readiness timeout')),
            timeoutMs,
          );
          timeout.unref();
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
}
