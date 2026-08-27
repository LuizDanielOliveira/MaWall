import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  CardOnlineProviderUnavailableError,
  type CardOnlineScope,
} from './card-online-provider.port';
import type { IntegrationHttpTransport } from '../integrations/contracts/integration-adapter';
import { MercadoPagoCardRegistry } from './mercadopago-card.registry';
import { ambienteDaChavePublica } from './mercadopago-provider.registry';

/**
 * A CHAVE PUBLICA E O TOKEN PRECISAM SER DO MESMO MUNDO.
 *
 * O DEFEITO QUE ESTA SUITE FECHA e da pior especie: silencioso, por transacao,
 * e indistinguivel de um cartao ruim.
 *
 * O Mercado Pago prefixa as duas credenciais pelo ambiente — `TEST-` em teste,
 * `APP_USR-` em producao — e ate 27/08/2026 so o TOKEN era lido. A chave
 * publica era gravada no vinculo e repassada ao navegador sem ninguem perguntar
 * de onde ela vinha. Com as duas divergindo, o navegador tokeniza contra um
 * ambiente e a API cobra no outro; o provedor recusa, corretamente, e devolve
 * `cc_rejected_*` — o MESMO vocabulario de "cartao sem limite" e "dados
 * incorretos".
 *
 * O cliente entao le "confira os dados do cartao" sobre dezesseis digitos que
 * estao certos, tenta de novo, e falha de novo. O lojista ve recusa em serie e
 * conclui que o cartao nao funciona. Um erro de CONFIGURACAO disfarcado de erro
 * do PORTADOR e a forma mais cara de esconder um defeito, porque ninguem
 * procura no lugar certo.
 *
 * SAO DOIS PORTOES, e a diferenca entre eles e o momento:
 *
 *   `publicKeyFor` decide se o formulario de cartao APARECE. Fecha contra a
 *   COLUNA `environment`, sem abrir o cofre — a rota e recarregada por todo
 *   visitante anonimo do cardapio, e abrir credencial por pageview para ler um
 *   prefixo seria pagar uma operacao privilegiada por curiosidade.
 *
 *   `for()` decide se a COBRANCA acontece, e ai o token ja esta aberto de
 *   qualquer forma. Fecha contra o prefixo do token, que e a fonte da verdade
 *   em execucao.
 *
 * Os dois existem porque recusar so no segundo e recusar TARDE: o cliente
 * montou a sacola, digitou nome, telefone, os dezesseis digitos e o CPF antes
 * de descobrir. Mesma doutrina do `online-pix-policy.ts`.
 */

const ESCOPO: CardOnlineScope = {
  tenantId: 'tenant-teste',
  branchId: 'filial-teste',
};

const PROD = {
  token: 'APP_USR-1234567890-abcdef',
  chave: 'APP_USR-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
};
const TESTE = {
  token: 'TEST-1234567890-abcdef',
  chave: 'TEST-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
};

describe('ambienteDaChavePublica', () => {
  it('reads the environment off the prefix, like the token does', () => {
    expect(ambienteDaChavePublica(TESTE.chave)).toBe('sandbox');
    expect(ambienteDaChavePublica(PROD.chave)).toBe('production');
  });

  it('treats anything unprefixed as production', () => {
    /*
     * FALHA FECHADA NO LADO CARO. Uma chave com formato inesperado e tratada
     * como producao: emparelhada com um token de teste ela REPROVA, que e o
     * desfecho seguro. O inverso — assumir teste — deixaria passar um par
     * divergente justamente onde ha dinheiro real do outro lado.
     */
    expect(ambienteDaChavePublica('chave-sem-prefixo')).toBe('production');
  });
});

describe('MercadoPagoCardRegistry environment agreement', () => {
  describe('publicKeyFor — o formulario nem aparece', () => {
    it('publishes the key when column and prefix agree', async () => {
      const registry = build({
        publicKey: PROD.chave,
        environment: 'production',
      });
      await expect(registry.publicKeyFor(ESCOPO)).resolves.toBe(PROD.chave);
    });

    it('publishes nothing when the key belongs to another environment', async () => {
      const registry = build({
        publicKey: TESTE.chave,
        environment: 'production',
      });
      await expect(registry.publicKeyFor(ESCOPO)).resolves.toBeNull();
    });

    it('publishes nothing in the mirrored mismatch either', async () => {
      const registry = build({
        publicKey: PROD.chave,
        environment: 'sandbox',
      });
      await expect(registry.publicKeyFor(ESCOPO)).resolves.toBeNull();
    });
  });

  describe('for() — a cobranca nao sai', () => {
    it('opens the provider when the pair agrees', async () => {
      const registry = build({
        publicKey: PROD.chave,
        environment: 'production',
        accessToken: PROD.token,
      });
      const provider = await registry.for(ESCOPO);
      expect(provider.publicKey).toBe(PROD.chave);
      expect(provider.environment).toBe('production');
    });

    it('refuses with ENVIRONMENT_MISMATCH instead of letting the issuer decline', async () => {
      const registry = build({
        publicKey: TESTE.chave,
        // A coluna concorda com o TOKEN e mente sobre a chave: e assim que este
        // par chega em producao sem ninguem perceber.
        environment: 'production',
        accessToken: PROD.token,
      });
      await expect(registry.for(ESCOPO)).rejects.toMatchObject({
        name: 'CardOnlineProviderUnavailableError',
        reason: 'ENVIRONMENT_MISMATCH',
      });
    });

    it('decides on the TOKEN, not on the column', async () => {
      /*
       * A coluna e observacao e pode estar velha; o prefixo do token e o que
       * governa a cobranca de verdade. Aqui a coluna diz `sandbox` e as DUAS
       * credenciais sao de producao — o par concorda, e a cobranca sai.
       */
      const registry = build({
        publicKey: PROD.chave,
        environment: 'sandbox',
        accessToken: PROD.token,
      });
      const provider = await registry.for(ESCOPO);
      expect(provider.environment).toBe('production');
    });

    it('still refuses the account with no public key at all', async () => {
      const registry = build({ publicKey: null, environment: 'production' });
      await expect(registry.for(ESCOPO)).rejects.toBeInstanceOf(
        CardOnlineProviderUnavailableError,
      );
      await expect(registry.for(ESCOPO)).rejects.toMatchObject({
        reason: 'NO_PUBLIC_KEY',
      });
    });
  });
});

function build(conta: {
  publicKey: string | null;
  environment: string;
  accessToken?: string;
}): MercadoPagoCardRegistry {
  const prisma = {
    paymentProviderAccount: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'conta-1',
        credentialRef: 'scoped:v1:0000:ciphertext',
        externalAccountRef: '111111111',
        publicKey: conta.publicKey,
        environment: conta.environment,
      }),
    },
  } as unknown as PrismaService;

  // O cofre devolve o PAR selado, e nao o token cru: `parseTokenPair` exige os
  // dois campos e devolve `null` para qualquer outra forma — o que viraria
  // `CREDENTIAL_UNREADABLE` e mascararia o que esta suite quer medir.
  const secrets = {
    resolve: jest.fn().mockResolvedValue(
      JSON.stringify({
        accessToken: conta.accessToken ?? PROD.token,
        refreshToken: 'refresh-de-teste',
      }),
    ),
  } as unknown as SecretResolverService;

  const config = {
    get: jest.fn(() => 'https://webhook.exemplo.invalid/mp'),
  } as unknown as ConfigService;

  // Tipado de verdade e nao `jest.fn()` solto: nenhum caso desta suite chega a
  // fazer requisicao — os dois portoes recusam antes —, e um dublê `any` aqui
  // esconderia justamente uma chamada de rede que escapasse.
  const http: IntegrationHttpTransport = {
    request: () => Promise.reject(new Error('nenhum caso deveria ir a rede')),
  };

  return new MercadoPagoCardRegistry(prisma, secrets, config, http);
}
