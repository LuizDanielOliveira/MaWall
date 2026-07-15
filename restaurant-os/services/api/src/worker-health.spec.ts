import { workerReadiness } from './worker-health';

describe('workerReadiness', () => {
  it('requires both Kafka consumption and the Redis realtime effect', () => {
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'up',
        realtimeReady: true,
        backgroundReady: false,
      }),
    ).toBe(true);
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'up',
        realtimeReady: false,
        backgroundReady: true,
      }),
    ).toBe(false);
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'down',
        realtimeReady: true,
        backgroundReady: true,
      }),
    ).toBe(false);
  });

  it('uses BullMQ readiness for lane workers', () => {
    expect(
      workerReadiness({
        kafkaProfile: false,
        kafkaState: 'disabled',
        realtimeReady: false,
        backgroundReady: true,
      }),
    ).toBe(true);
  });
});
