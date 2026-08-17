import {
  internalError,
  opaqueOperationalRef,
  pseudonymousOperationalRef,
  safeErrorDescriptor,
} from './safe-log';

describe('safe log fields', () => {
  it('nao devolve PII, mensagem ou identificador bruto', () => {
    const error = Object.assign(
      new Error('Maria +55 11 99999-0000 tenant-secret'),
      { code: 'P2002' },
    );
    const serialized = JSON.stringify({
      branchRef: opaqueOperationalRef('branch-secret'),
      ...safeErrorDescriptor(error),
    });

    expect(serialized).toContain('P2002');
    expect(serialized).toContain('errorFingerprint');
    expect(serialized).not.toContain('Maria');
    expect(serialized).not.toContain('99999-0000');
    expect(serialized).not.toContain('tenant-secret');
    expect(serialized).not.toContain('branch-secret');
  });

  /**
   * PRODUÇÃO PRECISA CONSEGUIR DIZER O QUE QUEBROU.
   *
   * Em 17/08/2026 nenhuma entrega podia ser atribuída, e o log dizia
   * `errorType="Error"` mais um sha256 — nada mais. A causa
   * (`IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK`) estava na mensagem,
   * que o log descarta por privacidade e com razão: mensagem carrega nome,
   * telefone e até `DATABASE_URL=postgres://senha@host` (ver
   * `structured-logger.spec`).
   *
   * A saída não foi afrouxar a regra da mensagem — foi BATIZAR o erro. O nome
   * viaja por `errorType`, que já é allowlisted, e a mensagem continua fora.
   */
  it('batiza o erro interno para o tipo dizer a sentinela', () => {
    const descritor = safeErrorDescriptor(
      internalError(
        'IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK',
        'Dentro de uma transação ambiente, $transaction exige uma função.',
      ),
    );

    expect(descritor.errorType).toBe(
      'IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK',
    );
    // A mensagem continua fora do log — só o fingerprint a conhece.
    expect(JSON.stringify(descritor)).not.toContain('transação ambiente');
  });

  it('nao deixa a mensagem virar tipo por acidente', () => {
    // Sentinela fora do formato aceito por `errorType` não vira nome: o
    // descritor cairia para 'Error' de qualquer jeito, e batizar com espaço
    // ou acento só criaria um campo inconsistente.
    const comEspaco = internalError('nao e sentinela valida', 'detalhe');
    expect(safeErrorDescriptor(comEspaco).errorType).toBe('Error');

    // E um Error comum, com texto humano, continua sem revelar nada.
    const comum = safeErrorDescriptor(
      new Error('MARIA SILVA não tem entrega pendente'),
    );
    expect(comum.errorType).toBe('Error');
    expect(JSON.stringify(comum)).not.toContain('MARIA');
    expect(JSON.stringify(comum)).not.toContain('SILVA');
  });

  it('limita a entrada do fingerprint sem devolver o conteudo', () => {
    const prefix = 'x'.repeat(2_048);
    expect(safeErrorDescriptor(new Error(`${prefix}ignored`))).toEqual(
      safeErrorDescriptor(new Error(prefix)),
    );
  });

  it('pseudonimiza email e IP com HMAC estavel sem expor a entrada', () => {
    const key = 'k'.repeat(32);
    const email = 'Pessoa.Segredo@example.com';
    const ip = '203.0.113.42';
    const first = pseudonymousOperationalRef(email, key);

    expect(first).toBe(
      pseudonymousOperationalRef('  pessoa.segredo@example.com  ', key),
    );
    expect(first).not.toBe(pseudonymousOperationalRef(email, 'z'.repeat(32)));
    const serialized = JSON.stringify({
      emailRef: first,
      ipRef: pseudonymousOperationalRef(ip, key),
    });
    expect(serialized).not.toContain(email);
    expect(serialized).not.toContain(ip);
    expect(first).toMatch(/^[0-9a-f]{24}$/);
  });
});
