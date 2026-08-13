import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  shouldRunEventCognition,
  shouldRunInitiativeMonitor,
  shouldRunOutcomeMonitor,
} from '../../config/runtime-flags';
import {
  OutboxPublishedObserver,
  type PublishedDomainEvent,
} from '../../domain-events/outbox-published.observer';
import { InitiativeMonitor } from '../initiative/initiative.monitor';
import { OutcomeMonitor } from '../outcomes/outcome.monitor';

type CognitionTarget = 'outcome' | 'initiative';

/**
 * Quais eventos de domínio acordam qual ciclo de cognição. Prefixos seguem a
 * taxonomia de `domain-events/event-topics.ts`. Pattern (mineração 30min) e
 * consolidation (6h) continuam apenas agendados: são varreduras pesadas cujo
 * valor não muda evento a evento.
 */
const EVENT_TARGETS: Array<[prefix: string, targets: CognitionTarget[]]> = [
  ['order.', ['outcome', 'initiative']],
  ['bill.', ['outcome']],
  ['table_session.', ['outcome', 'initiative']],
  ['kitchen.', ['outcome', 'initiative']],
  ['bar.', ['outcome', 'initiative']],
  ['cash_register.', ['outcome']],
  ['cash_movement.', ['outcome']],
  ['stock.', ['initiative']],
  ['inventory.', ['initiative']],
];

interface TargetState {
  timer: NodeJS.Timeout | null;
  lastTriggeredAt: number;
}

/**
 * A1 do plano Sinapse Evolução: cognição dirigida por evento.
 *
 * Assina o OutboxPublishedObserver (pós-commit por construção) e antecipa o
 * tick dos monitores relevantes em segundos, em vez de esperar o próximo
 * intervalo. Os timers dos monitores viram heartbeat de fallback — nada foi
 * removido do caminho determinístico: tick() continua leader-locked e
 * reentrância-protegido, então um disparo antecipado é sempre seguro.
 *
 * Debounce (trailing) agrupa a rajada de eventos de um serviço movimentado em
 * UM tick; o cooldown garante distância mínima entre ticks disparados por
 * evento. Eventos que chegam durante o cooldown não se perdem: o timer
 * pendente dispara na borda do cooldown.
 */
@Injectable()
export class EventCognitionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventCognitionService.name);
  private unsubscribe: (() => void) | null = null;
  private readonly states: Record<CognitionTarget, TargetState> = {
    outcome: { timer: null, lastTriggeredAt: 0 },
    initiative: { timer: null, lastTriggeredAt: 0 },
  };

  constructor(
    private readonly configService: ConfigService,
    private readonly observer: OutboxPublishedObserver,
    private readonly outcomeMonitor: OutcomeMonitor,
    private readonly initiativeMonitor: InitiativeMonitor,
  ) {}

  onModuleInit() {
    if (!shouldRunEventCognition(this.configService)) {
      this.logger.log('Cognição por evento inativa neste processo');
      return;
    }
    this.unsubscribe = this.observer.subscribe((events) =>
      this.onPublished(events),
    );
    this.logger.log(
      `Cognição por evento ativa (debounce=${this.debounceMs()}ms, cooldown=${this.cooldownMs()}ms)`,
    );
  }

  onModuleDestroy() {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const state of Object.values(this.states)) {
      if (state.timer) clearTimeout(state.timer);
      state.timer = null;
    }
  }

  onPublished(events: readonly PublishedDomainEvent[]): void {
    const targets = new Set<CognitionTarget>();
    for (const event of events) {
      const match = EVENT_TARGETS.find(([prefix]) =>
        event.eventType.startsWith(prefix),
      );
      if (!match) continue;
      for (const target of match[1]) targets.add(target);
    }
    for (const target of targets) {
      if (
        (target === 'outcome' &&
          !shouldRunOutcomeMonitor(this.configService)) ||
        (target === 'initiative' &&
          !shouldRunInitiativeMonitor(this.configService))
      ) {
        continue;
      }
      this.scheduleTrigger(target);
    }
  }

  /** Um único disparo pendente por alvo: max(debounce, resto do cooldown). */
  private scheduleTrigger(target: CognitionTarget): void {
    const state = this.states[target];
    if (state.timer) return;

    const now = Date.now();
    const cooldownRemaining = Math.max(
      0,
      state.lastTriggeredAt + this.cooldownMs() - now,
    );
    const delay = Math.max(this.debounceMs(), cooldownRemaining);

    state.timer = setTimeout(() => {
      state.timer = null;
      state.lastTriggeredAt = Date.now();
      void this.runTick(target);
    }, delay);
    state.timer.unref?.();
  }

  private async runTick(target: CognitionTarget): Promise<void> {
    try {
      if (target === 'outcome') await this.outcomeMonitor.tick();
      else await this.initiativeMonitor.tick();
    } catch {
      // tick() já reporta as próprias falhas; aqui só garantimos que o
      // caminho por evento nunca derruba o processo.
    }
  }

  private debounceMs(): number {
    return this.configService.get<number>('EVENT_COGNITION_DEBOUNCE_MS', 5_000);
  }

  private cooldownMs(): number {
    return this.configService.get<number>(
      'EVENT_COGNITION_COOLDOWN_MS',
      60_000,
    );
  }
}
