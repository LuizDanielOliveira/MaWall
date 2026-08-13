import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export type RequestCorrelationContext = {
  requestId: string;
  traceId: string;
  spanId: string;
  traceFlags: string;
  traceparent: string;
};

const requestCorrelationStorage =
  new AsyncLocalStorage<RequestCorrelationContext>();

/** Read-only bridge used by the process logger without coupling it to Nest DI. */
export function currentRequestCorrelation():
  RequestCorrelationContext | undefined {
  return requestCorrelationStorage.getStore();
}

/**
 * Contexto de correlação por requisição. O AsyncLocalStorage preserva os IDs
 * através de promises/timers sem precisar transportar parâmetros por todo o
 * domínio. Não armazena usuário, tenant, headers ou qualquer dado pessoal.
 */
@Injectable()
export class RequestContextService {
  run<T>(context: RequestCorrelationContext, callback: () => T): T {
    return requestCorrelationStorage.run(context, callback);
  }

  current(): RequestCorrelationContext | undefined {
    return currentRequestCorrelation();
  }
}
