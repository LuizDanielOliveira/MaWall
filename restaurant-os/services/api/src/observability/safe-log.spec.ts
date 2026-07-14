import { opaqueOperationalRef, safeErrorDescriptor } from './safe-log';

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

  it('limita a entrada do fingerprint sem devolver o conteudo', () => {
    const prefix = 'x'.repeat(2_048);
    expect(safeErrorDescriptor(new Error(`${prefix}ignored`))).toEqual(
      safeErrorDescriptor(new Error(prefix)),
    );
  });
});
