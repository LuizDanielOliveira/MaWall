/**
 * "EXIGIR CONTA ANTES DO PEDIDO" — A TRAVA (achado X8, contrato c6 da onda R1,
 * 02/10/2026).
 *
 * O DEFEITO. A chave por filial `publicRequireCustomerAccountBeforePayment`
 * valia para TODO pedido (dinheiro e mesa inclusive — decisao D3 do dono: e
 * assim que deve ser) e era conferida sozinha. Mas o login do cliente depende
 * de duas coisas que a chave nao enxergava:
 *
 *   - o login LIGADO NA FILIAL (`publicCustomerLoginEnabled`); e
 *   - a capacidade de login DA PLATAFORMA (`PUBLIC_CUSTOMER_PASSWORD_LOGIN` ou
 *     o legado `PUBLIC_CUSTOMER_LOGIN`), que se DESLIGA SOZINHA quando o
 *     captcha fica mal configurado (`release-capabilities.ts`).
 *
 * Com qualquer uma das duas fora, a loja exigia uma conta que ninguem conseguia
 * abrir: zero pedidos, sem nenhum aviso. "A loja nunca cai para zero pedidos"
 * e a regra que este arquivo implementa:
 *
 *   - a exigencia so VALE (`effective`) com as duas no lugar;
 *   - sem elas o pedido entra como VISITANTE, e quando o motivo e a
 *     plataforma (o dono nao escolheu isso) a central operacional acende;
 *   - o painel recusa LIGAR a exigencia sem login (409
 *     `STOREFRONT_REQUIRE_ACCOUNT_NEEDS_LOGIN`) e mostra por que ela nao vale
 *     (`requireAccountBlockedReason`).
 *
 * Uma funcao so para as tres leituras (envio do pedido, payload da loja e
 * painel), para elas nunca discordarem.
 *
 * O TERCEIRO MOTIVO, `REGISTRATION_CAPPED` (M1 da revisao de seguranca da
 * R1+R2): o teto de cadastro por filial (D4) fechou — ou o contador dele esta
 * fora do ar, quando o proprio cadastro fecha. Quem ja tem conta continua
 * entrando, mas cliente NOVO nao consegue abrir conta; com "exigir conta"
 * valendo, a loja pararia de vender para quem chega pela primeira vez, e um
 * atacante que paga captcha conseguiria isso toda hora. Mesmo desenho do
 * `LOGIN_UNAVAILABLE`: a exigencia deixa de valer enquanto durar, o pedido
 * entra como visitante e a central acende (com a alavanca do dono escrita).
 */
export type AccountRequirementBlockedReason =
  'LOGIN_DISABLED' | 'LOGIN_UNAVAILABLE' | 'REGISTRATION_CAPPED';

export const STOREFRONT_REQUIRE_ACCOUNT_NEEDS_LOGIN =
  'STOREFRONT_REQUIRE_ACCOUNT_NEEDS_LOGIN';

/**
 * O login do cliente existe NA PLATAFORMA agora? So a SENHA conta.
 *
 * Ate a onda R3 o codigo por SMS legado (`PUBLIC_CUSTOMER_LOGIN`) tambem
 * contava como porta. Desde 02/10/2026 (decisao do dono, D-R3-1) a loja nao
 * tem mais a tela de entrada por SMS: com so o legado ligado, "exigir conta"
 * mandaria o cliente para uma porta que nao existe e a loja cairia para zero
 * pedidos — exatamente o que este arquivo impede. Agora esse caso vira
 * `LOGIN_UNAVAILABLE`: o pedido entra como visitante e a central acende. A
 * loja faz o mesmo espelho em `public-response-schemas.ts`. O legado continua
 * so como chave da conta (`capabilities.customerLogin`); em producao a senha
 * esta ligada, entao nada muda la.
 */
export function customerLoginAvailable(release: {
  PUBLIC_CUSTOMER_LOGIN?: boolean;
  PUBLIC_CUSTOMER_PASSWORD_LOGIN?: boolean;
}): boolean {
  return release.PUBLIC_CUSTOMER_PASSWORD_LOGIN === true;
}

export type AccountRequirement = {
  /** O que o dono gravou. */
  required: boolean;
  /** O que vale de verdade agora: gravado E login disponivel nas duas pontas. */
  effective: boolean;
  /**
   * Por que a exigencia NAO PODERIA valer agora, ligada ou nao. A plataforma
   * vem primeiro: ligar o login da filial nao resolve uma plataforma sem login.
   */
  blockedReason: AccountRequirementBlockedReason | null;
};

export function accountRequirementOf(input: {
  required: boolean;
  branchLoginEnabled: boolean;
  loginAvailable: boolean;
  /**
   * O cadastro de conta nova esta aberto nesta filial? Ausente = nao lido
   * (quem nao precisa da resposta nao paga a leitura do contador): conta
   * como aberto. So `false` explicito vira `REGISTRATION_CAPPED`.
   */
  registrationOpen?: boolean;
}): AccountRequirement {
  const blockedReason: AccountRequirementBlockedReason | null =
    !input.loginAvailable
      ? 'LOGIN_UNAVAILABLE'
      : !input.branchLoginEnabled
        ? 'LOGIN_DISABLED'
        : input.registrationOpen === false
          ? 'REGISTRATION_CAPPED'
          : null;
  return {
    required: input.required,
    effective: input.required && blockedReason === null,
    blockedReason,
  };
}

/** A frase do 409 do painel, por motivo — escrita para o dono, que nao e tecnico. */
export function requireAccountNeedsLoginMessage(
  reason: Exclude<AccountRequirementBlockedReason, 'REGISTRATION_CAPPED'>,
): string {
  return reason === 'LOGIN_DISABLED'
    ? 'Para exigir conta, ligue primeiro o login de clientes desta loja.'
    : 'O login de clientes não está disponível na plataforma agora, então a loja não pode exigir conta. Os pedidos continuam entrando normalmente, sem conta.';
}

/**
 * Os motivos que IMPEDEM LIGAR a exigencia no painel (409). O teto de cadastro
 * fechado nao e um deles: ele passa sozinho quando a hora vira, e a exigencia
 * volta a valer — recusar o interruptor por isso obrigaria o dono a lembrar de
 * religar. O painel so mostra o motivo enquanto durar.
 */
export function blocksTurningRequirementOn(
  reason: AccountRequirementBlockedReason | null,
): reason is Exclude<AccountRequirementBlockedReason, 'REGISTRATION_CAPPED'> {
  return reason === 'LOGIN_DISABLED' || reason === 'LOGIN_UNAVAILABLE';
}
