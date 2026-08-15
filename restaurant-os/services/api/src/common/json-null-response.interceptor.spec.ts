import { lastValueFrom, of } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { JsonNullResponseInterceptor } from './json-null-response.interceptor';

/**
 * Regressao das telas de Caixa/Conta com conta recem-provisionada: o adapter
 * Express transforma `return null` em corpo VAZIO, que o cliente web trata
 * (corretamente, fail-closed) como resposta truncada — e a tela inteira
 * degrada para "Dados indisponiveis" com a API saudavel. Este interceptor
 * garante que `null` legitimo trafega como o literal JSON `null`.
 */
describe('JsonNullResponseInterceptor', () => {
  const interceptor = new JsonNullResponseInterceptor();

  function httpContext(response: { type: jest.Mock }) {
    return {
      getType: () => 'http',
      switchToHttp: () => ({ getResponse: () => response }),
    } as unknown as ExecutionContext;
  }

  function handlerOf(value: unknown): CallHandler {
    return { handle: () => of(value) };
  }

  it('maps a null handler result to the JSON literal with explicit content type', async () => {
    const response = { type: jest.fn() };

    const body = await lastValueFrom(
      interceptor.intercept(httpContext(response), handlerOf(null)),
    );

    expect(body).toBe('null');
    expect(response.type).toHaveBeenCalledWith('application/json');
  });

  it('passes real payloads through untouched', async () => {
    const response = { type: jest.fn() };
    const payload = { cashRegister: { id: 'cash-1' } };

    const body = await lastValueFrom(
      interceptor.intercept(httpContext(response), handlerOf(payload)),
    );

    expect(body).toBe(payload);
    expect(response.type).not.toHaveBeenCalled();
  });

  it('leaves undefined (void handlers / 204) untouched', async () => {
    const response = { type: jest.fn() };

    const body = await lastValueFrom(
      interceptor.intercept(httpContext(response), handlerOf(undefined)),
    );

    expect(body).toBeUndefined();
    expect(response.type).not.toHaveBeenCalled();
  });

  it('does not rewrite non-http execution contexts', async () => {
    const context = {
      getType: () => 'ws',
    } as unknown as ExecutionContext;

    const body = await lastValueFrom(
      interceptor.intercept(context, handlerOf(null)),
    );

    expect(body).toBeNull();
  });
});
