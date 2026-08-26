import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * AUTENTICIDADE DO WEBHOOK DO MERCADO PAGO — fail-closed, sem escape.
 *
 * Diferente do PagBank, aqui NAO existe um `..._WEBHOOK_AUTHENTICITY=off`. O
 * escape de la nasceu de uma necessidade real (o sandbox do PagBank notifica
 * sem assinar, e sem o escape nao havia como homologar); aqui essa necessidade
 * nao existe, porque o Mercado Pago assina em ambos os modos e o segredo sai
 * pronto do painel. Uma valvula que ninguem precisa e uma valvula que alguem
 * abre um dia por engano.
 *
 * ESQUEMA (documentacao "Notificacoes > Webhooks > Validar origem"):
 *   header `x-signature: ts=<epoch>,v1=<hmac hex>`
 *   header `x-request-id: <uuid>`
 *   query  `data.id=<id do recurso>`
 *   manifesto: `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`
 *   v1 = HMAC-SHA256(manifesto, segredo do painel), em hex minusculo.
 *
 * Duas sutilezas do manifesto que quebram a validacao em silencio se ignoradas:
 *   1. `data.id` alfanumerico entra MINUSCULO (ids de pagamento sao numericos,
 *      mas os de merchant_order nao sao);
 *   2. valor ausente remove o PAR INTEIRO do manifesto, chave junto — nao vira
 *      string vazia. Um `id:;` colado no lugar de nada nunca bate.
 *
 * Este esquema e da documentacao. Ele sera CONFIRMADO pela primeira notificacao
 * real: `recordMercadoPagoWebhookVerdict` conta cada veredito, e uma sequencia
 * de `MISMATCH` com zero aceites significa que o manifesto esta montado errado
 * — nao que alguem esta atacando. O contador existe para tornar essa diferenca
 * visivel sem ninguem precisar ler log.
 *
 * SOBRE REPLAY: nao ha janela de validade sobre `ts`, e isso e uma escolha, nao
 * um esquecimento. O Mercado Pago reentrega notificacao falhada por horas, e
 * recusar por idade transformaria a retentativa legitima — exatamente o caso em
 * que o webhook mais importa — em 401. Uma notificacao repetida so provoca uma
 * re-consulta idempotente ao provedor, que e inocua; a defesa do dinheiro nunca
 * foi o header, e sim a re-consulta autenticada.
 *
 * Nunca loga o segredo, o header recebido nem o esperado.
 */
export const MERCADOPAGO_SIGNATURE_HEADER = 'x-signature';
export const MERCADOPAGO_REQUEST_ID_HEADER = 'x-request-id';

export type MercadoPagoWebhookAuthenticityReason =
  | 'MISSING_SECRET'
  | 'MISSING_HEADER'
  | 'MALFORMED_HEADER'
  | 'MISSING_RESOURCE_ID'
  | 'MISMATCH';

export type MercadoPagoWebhookAuthenticityVerdict =
  | { ok: true }
  | { ok: false; reason: MercadoPagoWebhookAuthenticityReason };

/** `ts=123,v1=abc` -> `{ ts: '123', v1: 'abc' }`. Ordem e espacos livres. */
export function parseSignatureHeader(
  header: string | string[] | undefined | null,
): { ts: string; v1: string } | null {
  const bruto = Array.isArray(header) ? header[0] : header;
  if (typeof bruto !== 'string' || !bruto.trim()) return null;
  let ts = '';
  let v1 = '';
  for (const parte of bruto.split(',')) {
    const igual = parte.indexOf('=');
    if (igual <= 0) continue;
    const chave = parte.slice(0, igual).trim();
    const valor = parte.slice(igual + 1).trim();
    if (chave === 'ts') ts = valor;
    else if (chave === 'v1') v1 = valor;
  }
  return ts && v1 ? { ts, v1 } : null;
}

/**
 * Monta o manifesto. Ver as duas sutilezas no cabecalho do arquivo: id
 * minusculo, e par ausente sai INTEIRO em vez de virar valor vazio.
 */
export function buildSignatureManifest(input: {
  resourceId: string | null;
  requestId: string | null;
  ts: string;
}): string {
  const partes: string[] = [];
  if (input.resourceId) partes.push(`id:${input.resourceId.toLowerCase()};`);
  if (input.requestId) partes.push(`request-id:${input.requestId};`);
  partes.push(`ts:${input.ts};`);
  return partes.join('');
}

export function verifyMercadoPagoWebhookAuthenticity(input: {
  secret: string | undefined | null;
  signatureHeader: string | string[] | undefined | null;
  requestIdHeader: string | string[] | undefined | null;
  /** `data.id` da query string da notificacao. */
  resourceId: string | null;
}): MercadoPagoWebhookAuthenticityVerdict {
  const secret = (input.secret ?? '').trim();
  if (!secret) return { ok: false, reason: 'MISSING_SECRET' };

  const assinatura = parseSignatureHeader(input.signatureHeader);
  if (!assinatura) {
    const presente = Array.isArray(input.signatureHeader)
      ? input.signatureHeader[0]
      : input.signatureHeader;
    return {
      ok: false,
      reason: presente ? 'MALFORMED_HEADER' : 'MISSING_HEADER',
    };
  }
  if (!input.resourceId) return { ok: false, reason: 'MISSING_RESOURCE_ID' };

  const requestId = Array.isArray(input.requestIdHeader)
    ? input.requestIdHeader[0]
    : input.requestIdHeader;

  const manifesto = buildSignatureManifest({
    resourceId: input.resourceId,
    requestId: typeof requestId === 'string' && requestId ? requestId : null,
    ts: assinatura.ts,
  });
  const esperado = createHmac('sha256', secret)
    .update(manifesto, 'utf8')
    .digest('hex');

  const apresentado = Buffer.from(assinatura.v1.toLowerCase(), 'utf8');
  const calculado = Buffer.from(esperado, 'utf8');
  if (
    apresentado.length !== calculado.length ||
    !timingSafeEqual(apresentado, calculado)
  ) {
    return { ok: false, reason: 'MISMATCH' };
  }
  return { ok: true };
}

/**
 * CONTADOR DE VEREDITOS — mesmo motivo do contador do PagBank: a diferenca
 * entre "ninguem chamou" e "todo mundo foi recusado" nao pode depender de
 * alguem lembrar de abrir o log. Aqui ele tem uma funcao a mais: e a prova de
 * que o manifesto documentado bate com o que o provedor de fato assina, coisa
 * que so a primeira notificacao real responde.
 */
const contadores = new Map<string, number>();

export type MercadoPagoWebhookVerdictLabel =
  | MercadoPagoWebhookAuthenticityReason
  | 'ACCEPTED';

export function recordMercadoPagoWebhookVerdict(
  label: MercadoPagoWebhookVerdictLabel,
): void {
  contadores.set(label, (contadores.get(label) ?? 0) + 1);
}

export function readMercadoPagoWebhookVerdicts(): Array<{
  verdict: MercadoPagoWebhookVerdictLabel;
  count: number;
}> {
  return [...contadores.entries()]
    .map(([verdict, count]) => ({
      verdict: verdict as MercadoPagoWebhookVerdictLabel,
      count,
    }))
    .sort((a, b) => a.verdict.localeCompare(b.verdict));
}

/** Apenas para specs: zera o acumulado entre casos. */
export function resetMercadoPagoWebhookVerdicts(): void {
  contadores.clear();
}

@Injectable()
export class MercadoPagoWebhookAuthenticityPolicy {
  constructor(private readonly config: ConfigService) {}

  verify(input: {
    signatureHeader: string | string[] | undefined | null;
    requestIdHeader: string | string[] | undefined | null;
    resourceId: string | null;
  }): MercadoPagoWebhookAuthenticityVerdict {
    const verdict = verifyMercadoPagoWebhookAuthenticity({
      secret: this.config.get<string>('MERCADOPAGO_WEBHOOK_SECRET', ''),
      ...input,
    });
    recordMercadoPagoWebhookVerdict(verdict.ok ? 'ACCEPTED' : verdict.reason);
    return verdict;
  }
}
