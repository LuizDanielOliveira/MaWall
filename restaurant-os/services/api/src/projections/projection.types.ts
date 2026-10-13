import type { EventStoreEntry, Prisma } from '@prisma/client';

/** Persisted event. globalSequence is allocation order, never a commit fence. */
export type StoredEvent = EventStoreEntry;

/**
 * Contrato de uma projeção (read model). Handlers DEVEM ser idempotentes:
 * aplicar o mesmo evento duas vezes não pode mudar o estado final, porque o
 * rebuild relê o log inteiro do zero.
 *
 * - `name`: id estável usado no ProjectionCheckpoint.
 * - `aggregateTypes`: assinatura persistida; alterar exige rebuild explícito.
 * - `handle`: aplica UM evento ao read model dentro da transação dada.
 * - `reset`: zera as tabelas do read model (chamado pelo rebuild).
 */
export interface Projection {
  readonly name: string;
  readonly aggregateTypes?: readonly string[];
  handle(event: StoredEvent, tx: Prisma.TransactionClient): Promise<void>;
  reset(tx: Prisma.TransactionClient): Promise<void>;
}
