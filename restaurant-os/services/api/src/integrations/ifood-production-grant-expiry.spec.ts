import {
  ifoodConnectionIdentityKey,
  resolveIfoodConnectionIdentity,
} from './ifood-connection-identity';
import {
  IFOOD_GRANT_WARNING_DAYS,
  ifoodGrantRowState,
  ifoodGrantSourceMismatch,
  type IfoodGrantSourceField,
} from './ifood-production-grant-expiry';
import {
  ifoodCredentialFingerprint,
  IfoodProductionDenied,
} from './ifood-production-policy';

/**
 * A IDENTIDADE E O ESTADO DA LINHA, SEM BANCO E SEM RELOGIO (26/09/2026).
 *
 * O que este arquivo prende:
 *
 *   1. `ifoodGrantSourceMismatch` faz as CINCO comparacoes do agendador
 *      (`hasGrant`) e do quadro do console, na mesma ordem, e nunca cita o
 *      valor — o campo da impressao digital se chama `credential`;
 *   2. `ifoodGrantRowState` reproduz os seis estados de `grantRowState` da
 *      web (`apps/web/src/lib/ifood-production-grant-ui.js`) para os mesmos
 *      insumos, inclusive a ORDEM: bloqueado > nenhum > vale/vencendo >
 *      vencido > stale;
 *   3. `resolveIfoodConnectionIdentity` e o corpo que `identity()` do servico
 *      de grants tinha: mesmos codigos, mesmo escopo literal no cofre, nunca
 *      o `clientSecret` na resposta;
 *   4. `ifoodConnectionIdentityKey` muda quando uma ENTRADA da identidade
 *      muda, e so entao — `updatedAt`/`lastHealthAt` nao entram, porque o
 *      polling os escreve a cada 30 s.
 */
const KEY = Buffer.alloc(32, 7).toString('base64');
const CREDENTIAL = {
  clientId: 'client-aprovado',
  clientSecret: 'segredo-novo',
};
const FINGERPRINT = ifoodCredentialFingerprint(CREDENTIAL, KEY);
const DIA = 86_400_000;
const T0 = Date.parse('2026-09-26T12:00:00.000Z');
const agora = new Date(T0);

const identidade = {
  clientId: CREDENTIAL.clientId,
  merchantId: 'loja-1',
  credentialFingerprint: FINGERPRINT,
};
const conexao = { adapterVersion: 2, executionRevision: 4 };

function grant(expiresAt: Date, overrides: Record<string, unknown> = {}) {
  return {
    clientId: CREDENTIAL.clientId,
    merchantId: 'loja-1',
    credentialFingerprint: FINGERPRINT,
    adapterVersion: 2,
    executionRevision: 4,
    expiresAt,
    ...overrides,
  };
}

describe('ifoodGrantSourceMismatch', () => {
  it('devolve vazio quando o grant repete a fonte inteira', () => {
    expect(ifoodGrantSourceMismatch(grant(agora), identidade, conexao)).toEqual(
      [],
    );
  });

  it.each<[IfoodGrantSourceField, Record<string, unknown>]>([
    ['clientId', { clientId: 'client-teste' }],
    ['merchantId', { merchantId: 'loja-2' }],
    ['credential', { credentialFingerprint: 'f'.repeat(64) }],
    ['adapterVersion', { adapterVersion: 1 }],
    ['executionRevision', { executionRevision: 3 }],
  ])('nomeia so o campo que divergiu: %s', (campo, override) => {
    expect(
      ifoodGrantSourceMismatch(grant(agora, override), identidade, conexao),
    ).toEqual([campo]);
  });

  it('lista todos os que divergem, na ordem do agendador', () => {
    expect(
      ifoodGrantSourceMismatch(
        grant(agora, {
          clientId: 'x',
          merchantId: 'y',
          credentialFingerprint: 'z',
          adapterVersion: 9,
          executionRevision: 9,
        }),
        identidade,
        conexao,
      ),
    ).toEqual([
      'clientId',
      'merchantId',
      'credential',
      'adapterVersion',
      'executionRevision',
    ]);
  });
});

describe('ifoodGrantRowState (os seis estados do console, na mesma ordem)', () => {
  const estado = (input: {
    identityError?: string | null;
    identity?: typeof identidade | null;
    grant: ReturnType<typeof grant> | null;
    now?: Date;
  }) =>
    ifoodGrantRowState({
      identityError: input.identityError ?? null,
      identity: input.identity === undefined ? identidade : input.identity,
      grant: input.grant,
      connection: conexao,
      now: input.now ?? agora,
    });

  it('BLOCKED vence tudo: sem identidade legivel nao ha veredito, nem com grant bom', () => {
    expect(
      estado({
        identityError: 'IFOOD_SECRET_INVALID',
        identity: null,
        grant: grant(new Date(T0 + 20 * DIA)),
      }),
    ).toBe('BLOCKED');
    expect(estado({ identityError: 'IFOOD_SECRET_INVALID', grant: null })).toBe(
      'BLOCKED',
    );
  });

  it('NONE sem grant vivo', () => {
    expect(estado({ grant: null })).toBe('NONE');
  });

  it('VALID e EXPIRING pela faixa de dias, nas bordas dos cinco dias', () => {
    expect(IFOOD_GRANT_WARNING_DAYS).toBe(5);
    expect(estado({ grant: grant(new Date(T0 + 20 * DIA)) })).toBe('VALID');
    expect(estado({ grant: grant(new Date(T0 + 6 * DIA)) })).toBe('VALID');
    expect(estado({ grant: grant(new Date(T0 + 6 * DIA - 3_600_000)) })).toBe(
      'EXPIRING',
    );
    expect(estado({ grant: grant(new Date(T0 + 1)) })).toBe('EXPIRING');
  });

  it('EXPIRED vence sobre STALE: vencido e de outra revisao e "vencido" nos dois lugares', () => {
    expect(estado({ grant: grant(agora) })).toBe('EXPIRED');
    expect(
      estado({ grant: grant(new Date(T0 - DIA), { executionRevision: 3 }) }),
    ).toBe('EXPIRED');
  });

  it('STALE vence sobre EXPIRING: vivo, vencendo em 3 dias e de outra fonte e "nao vale mais"', () => {
    expect(
      estado({
        grant: grant(new Date(T0 + 3 * DIA), { executionRevision: 3 }),
      }),
    ).toBe('STALE');
    expect(
      estado({ grant: grant(new Date(T0 + 20 * DIA), { clientId: 'outro' }) }),
    ).toBe('STALE');
    // Identidade ausente sem erro nomeado (nao acontece no servidor, mas o
    // tipo permite): sem identidade nada bate, e o grant vivo e stale.
    expect(
      estado({ identity: null, grant: grant(new Date(T0 + 20 * DIA)) }),
    ).toBe('STALE');
  });
});

describe('resolveIfoodConnectionIdentity', () => {
  const conexaoFonte = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    provider: 'ifood',
    secretRef: 'scoped:v1:abcdefghijklmnopqrstuv:payload',
    config: { merchantId: ' loja-1 ' },
  };

  function cofre(valor: string | Error = JSON.stringify(CREDENTIAL)) {
    return {
      resolve: jest.fn(() =>
        valor instanceof Error ? Promise.reject(valor) : Promise.resolve(valor),
      ),
    };
  }

  it('le o segredo no escopo LITERAL da conexao e devolve a identidade sem o segredo', async () => {
    const secrets = cofre();
    const identity = await resolveIfoodConnectionIdentity(
      conexaoFonte,
      secrets,
      KEY,
    );
    expect(secrets.resolve).toHaveBeenCalledTimes(1);
    expect(secrets.resolve).toHaveBeenCalledWith(conexaoFonte.secretRef, {
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'ifood',
    });
    expect(identity).toEqual({
      clientId: CREDENTIAL.clientId,
      merchantId: 'loja-1',
      credentialFingerprint: FINGERPRINT,
    });
    expect(JSON.stringify(identity)).not.toContain(CREDENTIAL.clientSecret);
  });

  it('aceita o segredo so com clientSecret, lendo o clientId da configuracao', async () => {
    const identity = await resolveIfoodConnectionIdentity(
      {
        ...conexaoFonte,
        config: { merchantId: 'loja-1', clientId: CREDENTIAL.clientId },
      },
      cofre(CREDENTIAL.clientSecret),
      KEY,
    );
    expect(identity.credentialFingerprint).toBe(FINGERPRINT);
  });

  it.each([
    [
      'sem ref de segredo',
      { secretRef: null },
      'IFOOD_PRODUCTION_SOURCE_INVALID',
    ],
    [
      'de outro provedor',
      { provider: 'rappi' },
      'IFOOD_PRODUCTION_SOURCE_INVALID',
    ],
    ['sem loja', { config: {} }, 'IFOOD_PRODUCTION_MERCHANT_MISSING'],
  ])('conexao %s: %s', async (_rotulo, override, codigo) => {
    await expect(
      resolveIfoodConnectionIdentity(
        { ...conexaoFonte, ...override },
        cofre(),
        KEY,
      ),
    ).rejects.toMatchObject({ code: codigo });
  });

  it('segredo ilegivel e chave ausente falham com o codigo da politica', async () => {
    await expect(
      resolveIfoodConnectionIdentity(conexaoFonte, cofre('{nao e json'), KEY),
    ).rejects.toMatchObject({ code: 'IFOOD_SECRET_INVALID' });
    const semChave = resolveIfoodConnectionIdentity(conexaoFonte, cofre(), '');
    await expect(semChave).rejects.toBeInstanceOf(IfoodProductionDenied);
    await expect(semChave).rejects.toMatchObject({
      code: 'IFOOD_PRODUCTION_KEY_MISSING',
    });
  });

  it('erro do cofre sobe como esta: quem chama decide o codigo', async () => {
    const falha = new Error('cofre indisponivel');
    await expect(
      resolveIfoodConnectionIdentity(conexaoFonte, cofre(falha), KEY),
    ).rejects.toBe(falha);
  });
});

describe('ifoodConnectionIdentityKey', () => {
  const base = {
    secretRef: 'scoped:v1:abc:payload',
    config: { merchantId: 'loja-1', clientId: 'app-1' },
    adapterVersion: 2,
    executionRevision: 4,
  };

  it('e estavel entre ticks: o que o polling escreve nao entra na chave', () => {
    const chave = ifoodConnectionIdentityKey(base);
    expect(
      ifoodConnectionIdentityKey({
        ...base,
        updatedAt: new Date(T0 + 30_000),
        lastHealthAt: new Date(T0 + 30_000),
        lastErrorCode: 'IFOOD_AUTH_FAILED',
      } as typeof base),
    ).toBe(chave);
    // Espacos na loja nao sao outra loja (a identidade tambem os tira).
    expect(
      ifoodConnectionIdentityKey({
        ...base,
        config: { merchantId: ' loja-1 ', clientId: 'app-1' },
      }),
    ).toBe(chave);
  });

  it.each([
    ['ref do segredo', { secretRef: 'scoped:v2:abc:payload' }],
    ['loja', { config: { merchantId: 'loja-2', clientId: 'app-1' } }],
    ['clientId da configuracao', { config: { merchantId: 'loja-1' } }],
    ['revisao', { executionRevision: 5 }],
    ['versao do adapter', { adapterVersion: 3 }],
  ])('muda quando muda: %s', (_rotulo, override) => {
    expect(ifoodConnectionIdentityKey({ ...base, ...override })).not.toBe(
      ifoodConnectionIdentityKey(base),
    );
  });

  it('trata ref e configuracao ausentes como vazias, sem lancar', () => {
    expect(
      ifoodConnectionIdentityKey({
        secretRef: null,
        config: null,
        adapterVersion: 1,
        executionRevision: 1,
      }),
    ).toBe(['1', '1', '', '', ''].join('\u0000'));
  });
});
