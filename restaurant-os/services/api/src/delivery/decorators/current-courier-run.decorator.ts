import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type {
  CourierRunContext,
  CourierRunRequest,
} from '../courier-link.guard';

/**
 * A corrida resolvida pelo `CourierLinkGuard`.
 *
 * O handler NUNCA le o token do parametro de rota por conta propria: se
 * lesse, existiriam dois caminhos para descobrir de qual entregador e a
 * requisicao, e so um deles passou pelo `bindCourierRunTenant`.
 */
export const CurrentCourierRun = createParamDecorator(
  (_data: unknown, context: ExecutionContext): CourierRunContext => {
    const request = context.switchToHttp().getRequest<CourierRunRequest>();
    if (!request.courierRun) {
      throw new Error('CourierLinkGuard nao rodou antes do handler');
    }
    return request.courierRun;
  },
);
