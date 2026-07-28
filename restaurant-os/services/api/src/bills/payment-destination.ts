/**
 * PARA ONDE VAI O DINHEIRO DESTE PAGAMENTO.
 *
 * A regra vive aqui, fora da transação de 300 linhas que a executava, por dois
 * motivos: ela é a parte que decide se o operador consegue ou não receber o
 * cliente, e ela precisa ser lida sem paginar meia tela de locks e recálculos.
 *
 * Três destinos, nenhum deles um beco:
 *
 *   CAIXA    — há caixa aberto. O caminho normal.
 *   CARTEIRA — não há caixa aberto e o operador declarou um motivo. O dinheiro
 *              é aceito e fica na carteira da filial até ter destino.
 *   BLOQUEADO— não há caixa aberto, a filial exige um, e ninguém declarou nada.
 *              Não é um erro final: é a pergunta que a tela transforma em
 *              escolha (abrir o caixa ou guardar na carteira).
 *
 * Note que `walletReason` só tem efeito SEM caixa aberto. Havendo um, o
 * pagamento pertence a ele — deixar alguém desviar para a carteira com o caixa
 * aberto criaria um buraco na conferência de gaveta que ninguém pediu.
 */
export type PaymentDestination =
  | { kind: 'REGISTER' }
  | { kind: 'WALLET'; reason: string }
  | { kind: 'BLOCKED' };

export function resolvePaymentDestination(input: {
  hasOpenRegister: boolean;
  requireOpenRegister: boolean;
  walletReason?: string | null;
}): PaymentDestination {
  if (input.hasOpenRegister) return { kind: 'REGISTER' };

  const reason = input.walletReason?.trim() ?? '';
  if (reason.length > 0) return { kind: 'WALLET', reason };

  // Sem caixa e sem exigência, o comportamento histórico continua: o pagamento
  // entra sem vínculo e aparece em "pagamentos sem caixa", de onde pode ser
  // vinculado, conferido, mandado para a carteira ou ignorado.
  return input.requireOpenRegister ? { kind: 'BLOCKED' } : { kind: 'REGISTER' };
}

/** Código lido pela tela para abrir a escolha em vez de mostrar um erro cru. */
export const CASH_REGISTER_REQUIRED = 'CASH_REGISTER_REQUIRED';
