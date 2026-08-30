import { SubscriptionStatus, TenantLifecycleStatus } from '@prisma/client';
import {
  tenantAccountState,
  TENANT_ACCOUNT_STATES,
} from './tenant-account-state';

/**
 * UMA VERDADE SOBRE "O CLIENTE ESTA ATIVO?".
 *
 * O RISCO REAL, e o motivo deste arquivo existir antes do servico. A conta
 * passou a ter DOIS eixos: o comercial (`SubscriptionStatus`, dirigido pelo
 * relogio da inadimplencia e por pagamento que entra) e o administrativo
 * (`TenantLifecycleStatus`, dirigido pelo dono da plataforma). Dois eixos sao
 * necessarios — sao perguntas diferentes, e sao escritos por autores
 * diferentes — mas duas RESPOSTAS seriam o pior resultado possivel: a tela
 * leria os dois campos e escolheria sozinha, e cada tela escolheria diferente.
 *
 * A saida nao e apagar um eixo: e declarar PRECEDENCIA, num lugar so, e cravar.
 *
 * POR QUE O ADMINISTRATIVO VENCE — medido, nao preferido:
 * `SubscriptionLifecycleService` devolve a assinatura para ACTIVE sozinho
 * quando um pagamento entra. Se "cortei este cliente" morasse em
 * `SubscriptionStatus.SUSPENDED`, um boleto pago por engano RELIGARIA a conta
 * que o dono cortou a mao, sem ninguem no comando. O eixo que uma maquina
 * escreve nao pode sobrepor o eixo que uma pessoa escreveu.
 */

const ASSINATURA_VIVA = {
  status: SubscriptionStatus.ACTIVE,
  effective: true,
  state: 'ACTIVE' as const,
};

describe('estado da conta (uma resposta so)', () => {
  it('conta viva com assinatura viva: opera', () => {
    const estado = tenantAccountState({
      lifecycleStatus: TenantLifecycleStatus.ACTIVE,
      subscription: ASSINATURA_VIVA,
    });

    expect(estado.state).toBe('OPERATING');
    expect(estado.canOperate).toBe(true);
    expect(estado.decidedBy).toBe('SUBSCRIPTION');
  });

  it('o degrau administrativo VENCE a assinatura viva — o pagamento nao religa quem foi cortado', () => {
    /*
     * O CASO QUE DA NOME AO ARQUIVO. Assinatura ACTIVE e efetiva, conta
     * SUSPENDED pelo dono. Sem precedencia declarada, a tela do plano diria
     * "Ativo" e a tela da conta diria "Suspenso" — sobre a mesma conta, na
     * mesma tela do mesmo painel.
     */
    const estado = tenantAccountState({
      lifecycleStatus: TenantLifecycleStatus.SUSPENDED,
      subscription: ASSINATURA_VIVA,
    });

    expect(estado.state).toBe('SUSPENDED');
    expect(estado.canOperate).toBe(false);
    expect(estado.decidedBy).toBe('PLATFORM');
  });

  it.each([
    [TenantLifecycleStatus.INACTIVE, 'INACTIVE'],
    [TenantLifecycleStatus.ANONYMIZED, 'ANONYMIZED'],
  ])('%s tambem vence a assinatura', (lifecycleStatus, esperado) => {
    const estado = tenantAccountState({
      lifecycleStatus,
      subscription: ASSINATURA_VIVA,
    });

    expect(estado.state).toBe(esperado);
    expect(estado.canOperate).toBe(false);
    expect(estado.decidedBy).toBe('PLATFORM');
  });

  it('conta viva com assinatura bloqueada: quem decide e o comercial, e ele diz por que', () => {
    const estado = tenantAccountState({
      lifecycleStatus: TenantLifecycleStatus.ACTIVE,
      subscription: {
        status: SubscriptionStatus.SUSPENDED,
        effective: false,
        state: 'SUSPENDED',
      },
    });

    expect(estado.state).toBe('BILLING_BLOCKED');
    expect(estado.canOperate).toBe(false);
    expect(estado.decidedBy).toBe('SUBSCRIPTION');
    expect(estado.subscriptionState).toBe('SUSPENDED');
  });

  it('conta viva SEM assinatura nenhuma nao vira "ativa" por omissao', () => {
    /*
     * O portao comercial FALHA ABERTO para tenant sem assinatura
     * (`pos-core.gate.ts`). Este resumo nao repete esse erro: ausencia de
     * assinatura e um estado nomeado, e nao um sim.
     */
    const estado = tenantAccountState({
      lifecycleStatus: TenantLifecycleStatus.ACTIVE,
      subscription: null,
    });

    expect(estado.state).toBe('NO_SUBSCRIPTION');
    expect(estado.canOperate).toBe(false);
    expect(estado.decidedBy).toBe('SUBSCRIPTION');
  });

  it('conta ANONIMIZADA continua terminal mesmo sem assinatura', () => {
    const estado = tenantAccountState({
      lifecycleStatus: TenantLifecycleStatus.ANONYMIZED,
      subscription: null,
    });

    expect(estado.state).toBe('ANONYMIZED');
    expect(estado.terminal).toBe(true);
  });

  it('so ANONYMIZED e terminal — os outros degraus tem volta', () => {
    expect(TENANT_ACCOUNT_STATES).toContain('ANONYMIZED');

    expect(
      tenantAccountState({
        lifecycleStatus: TenantLifecycleStatus.SUSPENDED,
        subscription: null,
      }).terminal,
    ).toBe(false);
    expect(
      tenantAccountState({
        lifecycleStatus: TenantLifecycleStatus.INACTIVE,
        subscription: null,
      }).terminal,
    ).toBe(false);
  });
});
