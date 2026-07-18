import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { PrismaService } from './prisma.service';
import { TenantContextService } from './tenant-context.service';

@Global()
@Module({
  providers: [TenantContextService, PrismaService],
  exports: [PrismaService, TenantContextService],
})
export class DatabaseModule implements NestModule {
  constructor(private readonly tenantContext: TenantContextService) {}

  configure(consumer: MiddlewareConsumer) {
    // Abre o contexto de tenant ANTES dos guards (middleware roda primeiro):
    // o JwtAuthGuard vincula o tenantId autenticado, e o tenant-guard do
    // PrismaService valida cada query dentro deste mesmo AsyncLocalStorage.
    consumer
      .apply((_req: Request, _res: Response, next: NextFunction) =>
        this.tenantContext.open(() => next()),
      )
      .forRoutes('{*splat}');
  }
}
