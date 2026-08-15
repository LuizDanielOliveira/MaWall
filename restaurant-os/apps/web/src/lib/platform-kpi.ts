/**
 * O NUMERO ZERO NAO E A AUSENCIA DE NUMERO.
 *
 * A tira de KPIs do console da plataforma usava
 * `(v ?? v === 0) ? v : "—"`. A precedencia de `??` faz isso virar
 * `(v ?? (v === 0)) ? v : "—"`: com `v = 0`, o `??` devolve o proprio 0, a
 * condicao e falsy e o valor cai no travessao — o MESMO simbolo reservado
 * para "nao carregado". Numa instalacao nova, ou de madrugada, `openSessions`
 * e `openRegisters` valem zero de verdade, e o super-admin lia "nao sei" onde
 * o sistema sabia perfeitamente que a resposta era nenhum.
 *
 * A regra e a inversa: so ausencia de leitura vira travessao. Zero e um fato
 * e se mostra como fato. `null`, `undefined` e numero nao-finito (NaN vindo de
 * um payload torto) continuam sendo ausencia, porque nenhum deles e uma
 * contagem que alguem apurou.
 */

/** O que a tela mostra quando o valor NAO foi lido. */
export const PLATFORM_KPI_UNKNOWN = "—";

export function platformKpiValue(
  value: number | null | undefined,
): number | string {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : PLATFORM_KPI_UNKNOWN;
}
