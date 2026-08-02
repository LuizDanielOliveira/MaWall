import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import {
  assertCommandSupported,
  backoffMs,
  deriveCommandIdempotencyKey,
  isCommandDue,
  nextCommandState,
  ProviderCommandUnsupportedError,
} from './provider-command-journal';

const now = new Date('2026-07-28T12:00:00.000Z');

function state(
  overrides: Partial<{ attempts: number; maxAttempts: number }> = {},
) {
  return {
    status: ProviderCommandStatus.IN_FLIGHT,
    attempts: 0,
    maxAttempts: 3,
    ...overrides,
  };
}

describe('nextCommandState', () => {
  it('conclui e guarda a referencia do provedor no sucesso', () => {
    const result = nextCommandState(
      state(),
      { kind: 'SUCCESS', providerRef: 'ifood-ack-1' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.SUCCEEDED);
    expect(result.providerRef).toBe('ifood-ack-1');
    expect(result.nextAttemptAt).toBeNull();
    expect(result.requiresReconciliation).toBe(false);
  });

  /**
   * O provedor respondeu recusando: sabemos que NAO aplicou. Repetir gastaria a
   * mesma recusa, e marcar para reconciliacao mandaria um humano investigar um
   * caso que ja tem resposta.
   */
  it('nao repete nem reconcilia uma recusa definitiva', () => {
    const result = nextCommandState(
      state(),
      { kind: 'PERMANENT', error: 'ORDER_ALREADY_CONCLUDED' },
      now,
    );

    expect(result.status).toBe(ProviderCommandStatus.REJECTED);
    expect(result.nextAttemptAt).toBeNull();
    expect(result.requiresReconciliation).toBe(false);
  });

  it('reagenda com espera crescente enquanto houver tentativa', () => {
    const first = nextCommandState(
      state({ attempts: 0 }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );
    const second = nextCommandState(
      state({ attempts: 1 }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );

    expect(first.status).toBe(ProviderCommandStatus.PENDING);
    expect(first.nextAttemptAt).toEqual(new Date(now.getTime() + 2_000));
    expect(second.nextAttemptAt).toEqual(new Date(now.getTime() + 4_000));
    expect(second.nextAttemptAt!.getTime()).toBeGreaterThan(
      first.nextAttemptAt!.getTime(),
    );
  });

  it('limita a espera para o pedido nao ficar parado indefinidamente', () => {
    expect(backoffMs(1)).toBe(2_000);
    expect(backoffMs(50)).toBe(5 * 60_000);
  });

  /**
   * A distincao que justifica dois estados de falha. Em ambos o comando parou,
   * mas so um deles deixa duvida sobre o que aconteceu do outro lado.
   */
  it('separa "o provedor nunca processou" de "nao sabemos se processou"', () => {
    const transient = nextCommandState(
      state({ attempts: 2, maxAttempts: 3 }),
      { kind: 'TRANSIENT', error: 'HTTP 503' },
      now,
    );
    const unknown = nextCommandState(
      state({ attempts: 2, maxAttempts: 3 }),
      { kind: 'UNKNOWN', error: 'socket hang up' },
      now,
    );

    expect(transient.status).toBe(ProviderCommandStatus.FAILED);
    // 503 significa que a requisicao foi recusada na porta: nada aplicado.
    expect(transient.requiresReconciliation).toBe(false);

    expect(unknown.status).toBe(ProviderCommandStatus.FAILED);
    // Timeout pode ter aplicado o efeito sem a resposta voltar.
    expect(unknown.requiresReconciliation).toBe(true);
  });

  it('conta a tentativa mesmo quando ela falha', () => {
    const result = nextCommandState(
      state({ attempts: 1 }),
      { kind: 'TRANSIENT', error: 'HTTP 429' },
      now,
    );
    expect(result.attempts).toBe(2);
  });
});

describe('deriveCommandIdempotencyKey', () => {
  const base = {
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: 'order-1',
    type: ProviderCommandType.ACCEPT_ORDER,
  };

  /**
   * A propriedade que impede a dupla escrita: a retentativa de um timeout usa a
   * MESMA chave, entao o provedor deduplica. Derivar da tentativa reintroduziria
   * exatamente o problema que o diario existe para resolver.
   */
  it('nao muda entre tentativas do mesmo comando', () => {
    expect(deriveCommandIdempotencyKey(base)).toBe(
      deriveCommandIdempotencyKey(base),
    );
  });

  it('separa merchants, pedidos, tipos e conexoes', () => {
    const keys = new Set([
      deriveCommandIdempotencyKey(base),
      deriveCommandIdempotencyKey({ ...base, connectionId: 'conn-2' }),
      deriveCommandIdempotencyKey({ ...base, merchantRef: 'merchant-2' }),
      deriveCommandIdempotencyKey({ ...base, externalId: 'order-2' }),
      deriveCommandIdempotencyKey({
        ...base,
        type: ProviderCommandType.DISPATCH_ORDER,
      }),
    ]);
    expect(keys.size).toBe(5);
  });

  /**
   * O unico jeito legitimo de reemitir: um operador que ja reconciliou e quer
   * mandar o comando outra vez como evento NOVO.
   */
  it('permite reemissao deliberada por epoca', () => {
    expect(deriveCommandIdempotencyKey({ ...base, attemptEpoch: 1 })).not.toBe(
      deriveCommandIdempotencyKey(base),
    );
  });

  it('nao vaza os identificadores de origem na chave', () => {
    const key = deriveCommandIdempotencyKey(base);
    expect(key).toMatch(/^[0-9a-f]{48}$/);
    expect(key).not.toContain('order-1');
    expect(key).not.toContain('merchant-1');
  });
});

describe('assertCommandSupported', () => {
  it('deixa passar o que o provider declara', () => {
    expect(() =>
      assertCommandSupported(
        'ifood',
        [ProviderCommandType.ACKNOWLEDGE_EVENTS],
        ProviderCommandType.ACKNOWLEDGE_EVENTS,
      ),
    ).not.toThrow();
  });

  /**
   * O pior desfecho possivel seria a acao "funcionar" sem suporte real: o
   * operador acredita ter cancelado e o pedido segue na fila do parceiro.
   */
  it('recusa o comando que o provider nao suporta em vez de fingir sucesso', () => {
    expect(() =>
      assertCommandSupported(
        'ifood',
        [ProviderCommandType.ACKNOWLEDGE_EVENTS],
        ProviderCommandType.REQUEST_CANCELLATION,
      ),
    ).toThrow(ProviderCommandUnsupportedError);
  });

  it('recusa qualquer comando quando o provider nao declara nenhum', () => {
    expect(() =>
      assertCommandSupported('keeta', [], ProviderCommandType.ACCEPT_ORDER),
    ).toThrow(ProviderCommandUnsupportedError);
  });
});

describe('isCommandDue', () => {
  it('libera o comando sem agendamento', () => {
    expect(
      isCommandDue(
        { status: ProviderCommandStatus.PENDING, nextAttemptAt: null },
        now,
      ),
    ).toBe(true);
  });

  it('respeita a espera do backoff', () => {
    const future = new Date(now.getTime() + 1_000);
    expect(
      isCommandDue(
        { status: ProviderCommandStatus.PENDING, nextAttemptAt: future },
        now,
      ),
    ).toBe(false);
    expect(
      isCommandDue(
        { status: ProviderCommandStatus.PENDING, nextAttemptAt: now },
        now,
      ),
    ).toBe(true);
  });

  /**
   * Dois workers pegando o mesmo comando produziriam a dupla escrita que o
   * diario existe para impedir.
   */
  it('nunca reentrega um comando em voo nem um ja encerrado', () => {
    const terminal = [
      ProviderCommandStatus.IN_FLIGHT,
      ProviderCommandStatus.SUCCEEDED,
      ProviderCommandStatus.REJECTED,
      ProviderCommandStatus.FAILED,
      ProviderCommandStatus.ABANDONED,
    ];
    for (const status of terminal) {
      expect(isCommandDue({ status, nextAttemptAt: null }, now)).toBe(false);
    }
  });
});
