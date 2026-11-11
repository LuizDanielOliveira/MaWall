import type { TransformFnParams } from 'class-transformer';

/**
 * TEXTO LIVRE OPCIONAL DO OPERADOR: aparado, e vazio vira AUSENTE.
 *
 * Usado nas observacoes do pedido manual (a do item e a da entrega). Tres
 * razoes para a porta normalizar em vez de cada leitor:
 *
 * - "   " nao e uma observacao. Gravar espacos imprimiria "Obs:" vazio na
 *   comanda e acenderia o aviso de nota no KDS sem nada para ler.
 * - A impressao digital da idempotencia le o DTO ja transformado
 *   (`canonical-command-fingerprint.ts`), e nela `undefined` e propriedade
 *   ausente sao o mesmo comando. Normalizar aqui faz "sem nota", `""` e `null`
 *   serem UM pedido no retry, e "sem cebola" com ou sem espaco na ponta tambem.
 * - O teto (`@MaxLength`) passa a medir o texto que de fato sera gravado.
 *
 * Valor que nao e texto passa intacto, para o `@IsString()` recusar com erro de
 * campo em vez de virar ausente em silencio.
 */
export function trimmedOrAbsent({ value }: TransformFnParams): unknown {
  const input = value as unknown;
  if (input === null || input === undefined) return undefined;
  if (typeof input !== 'string') return input;
  const trimmed = input.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Teto da observacao de UM item ("sem cebola", "bem passado"). Cabe em duas
 * linhas da comanda de 80 mm e no cartao do KDS sem empurrar o proximo item.
 */
export const ITEM_NOTE_MAX_LENGTH = 140;
