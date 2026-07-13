import {
  ROOT_CONTEXT,
  TraceFlags,
  isSpanContextValid,
  trace,
  type Context,
  type SpanContext,
} from '@opentelemetry/api';
import { parseTraceparent } from '../observability/correlation';

export function formatTraceparent(spanContext: SpanContext | undefined) {
  if (!spanContext || !isSpanContextValid(spanContext)) return null;
  const flags =
    (spanContext.traceFlags & TraceFlags.SAMPLED) !== 0 ? '01' : '00';
  return `00-${spanContext.traceId}-${spanContext.spanId}-${flags}`;
}

export function activeTraceparent() {
  return formatTraceparent(trace.getActiveSpan()?.spanContext());
}

export function traceparentFromMetadata(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }
  const value = (metadata as Record<string, unknown>).traceparent;
  if (typeof value !== 'string') return null;
  const parsed = parseTraceparent(value);
  return parsed
    ? `00-${parsed.traceId}-${parsed.parentSpanId}-${parsed.traceFlags}`
    : null;
}

export function remoteParentContext(
  traceparent: string | null,
): Context | null {
  const parsed = parseTraceparent(traceparent ?? undefined);
  if (!parsed) return null;
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: parsed.traceId,
    spanId: parsed.parentSpanId,
    traceFlags:
      parsed.traceFlags === '01' ? TraceFlags.SAMPLED : TraceFlags.NONE,
    isRemote: true,
  });
}
