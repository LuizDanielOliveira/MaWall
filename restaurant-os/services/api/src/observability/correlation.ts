import { randomBytes, randomUUID } from 'node:crypto';
import type { RequestCorrelationContext } from './request-context.service';

const SAFE_REQUEST_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-hjkmnp-tv-z]{26}|[0-9a-f]{32,64})$/i;
const TRACEPARENT_V00 = /^00-([0-9a-f]{32})-([0-9a-f]{16})-(00|01)$/i;
const ZERO_TRACE_ID = '00000000000000000000000000000000';
const ZERO_SPAN_ID = '0000000000000000';

export const REQUEST_CORRELATION = Symbol('request-correlation');

export type CorrelatedHttpRequest = {
  [REQUEST_CORRELATION]?: RequestCorrelationContext;
  header(name: string): string | undefined;
};

export type ActiveSpanCorrelation = {
  traceId: string;
  spanId: string;
  traceFlags: number;
};

function randomHex(bytes: number) {
  return randomBytes(bytes).toString('hex');
}

export function safeRequestId(value: string | undefined) {
  const candidate = value?.trim();
  return candidate && SAFE_REQUEST_ID.test(candidate)
    ? candidate
    : randomUUID();
}

export function parseTraceparent(value: string | undefined) {
  const match = value?.trim().match(TRACEPARENT_V00);
  if (!match || match[1] === ZERO_TRACE_ID || match[2] === ZERO_SPAN_ID) {
    return null;
  }

  return {
    traceId: match[1].toLowerCase(),
    parentSpanId: match[2].toLowerCase(),
    traceFlags: match[3].toLowerCase(),
  };
}

/**
 * Aceita somente traceparent W3C v00 válido. Quando o OTel está ativo, reutiliza
 * o contexto do span HTTP local; sem SDK, continua o pai com um span local.
 */
export function createRequestCorrelation(
  requestIdHeader: string | undefined,
  traceparentHeader: string | undefined,
  activeSpan?: ActiveSpanCorrelation,
): RequestCorrelationContext {
  const upstream = parseTraceparent(traceparentHeader);
  let traceId: string;
  let spanId: string;
  let traceFlags: string;
  if (
    activeSpan &&
    /^[0-9a-f]{32}$/i.test(activeSpan.traceId) &&
    activeSpan.traceId !== ZERO_TRACE_ID &&
    /^[0-9a-f]{16}$/i.test(activeSpan.spanId) &&
    activeSpan.spanId !== ZERO_SPAN_ID &&
    Number.isInteger(activeSpan.traceFlags) &&
    activeSpan.traceFlags >= 0
  ) {
    traceId = activeSpan.traceId.toLowerCase();
    spanId = activeSpan.spanId.toLowerCase();
    traceFlags = (activeSpan.traceFlags & 1) === 1 ? '01' : '00';
  } else {
    traceId = upstream?.traceId ?? randomHex(16);
    spanId = randomHex(8);
    traceFlags = upstream?.traceFlags ?? '00';
  }

  return {
    requestId: safeRequestId(requestIdHeader),
    traceId,
    spanId,
    traceFlags,
    traceparent: `00-${traceId}-${spanId}-${traceFlags}`,
  };
}
