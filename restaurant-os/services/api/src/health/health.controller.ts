import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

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
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'unavailable',
      });
    }

    return {
      status: 'ok',
      service: 'restaurant-os-api',
      database: 'connected',
      timestamp: new Date().toISOString(),
    };
  }
}
