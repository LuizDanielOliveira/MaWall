import { randomUUID } from 'node:crypto';
import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import {
  commandOutcomeFromError,
  type AdapterContext,
  type IntegrationAdapter,
  type AdapterCommand,
  type CatalogCommandOutcome,
  type CatalogCommandReceipt,
  type CatalogRemoteReceipt,
} from './contracts/integration-adapter';
import {
  isCatalogBatchCommand,
  isCatalogMutationCommand,
  validCatalogCommandBatch,
} from './catalog-command-batch';
import {
  ProviderCommandUnsupportedError,
  assertCommandSupported,
  nextCommandState,
  type CommandOutcome,
  type CommandTransition,
} from './provider-command-journal';

/**
 * O PASSO POR COMANDO do escoamento do diario, separado do Prisma.
 *
 * Extraido de `drainProviderCommands` (integration-sync.service.ts) em
 * 23/08/2026 por um motivo de PROVA, nao de estetica: o que decide "exatamente
 * um efeito no provedor" e a sequencia claim -> envio -> escrita condicional,
 * e enquanto ela vivia embutida no laco com `prisma` no meio, todo teste que
 * quisesse medi-la tinha de reescrever a sequencia num duble — e passava a
 * provar o duble. Aqui a sequencia e uma funcao com uma PORTA de persistencia
 * (`ProviderCommandStore`): producao passa a implementacao Prisma, o teste
 * passa uma em memoria, e os dois exercitam as MESMAS decisoes.
 *
 * O que NAO mudou de comportamento: a ordem dos passos, o claim condicionado a
 * PENDING, a escrita condicionada a IN_FLIGHT, o `status` PRE-claim entregue a
 * `nextCommandState` e o mapa de excecao de `commandOutcomeFromError`.
 *
 * O que mudou: `assertCommandSupported` passou a ter call site de producao
 * (ver abaixo).
 */

/** Conexao que o escoamento esta drenando. */
export interface ProviderCommandScope {
  tenantId: string;
  connectionId: string;
  executionRevision?: number;
  merchantRef?: string;
}

/** Os campos da linha do diario que o passo por comando le. */
export interface ProviderCommandRow {
  id: string;
  executionRevision?: number | null;
  merchantRef?: string;
  /**
   * `string`, e nao o enum do client, pelo mesmo motivo do resto do diario: a
   * linha pode ter sido gravada por uma versao do schema que este client ainda
   * nao conhece.
   */
  type: string;
  externalId: string;
  idempotencyKey: string;
  status: ProviderCommandStatus;
  attempts: number;
  maxAttempts: number;
  providerRef: string | null;
  payload?: unknown;
  lastErrorAt?: Date | null;
  respondedAt?: Date | null;
}

export interface CatalogProviderCommandRow extends ProviderCommandRow {
  tenantId: string;
  branchId: string;
  connectionId: string;
  merchantRef: string;
}

/**
 * As DUAS escritas condicionais do passo, e so elas.
 *
 * Condicionais e o ponto: `claim` so vence a partir de PENDING (dois workers
 * na mesma linha => um envio) e `writeOutcome` so grava enquanto a linha ainda
 * estiver IN_FLIGHT (o desfecho provado pelo evento do parceiro vence o nosso).
 * Uma implementacao que devolvesse `true` sempre teria apagado as duas
 * garantias — por isso o retorno e booleano e nao `void`.
 */
export interface ProviderCommandStore {
  /** PENDING -> IN_FLIGHT. `false` quando outro drenador chegou antes. */
  claim(command: ProviderCommandRow): Promise<boolean>;
  /** Atomic all-or-none claim; a partial claim must roll back. */
  claimBatch?(commands: readonly CatalogProviderCommandRow[]): Promise<boolean>;
  recordCatalogAcceptance?(
    commands: readonly ProviderCommandRow[],
    receipts: readonly CatalogCommandReceipt[],
  ): Promise<void>;
  /** Grava o desfecho SOMENTE se a linha ainda estiver IN_FLIGHT. */
  writeOutcome(
    command: ProviderCommandRow,
    transition: CommandTransition,
    now: Date,
    receipt?: CatalogRemoteReceipt,
  ): Promise<boolean>;
}

/** Absolute values cannot safely be replayed while an older async batch lives. */
function dispatchedCommandTransition(
  command: ProviderCommandRow,
  outcome: CommandOutcome,
  now: Date,
): CommandTransition {
  const transition = nextCommandState(
    {
      status: command.status,
      attempts: command.attempts,
      maxAttempts: command.maxAttempts,
      type: command.type,
      seed: command.idempotencyKey,
    },
    outcome,
    now,
  );
  if (isCatalogMutationCommand(command.type) && outcome.kind === 'UNKNOWN')
    return {
      ...transition,
      status: ProviderCommandStatus.FAILED,
      requiresReconciliation: true,
      nextAttemptAt: new Date(now.getTime() + 30_000),
    };
  return transition;
}

/** Same journal semantics as single dispatch, with one remote catalog batch. */
export async function dispatchCatalogCommandBatch(input: {
  adapter: IntegrationAdapter;
  context: AdapterContext;
  commands: readonly CatalogProviderCommandRow[];
  store: ProviderCommandStore;
  now: Date;
}): Promise<'DISPATCHED' | 'NOT_CLAIMED' | 'INVALID'> {
  const { adapter, context, commands, store, now } = input;
  const send = adapter.sendCatalogBatch?.bind(adapter);
  const first = commands[0];
  const wireCommands: AdapterCommand[] = commands.map((command) => ({
    type: command.type as ProviderCommandType,
    externalId: command.externalId,
    idempotencyKey: command.idempotencyKey,
    payload: command.payload as Record<string, unknown> | undefined,
  }));
  if (
    !send ||
    !store.claimBatch ||
    !validCatalogCommandBatch(wireCommands) ||
    commands.some(
      (command) =>
        command.tenantId !== context.tenantId ||
        command.branchId !== context.branchId ||
        command.connectionId !== context.connectionId ||
        command.merchantRef !== context.config.merchantId ||
        command.executionRevision !== first.executionRevision ||
        command.status !== ProviderCommandStatus.PENDING ||
        !(adapter.supportedCommands ?? []).includes(
          command.type as ProviderCommandType,
        ),
    ) ||
    (adapter.provider === 'ifood' &&
      (process.env.NODE_ENV === 'production' ||
        context.ifoodProductionExecution === true) &&
      first.executionRevision !== context.executionRevision)
  )
    return 'INVALID';
  if (!(await store.claimBatch(commands))) return 'NOT_CLAIMED';

  let results: CatalogCommandOutcome[];
  try {
    results = await send(
      context,
      wireCommands,
      store.recordCatalogAcceptance
        ? {
            onAccepted: (receipts) =>
              store.recordCatalogAcceptance!(commands, receipts),
          }
        : undefined,
    );
  } catch (error) {
    const outcome = commandOutcomeFromError(error, 'catalog batch falhou');
    results = commands.map((command) => ({
      idempotencyKey: command.idempotencyKey,
      outcome,
    }));
  }
  for (const command of commands) {
    const matches = results.filter(
      (result) => result.idempotencyKey === command.idempotencyKey,
    );
    const outcome: CommandOutcome =
      matches.length === 1
        ? matches[0].outcome
        : { kind: 'UNKNOWN', error: 'CATALOG_BATCH_OUTCOME_UNCONFIRMED' };
    const transition = dispatchedCommandTransition(command, outcome, now);
    await store.writeOutcome(
      command,
      transition,
      now,
      matches.length === 1 ? matches[0].receipt : undefined,
    );
  }
  return 'DISPATCHED';
}

export type ProviderCommandDispatchResult =
  /** O adapter nao declara este comando: nada foi reivindicado nem enviado. */
  | { kind: 'UNSUPPORTED'; error: ProviderCommandUnsupportedError }
  /** Outro drenador reivindicou a linha primeiro: nada foi enviado. */
  | { kind: 'NOT_CLAIMED' }
  | {
      kind: 'DISPATCHED';
      outcome: CommandOutcome;
      transition: CommandTransition;
      /**
       * `false` quando a linha deixou de estar IN_FLIGHT durante o envio — o
       * desfecho do parceiro (CFM/DSP/RTP/CAN) ja fechou a linha e vence.
       */
      persisted: boolean;
    };

/**
 * Campos gravados pelo desfecho, em UMA definicao.
 *
 * Mora aqui, e nao dentro do `updateMany`, para que a implementacao em memoria
 * de um teste aplique exatamente o que o Prisma aplica: a preservacao do
 * `providerRef` anterior, o `lastErrorAt` que so anda quando ha erro novo e o
 * `respondedAt` que nunca e apagado por um desfecho sem resposta.
 */
export function providerCommandOutcomeFields(
  command: ProviderCommandRow,
  transition: CommandTransition,
  now: Date,
): {
  status: ProviderCommandStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  providerRef: string | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  respondedAt: Date | null;
} {
  return {
    status: transition.status,
    attempts: transition.attempts,
    nextAttemptAt: transition.nextAttemptAt,
    providerRef: transition.providerRef ?? command.providerRef,
    lastError: transition.lastError ?? null,
    lastErrorAt: transition.lastError ? now : (command.lastErrorAt ?? null),
    respondedAt: transition.respondedAt ?? command.respondedAt ?? null,
  };
}

/**
 * O `where` da eleicao, com forma DECLARADA em vez de inferida.
 *
 * O tipo largo do Prisma (`WhereInput`) esconderia justamente o que importa
 * aqui: um filtro removido continua sendo um `WhereInput` valido. Declarado
 * assim, some o campo e o compilador reclama — e um teste consegue afirmar o
 * conteudo da consulta sem cast.
 */
export interface DueProviderCommandsWhere {
  tenantId: string;
  connectionId: string;
  executionRevision?: number;
  merchantRef?: string;
  status: ProviderCommandStatus;
  /** O gate real de comando nao declarado: ele nem entra no lote. */
  type: { in: ProviderCommandType[] };
  OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: Date } }];
}

/** Mesma razao da forma declarada acima, para o reaper do claim orfao. */
export interface ExpiredProviderCommandClaimWhere {
  tenantId: string;
  connectionId: string;
  executionRevision?: number;
  merchantRef?: string;
  status: ProviderCommandStatus;
  type: { in: ProviderCommandType[] };
  updatedAt: { lt: Date };
}

/**
 * A ELEICAO do lote: quais linhas este adapter pode tentar agora.
 *
 * E um construtor de `where` em vez de um predicado porque quem decide, em
 * producao, e o banco — a consulta e a garantia. Um predicado paralelo em
 * TypeScript so poderia divergir dela em silencio.
 */
export function dueProviderCommandsWhere(
  scope: ProviderCommandScope,
  supported: readonly ProviderCommandType[],
  now: Date,
): DueProviderCommandsWhere {
  return {
    tenantId: scope.tenantId,
    connectionId: scope.connectionId,
    ...(scope.executionRevision !== undefined
      ? {
          executionRevision: scope.executionRevision,
          merchantRef: scope.merchantRef,
        }
      : {}),
    status: ProviderCommandStatus.PENDING,
    type: { in: [...supported] },
    OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
  };
}

/**
 * O REAPER do claim orfao: IN_FLIGHT deste adapter cujo claim envelheceu.
 *
 * Filtrado pelos tipos que este adapter envia pelo mesmo motivo da eleicao —
 * ver o comentario extenso no chamador: rebaixar a PENDING o recibo IN_FLIGHT
 * da publicacao de catalogo apagaria a duvida que ele existe para guardar.
 */
export function expiredProviderCommandClaimWhere(
  scope: ProviderCommandScope,
  supported: readonly ProviderCommandType[],
  claimedBefore: Date,
): ExpiredProviderCommandClaimWhere {
  return {
    tenantId: scope.tenantId,
    connectionId: scope.connectionId,
    ...(scope.executionRevision !== undefined
      ? {
          executionRevision: scope.executionRevision,
          merchantRef: scope.merchantRef,
        }
      : {}),
    status: ProviderCommandStatus.IN_FLIGHT,
    type: { in: [...supported] },
    updatedAt: { lt: claimedBefore },
  };
}

/**
 * Envia UM comando e grava o desfecho.
 *
 * A ordem e a garantia:
 *
 * 1. FAIL-CLOSED antes de qualquer efeito. `assertCommandSupported` e a mesma
 *    guarda que a UI usa; ate 23/08/2026 ela nao tinha call site de producao e
 *    o unico gate era o filtro `type` da eleicao. Um filtro perdido numa
 *    refatoracao mandaria ao parceiro um comando que este adapter nao sabe
 *    executar — a falha que a guarda existe para impedir. Aqui ela e defesa em
 *    profundidade e NAO derruba o lote: devolve `UNSUPPORTED` para o chamador
 *    registrar e seguir, porque abortar o laco travaria a fila inteira por
 *    causa de uma linha.
 * 2. CLAIM condicional. Sem `true` aqui, nada e enviado.
 * 3. Envio pela PORTA (`IntegrationAdapter`), nunca por um cliente HTTP.
 * 4. Transicao com o `status` PRE-claim: `nextCommandState` conta a tentativa
 *    a partir do estado que a linha tinha quando foi eleita.
 * 5. Escrita condicionada a IN_FLIGHT.
 */
export async function dispatchProviderCommand(input: {
  adapter: IntegrationAdapter;
  context: AdapterContext;
  command: ProviderCommandRow;
  store: ProviderCommandStore;
  now: Date;
}): Promise<ProviderCommandDispatchResult> {
  const { adapter, context, command, store, now } = input;
  if (
    adapter.provider === 'ifood' &&
    (process.env.NODE_ENV === 'production' ||
      context.ifoodProductionExecution === true) &&
    (command.executionRevision !== context.executionRevision ||
      command.merchantRef !== context.config.merchantId)
  )
    return { kind: 'NOT_CLAIMED' };
  const type = command.type as ProviderCommandType;
  const send = adapter.sendCommand?.bind(adapter);
  if (!send) {
    return {
      kind: 'UNSUPPORTED',
      error: new ProviderCommandUnsupportedError(adapter.provider, type),
    };
  }
  try {
    assertCommandSupported(
      adapter.provider,
      adapter.supportedCommands ?? [],
      type,
    );
  } catch (error) {
    if (error instanceof ProviderCommandUnsupportedError) {
      return { kind: 'UNSUPPORTED', error };
    }
    throw error;
  }

  const claimed = await store.claim(command);
  if (!claimed) return { kind: 'NOT_CLAIMED' };

  let outcome: CommandOutcome;
  let receipt: CatalogRemoteReceipt | undefined;
  try {
    const wire = {
      type,
      externalId: command.externalId,
      idempotencyKey: command.idempotencyKey,
      payload: (command.payload ?? undefined) as
        Record<string, unknown> | undefined,
    };
    if (isCatalogBatchCommand(type) && adapter.sendCatalogBatch) {
      const results = await adapter.sendCatalogBatch(
        context,
        [
          {
            ...wire,
            payload: { ...wire.payload, catalogBatchId: randomUUID() },
          },
        ],
        store.recordCatalogAcceptance
          ? {
              onAccepted: (receipts) =>
                store.recordCatalogAcceptance!([command], receipts),
            }
          : undefined,
      );
      const matches = results.filter(
        (result) => result.idempotencyKey === command.idempotencyKey,
      );
      outcome =
        matches.length === 1
          ? matches[0].outcome
          : { kind: 'UNKNOWN', error: 'CATALOG_BATCH_OUTCOME_UNCONFIRMED' };
      receipt = matches.length === 1 ? matches[0].receipt : undefined;
    } else
      outcome = await send(
        context,
        wire,
        isCatalogMutationCommand(type) && store.recordCatalogAcceptance
          ? {
              onAccepted: async (receipts) => {
                receipt = receipts.find(
                  (entry) => entry.idempotencyKey === command.idempotencyKey,
                )?.receipt;
                await store.recordCatalogAcceptance!([command], receipts);
              },
            }
          : undefined,
      );
  } catch (error) {
    // Excecao do transporte nao diz se o provedor aplicou: `UNKNOWN` preserva
    // a duvida ate a reconciliacao. A excecao PRE-FLIGHT (`neverDispatched` —
    // rate limiter, disjuntor) e a unica que prova o contrario e vira
    // TRANSIENT.
    outcome = commandOutcomeFromError(error, 'comando falhou');
  }

  const transition = dispatchedCommandTransition(command, outcome, now);
  const persisted = await store.writeOutcome(command, transition, now, receipt);
  return { kind: 'DISPATCHED', outcome, transition, persisted };
}
