import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PARTNER_SCOPES_METADATA } from './require-partner-scopes.decorator';
import type {
  PartnerAuthenticatedRequest,
  PartnerScope,
} from './partner-api.types';

@Injectable()
export class PartnerScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const required = this.reflector.getAllAndOverride<PartnerScope[]>(
      PARTNER_SCOPES_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (!required?.length) return true;

    const request = context
      .switchToHttp()
      .getRequest<PartnerAuthenticatedRequest>();
    if (!request.partner) {
      throw new UnauthorizedException('Credencial de aplicação ausente');
    }

    const granted = new Set(request.partner.scopes);
    if (!required.every((scope) => granted.has(scope))) {
      throw new ForbiddenException({
        type: 'https://restaurant-os.dev/problems/insufficient-scope',
        title: 'Escopo insuficiente',
        status: 403,
        detail: `A operação exige: ${required.join(', ')}.`,
      });
    }
    return true;
  }
}
