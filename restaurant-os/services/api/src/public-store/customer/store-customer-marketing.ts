/**
 * O OPT-IN DE NOVIDADES E SE ELE PODE SER USADO (decisao D5 do dono, 02/10/2026).
 *
 * A caixa "quero receber novidades e promocoes" e gravada como a pessoa
 * marcou — e a vontade de quem digitou, e apagar seria mentir sobre o que ela
 * escolheu. Mas o telefone da conta por SENHA nao e verificado (decisao de
 * 30/09: senha em vez de SMS): qualquer um cria a conta com o numero de outra
 * pessoa. Um consentimento de marketing dado nessa conta seria um
 * consentimento EM NOME DE OUTRA PESSOA, que a LGPD (art. 7, I, e art. 8)
 * nao reconhece. Entao:
 *
 *   - `marketingOptIn`: o que a pessoa marcou (como sempre);
 *   - `marketingOptInUsable`: se a loja PODE usar — so com o telefone provado;
 *   - `phoneVerified`: a prova. Hoje so a conta nascida pelo CODIGO (OTP)
 *     provou ter o aparelho; a conta de senha so DECLAROU o numero. A mesma
 *     leitura que o cupom usa (`CouponIdentity.phoneProven`, em
 *     `coupons.service.ts`): `passwordChangedAt === null` e a conta que nunca
 *     teve senha, ou seja, nasceu pelo codigo.
 *
 * Quando a verificacao por SMS chegar (Twilio Verify ja tem schema), ela vira
 * a segunda forma de `phoneVerified` — e nenhum consumidor deste tipo muda.
 *
 * QUEM CONSOME: o perfil do `GET /me` (a loja mostra "ativa quando seu numero
 * for confirmado"), a busca do encarregado em `v1/storefront/accounts` (o bloco
 * LGPD do painel), a ficha do cliente no CRM e o espelho em
 * `Customer.preferences`. Nenhuma campanha pode ler `marketingOptIn` sem ler
 * `marketingOptInUsable` — e por isso os dois viajam juntos, sempre.
 */
export type MarketingConsentView = {
  marketingOptIn: boolean;
  marketingOptInUsable: boolean;
  phoneVerified: boolean;
};

export function phoneVerifiedOf(account: {
  passwordChangedAt?: Date | null;
}): boolean {
  // `=== null` estrito: coluna ausente (select antigo, duble) cai no lado
  // conservador, "nao provado" — a mesma regra de `CouponIdentity`.
  return account.passwordChangedAt === null;
}

export function marketingConsentOf(account: {
  marketingOptInAt?: Date | null;
  passwordChangedAt?: Date | null;
}): MarketingConsentView {
  // `!= null`: coluna ausente (select antigo, duble) le como "nao marcou".
  const marketingOptIn = account.marketingOptInAt != null;
  const phoneVerified = phoneVerifiedOf(account);
  return {
    marketingOptIn,
    marketingOptInUsable: marketingOptIn && phoneVerified,
    phoneVerified,
  };
}

/**
 * O UNICO LEITOR do opt-in gravado em `Customer.preferences` (m3, revisao de
 * seguranca da R1+R2). Toda campanha futura que olhar o CRM passa por aqui:
 * so `marketingOptInUsable === true` autoriza. Registro antigo sem a chave,
 * JSON quebrado ou `marketingOptIn: true` sozinho NAO autorizam — quem lesse
 * `usable !== false` erraria justamente nos cadastros de 29/09 a 02/10, que
 * gravaram o opt-in antes da trava D5 existir (a migration
 * `20261002180000_loja_r1_optin_legado` tambem os marca, mas o leitor nao
 * depende dela).
 */
export function marketingUsableFromPreferences(preferences: unknown): boolean {
  return (
    typeof preferences === 'object' &&
    preferences !== null &&
    !Array.isArray(preferences) &&
    (preferences as { marketingOptInUsable?: unknown }).marketingOptInUsable ===
      true
  );
}
