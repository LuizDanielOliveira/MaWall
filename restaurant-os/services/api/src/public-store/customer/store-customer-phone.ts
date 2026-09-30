/**
 * O TELEFONE COMO CHAVE — a normalizacao que faz de tres grafias uma so.
 *
 * `(98) 98877-0142`, `5598988770142` e `+55 98 98877 0142` sao a MESMA pessoa;
 * se cada grafia fosse uma chave de teto, o atacante ganharia tres cotas por
 * numero e o cliente legitimo poderia ter duas contas (S-02, item 3). Tudo que
 * toca telefone neste modulo passa por aqui ANTES de qualquer consulta ou
 * contador — o banco so conhece a forma canonica.
 *
 * SO CELULAR BRASILEIRO (`+55` + DDD 11..99 + 9 + 8 digitos), o mesmo regex do
 * CHECK de `StoreCustomerAccount.phoneE164`. Fixo, estrangeiro e numero curto
 * devolvem `null`: o chamador responde o MESMO 202 e nao envia nada.
 */
export const BRAZILIAN_MOBILE_E164 = /^\+55[1-9][0-9]9[0-9]{8}$/;

export function normalizeBrazilianMobile(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 32) return null;
  // Um `+` so e aceito na frente; qualquer outro caractere nao numerico e
  // separador (parenteses, espaco, hifen, ponto) e descartado.
  if (/[^\d\s().+-]/.test(trimmed)) return null;
  if (trimmed.indexOf('+') > 0) return null;
  const digits = trimmed.replace(/\D+/g, '');

  let national: string;
  if (digits.length === 11) {
    // DDD + 9 digitos, sem codigo do pais.
    national = digits;
  } else if (digits.length === 13 && digits.startsWith('55')) {
    national = digits.slice(2);
  } else {
    return null;
  }

  const e164 = `+55${national}`;
  return BRAZILIAN_MOBILE_E164.test(e164) ? e164 : null;
}

/**
 * A forma que a tela mostra e que sai em toda resposta e relatorio:
 * `+55 98 •••••-0142`. Os quatro ultimos digitos bastam para a pessoa
 * reconhecer o proprio numero e nao bastam para ninguem discar.
 */
export function maskPhoneE164(e164: string): string {
  const match = /^\+55(\d{2})(\d{5})(\d{4})$/.exec(e164);
  if (!match) return '•••';
  return `+55 ${match[1]} •••••-${match[3]}`;
}
