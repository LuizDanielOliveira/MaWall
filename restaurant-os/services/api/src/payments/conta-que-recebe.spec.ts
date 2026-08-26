import { ConfigService } from '@nestjs/config';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  MERCADOPAGO_PROVIDER,
  MercadoPagoProviderRegistry,
  ambienteDoToken,
} from './mercadopago-provider.registry';
import {
  PixOnlineProviderUnavailableError,
  type PixOnlineScope,
} from './pix-online-provider.port';
import {
  deriveStateKey,
  signOAuthState,
  verifyOAuthState,
} from './mercadopago-oauth-state';
import { centavosParaReais, reaisParaCentavos } from './mercadopago.client';

/**
 * AS INVARIANTES DE "CADA RESTAURANTE RECEBE O SEU".
 *
 * Este arquivo nao testa se o codigo faz o que o codigo faz. Ele testa as quatro
 * afirmacoes que, se falsas, mandam o dinheiro do cliente de alguem para a conta
 * de outra pessoa — e o faz do jeito que essa falha aconteceria de verdade: sem
 * excecao, sem log vermelho, sem nada na tela.
 */

const CONFIG = new ConfigService({
  SECRETS_MASTER_KEY: '11'.repeat(32),
  SECRETS_MASTER_KEY_VERSION: 1,
  MERCADOPAGO_WEBHOOK_URL: 'https://exemplo.test/api/payments/webhooks/mercadopago',
});

const HTTP_QUE_NUNCA_E_CHAMADO = {
  request: jest.fn(async () => {
    throw new Error('o registry nao deveria falar com a rede');
  }),
};

function cofre() {
  return new SecretResolverService(CONFIG);
}

function parSelado(vault: SecretResolverService, scope: PixOnlineScope) {
  return vault.sealScoped(
    JSON.stringify({ accessToken: 'APP_USR-token', refreshToken: 'TG-refresh' }),
    { ...scope, provider: MERCADOPAGO_PROVIDER },
  );
}

/** Prisma minimo: devolve a linha que o teste mandar, ou nenhuma. */
function prismaCom(linha: unknown) {
  return {
    paymentProviderAccount: {
      findFirst: jest.fn(async () => linha),
    },
  };
}

describe('a conta que recebe', () => {
  const filialA: PixOnlineScope = { tenantId: 't-a', branchId: 'b-a' };
  const filialB: PixOnlineScope = { tenantId: 't-b', branchId: 'b-b' };

  /*
   * O DEFEITO ORIGINAL, escrito como teste.
   *
   * `pagseguro.client.ts` lia `PAGSEGURO_TOKEN` do ambiente. Uma filial sem
   * credencial propria NAO falhava: ela cobrava com a credencial global, e o
   * dinheiro ia para a conta do dono do sistema. Este teste falha se alguem, um
   * dia, reintroduzir qualquer forma de fallback.
   */
  it('recusa cobrar quando a filial nao tem conta vinculada, em vez de usar outra', async () => {
    const registry = new MercadoPagoProviderRegistry(
      prismaCom(null) as never,
      cofre(),
      CONFIG,
      HTTP_QUE_NUNCA_E_CHAMADO as never,
    );

    await expect(registry.for(filialA)).rejects.toBeInstanceOf(
      PixOnlineProviderUnavailableError,
    );
    await expect(registry.for(filialA)).rejects.toMatchObject({
      reason: 'NO_ACCOUNT_LINKED',
    });
    // E o mais importante: nao existe caminho que devolva um provedor aqui.
    expect(await registry.availableFor(filialA)).toBe(false);
  });

  /*
   * A CREDENCIAL DE UMA FILIAL NAO ABRE NA OUTRA — e a garantia e criptografica,
   * nao um `WHERE` que alguem pode esquecer.
   *
   * O cenario real nao e ataque: e uma migracao que copia a linha errada, ou um
   * vinculo refeito no lugar errado. Sem o escopo como AAD do AES-GCM, o
   * ciphertext abriria normalmente e a filial B passaria a cobrar na conta da A.
   */
  it('nao abre a credencial de uma filial sob o escopo de outra', async () => {
    const vault = cofre();
    const refDaFilialA = parSelado(vault, filialA);

    const registry = new MercadoPagoProviderRegistry(
      prismaCom({
        id: 'conta-1',
        credentialRef: refDaFilialA,
        externalAccountRef: '516844801',
      }) as never,
      vault,
      CONFIG,
      HTTP_QUE_NUNCA_E_CHAMADO as never,
    );

    // Na filial dona, abre.
    const provedorA = await registry.for(filialA);
    expect(provedorA.accountRef).toBe('516844801');

    // Na outra, NAO abre — e a recusa e classificada, nao um erro de parse.
    await expect(registry.for(filialB)).rejects.toMatchObject({
      reason: 'CREDENTIAL_UNREADABLE',
    });
  });

  /*
   * ATIVA SEM CREDENCIAL nao pode virar cobranca.
   *
   * Ha um CHECK no banco que impede esse estado, mas o CHECK protege o BANCO. Um
   * dublê de teste, um seed ou um ambiente onde a migracao nao rodou produzem a
   * mesma linha sem o CHECK — e o comportamento tem de ser identico: recusar.
   */
  it('trata conta ativa sem credencial como nao vinculada', async () => {
    const registry = new MercadoPagoProviderRegistry(
      prismaCom({
        id: 'conta-1',
        credentialRef: null,
        externalAccountRef: '516844801',
      }) as never,
      cofre(),
      CONFIG,
      HTTP_QUE_NUNCA_E_CHAMADO as never,
    );
    await expect(registry.for(filialA)).rejects.toMatchObject({
      reason: 'NO_ACCOUNT_LINKED',
    });
  });

  it('trata conta ativa sem a marca da conta do provedor como nao vinculada', async () => {
    const vault = cofre();
    const registry = new MercadoPagoProviderRegistry(
      prismaCom({
        id: 'conta-1',
        credentialRef: parSelado(vault, filialA),
        externalAccountRef: null,
      }) as never,
      vault,
      CONFIG,
      HTTP_QUE_NUNCA_E_CHAMADO as never,
    );
    await expect(registry.for(filialA)).rejects.toMatchObject({
      reason: 'NO_ACCOUNT_LINKED',
    });
  });

  /*
   * A CONSULTA E SEMPRE POR TENANT E FILIAL.
   *
   * Uma busca so por `branchId` pareceria funcionar em todo teste e em todo
   * ambiente de desenvolvimento com um cliente so. A catraca
   * `check-tenant-query-scoping.mjs` cobre o repositorio inteiro; aqui a
   * verificacao e sobre o argumento que ESTE caminho de dinheiro monta.
   */
  it('busca a conta sempre com tenant e filial no filtro', async () => {
    const prisma = prismaCom(null);
    const registry = new MercadoPagoProviderRegistry(
      prisma as never,
      cofre(),
      CONFIG,
      HTTP_QUE_NUNCA_E_CHAMADO as never,
    );
    await registry.availableFor(filialA).catch(() => undefined);

    expect(prisma.paymentProviderAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 't-a',
          branchId: 'b-a',
          provider: MERCADOPAGO_PROVIDER,
          status: 'ACTIVE',
        }),
      }),
    );
  });
});

describe('o ambiente sai do token, nunca de uma coluna', () => {
  /*
   * Um sistema convencido de estar em teste enquanto move dinheiro real e a
   * mesma familia do defeito que fez uma cobranca de outro ambiente ser
   * consultada contra o provedor errado. O prefixo do token nao pode divergir do
   * que de fato acontece; uma coluna pode.
   */
  it('reconhece producao e teste pelo prefixo', () => {
    expect(ambienteDoToken('APP_USR-123-abc')).toBe('production');
    expect(ambienteDoToken('TEST-123-abc')).toBe('sandbox');
  });
});

describe('centavos nao viram outro numero na viagem', () => {
  /*
   * O Mercado Pago fala em REAIS com duas casas; o razao fala em CENTAVOS
   * inteiros. Ida e volta ingenuas produzem 11.290000000000001 na ida e 1233 na
   * volta de R$ 12,34 — um centavo a menos em toda cobranca terminada em .34,
   * para sempre, e uma divergencia que so aparece na conciliacao do mes.
   *
   * Os tres valores abaixo foram MEDIDOS contra a API de producao em 25/08/2026.
   */
  it.each([
    [1234, 12.34],
    [7, 0.07],
    [1129, 11.29],
    [1, 0.01],
    [999999, 9999.99],
  ])('%i centavos <-> R$ %f, nos dois sentidos', (centavos, reais) => {
    expect(centavosParaReais(centavos)).toBe(reais);
    expect(reaisParaCentavos(reais)).toBe(centavos);
  });

  it('recusa valor que nao e inteiro positivo de centavos', () => {
    expect(() => centavosParaReais(0)).toThrow();
    expect(() => centavosParaReais(-100)).toThrow();
    expect(() => centavosParaReais(12.5)).toThrow();
  });
});

describe('o state do OAuth', () => {
  const chave = deriveStateKey(Buffer.alloc(32, 7));
  const agora = 1_700_000_000_000;
  const base = { accountId: 'conta-1', tenantId: 't-a', branchId: 'b-a' };

  it('volta intacto para quem o assinou', () => {
    const { state } = signOAuthState(chave, { ...base, now: agora });
    const verdict = verifyOAuthState(chave, state, agora + 1000);
    expect(verdict).toMatchObject({
      ok: true,
      payload: { accountId: 'conta-1', tenantId: 't-a', branchId: 'b-a' },
    });
  });

  /*
   * O ATAQUE QUE O STATE EXISTE PARA IMPEDIR.
   *
   * O callback e uma rota publica. Sem assinatura, qualquer um o chamaria com um
   * `code` da PROPRIA conta Mercado Pago e o identificador da filial de outra
   * pessoa — e passaria a receber as vendas daquele restaurante. O lojista nao
   * veria nada de errado: o QR nasce, o cliente paga, a comanda fecha.
   */
  it('recusa um state forjado com a filial de outra pessoa', () => {
    const forjado = Buffer.from(
      JSON.stringify({
        accountId: 'conta-da-vitima',
        tenantId: 't-vitima',
        branchId: 'b-vitima',
        expiresAt: agora + 60_000,
        nonce: 'x',
      }),
      'utf8',
    ).toString('base64url');

    expect(verifyOAuthState(chave, `${forjado}.assinatura`, agora)).toEqual({
      ok: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  it('recusa state assinado com outra chave', () => {
    const outra = deriveStateKey(Buffer.alloc(32, 9));
    const { state } = signOAuthState(outra, { ...base, now: agora });
    expect(verifyOAuthState(chave, state, agora)).toEqual({
      ok: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  it('recusa state vencido', () => {
    const { state, payload } = signOAuthState(chave, { ...base, now: agora });
    expect(verifyOAuthState(chave, state, payload.expiresAt + 1)).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });
  });

  it('recusa corpo adulterado sem tocar no parser', () => {
    const { state } = signOAuthState(chave, { ...base, now: agora });
    const [corpo, assinatura] = state.split('.');
    const outroCorpo = Buffer.from(
      Buffer.from(corpo, 'base64url').toString('utf8').replace('b-a', 'b-z'),
      'utf8',
    ).toString('base64url');
    expect(verifyOAuthState(chave, `${outroCorpo}.${assinatura}`, agora)).toEqual({
      ok: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  /*
   * A chave do state e DERIVADA da chave mestra, e nunca e a chave mestra. O
   * repositorio ja tem essa disciplina escrita como regra de boot para
   * `PUBLIC_STORE_TOKEN_SECRET`; aqui ela e verificada em vez de prometida.
   */
  it('nao e a chave mestra', () => {
    const mestra = Buffer.alloc(32, 7);
    expect(deriveStateKey(mestra).equals(mestra)).toBe(false);
  });
});
