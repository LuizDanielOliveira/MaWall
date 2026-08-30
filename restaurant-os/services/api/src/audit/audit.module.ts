import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AuditActorContextService } from './audit-actor-context.service';
import { AuditLogService } from './audit.service';
import { PlatformReadAuditService } from './platform-read-audit.service';

@Global()
@Module({
  providers: [
    AuditActorContextService,
    AuditLogService,
    PlatformReadAuditService,
  ],
  exports: [
    AuditActorContextService,
    AuditLogService,
    PlatformReadAuditService,
  ],
})
export class AuditModule implements NestModule {
  constructor(private readonly actorContext: AuditActorContextService) {}

  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((_req: Request, _res: Response, next: NextFunction) =>
        this.actorContext.open(() => next()),
      )
      .forRoutes('{*splat}');
  }
}
