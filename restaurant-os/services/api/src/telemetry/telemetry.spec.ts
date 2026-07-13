import { startTelemetry, type TelemetryDependencies } from './telemetry';

describe('OpenTelemetry runtime', () => {
  const environment = {
    OTEL_ENABLED: 'true',
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://collector.internal/v1/traces',
  };

  it('não constrói SDK quando está desligado', () => {
    const createSdk = jest.fn();
    const log = jest.fn();

    const telemetry = startTelemetry({}, { createSdk, log });

    expect(telemetry.enabled).toBe(false);
    expect(telemetry.reason).toBe('disabled');
    expect(createSdk).not.toHaveBeenCalled();
  });

  it('inicia e encerra o SDK exatamente uma vez', async () => {
    const start = jest.fn();
    const shutdown = jest.fn().mockResolvedValue(undefined);
    const createSdk: NonNullable<TelemetryDependencies['createSdk']> = jest
      .fn()
      .mockReturnValue({ start, shutdown });
    const log = jest.fn();

    const telemetry = startTelemetry(environment, { createSdk, log });
    await Promise.all([telemetry.shutdown(), telemetry.shutdown()]);

    expect(telemetry.enabled).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(shutdown).toHaveBeenCalledTimes(1);
    expect(createSdk).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: 'https://collector.internal/v1/traces',
        serviceName: 'restaurant-os-api',
      }),
    );
  });

  it('degrada sem bloquear a API e sem registrar segredo em falha de start', () => {
    const log = jest.fn();
    const createSdk = jest.fn(() => {
      throw new Error('Bearer top-secret at collector.internal');
    });

    const telemetry = startTelemetry(environment, { createSdk, log });

    expect(telemetry).toEqual(
      expect.objectContaining({ enabled: false, reason: 'startup-failed' }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('top-secret');
    expect(JSON.stringify(log.mock.calls)).not.toContain('collector.internal');
  });
});
