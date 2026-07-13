import {
  DEFAULT_OTEL_EXPORT_TIMEOUT_MS,
  DEFAULT_OTEL_SAMPLE_RATIO,
  DEFAULT_OTEL_SERVICE_NAME,
  resolveTelemetryConfig,
} from './telemetry-config';

describe('OpenTelemetry configuration', () => {
  const enabledEnvironment = {
    NODE_ENV: 'development',
    OTEL_ENABLED: 'true',
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://localhost:4318/v1/traces',
  };

  it('nasce desligado e não presume um collector local', () => {
    expect(resolveTelemetryConfig({})).toEqual({
      enabled: false,
      reason: 'disabled',
    });
    expect(resolveTelemetryConfig({ OTEL_ENABLED: 'true' })).toEqual({
      enabled: false,
      reason: 'missing-endpoint',
    });
  });

  it('aplica defaults limitados para serviço, amostragem e timeout', () => {
    expect(resolveTelemetryConfig(enabledEnvironment)).toEqual({
      enabled: true,
      endpoint: 'http://localhost:4318/v1/traces',
      serviceName: DEFAULT_OTEL_SERVICE_NAME,
      sampler: 'parentbased_traceidratio',
      sampleRatio: DEFAULT_OTEL_SAMPLE_RATIO,
      exportTimeoutMs: DEFAULT_OTEL_EXPORT_TIMEOUT_MS,
    });
  });

  it.each([
    ['ftp://collector/v1/traces', 'invalid-endpoint'],
    ['https://user:password@collector/v1/traces', 'invalid-endpoint'],
    ['https://collector/v1/traces?tenant=secret', 'invalid-endpoint'],
    ['not-an-endpoint', 'invalid-endpoint'],
  ])('rejeita endpoint inseguro %s sem expor seu valor', (endpoint, reason) => {
    expect(
      resolveTelemetryConfig({
        ...enabledEnvironment,
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: endpoint,
      }),
    ).toEqual({ enabled: false, reason });
  });

  it('exige TLS em produção, salvo opt-in explícito para rede privada', () => {
    expect(
      resolveTelemetryConfig({
        ...enabledEnvironment,
        NODE_ENV: 'production',
      }),
    ).toEqual({
      enabled: false,
      reason: 'insecure-production-endpoint',
    });

    expect(
      resolveTelemetryConfig({
        ...enabledEnvironment,
        NODE_ENV: 'production',
        OTEL_ALLOW_INSECURE_ENDPOINT: 'true',
      }).enabled,
    ).toBe(true);
  });

  it.each([
    [{ OTEL_TRACES_SAMPLER: 'always_on' }, 'invalid-sampler'],
    [{ OTEL_TRACES_SAMPLER_ARG: '1.01' }, 'invalid-sample-ratio'],
    [{ OTEL_TRACES_SAMPLER_ARG: 'NaN' }, 'invalid-sample-ratio'],
    [{ OTEL_EXPORTER_OTLP_TRACES_TIMEOUT: '999' }, 'invalid-export-timeout'],
    [{ OTEL_EXPORTER_OTLP_TRACES_TIMEOUT: '30001' }, 'invalid-export-timeout'],
    [{ OTEL_SERVICE_NAME: 'contains a space' }, 'invalid-service-name'],
  ])('falha seguro para limite inválido: %s', (override, reason) => {
    expect(
      resolveTelemetryConfig({ ...enabledEnvironment, ...override }),
    ).toEqual({ enabled: false, reason });
  });

  it('respeita o kill switch oficial do SDK', () => {
    expect(
      resolveTelemetryConfig({
        ...enabledEnvironment,
        OTEL_SDK_DISABLED: 'true',
      }),
    ).toEqual({ enabled: false, reason: 'sdk-disabled' });
  });
});
