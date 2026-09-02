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
 * A ponta de ESCRITA do mesmo storage, sem passar pelo Nest.
 *
 * Existe pela mesma razao que `currentRequestCorrelation` acima: quem precisa
 * ABRIR um escopo de correlacao nem sempre e um provider injetavel. O
 * `BackgroundJobProcessor` roda um job por execucao dentro do span
 * `background.<job>` e precisa que TODO log emitido la dentro carregue
 * `requestId`/`traceId` — e ele nao pode receber `RequestContextService` no
 * construtor sem deslocar por POSICAO as dependencias que os specs dele montam
 * a mao (regra ja escrita no proprio construtor daquele arquivo).
 *
 * `RequestContextService.run` delega para ca de proposito: um segundo
 * AsyncLocalStorage tornaria o logger cego para metade dos escopos, que e
 * exatamente o defeito (CACE-09, 02/09/2026) que esta funcao existe para fechar.
 */
export function runWithRequestCorrelation<T>(
  context: RequestCorrelationContext,
  callback: () => T,
): T {
  return requestCorrelationStorage.run(context, callback);
}

/**
 * Contexto de correlação por requisição. O AsyncLocalStorage preserva os IDs
 * através de promises/timers sem precisar transportar parâmetros por todo o
 * domínio. Não armazena usuário, tenant, headers ou qualquer dado pessoal.
 */
@Injectable()
export class RequestContextService {
  run<T>(context: RequestCorrelationContext, callback: () => T): T {
    return runWithRequestCorrelation(context, callback);
  }

  current(): RequestCorrelationContext | undefined {
    return currentRequestCorrelation();
  }
}
