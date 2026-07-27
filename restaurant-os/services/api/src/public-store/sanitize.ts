/**
 * Sanitização do texto que um estranho digita.
 *
 * O nome, o telefone e a observação de um pedido público não param na tela do
 * gerente. Eles atravessam:
 *
 *   - a IMPRESSORA TÉRMICA. `printing/escpos-documents.ts` injeta a observação
 *     direto no builder ESC/POS. Bytes de controle num campo de texto
 *     reconfiguram o equipamento: 0x1B (ESC) e 0x1D (GS) acionam corte de papel
 *     e abertura de gaveta de dinheiro. Um campo de "sem cebola" vira comando
 *     de hardware.
 *   - o ASSISTENTE DE IA. `core-ai/common/ai-privacy.ts` redige nome quando há
 *     rótulo e endereço quando há palavra de via; uma observação livre escapa
 *     das duas. Com texto controlado por um estranho, isso vira injeção de
 *     prompt contra o assistente do dono do restaurante.
 *
 * Por isso a limpeza acontece na ENTRADA e não na saída: existe mais de um
 * consumidor, e cada saída nova herdaria a obrigação de lembrar.
 */

/** Observação por item: cabe numa linha de comanda de 48 colunas. */
export const ITEM_NOTE_MAX = 140;
/** Observação do pedido inteiro. */
export const ORDER_NOTE_MAX = 280;
export const NAME_MAX = 60;

/**
 * C0 e C1 completos, incluindo DEL. ESC (0x1B) e GS (0x1D) estão aqui.
 *
 * Construído por `new RegExp` a partir de escapes em texto: escrever a classe
 * como literal colocaria bytes de controle de verdade DENTRO deste arquivo,
 * que é exatamente o que ele existe para remover.
 */
const CONTROL_CHARACTERS = new RegExp('[\\u0000-\\u001F\\u007F-\\u009F]', 'g');
/** Bidi e largura zero: invisíveis que reordenam o texto renderizado. */
const INVISIBLE_FORMATTING = new RegExp(
  '[\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\uFEFF]',
  'g',
);
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/gi;
/** Delimitadores de template e de bloco de código usados em injeção de prompt. */
const TEMPLATE_INJECTION = /(\{\{|\}\}|```|<\|)/g;

export function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';

  return (
    value
      // NFC primeiro: sem normalizar, um caractere composto pode esconder um
      // ponto de código de controle que os filtros abaixo não reconheceriam.
      .normalize('NFC')
      .replace(CONTROL_CHARACTERS, ' ')
      .replace(INVISIBLE_FORMATTING, '')
      .replace(URL_LIKE, ' ')
      .replace(TEMPLATE_INJECTION, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength)
      .trim()
  );
}

export function sanitizeName(value: unknown): string {
  return sanitizeText(value, NAME_MAX);
}

/**
 * Guarda só os dígitos. Formato de telefone brasileiro é decisão de
 * apresentação; o que precisa ser estável é a chave de contato.
 */
export function sanitizePhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  // 10 = fixo com DDD, 11 = celular com DDD, 13 = com código do país.
  if (digits.length < 10 || digits.length > 13) return null;
  return digits.length === 13 && digits.startsWith('55')
    ? digits.slice(2)
    : digits;
}

/**
 * Verificação de sanidade usada nos testes e antes da impressão: nenhum byte
 * de controle sobreviveu.
 */
export function hasControlBytes(value: string): boolean {
  CONTROL_CHARACTERS.lastIndex = 0;
  return CONTROL_CHARACTERS.test(value);
}
