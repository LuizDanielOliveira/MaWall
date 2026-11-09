/**
 * O TETO DO TROCO E AS NOTAS SUGERIDAS do pedido feito no painel (07/11/2026).
 *
 * O seletor de forma de pagamento que morava aqui saiu na onda 5: o "Novo
 * pedido" (`features/novo-pedido`) tem o proprio, e as regras do troco (nota
 * abaixo do total, troco acima do teto, no balcao, na retirada e na entrega)
 * moram em `features/novo-pedido/model/rules.ts`. Ficam so as duas medidas que
 * ele usa.
 *
 * A tela so ajuda: quem decide e o servidor (`resolvePanelPaymentIntent`), que
 * calcula o troco sobre o total da transacao e recusa nota menor que o total
 * ou troco acima do teto da filial.
 */

/**
 * O teto de troco desta tela, pela regra do servidor (`publicCashChangeLimit`):
 * a entrega leva ate o teto da filial; balcao e retirada recebem no caixa, que
 * pode proibir qualquer excedente (`allowOverpayment`).
 */
export function panelChangeLimit(
  settings:
    | { publicOrderMaxChangeCents?: number; allowOverpayment?: boolean }
    | null
    | undefined,
  context: "delivery" | "counter",
): number {
  const max = settings?.publicOrderMaxChangeCents ?? 10_000;
  if (context === "counter" && settings?.allowOverpayment !== true) return 0;
  return Math.max(0, max);
}

/**
 * Notas sugeridas para o "troco para": a proxima de 20, 50, 100 e 200 acima do
 * total, so as que cabem no teto de troco, ate tres. Um pedido de R$ 37,50 vira
 * 40, 50 e 100; um de R$ 80, so 100 (200 passaria do teto de R$ 100).
 */
export function changeSuggestions(
  totalCents: number,
  maxChangeCents: number,
): number[] {
  if (!(totalCents > 0) || !(maxChangeCents > 0)) return [];
  const found = new Set<number>();
  for (const step of [2_000, 5_000, 10_000, 20_000]) {
    const up = Math.ceil(totalCents / step) * step;
    const note = up === totalCents ? up + step : up;
    if (note - totalCents <= maxChangeCents) found.add(note);
  }
  return [...found].sort((a, b) => a - b).slice(0, 3);
}
