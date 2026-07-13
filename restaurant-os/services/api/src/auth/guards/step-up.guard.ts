import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedRequest } from '../auth.types';

@Injectable()
export class StepUpGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const payload = request.user;
    if (!payload?.sub || !request.authUser) {
      throw new UnauthorizedException('Usuário não autenticado.');
    }

    const verifiedAt = payload.mfaVerifiedAt;
    const amr = payload.amr;
    const now = Math.floor(Date.now() / 1000);
    const ttl = this.configService.get<number>('MFA_STEP_UP_TTL_SECONDS', 300);
    const validTimestamp =
      typeof verifiedAt === 'number' &&
      Number.isInteger(verifiedAt) &&
      verifiedAt <= now + 30 &&
      verifiedAt > now - ttl;
    const usedMfa = Array.isArray(amr) && amr.includes('mfa');

    if (!validTimestamp || !usedMfa) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'MFA_STEP_UP_REQUIRED',
        message: 'Confirme o segundo fator para realizar esta ação.',
      });
    }

    return true;
  }
}
