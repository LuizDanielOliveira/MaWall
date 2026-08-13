import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Logger,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { defer, lastValueFrom, of, throwError } from 'rxjs';
import { REQUEST_CORRELATION, type CorrelatedHttpRequest } from './correlation';
import { HttpObservabilityInterceptor } from './http-observability.interceptor';
import { MetricsService } from './metrics.service';
import { RequestContextService } from './request-context.service';

type TestRequest = CorrelatedHttpRequest & {
  method: string;
  route?: { path: string };
  originalUrl?: string;
};

function createContext(
  request: TestRequest,
  response: { statusCode: number; setHeader: jest.Mock },
) {
  class OrdersController {}
  const handler = function findOne() {};
  return {
    getType: () => 'http',
    getClass: () => OrdersController,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
}

describe('HttpObservabilityInterceptor', () => {
  let loggerSpy: jest.SpyInstance;
  let loggedMessage: unknown;

  beforeEach(() => {
    loggedMessage = undefined;
    loggerSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((message: unknown) => {
        loggedMessage = message;
      });
  });

  afterEach(() => loggerSpy.mockRestore());

  it('propaga correlação no contexto assíncrono, headers, métricas e log', async () => {
    const request = {
      method: 'GET',
      route: { path: '/orders/:id' },
      user: { tenantId: 'tenant-secret' },
      header: (name: string) =>
        name === 'x-request-id'
          ? '123e4567-e89b-42d3-a456-426614174000'
          : undefined,
    } as TestRequest;
    const response = { statusCode: 200, setHeader: jest.fn() };
    const requestContext = new RequestContextService();
    const metrics = new MetricsService();
    const config = {
      get: (key: string, fallback: string) =>
        key === 'APP_GIT_SHA'
          ? 'a'.repeat(40)
          : key === 'LOG_PSEUDONYM_KEY'
            ? 'k'.repeat(32)
            : fallback,
    } as ConfigService;
    const interceptor = new HttpObservabilityInterceptor(
      requestContext,
      metrics,
      config,
    );
    const next: CallHandler = {
      handle: () =>
        defer(() => {
          expect(requestContext.current()?.requestId).toBe(
            '123e4567-e89b-42d3-a456-426614174000',
          );
          return of({ ok: true });
        }),
    };

    await expect(
      lastValueFrom(
        interceptor.intercept(createContext(request, response), next),
      ),
    ).resolves.toEqual({ ok: true });

    expect(response.setHeader).toHaveBeenCalledWith(
      'x-request-id',
      '123e4567-e89b-42d3-a456-426614174000',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'traceparent',
      request[REQUEST_CORRELATION]?.traceparent,
    );
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_http_requests_total{method="GET",route="/orders/:id",status_code="200"} 1',
    );
    expect(loggerSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(loggedMessage)) as Record<string, unknown>;
    expect(logged).toEqual(
      expect.objectContaining({
        event: 'http.request.completed',
        requestId: '123e4567-e89b-42d3-a456-426614174000',
        route: '/orders/:id',
        statusCode: 200,
        releaseSha: 'a'.repeat(40),
        tenantRef: expect.stringMatching(/^[0-9a-f]{24}$/),
      }),
    );
    expect(String(loggedMessage)).not.toContain('tenant-secret');
  });

  it('classifica HttpException sem depender do exception filter', async () => {
    const request = {
      method: 'POST',
      route: { path: '/orders' },
      header: () => undefined,
    } as TestRequest;
    const response = { statusCode: 201, setHeader: jest.fn() };
    const metrics = new MetricsService();
    const interceptor = new HttpObservabilityInterceptor(
      new RequestContextService(),
      metrics,
      { get: () => 'false' } as unknown as ConfigService,
    );
    const next: CallHandler = {
      handle: () => throwError(() => new BadRequestException()),
    };

    await expect(
      lastValueFrom(
        interceptor.intercept(createContext(request, response), next),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_http_requests_total{method="POST",route="/orders",status_code="400"} 1',
    );
  });

  it('usa fallback estável e nunca transforma IDs reais em labels', async () => {
    const request = {
      method: 'GET',
      originalUrl: '/api/orders/customer-secret-id-123',
      header: () => undefined,
    } as TestRequest;
    const response = { statusCode: 200, setHeader: jest.fn() };
    const metrics = new MetricsService();
    const interceptor = new HttpObservabilityInterceptor(
      new RequestContextService(),
      metrics,
      { get: () => 'false' } as unknown as ConfigService,
    );

    await lastValueFrom(
      interceptor.intercept(createContext(request, response), {
        handle: () => of({ ok: true }),
      }),
    );

    const output = metrics.renderPrometheus();
    expect(output).toContain('route="OrdersController.findOne"');
    expect(output).not.toContain('customer-secret-id-123');
  });
});
