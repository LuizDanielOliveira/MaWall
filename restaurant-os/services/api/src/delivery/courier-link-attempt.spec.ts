import { ConflictException } from '@nestjs/common';
import { assertCurrentAttempt } from './courier-link.service';

/**
 * A GUARDA DA TENTATIVA (Entregas V3 3.3, V3-RUN03) — a regra pura.
 *
 * O caminho inteiro (kernel, CAS, trava e o token valido de verdade) e provado
 * em `courier-portal-commands.integration.spec.ts`; aqui fica a tabela: quem
 * passa, quem recebe a tentativa velha e quem recebe "tela desatualizada".
 */
const RUN_A = 'run-a';
const RUN_B = 'run-b';

function recusa(
  delivery: { runId: string | null; attemptNo: number },
  command: { runId?: string | null; attempt?: number | null },
): Record<string, unknown> | null {
  try {
    assertCurrentAttempt(delivery, command);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(ConflictException);
    return (error as ConflictException).getResponse() as Record<
      string,
      unknown
    >;
  }
}

describe('assertCurrentAttempt', () => {
  it('a tentativa que o toque disse e a atual: passa', () => {
    expect(
      recusa({ runId: RUN_A, attemptNo: 2 }, { runId: RUN_A, attempt: 2 }),
    ).toBeNull();
    // A parada legada ou ainda sem corrida desce com `runId` nulo.
    expect(recusa({ runId: null, attemptNo: 0 }, { attempt: 0 })).toBeNull();
    expect(
      recusa({ runId: null, attemptNo: 0 }, { runId: null, attempt: 0 }),
    ).toBeNull();
  });

  it('outra tentativa ou outra corrida: 409 da tentativa velha, com a atual para a tela', () => {
    for (const command of [
      { runId: RUN_A, attempt: 1 },
      { runId: RUN_B, attempt: 2 },
      { attempt: 2 },
      { runId: RUN_B },
    ]) {
      expect(recusa({ runId: RUN_A, attemptNo: 2 }, command)).toEqual({
        code: 'COURIER_STOP_ATTEMPT_STALE',
        message:
          'Esta entrega mudou (outra tentativa ou corrida). Atualize a tela.',
        current: { runId: RUN_A, attempt: 2 },
      });
    }
  });

  it('o portal antigo (sem tentativa) vale na primeira saida e na linha legada — e nao numa saida seguinte', () => {
    expect(recusa({ runId: null, attemptNo: 0 }, {})).toBeNull();
    expect(recusa({ runId: RUN_A, attemptNo: 1 }, {})).toBeNull();
    expect(
      recusa({ runId: RUN_A, attemptNo: 1 }, { runId: null, attempt: null }),
    ).toBeNull();
    for (const command of [{}, { runId: RUN_A }]) {
      expect(recusa({ runId: RUN_A, attemptNo: 2 }, command)).toMatchObject({
        code: 'COURIER_CLIENT_OUTDATED',
      });
    }
  });
});
