import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export type RequestCorrelationContext = {
  requestId: string;
  traceId: string;
  spanId: string;
  traceFlags: string;
  traceparent: string;
};

/**
 * Contexto de correlação por requisição. O AsyncLocalStorage preserva os IDs
 * através de promises/timers sem precisar transportar parâmetros por todo o
 * domínio. Não armazena usuário, tenant, headers ou qualquer dado pessoal.
 */
@Injectable()
export class RequestContextService {
  private readonly storage = new AsyncLocalStorage<RequestCorrelationContext>();

  run<T>(context: RequestCorrelationContext, callback: () => T): T {
    return this.storage.run(context, callback);
  }

  current(): RequestCorrelationContext | undefined {
    return this.storage.getStore();
  }
}
