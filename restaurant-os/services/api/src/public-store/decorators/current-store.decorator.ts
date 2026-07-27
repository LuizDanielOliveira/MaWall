import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { ResolvedStore } from '../public-store-resolver.service';
import type { StoreRequest } from '../public-store.guard';

/**
 * A loja resolvida pelo `PublicStoreGuard`.
 *
 * O handler NUNCA lê o slug do parâmetro de rota por conta própria: se lesse,
 * existiriam dois caminhos para descobrir de qual restaurante é a requisição, e
 * só um deles passou pelo `bindTenant`.
 */
export const CurrentStore = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ResolvedStore => {
    const request = context.switchToHttp().getRequest<StoreRequest>();
    if (!request.store) {
      throw new Error('PublicStoreGuard nao rodou antes do handler');
    }
    return request.store;
  },
);
