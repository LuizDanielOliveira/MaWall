/**
 * QUEM PODE O QUE COM A NOTA FISCAL (nota fiscal, passo F2).
 *
 * NENHUMA PERMISSAO NOVA, de proposito. Chave nova no RBAC exige migracao de
 * dados (o cargo ja criado nao a ganha sozinho; ver `FACTORY_WITHHELD_PERMISSIONS`
 * e o clone da conta-modelo em `rbac-catalog.ts`), e isso pesa contra a regra
 * do dono de "no maximo 1 dia ou horas" do interesse ao uso. As quatro acoes
 * cabem em autoridades que a casa ja tem, com o mesmo sentido:
 *
 *   view      `bill.view`            a nota e um retrato da conta: quem ve a
 *                                    conta ve a nota dela (o CPF sai mascarado,
 *                                    `fiscal-document.view.ts`);
 *   configure `settings.manage`      o emitente, a serie e as linhas sem
 *                                    produto ja moram em Configuracoes (F1);
 *   cancel    `bill.payment.reverse` cancelar a nota desfaz uma venda
 *                                    perante o fisco, como o estorno desfaz o
 *                                    dinheiro: e a autoridade do gerente, que o
 *                                    garcom nao tem de fabrica;
 *   reissue   `bill.payment.reverse` reemitir depois de uma recusa ou de um
 *                                    cancelamento e a mesma mao que cancela.
 *
 * O spec confere que as quatro existem no catalogo, que o gerente tem todas e
 * que o garcom nao cancela nem reemite.
 */
export const FISCAL_DOCUMENT_AUTHORITY = {
  view: 'bill.view',
  configure: 'settings.manage',
  cancel: 'bill.payment.reverse',
  reissue: 'bill.payment.reverse',
} as const;

export type FiscalDocumentAction = keyof typeof FISCAL_DOCUMENT_AUTHORITY;

/** A chave do RBAC que a acao exige. */
export function fiscalDocumentPermission(action: FiscalDocumentAction): string {
  return FISCAL_DOCUMENT_AUTHORITY[action];
}
