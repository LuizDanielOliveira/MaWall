/**
 * VALORES RAPIDOS DO TROCO (09/11/2026): as notas com que o cliente costuma
 * pagar, acima do total e dentro do teto de troco da loja. Um toque preenche
 * "Troco para quanto?" — ninguem precisa digitar "50,00" no celular.
 *
 * Arredonda o total para cima em degraus de nota (10, 20, 50, 100, 200) e
 * devolve no maximo tres valores distintos, do menor para o maior.
 *
 * Mora FORA de `checkout-rules.ts` de proposito: aquele arquivo e parte do
 * trilho de pagamento congelado (payment-rail-freeze.test.mjs). Isto so
 * PREENCHE o campo; quem valida o troco continua sendo `validateChange`.
 */
export function changeSuggestions(totalCents: number, maxChangeCents: number): number[] {
  if (!(totalCents > 0) || !(maxChangeCents > 0)) return [];
  const out = new Set<number>();
  for (const step of [1_000, 2_000, 5_000, 10_000, 20_000]) {
    const value = Math.ceil(totalCents / step) * step;
    if (value > totalCents && value - totalCents <= maxChangeCents) out.add(value);
  }
  return [...out].sort((a, b) => a - b).slice(0, 3);
}
