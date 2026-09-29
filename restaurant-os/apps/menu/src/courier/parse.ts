/**
 * OS VALIDADORES PRIMITIVOS DO PORTAL — um jogo so para a leitura da corrida
 * (`api.ts`) e a da viagem (`journey-types.ts`).
 *
 * Cada um confere o TIPO e devolve o valor como veio; a mensagem diz o campo
 * (`run.stops[0].code: string`), e quem chama decide o que a falha vira (na
 * corrida, `malformed` pelo schema; na viagem, a mesma coisa pelo `catch` do
 * cliente). Eram dois jogos iguais no mesmo bundle ate o 5.7 das Entregas V3,
 * que precisou do espaco (`performance-budget.test.mjs`).
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function str(value: unknown, field: string): string {
  if (typeof value !== "string") throw new TypeError(`${field}: string`);
  return value;
}

export function strOrNull(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return str(value, field);
}

export function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`${field}: boolean`);
  return value;
}
