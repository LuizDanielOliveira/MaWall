import {
  CanActivate,
  ConflictException,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';

@Injectable()
export class IfoodOrdersScopeGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly grants: IfoodProductionGrantsService,
  ) {}

  async canActivate(context: ExecutionContext) {
    if (this.config.get<string>('NODE_ENV') !== 'production') return true;
    const req = context.switchToHttp().getRequest<{
      user: JwtPayload;
      params: { id?: string; disputeId?: string };
    }>();
    const { user, params } = req;
    if (!params.id && !params.disputeId) return true; // scoped local list; no provider call
    const scope = { tenantId: user.tenantId, branchId: user.branchId ?? '' };
    const source = params.disputeId
      ? await this.prisma.channelOrderDispute.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId: scope.branchId,
            disputeId: params.disputeId,
          },
          select: { connectionId: true, externalId: true },
        })
      : await this.prisma.channelOrderLink.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId: scope.branchId,
            orderId: params.id,
          },
          select: { connectionId: true, externalId: true, merchantRef: true },
        });
    if (
      !source ||
      !(await this.grants.mayProcessOrder({ ...scope, ...source }))
    )
      throw new ConflictException({
        code: 'IFOOD_PRODUCTION_GRANT_REQUIRED',
        message: 'Pedido sem autorizacao vigente para esta fonte.',
      });
    return true;
  }
}
