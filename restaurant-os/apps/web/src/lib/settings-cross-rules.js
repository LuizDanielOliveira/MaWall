/**
 * As regras cruzadas das configuracoes da filial, do lado da tela.
 *
 * O servidor recusa cinco combinacoes em `settings.service.ts#validateSettings`
 * (400, uma frase por regra). Ate 03/09/2026 a tela nao conhecia nenhuma: ela
 * deixava o dono montar o estado impossivel e so reprovava no Salvar — e a
 * recusa derrubava junto todas as outras alteracoes do mesmo lote, porque o
 * PATCH e uma transacao so.
 *
 * Este modulo e a MESMA lista, em JS puro para o `node --test` importar sem
 * transpilar. Ele nao substitui o servidor: continua sendo ele quem decide.
 * Ele so impede que o lote saia da tela ja recusado.
 *
 * Cada regra nomeia os campos que a compoem, para a tela marcar as linhas
 * certas, e o grupo onde os dois moram (as cinco regras cruzam campos do
 * MESMO grupo — e por isso a mensagem pode aparecer ao lado deles).
 */

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

export const SETTINGS_CROSS_RULES = Object.freeze([
  Object.freeze({
    id: "criticalBelowLate",
    group: "production",
    fields: Object.freeze([
      "lateOrderThresholdMinutes",
      "criticalOrderThresholdMinutes",
    ]),
    violated: (values) =>
      isNumber(values.lateOrderThresholdMinutes) &&
      isNumber(values.criticalOrderThresholdMinutes) &&
      values.criticalOrderThresholdMinutes < values.lateOrderThresholdMinutes,
  }),
  Object.freeze({
    id: "noShowBelowTolerance",
    group: "reservations",
    fields: Object.freeze([
      "reservationArrivalToleranceMinutes",
      "reservationNoShowAfterMinutes",
    ]),
    violated: (values) =>
      isNumber(values.reservationArrivalToleranceMinutes) &&
      isNumber(values.reservationNoShowAfterMinutes) &&
      values.reservationNoShowAfterMinutes <
        values.reservationArrivalToleranceMinutes,
  }),
  Object.freeze({
    id: "negativeStockVsBlock",
    group: "stock",
    fields: Object.freeze(["allowNegativeStock", "blockSaleWithoutStock"]),
    violated: (values) =>
      values.allowNegativeStock === true &&
      values.blockSaleWithoutStock === true,
  }),
  Object.freeze({
    id: "autoPrintKitchenWithoutPrint",
    group: "print",
    fields: Object.freeze(["printKitchenTickets", "autoPrintKitchenOnOrderSent"]),
    violated: (values) =>
      values.autoPrintKitchenOnOrderSent === true &&
      values.printKitchenTickets !== true,
  }),
  Object.freeze({
    id: "autoPrintBarWithoutPrint",
    group: "print",
    fields: Object.freeze(["printBarTickets", "autoPrintBarOnOrderSent"]),
    violated: (values) =>
      values.autoPrintBarOnOrderSent === true &&
      values.printBarTickets !== true,
  }),
]);

/**
 * As regras violadas pelo retrato que a tela mostra (servidor + rascunho).
 * @param {Record<string, unknown>} values
 * @returns {Array<{ id: string, group: string, fields: readonly string[] }>}
 */
export function settingsRuleViolations(values) {
  return SETTINGS_CROSS_RULES.filter((rule) => rule.violated(values)).map(
    ({ id, group, fields }) => ({ id, group, fields }),
  );
}

/**
 * O problema de um campo numerico ANTES de sair da tela. `null` e o campo
 * apagado: `Number("")` e 0, e era 0 que a tela gravava quando o dono limpava
 * o campo para digitar outro numero — para `lateOrderThresholdMinutes`
 * (minimo 1) isso e um 400 em ingles.
 * @param {unknown} value
 * @param {{ min?: number, max?: number }} bounds
 * @returns {"empty" | "belowMin" | "aboveMax" | null}
 */
export function numberFieldProblem(value, bounds) {
  if (value === null || value === undefined || value === "") return "empty";
  if (!isNumber(value)) return "empty";
  if (isNumber(bounds.min) && value < bounds.min) return "belowMin";
  if (isNumber(bounds.max) && value > bounds.max) return "aboveMax";
  return null;
}

/**
 * O que muda de verdade entre o retrato que o dono comecou a editar
 * (`baseline`) e o rascunho. Comparar contra o baseline — e nao contra o
 * retrato mais recente do servidor — e o que impede a barra de salvar de
 * sumir sozinha quando outro gerente grava o mesmo valor a 150 s.
 * @template T
 * @param {Partial<T>} draft
 * @param {T} baseline
 * @returns {Array<keyof T & string>}
 */
export function changedSettingKeys(draft, baseline) {
  return Object.keys(draft).filter((key) => draft[key] !== baseline[key]);
}

/**
 * Chaves do rascunho que OUTRA pessoa alterou no servidor desde que o dono
 * comecou a editar: o valor que ele vai sobrescrever nao e mais o que ele viu.
 * @template T
 * @param {Partial<T>} draft
 * @param {T} baseline
 * @param {T} current
 * @returns {Array<keyof T & string>}
 */
export function settingKeysChangedElsewhere(draft, baseline, current) {
  return Object.keys(draft).filter((key) => baseline[key] !== current[key]);
}
