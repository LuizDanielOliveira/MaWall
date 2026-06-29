import type { EventStoreEntry, Prisma } from '@prisma/client';

/** Um evento lido do event store, na ordem total (globalSequence). */
export type StoredEvent = EventStoreEntry;

/**
 * Contrato de uma projeção (read model). Handlers DEVEM ser idempotentes:
 * aplicar o mesmo evento duas vezes não pode mudar o estado final, porque o
 * rebuild relê o log inteiro do zero.
 *
 * - `name`: id estável usado no ProjectionCheckpoint.
 * - `aggregateTypes`: filtra quais streams interessam (otimização de leitura).
 * - `handle`: aplica UM evento ao read model dentro da transação dada.
 * - `reset`: zera as tabelas do read model (chamado pelo rebuild).
 */
export interface Projection {
  readonly name: string;
  readonly aggregateTypes?: readonly string[];
  handle(event: StoredEvent, tx: Prisma.TransactionClient): Promise<void>;
  reset(tx: Prisma.TransactionClient): Promise<void>;
}
