import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class PartnerProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const source =
      exception instanceof HttpException ? exception.getResponse() : null;
    const objectSource = isRecord(source) ? source : null;
    const detail =
      status >= 500
        ? 'A requisição não pôde ser concluída.'
        : (messageOf(source) ?? HttpStatus[status] ?? 'Erro HTTP');
    const requestId = response.getHeader('x-request-id');

    response
      .status(status)
      .type('application/problem+json')
      .send({
        type:
          typeof objectSource?.type === 'string'
            ? objectSource.type
            : `https://restaurant-os.dev/problems/http-${status}`,
        title:
          typeof objectSource?.title === 'string'
            ? objectSource.title
            : (HttpStatus[status] ?? 'Erro HTTP'),
        status,
        detail,
        instance: request.originalUrl,
        ...(typeof objectSource?.code === 'string'
          ? { code: objectSource.code.slice(0, 80) }
          : {}),
        ...(typeof objectSource?.limit === 'number' ||
        objectSource?.limit === null
          ? { limit: objectSource.limit }
          : {}),
        ...(typeof objectSource?.remaining === 'number' ||
        objectSource?.remaining === null
          ? { remaining: objectSource.remaining }
          : {}),
        ...(requestId ? { requestId: String(requestId) } : {}),
      });
  }
}

function messageOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (!isRecord(value)) return null;
  if (typeof value.detail === 'string') return value.detail;
  if (typeof value.message === 'string') return value.message;
  if (Array.isArray(value.message)) return value.message.join('; ');
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
