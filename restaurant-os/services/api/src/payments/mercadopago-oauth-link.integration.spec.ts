import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { ConfigService as RealConfigService } from '@nestjs/config';
import { FakeMasterKeyProvider } from '../../test/provider-harness';
import { PrismaService } from '../database/prisma.service';
import type {
  HttpResponse,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import {
  MercadoPagoLinkError,
  MercadoPagoOAuthService,
} from './mercadopago-oauth.service';

jest.setTimeout(60_000);

const REDIRECT_URI =
  'https://exemplo.test/api/payments/accounts/mercadopago/callback';

/**
 * O VINCULO DA CONTA QUE RECEBE — ESCRITO NO BANCO, SEM SESSAO, COMO EM PRODUCAO.
 *
 * Este arquivo existe porque `completeLink` nao tinha NENHUM teste, e o
 * caminho que ele cobre e o unico que faz uma filial passar a receber dinheiro.
 *
 * O DEFEITO QUE ELE PEGA. O callback do OAuth e rota PUBLICA por desenho: quem
 * volta da tela do Mercado Pago nao carrega prova de identidade nossa, e quem
 * autentica a volta e o `state` assinado. Sem sessao nao ha contexto de tenant
 * — e `tenant-guard.extension` em `enforce` recusa TODA consulta que chegue sem
 * ele, com `TenantScopeRequiredError`. Como essa excecao nao e
 * `MercadoPagoLinkError`, o catch do controller a convertia no generico
 * `?mercadopago=erro`, sem uma linha de log.
 *
 * O resultado, medido em producao em 26/08/2026: o lojista clicava, autorizava
 * no Mercado Pago, voltava — e a filial continuava sem conta. Nao havia
 * combinacao de credencial, Redirect URI ou segundo fator que fizesse funcionar,
 * porque nada daquilo era o problema.
 *
 * POR QUE `it` E NAO `ti`. O helper `ti` embrulha o caso em `runInTenant`, e
 * entregaria ao `completeLink` exatamente o contexto que producao NAO tem. Todo
 * caso escrito assim passaria verde sobre o defeito — o mesmo formato que
 * escondeu o relogio da regua de inadimplencia e as travas de dupla cobranca.
 * A semeadura entra sob escopo explicito, porque ela TEM dono; a volta do
 * provedor roda crua.
 */
describe('Vinculo Mercado Pago: a volta do provedor escreve sem sessao', () => {
  let prisma: PrismaService;
  let service: MercadoPagoOAuthService;
  let transporte: TransporteRoteirizado;
  let tenantId: string;
  let branchId: string;
  const harness = new TenantIntegrationHarness();

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Tenant do vinculo',
        slug: `vinculo-${randomUUID()}`,
      },
    });
    await harness.runInTenant(tenantId, () =>
      prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `vinculo-branch-${randomUUID()}`,
        },
      }),
    );
    transporte = new TransporteRoteirizado();
    service = criarServico(transporte, harness);
  });

  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await prisma.paymentProviderAccount.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  it('a volta do provedor roda SEM contexto de tenant e ativa a conta', async () => {
    // A ida tem sessao: e uma rota autenticada, com permissao e segundo fator.
    const { state } = await harness.runInTenant(tenantId, async () => {
      const inicio = await service.beginLink({
        tenantId,
        branchId,
        userId: 'usuario-do-teste',
      });
      const url = new URL(inicio.authorizationUrl);
      return { state: url.searchParams.get('state') as string };
    });
    expect(state).toBeTruthy();

    transporte.responder({
      status: 200,
      body: {
        access_token: 'APP_USR-token-de-acesso',
        refresh_token: 'TG-refresh',
        user_id: 987654321,
        expires_in: 15_552_000,
        public_key: 'APP_USR-chave-publica',
      },
    });

    // A VOLTA NAO TEM SESSAO — e este e o ponto do caso.
    const desfecho = await service.completeLink({
      code: 'codigo-do-mp',
      state,
    });

    expect(desfecho.tenantId).toBe(tenantId);
    expect(desfecho.branchId).toBe(branchId);

    const conta = await harness.runInTenant(tenantId, () =>
      prisma.paymentProviderAccount.findFirstOrThrow({
        where: { tenantId, branchId, provider: 'mercadopago' },
      }),
    );
    expect(conta.status).toBe('ACTIVE');
    expect(conta.externalAccountRef).toBe('987654321');
    expect(conta.publicKey).toBe('APP_USR-chave-publica');
    // A credencial foi SELADA, e nao gravada em claro.
    expect(conta.credentialRef).toMatch(/^scoped:v\d+:/);
    expect(conta.credentialRef).not.toContain('APP_USR-token-de-acesso');
    expect(conta.revokedAt).toBeNull();
  });

  /*
   * A PERGUNTA QUE OLHA PARA O VIZINHO, tambem sem sessao.
   *
   * `assertAccountNotClaimedElsewhere` consulta `tenantId: { not: tenantId }`,
   * que e o oposto de escopo de tenant e precisa de escopo de SISTEMA proprio.
   * Sem ele a recusa nunca aconteceria: a consulta morreria antes de responder,
   * e o erro viraria `erro` generico — deixando passar exatamente o caso que ela
   * existe para impedir, que e a venda de um lojista creditando o banco de outro.
   */
  it('recusa quando a mesma conta do provedor ja credita outro estabelecimento', async () => {
    const outroTenant = randomUUID();
    const outraFilial = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: outroTenant,
        name: 'Vizinho',
        slug: `vizinho-${randomUUID()}`,
      },
    });
    await harness.runInTenant(outroTenant, async () => {
      await prisma.branch.create({
        data: {
          id: outraFilial,
          tenantId: outroTenant,
          name: 'Filial do vizinho',
          slug: `vizinho-branch-${randomUUID()}`,
        },
      });
      await prisma.paymentProviderAccount.create({
        data: {
          tenantId: outroTenant,
          branchId: outraFilial,
          provider: 'mercadopago',
          status: 'ACTIVE',
          externalAccountRef: '987654321',
          /*
           * `PaymentProviderAccount_active_requires_credential_check` recusa
           * conta ATIVA sem credencial e sem referencia externa — uma linha
           * ativa que nao sabe cobrar seria uma filial que a tela declara
           * "Recebendo" e que nao recebe. O vizinho precisa ser um vizinho
           * legitimo para que a recusa por conflito signifique alguma coisa.
           */
          credentialRef: 'scoped:v1:0000000000000000:credencial-de-fixture',
          authorizedAt: new Date(),
          createdBy: 'seed',
        },
      });
    });

    const { state } = await harness.runInTenant(tenantId, async () => {
      const inicio = await service.beginLink({
        tenantId,
        branchId,
        userId: 'usuario-do-teste',
      });
      return {
        state: new URL(inicio.authorizationUrl).searchParams.get(
          'state',
        ) as string,
      };
    });

    transporte.responder({
      status: 200,
      body: {
        access_token: 'APP_USR-token-de-acesso',
        refresh_token: 'TG-refresh',
        user_id: 987654321,
        expires_in: 15_552_000,
      },
    });

    await expect(
      service.completeLink({ code: 'codigo-do-mp', state }),
    ).rejects.toMatchObject({ reason: 'ACCOUNT_ALREADY_LINKED_ELSEWHERE' });

    // E a conta desta filial NAO ficou ativa por engano.
    const conta = await harness.runInTenant(tenantId, () =>
      prisma.paymentProviderAccount.findFirstOrThrow({
        where: { tenantId, branchId, provider: 'mercadopago' },
      }),
    );
    expect(conta.status).not.toBe('ACTIVE');
    expect(conta.credentialRef).toBeNull();

    await harness.runInTenant(outroTenant, async () => {
      await prisma.paymentProviderAccount.deleteMany({
        where: { tenantId: outroTenant },
      });
      await prisma.branch.deleteMany({ where: { tenantId: outroTenant } });
    });
  });

  it('estado assinado invalido nao chega a falar com o provedor', async () => {
    await expect(
      service.completeLink({ code: 'codigo', state: 'estado-forjado' }),
    ).rejects.toBeInstanceOf(MercadoPagoLinkError);
    expect(transporte.chamadas).toBe(0);
  });
});

/** Devolve o que o roteiro mandar; conta quantas vezes foi chamado. */
class TransporteRoteirizado implements IntegrationHttpTransport {
  chamadas = 0;
  private proxima: HttpResponse | null = null;

  responder(resposta: { status: number; body: unknown }) {
    this.proxima = {
      status: resposta.status,
      headers: {},
      body: resposta.body,
    };
  }

  // Sem parametro: o roteiro nao olha a requisicao, e um metodo com MENOS
  // parametros continua implementando `IntegrationHttpTransport`. O
  // `_request` era um nome que ninguem lia fingindo que a resposta dependia
  // do pedido.
  request(): Promise<HttpResponse> {
    this.chamadas += 1;
    if (!this.proxima)
      throw new Error('Transporte sem roteiro para esta chamada');
    return Promise.resolve(this.proxima);
  }
}

function criarServico(
  transporte: IntegrationHttpTransport,
  harness: TenantIntegrationHarness,
): MercadoPagoOAuthService {
  const config = oauthConfig();
  const keys = new FakeMasterKeyProvider(
    { current: 1, previous: null },
    { 1: 'a'.repeat(64) },
  );
  return new MercadoPagoOAuthService(
    harness.createPrisma(configService(process.env.DATABASE_URL as string)),
    config,
    new SecretResolverService(new RealConfigService({}), keys),
    keys,
    transporte,
    harness.tenantContext,
  );
}

function oauthConfig(): ConfigService {
  const valores: Record<string, string> = {
    MERCADOPAGO_CLIENT_ID: '1234567890',
    MERCADOPAGO_CLIENT_SECRET: 'segredo-de-teste-nao-real',
    MERCADOPAGO_REDIRECT_URI: REDIRECT_URI,
  };
  return {
    get: <T>(key: string, fallback?: T) => (valores[key] ?? fallback) as T,
    getOrThrow: <T>(key: string) => {
      const valor = valores[key];
      if (valor === undefined) throw new Error(`Missing test config: ${key}`);
      return valor as T;
    },
  } as ConfigService;
}

function configService(databaseUrl: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) =>
      (key === 'DATABASE_URL' ? databaseUrl : fallback) as T,
  } as ConfigService;
}
