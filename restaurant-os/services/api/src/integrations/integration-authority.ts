import { IntegrationAuthorityMode } from '@prisma/client';

/**
 * Decide o que uma conexao pode PRODUZIR ao processar um registro externo.
 *
 * A regra-mae do modelo canonico e que nenhum canal cria uma segunda verdade
 * silenciosa. A leitura ingenua dessa regra — "entao materialize tudo aqui" —
 * inverte o problema quando o restaurante mantem um PDV externo autoritativo:
 * o pedido do marketplace ja baixou estoque, ja abriu comanda e ja virou
 * documento fiscal do outro lado. Materializar de novo nao unifica a verdade,
 * duplica a venda em dois sistemas que nao se falam.
 *
 * Por isso a autoridade e um dado, nao uma constante do codigo. E por isso o
 * default e o caso restritivo: efeito duplicado de estoque ou fiscal nao se
 * desfaz com rollback de deploy.
 */

export type AuthorityPolicyInput = {
  authorityMode: IntegrationAuthorityMode;
  ownsOrderLifecycle: boolean;
  ownsStockEffects: boolean;
  ownsKitchenTickets: boolean;
  ownsBilling: boolean;
  ownsFiscal: boolean;
};

export type AuthorityDecision = {
  mode: IntegrationAuthorityMode;
  /** Espelhar e sempre permitido: e leitura, nao efeito. */
  mayMirror: true;
  mayMaterializeOrder: boolean;
  mayApplyStockEffects: boolean;
  mayCreateKitchenTickets: boolean;
  mayCreateBilling: boolean;
  mayIssueFiscal: boolean;
  /** Comando de saida para o provedor (aceitar, despachar, cancelar). */
  mayCommandProvider: boolean;
  /**
   * Por que a decisao saiu assim. Vai para o audit trail: uma negativa sem
   * motivo vira "o sistema nao quis", que ninguem consegue investigar.
   */
  reason: string;
};

const MIRROR_ONLY = {
  mayMaterializeOrder: false,
  mayApplyStockEffects: false,
  mayCreateKitchenTickets: false,
  mayCreateBilling: false,
  mayIssueFiscal: false,
} as const;

export const AUTHORITY_REASONS = {
  UNCONFIGURED: 'authority_policy_absent',
  CONTROL_PLANE: 'authority_control_plane_read',
  ASSISTED: 'authority_assisted_write_no_local_effects',
  SOR: 'authority_restaurant_os_sor',
  INCOHERENT: 'authority_effects_without_order_ownership',
} as const;

/**
 * @param policy linha da matriz, ou `null` quando ninguem decidiu ainda.
 */
export function resolveAuthority(
  policy: AuthorityPolicyInput | null,
): AuthorityDecision {
  // Sem decisao explicita, espelha. Um default permissivo aqui significaria
  // que ESQUECER de configurar produz efeito duplicado em producao — a falha
  // mais cara possivel disparada pela omissao mais provavel.
  if (!policy) {
    return {
      mode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
      mayMirror: true,
      ...MIRROR_ONLY,
      mayCommandProvider: false,
      reason: AUTHORITY_REASONS.UNCONFIGURED,
    };
  }

  if (policy.authorityMode === IntegrationAuthorityMode.CONTROL_PLANE_READ) {
    // Os flags `owns*` sao ignorados de proposito. Eles descrevem uma intencao
    // que so vale sob RESTAURANT_OS_SOR; honra-los aqui faria uma linha
    // meio-editada (flags ligados, modo ainda em leitura) produzir efeito.
    return {
      mode: policy.authorityMode,
      mayMirror: true,
      ...MIRROR_ONLY,
      mayCommandProvider: false,
      reason: AUTHORITY_REASONS.CONTROL_PLANE,
    };
  }

  if (policy.authorityMode === IntegrationAuthorityMode.ASSISTED_WRITE) {
    // Escreve NO PROVEDOR, nao no dominio local. E o modo de quem opera o
    // marketplace pelo Restaurant OS mas fatura pelo PDV externo.
    return {
      mode: policy.authorityMode,
      mayMirror: true,
      ...MIRROR_ONLY,
      mayCommandProvider: true,
      reason: AUTHORITY_REASONS.ASSISTED,
    };
  }

  // RESTAURANT_OS_SOR. Aqui os flags valem — com uma coerencia obrigatoria:
  // estoque, comanda, conta e fiscal sao efeitos DE UM PEDIDO. Sem posse do
  // ciclo do pedido nao existe pedido canonico a que atribui-los, e o efeito
  // ficaria orfao: movimento de estoque sem venda, comanda sem origem.
  // Recusar tudo e a unica saida honesta — aplicar parcialmente esconderia a
  // configuracao incoerente atras de um comportamento plausivel.
  if (
    !policy.ownsOrderLifecycle &&
    (policy.ownsStockEffects ||
      policy.ownsKitchenTickets ||
      policy.ownsBilling ||
      policy.ownsFiscal)
  ) {
    return {
      mode: policy.authorityMode,
      mayMirror: true,
      ...MIRROR_ONLY,
      mayCommandProvider: false,
      reason: AUTHORITY_REASONS.INCOHERENT,
    };
  }

  return {
    mode: policy.authorityMode,
    mayMirror: true,
    mayMaterializeOrder: policy.ownsOrderLifecycle,
    mayApplyStockEffects: policy.ownsStockEffects,
    mayCreateKitchenTickets: policy.ownsKitchenTickets,
    mayCreateBilling: policy.ownsBilling,
    mayIssueFiscal: policy.ownsFiscal,
    mayCommandProvider: true,
    reason: AUTHORITY_REASONS.SOR,
  };
}

/**
 * A conexao pode produzir QUALQUER efeito canonico local?
 *
 * Existe para o chamador nao precisar repetir a conjuncao — e errar por
 * omissao ao esquecer um dos efeitos numa checagem futura.
 */
export function producesLocalEffects(decision: AuthorityDecision): boolean {
  return (
    decision.mayMaterializeOrder ||
    decision.mayApplyStockEffects ||
    decision.mayCreateKitchenTickets ||
    decision.mayCreateBilling ||
    decision.mayIssueFiscal
  );
}
