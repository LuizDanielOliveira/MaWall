/**
 * `-7.18` (texto) -> centavos com sinal; vazio/invalido = null.
 *
 * COPIA DECLARADA de `decimalToCents` em `integrations/channel-finance.service.ts`.
 * Nao e importada de la porque aquele arquivo arrasta o modulo de integracoes
 * (Nest, HTTP, o livro do iFood) para dentro de um parser que precisa ser puro
 * e testavel sem container. A copia e MEDIDA: `money-text.spec.ts` roda as duas
 * funcoes sobre o mesmo corpus e exige resultados identicos, entao o dia em que
 * uma delas mudar, a divergencia reprova no mesmo commit.
 *
 * A ASSINATURA e mais estreita que a original (`unknown`) de proposito: aqui
 * so entra celula de CSV (texto) ou numero, e e o que impede `String(objeto)`
 * virar `[object Object]` em silencio. O corpo continua identico.
 */
export function decimalTextToCents(
  value: string | number | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(',', '.');
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}
