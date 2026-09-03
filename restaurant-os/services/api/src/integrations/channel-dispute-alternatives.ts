import type { Prisma } from '@prisma/client';

/**
 * As CONTRAPROPOSTAS que o parceiro ofereceu numa disputa da Plataforma de
 * Negociacao, lidas do `metadata.alternatives` do HANDSHAKE_DISPUTE guardado
 * no payload da disputa — e os LIMITES de cada uma.
 *
 * A tela oferecia botoes FIXOS por cenario ("AFTER_DELIVERY => reembolso",
 * "DELAY => mais tempo"): um cenario novo do parceiro, ou um cenario antigo
 * com outra oferta, mostrava botao que so devolvia 400 ou escondia a
 * alternativa que existia. Agora o cardapio de botoes e o que o proprio
 * evento trouxe, e os limites (valor maximo, valores permitidos, minutos
 * permitidos) aparecem antes de o operador digitar algo que o parceiro vai
 * recusar.
 *
 * Tolerante por contrato, como `findDisputeAlternative`: shape inesperado
 * degrada para lista vazia (ACCEPT/REJECT continuam existindo sempre), nunca
 * para um POST cego.
 */
export type ChannelDisputeAlternative = {
  id: string;
  /** Tipo como o parceiro publica (REFUND, ADDITIONAL_TIME, BENEFIT...). */
  type: string;
  /** Teto do reembolso em centavos; null quando o parceiro nao limitou. */
  maxAmountCents: number | null;
  /** Valores de reembolso permitidos (centavos), quando o parceiro lista. */
  allowedAmountsCents: number[] | null;
  /** Minutos adicionais permitidos, quando o parceiro lista. */
  allowedMinutes: number[] | null;
};

/**
 * Tipos que o backend sabe traduzir para o dialeto do parceiro
 * (`buildDisputeResponse`). Os outros viajam ate a tela como informacao —
 * um botao que sempre devolve 400 e pior que nenhum botao.
 */
export const SUPPORTED_DISPUTE_ALTERNATIVE_TYPES: ReadonlySet<string> = new Set(
  ['REFUND', 'ADDITIONAL_TIME'],
);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Dinheiro do parceiro -> centavos INTEIROS por aritmetica de string, nunca
 * por float: "10.10" vira 1010, nao 1009.9999. Aceita numero, string e o
 * objeto `{ value, currency }` que o parceiro usa.
 */
export function partnerMoneyToCents(value: unknown): number | null {
  const source = asRecord(value)?.value ?? value;
  if (typeof source === 'number') {
    if (!Number.isFinite(source) || source < 0) return null;
    return Math.round(source * 100);
  }
  if (typeof source !== 'string') return null;
  const text = source.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function positiveMinutes(value: unknown): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : NaN;
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function listOf<T>(value: unknown, read: (entry: unknown) => T | null) {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const entry of value) {
    const parsed = read(entry);
    if (parsed !== null) out.push(parsed);
  }
  return out.length > 0 ? out : null;
}

export function disputeAlternativesOf(
  payload: Prisma.JsonValue | null | undefined,
): ChannelDisputeAlternative[] {
  const metadata = asRecord(asRecord(payload)?.metadata);
  const alternatives = metadata?.alternatives;
  if (!Array.isArray(alternatives)) return [];
  const out: ChannelDisputeAlternative[] = [];
  for (const entry of alternatives) {
    const alternative = asRecord(entry);
    if (!alternative) continue;
    const type =
      typeof alternative.type === 'string'
        ? alternative.type.trim().toUpperCase()
        : '';
    const id =
      typeof alternative.id === 'string' && alternative.id.trim()
        ? alternative.id.trim()
        : typeof alternative.alternativeId === 'string' &&
            alternative.alternativeId.trim()
          ? alternative.alternativeId.trim()
          : null;
    if (!type || !id) continue;
    const limits = asRecord(alternative.metadata) ?? {};
    out.push({
      id,
      type,
      maxAmountCents: partnerMoneyToCents(limits.maxAmount),
      allowedAmountsCents: listOf(
        limits.allowedsRefundAmount ?? limits.allowedRefundAmounts,
        partnerMoneyToCents,
      ),
      allowedMinutes: listOf(
        limits.allowedsAdditionalTime ?? limits.allowedAdditionalTimes,
        positiveMinutes,
      ),
    });
  }
  return out;
}

/**
 * O que o parceiro aceita para ESTA alternativa, conferido antes do POST.
 * Devolve o codigo do 400 a lancar, ou null quando a proposta cabe.
 */
export function disputeProposalViolation(
  alternative: ChannelDisputeAlternative,
  proposal: { amountCents?: number; minutes?: number },
):
  | 'CHANNEL_DISPUTE_REFUND_ABOVE_MAX'
  | 'CHANNEL_DISPUTE_REFUND_NOT_ALLOWED'
  | 'CHANNEL_DISPUTE_MINUTES_NOT_ALLOWED'
  | null {
  if (typeof proposal.amountCents === 'number') {
    if (
      alternative.maxAmountCents !== null &&
      proposal.amountCents > alternative.maxAmountCents
    ) {
      return 'CHANNEL_DISPUTE_REFUND_ABOVE_MAX';
    }
    if (
      alternative.allowedAmountsCents !== null &&
      !alternative.allowedAmountsCents.includes(proposal.amountCents)
    ) {
      return 'CHANNEL_DISPUTE_REFUND_NOT_ALLOWED';
    }
  }
  if (
    typeof proposal.minutes === 'number' &&
    alternative.allowedMinutes !== null &&
    !alternative.allowedMinutes.includes(proposal.minutes)
  ) {
    return 'CHANNEL_DISPUTE_MINUTES_NOT_ALLOWED';
  }
  return null;
}

/**
 * OS MOTIVOS DE ACEITE QUE O PROPRIO EVENTO OFERECEU
 * (`metadata.acceptCancellationReasons` do HANDSHAKE_DISPUTE).
 *
 * A doc do `POST /disputes/{id}/accept` e explicita: o corpo so vai quando o
 * evento trouxe esta lista, e o `reason` tem de ser UM dos codigos que ela
 * publicou (`HIGH_STORE_DEMAND`, `STORE_SYSTEM_ISSUES`,
 * `STORE_INTERNAL_DIFFICULTIES`, `LACK_OF_DRIVERS`, `OTHER_REASONS`... a
 * lista muda por disputa). Por isso ela e LIDA do evento e nunca escrita
 * aqui: hardcode de motivo reprova homologacao, e um codigo que aquela
 * disputa nao ofereceu volta 400 com o prazo correndo.
 *
 * Tolerante como as alternativas: shape inesperado degrada para lista vazia,
 * e lista vazia significa "esta disputa aceita sem corpo".
 */
export function disputeAcceptReasonsOf(
  payload: Prisma.JsonValue | null | undefined,
): string[] {
  const raw = asRecord(asRecord(payload)?.metadata)?.acceptCancellationReasons;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    // Codigo puro e o formato da doc; `{code}` cobre um dialeto mais rico sem
    // custo nenhum — o que nao tiver codigo legivel simplesmente nao entra.
    const code =
      typeof entry === 'string'
        ? entry
        : typeof asRecord(entry)?.code === 'string'
          ? (asRecord(entry)!.code as string)
          : '';
    const normalized = code.trim().toUpperCase();
    if (normalized && !out.includes(normalized)) out.push(normalized);
  }
  return out;
}

/**
 * O QUE O SILENCIO DECIDE: `metadata.timeoutAction` do HANDSHAKE_DISPUTE
 * (`REJECT_CANCELLATION`, `ACCEPT_CANCELLATION`...).
 *
 * Sem isto a tela mostrava o relogio correndo mas nao dizia se deixar vencer
 * significa aceitar o cancelamento (e reembolsar) ou rejeita-lo — desfechos
 * financeiros OPOSTOS. Quem esta no balcao em pico escolhe entre "responder
 * agora" e "deixar passar" sem a unica informacao que torna a escolha
 * racional. O codigo sai como o parceiro publicou (so aparado e em caixa
 * alta): a tela traduz o que conhece e mostra o cru quando nao conhece.
 */
export function disputeTimeoutActionOf(
  payload: Prisma.JsonValue | null | undefined,
): string | null {
  const raw = asRecord(asRecord(payload)?.metadata)?.timeoutAction;
  if (typeof raw !== 'string') return null;
  return raw.trim().toUpperCase() || null;
}
