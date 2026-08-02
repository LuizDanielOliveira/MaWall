import { IntegrationAuthorityMode } from '@prisma/client';
import {
  AUTHORITY_EFFECT_FLAGS,
  AUTHORITY_REASONS,
  authorityEffectsWithoutOrderOwnership,
  DEFAULT_AUTHORITY_POLICY,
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
      expect(
        resolveAuthority({ ...owningEverything, authorityMode }).mayMirror,
      ).toBe(true);
    }
    expect(resolveAuthority(null).mayMirror).toBe(true);
  });
});

/**
 * A regra de coerencia virou funcao propria porque agora ela tem DOIS
 * consumidores: o processamento (aqui, em runtime) e a gravacao da matriz, que
 * recusa a combinacao na porta em vez de aceitar uma linha que sera negada
 * depois em silencio. Se as duas divergirem, o dono liga a baixa de estoque na
 * tela, ve "salvo", e nenhum pedido nunca baixa estoque.
 */
describe('authorityEffectsWithoutOrderOwnership', () => {
  const nothing: AuthorityPolicyInput = {
    authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
    ownsOrderLifecycle: false,
    ownsStockEffects: false,
    ownsKitchenTickets: false,
    ownsBilling: false,
    ownsFiscal: false,
  };

  it('nao acusa nada quando ninguem concedeu efeito nenhum', () => {
    expect(authorityEffectsWithoutOrderOwnership(nothing)).toEqual([]);
  });

  it('nao acusa nada quando o ciclo do pedido e nosso', () => {
    expect(
      authorityEffectsWithoutOrderOwnership({
        ...nothing,
        ownsOrderLifecycle: true,
        ownsStockEffects: true,
        ownsFiscal: true,
      }),
    ).toEqual([]);
  });

  it.each(AUTHORITY_EFFECT_FLAGS)('acusa %s orfao pelo nome', (flag) => {
    expect(
      authorityEffectsWithoutOrderOwnership({ ...nothing, [flag]: true }),
    ).toEqual([flag]);
  });

  it('acusa TODOS os orfaos, nao so o primeiro', () => {
    // A mensagem de recusa cita os campos: parar no primeiro faria o dono
    // desligar um, tentar de novo e levar a mesma recusa por outro motivo.
    expect(
      authorityEffectsWithoutOrderOwnership({
        ...nothing,
        ownsStockEffects: true,
        ownsKitchenTickets: true,
        ownsBilling: true,
        ownsFiscal: true,
      }),
    ).toEqual([...AUTHORITY_EFFECT_FLAGS]);
  });

  /**
   * O modo nao entra na conta: uma linha incoerente gravada sob
   * CONTROL_PLANE_READ e uma bomba-relogio, porque `resolveAuthority` so a
   * examina quando o modo VIRA SOR — e ai o efeito e negado sem que ninguem
   * tenha mudado os flags.
   */
  it.each([
    IntegrationAuthorityMode.CONTROL_PLANE_READ,
    IntegrationAuthorityMode.ASSISTED_WRITE,
    IntegrationAuthorityMode.RESTAURANT_OS_SOR,
  ])('acusa a incoerencia em qualquer modo (%s)', (authorityMode) => {
    expect(
      authorityEffectsWithoutOrderOwnership({
        ...nothing,
        authorityMode,
        ownsStockEffects: true,
      }),
    ).toEqual(['ownsStockEffects']);
  });

  it('e a MESMA regra que a decisao de runtime usa', () => {
    const orphan: AuthorityPolicyInput = { ...nothing, ownsBilling: true };
    expect(
      authorityEffectsWithoutOrderOwnership(orphan).length,
    ).toBeGreaterThan(0);
    expect(resolveAuthority(orphan).reason).toBe(AUTHORITY_REASONS.INCOHERENT);
  });
});

/**
 * A tela mostra o default como DEFAULT. Para isso ela precisa de campos
 * editaveis — e a ausencia de linha nao tem campos. `DEFAULT_AUTHORITY_POLICY`
 * e essa projecao, e so vale enquanto praticar exatamente o que a ausencia
 * pratica.
 */
describe('DEFAULT_AUTHORITY_POLICY', () => {
  it('decide igualzinho a ausencia de linha, exceto pelo motivo', () => {
    const absent = resolveAuthority(null);
    const explicit = resolveAuthority(DEFAULT_AUTHORITY_POLICY);

    expect(explicit.mode).toBe(absent.mode);
    expect(explicit.mayMirror).toBe(absent.mayMirror);
    expect(explicit.mayMaterializeOrder).toBe(absent.mayMaterializeOrder);
    expect(explicit.mayApplyStockEffects).toBe(absent.mayApplyStockEffects);
    expect(explicit.mayCreateKitchenTickets).toBe(
      absent.mayCreateKitchenTickets,
    );
    expect(explicit.mayCreateBilling).toBe(absent.mayCreateBilling);
    expect(explicit.mayIssueFiscal).toBe(absent.mayIssueFiscal);
    expect(explicit.mayCommandProvider).toBe(absent.mayCommandProvider);
    // O motivo DIFERE de proposito: "ninguem decidiu" e "decidiram espelhar"
    // sao a mesma pratica com auditorias diferentes.
    expect(absent.reason).toBe(AUTHORITY_REASONS.UNCONFIGURED);
    expect(explicit.reason).toBe(AUTHORITY_REASONS.CONTROL_PLANE);
  });

  it('e o modo espelho puro: nenhum efeito local, nenhum comando', () => {
    expect(
      producesLocalEffects(resolveAuthority(DEFAULT_AUTHORITY_POLICY)),
    ).toBe(false);
    expect(DEFAULT_AUTHORITY_POLICY.ownsOrderLifecycle).toBe(false);
    for (const flag of AUTHORITY_EFFECT_FLAGS) {
      expect(DEFAULT_AUTHORITY_POLICY[flag]).toBe(false);
    }
  });
});
