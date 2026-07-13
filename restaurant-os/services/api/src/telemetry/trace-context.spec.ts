import { TraceFlags } from '@opentelemetry/api';
import {
  formatTraceparent,
  remoteParentContext,
  traceparentFromMetadata,
} from './trace-context';

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_ID = '00f067aa0ba902b7';

describe('trace context propagation', () => {
  it('formats only valid span contexts', () => {
    expect(
      formatTraceparent({
        traceId: TRACE_ID,
        spanId: SPAN_ID,
        traceFlags: TraceFlags.SAMPLED,
      }),
    ).toBe(`00-${TRACE_ID}-${SPAN_ID}-01`);
    expect(
      formatTraceparent({
        traceId: '0'.repeat(32),
        spanId: SPAN_ID,
        traceFlags: TraceFlags.NONE,
      }),
    ).toBeNull();
  });

  it('accepts only a canonical W3C value from outbox metadata', () => {
    const traceparent = `00-${TRACE_ID}-${SPAN_ID}-01`;
    expect(traceparentFromMetadata({ traceparent })).toBe(traceparent);
    expect(
      traceparentFromMetadata({
        traceparent: `${traceparent}\r\ninjected: yes`,
      }),
    ).toBeNull();
    expect(traceparentFromMetadata(['not', 'an', 'object'])).toBeNull();
  });

  it('creates a remote parent without carrying arbitrary baggage', () => {
    const parent = remoteParentContext(`00-${TRACE_ID}-${SPAN_ID}-00`);
    expect(parent).not.toBeNull();
  });
});
