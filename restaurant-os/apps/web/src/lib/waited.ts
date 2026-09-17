/*
 * TEMPO EM PARTES, NAO EM TEXTO PRONTO.
 *
 * A regra de leitura mora aqui: abaixo de um minuto e "agora"; acima de 24 h a
 * conta vira dias, porque "1491h 48min" e tecnicamente verdade e nao diz nada
 * — "62 dias" diz. As PALAVRAS, porem, sao do catalogo: este modulo e puro e
 * nao pode carregar portugues cravado, senao a mesma linha que diz "62 dias"
 * em pt-BR diria "62 dias" tambem em en-US.
 *
 * Nasceu dentro de `features/operations/table-urgency.ts`, para a fila do
 * salao. Em 17/09/2026 a Conta precisou da mesma regra — ha quanto tempo esta
 * conta espera pagamento — e havia duas saidas: copiar a funcao, aceitando que
 * as duas telas divirjam no dia em que uma delas mudar de ideia sobre o corte
 * das 24 h, ou dar a ela um endereco proprio. Este e o endereco.
 * `table-urgency.ts` reexporta daqui, entao quem ja importava de la continua
 * importando de la.
 */

export type WaitedParts =
  | { unit: "now" }
  | { unit: "minutes"; minutes: number }
  | { unit: "hours"; hours: number }
  | { unit: "hoursMinutes"; hours: number; minutes: number }
  | { unit: "days"; count: number };

export function describeWaited(minutes: number): WaitedParts {
  if (minutes < 1) return { unit: "now" };
  if (minutes < 60) return { unit: "minutes", minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0
      ? { unit: "hours", hours }
      : { unit: "hoursMinutes", hours, minutes: rest };
  }
  return { unit: "days", count: Math.floor(hours / 24) };
}
