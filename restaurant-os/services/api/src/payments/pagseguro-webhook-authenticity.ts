import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * AUTENTICIDADE DO WEBHOOK DO PAGBANK — fail-closed.
 *
 * Ate 23/08/2026 o callback nao validava origem nenhuma: a defesa era "o
 * corpo so aponta qual cobranca re-consultar". Isso continua verdadeiro e
 * continua sendo a defesa de DINHEIRO (quem decide "pago" e a re-consulta
 * autenticada). O que faltava era a defesa de SUPERFICIE: qualquer um na
 * internet podia disparar re-consultas autenticadas ao provedor (custo,
 * rate-limit do PagBank, ruido de log) e enumerar ids de cobranca por
 * tempo de resposta. Esta camada fecha isso.
 *
 * ESQUEMA (documentacao do PagBank, "Notificacoes > Autenticidade"): cada
 * notificacao traz o header `x-authenticity-token`, um SHA-256 em hex da
 * string `{token}-{payload}` onde `token` e o token da conta (o MESMO
 * PAGSEGURO_TOKEN que autentica as chamadas) e `payload` e o corpo cru,
 * byte a byte. Por isso o controller exige `rawBody` — recomputar sobre o
 * JSON re-serializado muda a ordem/espacos e nunca bate.
 *
 * ATE A HOMOLOGACAO REAL (BLK-PIX-001) este esquema e o da documentacao, nao
 * o medido contra o provedor. Se o sandbox assinar diferente, o sintoma e
 * 401 no callback — e o reconciliador continua sendo a rede de seguranca do
 * dinheiro. Para homologar sem a validacao existe PAGSEGURO_WEBHOOK_AUTHENTICITY=off,
 * que SO tem efeito em sandbox: em PAGSEGURO_ENV=production a politica e
 * sempre `required` (o env schema reprova o boot com `off` + production, e
 * esta classe ignora o valor mesmo que ele escape do schema).
 *
 * Nunca loga nem devolve o header recebido ou o esperado: sao derivados do
 * token da conta.
 */
export const PAGSEGURO_AUTHENTICITY_HEADER = 'x-authenticity-token';

export type PagSeguroWebhookAuthenticityReason =
  'MISSING_SECRET' | 'MISSING_HEADER' | 'EMPTY_BODY' | 'MISMATCH';

export type PagSeguroWebhookAuthenticityVerdict =
  | { ok: true; enforced: boolean }
  | { ok: false; reason: PagSeguroWebhookAuthenticityReason };

/** SHA-256 hex de `{token}-{rawBody}` — o que o PagBank manda no header. */
export function pagseguroAuthenticityToken(
  token: string,
  rawBody: Buffer | string,
): string {
  const body =
    typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return createHash('sha256')
    .update(Buffer.from(`${token}-`, 'utf8'))
    .update(body)
    .digest('hex');
}

export function verifyPagSeguroWebhookAuthenticity(input: {
  token: string | undefined | null;
  rawBody: Buffer | undefined | null;
  header: string | string[] | undefined | null;
}): PagSeguroWebhookAuthenticityVerdict {
  const token = (input.token ?? '').trim();
  if (!token) return { ok: false, reason: 'MISSING_SECRET' };
  const rawBody = input.rawBody;
  if (!rawBody || rawBody.length === 0)
    return { ok: false, reason: 'EMPTY_BODY' };
  const header = Array.isArray(input.header) ? input.header[0] : input.header;
  const presented =
    typeof header === 'string' ? header.trim().toLowerCase() : '';
  if (!presented) return { ok: false, reason: 'MISSING_HEADER' };
  const expected = pagseguroAuthenticityToken(token, rawBody);
  const presentedBuffer = Buffer.from(presented, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (
    presentedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(presentedBuffer, expectedBuffer)
  ) {
    return { ok: false, reason: 'MISMATCH' };
  }
  return { ok: true, enforced: true };
}

/**
 * CONTADOR DE VEREDITOS DO CALLBACK — em nivel de modulo, pelo mesmo motivo do
 * contador do tenant guard: a policy e instanciada em caminhos que nao passam
 * pelo container de DI, e acoplar a camada de pagamento a de observabilidade
 * inverteria a dependencia. O MetricsService LE daqui no render.
 *
 * POR QUE ISTO EXISTE (medido em 25/08/2026): o sandbox do PagBank notifica
 * SEM o header `x-authenticity-token` — ha discussao aberta na comunidade
 * deles desde 2024, sem resposta. A documentacao diz que producao assina, mas
 * nos nao medimos producao. Se ela tambem nao assinar, TODO callback vira 401
 * e o sistema passa a viver do reconciliador — que salva o dinheiro, mas com
 * minutos de atraso e sem ninguem saber que o caminho principal morreu.
 *
 * Ate hoje a recusa era so uma linha de log. Log e o que se le DEPOIS de
 * desconfiar; metrica e o que faz desconfiar.
 */
const authenticityVerdictCounters = new Map<string, number>();

/** Rotulos finitos e conhecidos: 4 motivos + aceito enforcado + aceito off. */
export type PagSeguroWebhookVerdictLabel =
  | PagSeguroWebhookAuthenticityReason
  | 'ACCEPTED_ENFORCED'
  | 'ACCEPTED_UNENFORCED';

export function recordPagSeguroWebhookVerdict(
  label: PagSeguroWebhookVerdictLabel,
): void {
  authenticityVerdictCounters.set(
    label,
    (authenticityVerdictCounters.get(label) ?? 0) + 1,
  );
}

export function readPagSeguroWebhookVerdicts(): Array<{
  verdict: PagSeguroWebhookVerdictLabel;
  count: number;
}> {
  return [...authenticityVerdictCounters.entries()]
    .map(([verdict, count]) => ({
      verdict: verdict as PagSeguroWebhookVerdictLabel,
      count,
    }))
    .sort((a, b) => a.verdict.localeCompare(b.verdict));
}

/** Apenas para specs: zera o acumulado entre casos. */
export function resetPagSeguroWebhookVerdicts(): void {
  authenticityVerdictCounters.clear();
}

@Injectable()
export class PagSeguroWebhookAuthenticityPolicy {
  constructor(private readonly config: ConfigService) {}

  /** `required` sempre em producao; `off` so vale em sandbox. */
  enforced(): boolean {
    const production =
      this.config.get<string>('PAGSEGURO_ENV', 'sandbox') === 'production';
    if (production) return true;
    return (
      this.config.get<string>('PAGSEGURO_WEBHOOK_AUTHENTICITY', 'required') !==
      'off'
    );
  }

  verify(
    rawBody: Buffer | undefined | null,
    header: string | string[] | undefined | null,
  ): PagSeguroWebhookAuthenticityVerdict {
    // Conta TODO veredito, inclusive o aceite — sem o denominador, "zero
    // recusas" e indistinguivel de "nenhum callback chegou", que e exatamente
    // o estado que se quer poder diferenciar as tres da manha.
    if (!this.enforced()) {
      recordPagSeguroWebhookVerdict('ACCEPTED_UNENFORCED');
      return { ok: true, enforced: false };
    }
    const verdict = verifyPagSeguroWebhookAuthenticity({
      token: this.config.get<string>('PAGSEGURO_TOKEN', ''),
      rawBody,
      header,
    });
    recordPagSeguroWebhookVerdict(
      verdict.ok ? 'ACCEPTED_ENFORCED' : verdict.reason,
    );
    return verdict;
  }
}
