import { IntegrationAuthorityMode } from '@prisma/client';
import {
  AUTHORITY_REASONS,
  producesLocalEffects,
  resolveAuthority,
  type AuthorityPolicyInput,
} from './integration-authority';

/**
 * Este modulo decide se um pedido de marketplace vira venda de verdade aqui ou
 * so um espelho. Errar para o lado permissivo produz baixa de estoque dupla e
 * documento fiscal duplicado — dano que nao se desfaz com rollback. Os testes
 * abaixo cobrem principalmente os caminhos de NEGATIVA.
 */
describe('resolveAuthority', () => {
  const owningEverything: AuthorityPolicyInput = {
    authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
    ownsOrderLifecycle: true,
    ownsStockEffects: true,
    ownsKitchenTickets: true,
    ownsBilling: true,
    ownsFiscal: true,
  };

  it('espelha e nada mais quando ninguem decidiu a autoridade', () => {
    const decision = resolveAuthority(null);

    expect(decision.mode).toBe(IntegrationAuthorityMode.CONTROL_PLANE_READ);
    expect(decision.mayMirror).toBe(true);
    expect(producesLocalEffects(decision)).toBe(false);
    expect(decision.mayCommandProvider).toBe(false);
    expect(decision.reason).toBe(AUTHORITY_REASONS.UNCONFIGURED);
  });

  /**
   * O caso da linha meio-editada: alguem ligou os flags de posse e deixou o
   * modo em leitura. Honrar os flags aqui transformaria um rascunho de
   * configuracao em efeito produtivo.
   */
  it('ignora os flags de posse enquanto o modo for de leitura', () => {
    const decision = resolveAuthority({
      ...owningEverything,
      authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
    });

    expect(producesLocalEffects(decision)).toBe(false);
    expect(decision.mayCommandProvider).toBe(false);
    expect(decision.reason).toBe(AUTHORITY_REASONS.CONTROL_PLANE);
  });

  it('deixa comandar o provedor sem produzir efeito local em assisted write', () => {
    const decision = resolveAuthority({
      ...owningEverything,
      authorityMode: IntegrationAuthorityMode.ASSISTED_WRITE,
    });

    expect(decision.mayCommandProvider).toBe(true);
    expect(producesLocalEffects(decision)).toBe(false);
    expect(decision.reason).toBe(AUTHORITY_REASONS.ASSISTED);
  });

  it('materializa e aplica efeitos quando o Restaurant OS e dono', () => {
    const decision = resolveAuthority(owningEverything);

    expect(decision.mayMaterializeOrder).toBe(true);
    expect(decision.mayApplyStockEffects).toBe(true);
    expect(decision.mayCreateKitchenTickets).toBe(true);
    expect(decision.mayCreateBilling).toBe(true);
    expect(decision.mayIssueFiscal).toBe(true);
    expect(decision.mayCommandProvider).toBe(true);
    expect(decision.reason).toBe(AUTHORITY_REASONS.SOR);
  });

  it('honra posse parcial sem inferir o que nao foi concedido', () => {
    const decision = resolveAuthority({
      ...owningEverything,
      ownsStockEffects: false,
      ownsFiscal: false,
    });

    expect(decision.mayMaterializeOrder).toBe(true);
    expect(decision.mayCreateKitchenTickets).toBe(true);
    // O PDV externo continua dono da baixa e do documento.
    expect(decision.mayApplyStockEffects).toBe(false);
    expect(decision.mayIssueFiscal).toBe(false);
  });

  /**
   * Estoque, comanda, conta e fiscal sao efeitos DE UM PEDIDO. Conceder um
   * deles sem o ciclo do pedido produziria movimento de estoque sem venda a
   * que atribui-lo. Aplicar parcialmente esconderia a incoerencia atras de um
   * comportamento plausivel, entao a decisao e recusar tudo e dizer por que.
   */
  it.each([
    ['ownsStockEffects' as const],
    ['ownsKitchenTickets' as const],
    ['ownsBilling' as const],
    ['ownsFiscal' as const],
  ])('recusa %s concedido sem posse do ciclo do pedido', (flag) => {
    const decision = resolveAuthority({
      authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
      ownsOrderLifecycle: false,
      ownsStockEffects: false,
      ownsKitchenTickets: false,
      ownsBilling: false,
      ownsFiscal: false,
      [flag]: true,
    });

    expect(producesLocalEffects(decision)).toBe(false);
    expect(decision.reason).toBe(AUTHORITY_REASONS.INCOHERENT);
  });

  it('aceita SOR sem nenhum efeito concedido como espelho comandavel', () => {
    const decision = resolveAuthority({
      authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
      ownsOrderLifecycle: false,
      ownsStockEffects: false,
      ownsKitchenTickets: false,
      ownsBilling: false,
      ownsFiscal: false,
    });

    expect(producesLocalEffects(decision)).toBe(false);
    expect(decision.mayCommandProvider).toBe(true);
    expect(decision.reason).toBe(AUTHORITY_REASONS.SOR);
  });

  it('nunca desliga o espelho: proveniencia e leitura, nao efeito', () => {
    const modes = [
      IntegrationAuthorityMode.CONTROL_PLANE_READ,
      IntegrationAuthorityMode.ASSISTED_WRITE,
      IntegrationAuthorityMode.RESTAURANT_OS_SOR,
    ];
    for (const authorityMode of modes) {
      expect(resolveAuthority({ ...owningEverything, authorityMode }).mayMirror).toBe(
        true,
      );
    }
    expect(resolveAuthority(null).mayMirror).toBe(true);
  });
});
