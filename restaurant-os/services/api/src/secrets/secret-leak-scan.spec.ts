import {
  assertNoSecretLeaks,
  scanForSecretLeaks,
  secretNeedles,
} from './secret-leak-scan';

describe('secret leak scan', () => {
  const secret = {
    label: 'canary-secret',
    value: 'canary-0f5b2a71c3d94e88',
  };
  const cleanSources = [
    { source: 'dump:AuditLog', content: '{"action":"secret.sealed"}' },
    { source: 'logs:stdout', content: '[Nest] rewrap concluido' },
  ];

  it('prova vermelho: um vazamento plantado e detectado, e some ao remover', () => {
    // Planta o vazamento de proposito (o "red" exigido pelo cartao)...
    const leaky = [
      ...cleanSources,
      {
        source: 'dump:OutboxEvent',
        content: `{"payload":{"secret":"${secret.value}"}}`,
      },
    ];
    const findings = scanForSecretLeaks(leaky, [secret]);
    expect(findings).toEqual([
      { source: 'dump:OutboxEvent', secret: 'canary-secret', encoding: 'raw' },
    ]);
    expect(() => assertNoSecretLeaks(leaky, [secret])).toThrow(
      'SECRET_LEAK_DETECTED',
    );

    // ...e ao remover o vazamento, o mesmo scan fica limpo (o "green").
    expect(scanForSecretLeaks(cleanSources, [secret])).toEqual([]);
    expect(() => assertNoSecretLeaks(cleanSources, [secret])).not.toThrow();
  });

  it('detecta o segredo em codificacoes comuns de escape', () => {
    const encoded = Buffer.from(secret.value, 'utf8');
    const cases: Array<{ encoding: string; content: string }> = [
      { encoding: 'base64', content: `token=${encoded.toString('base64')}` },
      { encoding: 'hex', content: `blob:${encoded.toString('hex')}` },
    ];
    for (const { encoding, content } of cases) {
      const findings = scanForSecretLeaks(
        [{ source: 'dump:test', content }],
        [secret],
      );
      expect(findings.map((finding) => finding.encoding)).toContain(encoding);
    }

    const escaped = { label: 'quoted', value: 'with "quotes" inside!' };
    const findings = scanForSecretLeaks(
      [
        {
          source: 'dump:json',
          content: JSON.stringify({ note: escaped.value }),
        },
      ],
      [escaped],
    );
    expect(findings.map((finding) => finding.encoding)).toContain(
      'json-escaped',
    );
  });

  it('nunca inclui o valor do segredo no relatorio de erro', () => {
    const leaky = [{ source: 'dump:x', content: `oops ${secret.value}` }];
    try {
      assertNoSecretLeaks(leaky, [secret]);
      throw new Error('esperava SECRET_LEAK_DETECTED');
    } catch (error) {
      expect((error as Error).message).toContain('canary-secret');
      expect((error as Error).message).not.toContain(secret.value);
    }
  });

  it('falha fechado sem amostras, com amostra fraca ou sem superficie', () => {
    expect(() => scanForSecretLeaks(cleanSources, [])).toThrow('fail-closed');
    expect(() =>
      scanForSecretLeaks(cleanSources, [{ label: 'weak', value: 'short' }]),
    ).toThrow('fail-closed');
    expect(() => scanForSecretLeaks([], [secret])).toThrow('fail-closed');
    expect(() =>
      scanForSecretLeaks(
        [
          { source: 'dump:a', content: '' },
          { source: 'dump:b', content: '' },
        ],
        [secret],
      ),
    ).toThrow('fail-closed');
  });

  it('gera agulhas distintas por codificacao', () => {
    const needles = secretNeedles(secret.value);
    const encodings = needles.map((needle) => needle.encoding);
    expect(encodings).toEqual(expect.arrayContaining(['raw', 'base64', 'hex']));
    // base64url igual ao base64 (sem +/=) nao duplica agulha.
    expect(new Set(needles.map((needle) => needle.needle)).size).toBe(
      needles.length,
    );
  });
});
