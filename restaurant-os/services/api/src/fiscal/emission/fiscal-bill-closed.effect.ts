import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { BillEventType } from '../../bills/bill-events';
import type { PublishableOutboxEvent } from '../../domain-events/domain-events.types';
import { IntegrationEventEffectsRegistry } from '../../domain-events/integration-event-effects.registry';
import { FiscalEmissionService } from './fiscal-emission.service';

export const FISCAL_BILL_CLOSED_EFFECT = 'fiscal-issue-v1';

/**
 * O OUVINTE DO FECHAMENTO (nota fiscal, passo F3): ouve `bill.closed` no
 * relay do outbox, em vez de mexer no fechamento da conta. O fechamento
 * continua com um escritor so (`closeBillWithin`), e o evento so chega aqui
 * depois do commit: conta que reverteu nunca vira nota.
 *
 * O efeito so poe a conta no job `fiscal.issue` (o envio a SEFAZ pode levar
 * 30 s e nao pode segurar o relay), e nunca lanca: um erro aqui deixaria o
 * evento sem publicar para todos os outros efeitos. O que a fila perder, a
 * passada agendada acha.
 */
@Injectable()
export class FiscalBillClosedEffect implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly effects: IntegrationEventEffectsRegistry,
    private readonly emission: FiscalEmissionService,
  ) {}

  onModuleInit() {
    this.effects.register(FISCAL_BILL_CLOSED_EFFECT, (event) =>
      this.handle(event),
    );
  }

  onModuleDestroy() {
    this.effects.unregister(FISCAL_BILL_CLOSED_EFFECT);
  }

  async handle(event: PublishableOutboxEvent): Promise<void> {
    if (
      event.aggregateType !== 'Bill' ||
      event.eventType !== BillEventType.Closed
    ) {
      return;
    }
    await this.emission.onBillClosed({
      tenantId: event.tenantId,
      branchId: event.branchId,
      payload: event.payload,
    });
  }
}
