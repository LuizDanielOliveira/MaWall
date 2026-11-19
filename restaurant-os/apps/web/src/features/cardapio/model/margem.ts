/*
 * A MARGEM ESTIMADA: preco menos custo, e a porcentagem sobre o preco (a
 * mesma conta do formulario de antes). Sem preco ou sem custo, nao ha margem
 * para mostrar.
 * Comentario sem acento (catraca de i18n).
 */
export function marginOf(priceCents: number, costCents: number): { value: number; percent: number } | null {
  if (!(priceCents > 0) || !(costCents > 0)) return null;
  const value = priceCents - costCents;
  return { value, percent: Math.round((value / priceCents) * 100) };
}
