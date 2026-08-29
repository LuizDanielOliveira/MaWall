import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
// O metodo do controller e CHAVE de metadado, nunca funcao a ser chamada. O
// helper e o unico lugar do repo autorizado a fazer essa leitura — ler o
// prototipo direto aqui reabriria os `unbound-method` que ele zerou.
import {
  controllerMetadata,
  handlerMetadata,
} from '../testing/controller-metadata';
import { SubscriptionSelfServiceController } from './subscription-self-service.controller';
import type { SubscriptionLifecycleService } from './subscription-lifecycle.service';

/**
 * A FRONTEIRA DAS TRES OPERACOES QUE NAO TINHAM PORTA.
 *
 * `requestCancellation`, `revokeCancellation` e `changePlan` viveram
 * implementados e testados sem controller nenhum: ninguem conseguia chama-los.
 * Estas provas cobrem o que o controller ACRESCENTA — autoridade, identidade do
 * comando e validacao de entrada — e nao a regra, que ja tem prova propria
 * contra Postgres em `subscription-lifecycle.integration.spec.ts`.
 *
 * As asserções de metadado leem os decoradores REAIS da classe. Trocar
 * `tenant.manage` por `settings.manage` (que o `manager` de filial tem) ou
 * remover o `StepUpGuard` de um cancelamento de contrato passa a reprovar aqui,
 * em vez de aparecer como "fulano cancelou a assinatura" meses depois.
 */
describe('SubscriptionSelfServiceController', () => {
  function montar() {
    const lifecycle = {
      requestCancellation: jest.fn(() =>
        Promise.resolve({ cancelAtPeriodEnd: true }),
      ),
      revokeCancellation: jest.fn(() =>
        Promise.resolve({ cancelAtPeriodEnd: false }),
      ),
      changePlan: jest.fn(() => Promise.resolve({ replay: false })),
    };
    return {
      lifecycle,
      controller: new SubscriptionSelfServiceController(
        lifecycle as unknown as SubscriptionLifecycleService,
      ),
    };
  }

  function user(tenantId: string): JwtPayload {
    return {
      sub: 'owner-1',
      tenantId,
      branchId: 'branch-1',
      email: 'dono@restaurante.invalid',
      permissions: ['tenant.manage'],
    };
  }

  it('exige tenant.manage — a permissao que o gerente de filial NAO tem', () => {
    /*
     * `tenant.manage` e a unica chave do catalogo que o template `manager`
     * exclui explicitamente (`rbac-catalog.ts`), e por isso ela e "o dono da
     * assinatura" escrito em RBAC. As LEITURAS vizinhas continuam em
     * `settings.manage`: ver o plano e operacao de filial, trocar de plano nao.
     */
    expect(
      controllerMetadata(
        REQUIRED_PERMISSIONS_KEY,
        SubscriptionSelfServiceController,
      ),
    ).toEqual(['tenant.manage']);
  });

  it('cobra segundo fator recente em toda a classe', () => {
    expect(
      controllerMetadata(GUARDS_METADATA, SubscriptionSelfServiceController),
    ).toContain(StepUpGuard);
  });

  it('o tenant vem SEMPRE do JWT, nunca do corpo ou da URL', async () => {
    const { controller, lifecycle } = montar();

    await controller.requestCancellation(user('tenant-do-jwt'));
    await controller.revokeCancellation(user('tenant-do-jwt'));

    expect(lifecycle.requestCancellation).toHaveBeenCalledWith({
      tenantId: 'tenant-do-jwt',
      actorId: 'owner-1',
    });
    expect(lifecycle.revokeCancellation).toHaveBeenCalledWith({
      tenantId: 'tenant-do-jwt',
      actorId: 'owner-1',
    });
  });

  /*
   * A CHAVE IDEMPOTENTE DA TROCA DE PLANO VEM DO CABECALHO, E E UMA SO.
   *
   * A rota de super-admin ao lado aceita a chave no CORPO e ainda passa pelo
   * cabecalho do interceptor — duas identidades para o mesmo comando, que podem
   * divergir. Aqui ha uma: a que o interceptor ja exigiu e validou.
   */
  it('repassa a chave do cabecalho como identidade da troca de plano', async () => {
    const { controller, lifecycle } = montar();

    await controller.changePlan(
      user('tenant-a'),
      { planCode: 'PREMIUM', planVersion: 3 },
      'troca-2026-08-29-001',
    );

    expect(lifecycle.changePlan).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      actorId: 'owner-1',
      planCode: 'PREMIUM',
      planVersion: 3,
      idempotencyKey: 'troca-2026-08-29-001',
    });
  });

  it('a troca de plano e dona da propria transacao, e nao do embrulho HTTP', () => {
    /*
     * `execution: 'domain'` nao e detalhe de configuracao: e o que impede o
     * interceptor de embrulhar o handler numa transacao. O upgrade cobra a
     * diferenca no PROVIDER depois do commit, e sob o embrulho essa chamada de
     * rede rodaria com a transacao aberta e o lock consultivo do tenant na mao.
     * As duas rotas de cancelamento continuam no embrulho: elas nao falam com
     * ninguem de fora.
     */
    const politica = handlerMetadata(
      REQUIRE_IDEMPOTENCY,
      SubscriptionSelfServiceController.prototype,
      'changePlan',
    );

    expect(politica).toMatchObject({
      scope: 'commercial-subscription.change-plan',
      execution: 'domain',
    });
    expect(
      handlerMetadata(
        REQUIRE_IDEMPOTENCY,
        SubscriptionSelfServiceController.prototype,
        'requestCancellation',
      ),
    ).toMatchObject({ execution: 'http' });
  });

  it('recusa versao de plano fracionaria ou negativa na fronteira', () => {
    const { controller, lifecycle } = montar();

    for (const invalida of [0, -1, 2.5, Number.NaN]) {
      // A recusa e SINCRONA, antes de existir promessa: a validacao roda na
      // primeira linha do handler e nada foi iniciado para ser desfeito.
      expect(() =>
        controller.changePlan(
          user('tenant-a'),
          { planCode: 'PREMIUM', planVersion: invalida },
          'troca-2026-08-29-002',
        ),
      ).toThrow('Versao do plano invalida.');
    }
    // Nenhuma delas chegou a virar consulta: um filtro invalido acharia zero
    // linhas e sairia pela porta errada, dizendo "plano indisponivel" para o
    // que na verdade era um corpo malformado.
    expect(lifecycle.changePlan).not.toHaveBeenCalled();
  });
});
