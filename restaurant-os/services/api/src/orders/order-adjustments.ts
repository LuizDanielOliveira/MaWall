import { BadRequestException } from '@nestjs/common';

/**
 * AJUSTES DO PEDIDO DO PAINEL (10/11/2026): desconto, taxa de entrega trocada,
 * servico da mesa e acrescimo. Decisoes do dono:
 * - o desconto vale so sobre os ITENS (nunca sobre a taxa nem o acrescimo);
 * - motivo obrigatorio, de uma lista curta que vai para os relatorios;
 * - `OUTRO` pede uma nota de 3 a 60 caracteres;
 * - acrescimo de ate R$ 50,00, um por pedido;
 * - sem cupom aqui.
 *
 * Tudo em centavos inteiros. O percentual chega em DECIMOS de % (100 = 10%) e
 * o servidor refaz a conta (`round(itens * pct / 1000)`, meio centavo sobe):
 * o numero que a tela mostrou e o numero que o caixa cobra, ou o pedido nao
 * nasce.
 */
export const ADJUSTMENT_REASONS = [
  'CORTESIA',
  'ERRO_DA_CASA',
  'CLIENTE_FREQUENTE',
  'OUTRO',
] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

export const ADJUSTMENT_NOTE_MIN = 3;
export const ADJUSTMENT_NOTE_MAX = 60;
export const SURCHARGE_NAME_MAX = 24;
export const SURCHARGE_MAX_CENTS = 5_000;
export const DELIVERY_FEE_OVERRIDE_MAX_CENTS = 50_000;

function refusal(code: string, message: string) {
  return new BadRequestException({ statusCode: 400, code, message });
}

/** Motivo + nota validados juntos. Devolve a nota aparada (ou null). */
export function normalizeAdjustmentReason(
  reason: string | null | undefined,
  note: string | null | undefined,
): { reason: AdjustmentReason; note: string | null } {
  if (!reason || !ADJUSTMENT_REASONS.includes(reason as AdjustmentReason)) {
    throw refusal('ADJUSTMENT_REASON_REQUIRED', 'Escolha o motivo do ajuste.');
  }
  const trimmed = typeof note === 'string' ? note.trim() : '';
  if (trimmed.length > ADJUSTMENT_NOTE_MAX) {
    throw refusal(
      'ADJUSTMENT_NOTE_TOO_LONG',
      `O motivo tem no máximo ${ADJUSTMENT_NOTE_MAX} caracteres.`,
    );
  }
  if (reason === 'OUTRO' && trimmed.length < ADJUSTMENT_NOTE_MIN) {
    throw refusal(
      'ADJUSTMENT_NOTE_REQUIRED',
      `Escreva o motivo (${ADJUSTMENT_NOTE_MIN} letras ou mais).`,
    );
  }
  return { reason: reason as AdjustmentReason, note: trimmed || null };
}

/** `round(base * decimos / 1000)`, meio centavo para cima (base >= 0). */
export function percentOfCents(baseCents: number, tenths: number) {
  return Math.round((baseCents * tenths) / 1000);
}

export type PanelDiscountInput = {
  discountCents: number;
  discountPercentTenths?: number | null;
  reason?: string | null;
  note?: string | null;
};

/**
 * O DESCONTO CONFERIDO CONTRA OS ITENS DESTE PEDIDO. Recusa (nunca corta em
 * silencio) desconto maior que os itens e percentual que nao bate.
 */
export function planPanelDiscount(
  itemsSubtotalCents: number,
  input: PanelDiscountInput,
): { cents: number; reason: AdjustmentReason; note: string | null } | null {
  const cents = input.discountCents;
  if (!Number.isInteger(cents) || cents < 0) {
    throw refusal('DISCOUNT_INVALID', 'Desconto inválido.');
  }
  const tenths = input.discountPercentTenths;
  if (tenths !== undefined && tenths !== null) {
    if (!Number.isInteger(tenths) || tenths < 1 || tenths > 1000) {
      throw refusal('DISCOUNT_PERCENT_INVALID', 'Percentual inválido.');
    }
    if (percentOfCents(itemsSubtotalCents, tenths) !== cents) {
      throw refusal(
        'DISCOUNT_PERCENT_MISMATCH',
        'O desconto não bate com o percentual sobre os itens. Atualize e confira.',
      );
    }
  }
  if (cents === 0) return null;
  if (cents > itemsSubtotalCents) {
    throw refusal(
      'DISCOUNT_OVER_ITEMS',
      'O desconto é maior que os itens do pedido.',
    );
  }
  const { reason, note } = normalizeAdjustmentReason(input.reason, input.note);
  return { cents, reason, note };
}

export type PanelSurchargeInput = { name: string; amountCents: number };

/**
 * NOMES QUE JA SAO DE OUTRA LINHA DA CONTA (11/11/2026). A comanda poe o motivo
 * da taxa trocada na linha "Taxa de entrega" e a nota fiscal trata essa linha
 * como frete; um acrescimo com o mesmo nome se passaria pela taxa nos dois.
 */
const RESERVED_LINE_NAMES = new Set([
  'taxa de entrega',
  'outros valores do canal',
]);

export function planPanelSurcharge(
  surcharges: readonly PanelSurchargeInput[] | null | undefined,
): { name: string; cents: number } | null {
  if (!surcharges || surcharges.length === 0) return null;
  if (surcharges.length > 1) {
    throw refusal('SURCHARGE_LIMIT', 'Só um acréscimo por pedido.');
  }
  const [only] = surcharges;
  const name = typeof only.name === 'string' ? only.name.trim() : '';
  if (
    name.length < 1 ||
    name.length > SURCHARGE_NAME_MAX ||
    RESERVED_LINE_NAMES.has(name.toLowerCase())
  ) {
    throw refusal(
      'SURCHARGE_NAME_INVALID',
      `O nome do acréscimo tem de 1 a ${SURCHARGE_NAME_MAX} caracteres.`,
    );
  }
  if (
    !Number.isInteger(only.amountCents) ||
    only.amountCents < 1 ||
    only.amountCents > SURCHARGE_MAX_CENTS
  ) {
    throw refusal(
      'SURCHARGE_AMOUNT_INVALID',
      'O acréscimo vai de R$ 0,01 a R$ 50,00.',
    );
  }
  return { name, cents: only.amountCents };
}

export {
  APPROVAL_TOKEN_FIELDS,
  withoutApprovalTokens,
} from '../domain-events/approval-token-fingerprint';

const REASON_TEXT: Record<string, string> = {
  CORTESIA: 'CORTESIA',
  ERRO_DA_CASA: 'ERRO DA CASA',
  CLIENTE_FREQUENTE: 'CLIENTE FREQUENTE',
};

/** Texto em ASCII maiusculo para o papel ("cafe" sem acento, "Joao" -> "JOAO"). */
export function asciiUpper(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, '?')
    .toUpperCase()
    .trim();
}

/**
 * O MOTIVO COMO SAI NO PAPEL: "CORTESIA", "ERRO DA CASA", "CLIENTE FREQUENTE"
 * ou a nota escrita (em `OUTRO`). Nulo sem motivo.
 */
export function adjustmentReasonText(
  reason: string | null | undefined,
  note: string | null | undefined,
): string | null {
  if (!reason) return null;
  const raw =
    reason === 'OUTRO'
      ? note?.trim() || 'OUTRO'
      : (REASON_TEXT[reason] ?? reason);
  return asciiUpper(raw);
}
