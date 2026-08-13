import { ConfigService } from '@nestjs/config';
import { OutboxPublishedObserver } from '../../domain-events/outbox-published.observer';
import type { InitiativeMonitor } from '../initiative/initiative.monitor';
import type { OutcomeMonitor } from '../outcomes/outcome.monitor';
import { EventCognitionService } from './event-cognition.service';

const DEBOUNCE_MS = 1_000;
const COOLDOWN_MS = 10_000;

function buildConfig(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    NODE_ENV: 'test',
    AI_MODE: 'autonomous',
    AI_PROVIDER: 'openai',
    OUTCOME_MONITOR_ENABLED: 'true',
    INITIATIVE_MONITOR_ENABLED: 'true',
    INITIATIVE_ROLLOUT_ENABLED: 'true',
    EVENT_COGNITION_ENABLED: 'true',
    EVENT_COGNITION_DEBOUNCE_MS: DEBOUNCE_MS,
    EVENT_COGNITION_COOLDOWN_MS: COOLDOWN_MS,
    ...overrides,
  };
  return {
    get: (key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
  } as unknown as ConfigService;
}

function buildService(overrides: Record<string, unknown> = {}) {
  const observer = new OutboxPublishedObserver();
  const outcomeMonitor = { tick: jest.fn().mockResolvedValue(undefined) };
  const initiativeMonitor = { tick: jest.fn().mockResolvedValue(undefined) };
  const service = new EventCognitionService(
    buildConfig(overrides),
    observer,
    outcomeMonitor as unknown as OutcomeMonitor,
    initiativeMonitor as unknown as InitiativeMonitor,
  );
  return { service, observer, outcomeMonitor, initiativeMonitor };
}

function publishedEvent(eventType: string) {
  return {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    aggregateType: 'Order',
    eventType,
  };
}

describe('EventCognitionService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('antecipa outcome e initiative apos evento de pedido, respeitando o debounce', () => {
    const { service, observer, outcomeMonitor, initiativeMonitor } =
      buildService();
    service.onModuleInit();

    observer.notify([publishedEvent('order.created')]);

    expect(outcomeMonitor.tick).not.toHaveBeenCalled();
    jest.advanceTimersByTime(DEBOUNCE_MS - 1);
    expect(outcomeMonitor.tick).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(outcomeMonitor.tick).toHaveBeenCalledTimes(1);
    expect(initiativeMonitor.tick).toHaveBeenCalledTimes(1);

    service.onModuleDestroy();
  });

  it('agrupa uma rajada de eventos em um unico tick por alvo', () => {
    const { service, observer, outcomeMonitor } = buildService();
    service.onModuleInit();

    for (let i = 0; i < 25; i += 1) {
      observer.notify([publishedEvent('order.created')]);
    }
    jest.advanceTimersByTime(DEBOUNCE_MS);

    expect(outcomeMonitor.tick).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
  });

  it('respeita o cooldown: novo evento dentro da janela dispara so na borda', () => {
    const { service, observer, outcomeMonitor } = buildService();
    service.onModuleInit();

    observer.notify([publishedEvent('bill.closed')]);
    jest.advanceTimersByTime(DEBOUNCE_MS);
    expect(outcomeMonitor.tick).toHaveBeenCalledTimes(1);

    // Ainda dentro do cooldown do primeiro disparo.
    jest.advanceTimersByTime(2_000);
    observer.notify([publishedEvent('bill.closed')]);
    jest.advanceTimersByTime(DEBOUNCE_MS);
    expect(outcomeMonitor.tick).toHaveBeenCalledTimes(1);

    // Na borda do cooldown o disparo pendente acontece — o evento nao se perde.
    jest.advanceTimersByTime(COOLDOWN_MS);
    expect(outcomeMonitor.tick).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });

  it('mapeia estoque so para initiative e caixa so para outcome', () => {
    const { service, observer, outcomeMonitor, initiativeMonitor } =
      buildService();
    service.onModuleInit();

    observer.notify([publishedEvent('stock.adjusted')]);
    jest.advanceTimersByTime(DEBOUNCE_MS);
    expect(initiativeMonitor.tick).toHaveBeenCalledTimes(1);
    expect(outcomeMonitor.tick).not.toHaveBeenCalled();

    jest.advanceTimersByTime(COOLDOWN_MS);
    observer.notify([publishedEvent('cash_movement.recorded')]);
    jest.advanceTimersByTime(DEBOUNCE_MS);
    expect(outcomeMonitor.tick).toHaveBeenCalledTimes(1);
    expect(initiativeMonitor.tick).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
  });

  it('ignora eventos fora da taxonomia de cognicao', () => {
    const { service, observer, outcomeMonitor, initiativeMonitor } =
      buildService();
    service.onModuleInit();

    observer.notify([publishedEvent('tenant.provisioned')]);
    jest.advanceTimersByTime(DEBOUNCE_MS + COOLDOWN_MS);

    expect(outcomeMonitor.tick).not.toHaveBeenCalled();
    expect(initiativeMonitor.tick).not.toHaveBeenCalled();
    service.onModuleDestroy();
  });

  it('desligado por flag nao assina o observer', () => {
    const { service, observer, outcomeMonitor } = buildService({
      EVENT_COGNITION_ENABLED: 'false',
    });
    service.onModuleInit();

    observer.notify([publishedEvent('order.created')]);
    jest.advanceTimersByTime(DEBOUNCE_MS + COOLDOWN_MS);

    expect(outcomeMonitor.tick).not.toHaveBeenCalled();
    service.onModuleDestroy();
  });

  it('AI_MODE=off nao assina nem dispara mesmo com event cognition true', () => {
    const { service, observer, outcomeMonitor, initiativeMonitor } =
      buildService({ AI_MODE: 'off' });
    service.onModuleInit();

    observer.notify([publishedEvent('order.created')]);
    jest.advanceTimersByTime(DEBOUNCE_MS + COOLDOWN_MS);

    expect(outcomeMonitor.tick).not.toHaveBeenCalled();
    expect(initiativeMonitor.tick).not.toHaveBeenCalled();
    service.onModuleDestroy();
  });

  it('shadow permite somente outcome e nunca acorda iniciativa', () => {
    const { service, observer, outcomeMonitor, initiativeMonitor } =
      buildService({ AI_MODE: 'shadow' });
    service.onModuleInit();

    observer.notify([publishedEvent('order.created')]);
    jest.advanceTimersByTime(DEBOUNCE_MS);

    expect(outcomeMonitor.tick).toHaveBeenCalledTimes(1);
    expect(initiativeMonitor.tick).not.toHaveBeenCalled();
    service.onModuleDestroy();
  });

  it('destroy cancela disparos pendentes e para de escutar', () => {
    const { service, observer, outcomeMonitor } = buildService();
    service.onModuleInit();

    observer.notify([publishedEvent('order.created')]);
    service.onModuleDestroy();
    jest.advanceTimersByTime(DEBOUNCE_MS + COOLDOWN_MS);

    expect(outcomeMonitor.tick).not.toHaveBeenCalled();
  });
});
