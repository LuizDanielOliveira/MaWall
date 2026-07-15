import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { PartnerAuthenticatedRequest } from './partner-api.types';

export const CurrentPartner = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<PartnerAuthenticatedRequest>().partner,
);
