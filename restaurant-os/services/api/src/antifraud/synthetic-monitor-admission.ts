import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pseudonymousOperationalRef } from '../observability/safe-log';

/**
 * =====================================================================
 * A ADMISSAO DO CANARIO — a unica porta que nao passa pelo captcha.
 * =====================================================================
 *
 * O DEFEITO QUE ELA FECHA (achado X1 de 01/10/2026). O `synthetic-monitor`
 * faz, a cada 15 minutos, um pedido de verdade numa filial-sentinela e o
 * cancela — e a UNICA prova automatica de que um pedido entra em producao.
 * Quando o Turnstile passou a guardar `POST /public/v1/s/:slug/orders`
 * (#402/#403), o robo deixou de conseguir pedir: `SYNTHETIC_HTTP_400
 * PUBLIC_CHECKOUT_CAPTCHA_REQUIRED` desde 02:17 UTC de 01/10, e por mais de
 * treze horas nada provou que a loja recebia pedido. Um robo nao resolve
 * captcha — e o captcha existe exatamente para isso.
 *
 * A SAIDA, DECIDIDA PELO DONO (D6, 02/10): uma admissao PROPRIA e AUDITAVEL,
 * e nao uma excecao no captcha. As travas, todas obrigatorias ao mesmo tempo:
 *
 *   1. o segredo (`SYNTHETIC_MONITOR_ADMISSION_SECRET`, >= 32 bytes) chega no
 *      cabecalho `x-synthetic-monitor-admission` e e comparado em tempo
 *      constante pelo SHA-256 dos dois lados (comprimentos iguais por
 *      construcao, nada de `===` em segredo);
 *   2. SO no slug configurado (`SYNTHETIC_MONITOR_STORE_SLUG`), o slug RESOLVIDO
 *      pelo `PublicStoreGuard` — o segredo vazado nao abre a loja de ninguem;
 *   3. SO o pedido com o FORMATO EXATO do canario (lista POSITIVA, achado m3
 *      da revisao de seguranca de 02/10/2026): retirada, dinheiro na entrega,
 *      para agora, sem cartao e sem mesa — e o que `synthetic-monitor/src/
 *      core.mjs` manda, sempre. Antes era uma lista NEGATIVA (nega Pix/cartao
 *      online e agendado), que admitia cartao/Pix/vale na entrega, mesa,
 *      entrega e qualquer intencao online que viesse a existir sem ninguem
 *      lembrar desta porta. Pix/cartao online e agendado continuam no captcha
 *      ESTRITO de `captchaAdmission`;
 *   4. so o VEREDITO do captcha e substituido (e a ida paga a Cloudflare
 *      deixa de acontecer). Tetos por IP e por filial, isca `website`,
 *      `looksAutomated`, exigencia de conta, idempotencia — tudo continua
 *      valendo para o robo como para qualquer cliente.
 *
 * QUALQUER FALHA E SILENCIOSA NA RESPOSTA, e de proposito: segredo errado,
 * outro slug, cabecalho grande demais, pedido fora do formato — a resposta e
 * `false`, e o pedido segue o caminho de quem nao mandou cabecalho nenhum (o
 * mesmo 400 de captcha). Um erro novo ensinaria a quem testa segredos qual das
 * travas falhou. O LOG do servidor, que ele nao ve, guarda o motivo (m4).
 *
 * DESLIGADA SEM AS DUAS ENVS. Meio configurada tambem e desligada AQUI — o
 * lado seguro de uma porta que pula defesa e ficar fechada —, e o boot nem
 * chega a esse estado: `env.schema.ts` exige as duas juntas (e o preflight de
 * deploy reprova antes da Railway subir).
 */

export const SYNTHETIC_MONITOR_ADMISSION_HEADER =
  'x-synthetic-monitor-admission';

export const SYNTHETIC_MONITOR_ADMISSION_ENV = {
  secret: 'SYNTHETIC_MONITOR_ADMISSION_SECRET',
  storeSlug: 'SYNTHETIC_MONITOR_STORE_SLUG',
} as const;

/** O mesmo piso do token do watchdog do monitor (`longSecret`). */
export const SYNTHETIC_MONITOR_ADMISSION_SECRET_MIN_BYTES = 32;

/**
 * O formato de slug que o proprio monitor aceita em `SYNTHETIC_STORE_SLUG`
 * (`services/synthetic-monitor/src/config.mjs`). Uma regra so dos dois lados.
 */
export const SYNTHETIC_MONITOR_STORE_SLUG_SHAPE =
  /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/**
 * Teto do cabecalho ANTES de hashear: o segredo legitimo tem dezenas de
 * bytes, e hashear o que vier seria trabalho de graca para quem manda lixo.
 */
const MAX_HEADER_LENGTH = 512;

/**
 * O RASTRO DA RECUSA (achado m4). A resposta continua muda — o 400 de captcha
 * de sempre, para quem testa segredos nao aprender qual trava falhou —, mas o
 * LOG do servidor, que o atacante nao ve, registra o motivo numa lista
 * fechada. Sem isso, adivinhacao de segredo e rotacao dessincronizada eram
 * invisiveis: o operador so via `CAPTCHA_REQUIRED` no monitor. Com teto por
 * janela, para uma enxurrada de cabecalhos errados nao virar enxurrada de log.
 */
export type SyntheticMonitorAdmissionRefusal =
  'disabled' | 'secret' | 'slug' | 'shape';
const REFUSAL_LOG_WINDOW_MS = 60_000;
const REFUSAL_LOG_MAX_PER_WINDOW = 10;

/**
 * O FORMATO DO CANARIO, e so ele (lista positiva, achado m3). Recebe o corpo
 * ja validado pelo DTO; qualquer campo a mais que mude o risco (cartao, mesa,
 * agenda) ou outra forma de entrega/pagamento devolve `false`.
 */
export function isSyntheticCanaryShape(order: {
  fulfillment?: unknown;
  paymentIntent?: unknown;
  scheduledFor?: unknown;
  card?: unknown;
  tableToken?: unknown;
  tableContextRef?: unknown;
}): boolean {
  return (
    order.fulfillment === 'PICKUP' &&
    order.paymentIntent === 'CASH_ON_DELIVERY' &&
    !order.scheduledFor &&
    !order.card &&
    !order.tableToken &&
    !order.tableContextRef
  );
}

export type SyntheticMonitorAdmissionSetup =
  | { status: 'off' }
  | { status: 'on'; secretDigest: Buffer; storeSlug: string }
  | { status: 'invalid'; problems: string[] };

/**
 * Le as duas envs e devolve um dos tres estados. Pura (sem Nest, sem
 * `process.env`) para a regra ser provada no spec sem subir nada.
 */
export function resolveSyntheticMonitorAdmission(
  read: (key: string) => unknown,
): SyntheticMonitorAdmissionSetup {
  const text = (key: string) => {
    const value = read(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const secret = text(SYNTHETIC_MONITOR_ADMISSION_ENV.secret);
  const storeSlug = text(SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug);
  if (!secret && !storeSlug) return { status: 'off' };

  const problems: string[] = [];
  if (
    Buffer.byteLength(secret, 'utf8') <
    SYNTHETIC_MONITOR_ADMISSION_SECRET_MIN_BYTES
  ) {
    problems.push(SYNTHETIC_MONITOR_ADMISSION_ENV.secret);
  }
  if (!SYNTHETIC_MONITOR_STORE_SLUG_SHAPE.test(storeSlug)) {
    problems.push(SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug);
  }
  if (problems.length > 0) return { status: 'invalid', problems };

  return { status: 'on', secretDigest: digestOf(secret), storeSlug };
}

function digestOf(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** O que o controller sabe do pedido quando pergunta. Nada de corpo cru. */
export type SyntheticMonitorAdmissionInput = {
  /** O slug RESOLVIDO pelo guard (`ResolvedStore.slug`), nunca o da URL. */
  storeSlug: string;
  /** O valor cru de `x-synthetic-monitor-admission`, se veio. */
  header: unknown;
  /** `isSyntheticCanaryShape(dto)`: so o formato exato do canario passa. */
  canaryShape: boolean;
  /**
   * O `req.ip` desta requisicao. Nunca vai ao log em claro: so como
   * `sourceRef` (HMAC com `LOG_PSEUDONYM_KEY`), para um segredo vazado ter
   * por onde ser investigado (achado m4).
   */
  sourceIp?: string;
};

@Injectable()
export class SyntheticMonitorAdmission {
  private readonly logger = new Logger(SyntheticMonitorAdmission.name);
  private readonly setup: SyntheticMonitorAdmissionSetup;
  private readonly pseudonymKey: string | undefined;
  private readonly now: () => number = Date.now;
  private refusalWindowStart = Number.NEGATIVE_INFINITY;
  private refusalsInWindow = 0;

  constructor(config: ConfigService) {
    this.setup = resolveSyntheticMonitorAdmission((key) =>
      config.get<unknown>(key),
    );
    const pseudonymKey = config.get<unknown>('LOG_PSEUDONYM_KEY');
    this.pseudonymKey =
      typeof pseudonymKey === 'string' ? pseudonymKey : undefined;
    if (this.setup.status === 'invalid') {
      // Nunca o valor: so QUAL env esta errada. O schema ja reprova o boot
      // nesse estado; esta linha so existe para um processo montado sem ele.
      this.logger.warn(
        JSON.stringify({
          event: 'synthetic_monitor.admission_disabled',
          invalid: this.setup.problems,
        }),
      );
    }
  }

  /** A admissao esta configurada neste processo? */
  get enabled(): boolean {
    return this.setup.status === 'on';
  }

  /**
   * `true` so quando TODAS as travas do cabecalho deste arquivo passam — e
   * entao registra `synthetic_monitor.admitted` (sem segredo, sem slug, sem
   * IP; com `sourceRef` pseudonimo). Em qualquer outro caso `false` e
   * nenhum erro; se o cabecalho VEIO, um `warn` com o motivo fechado (com
   * teto por janela). Sem cabecalho — todo cliente de verdade — nada e logado.
   */
  admits(input: SyntheticMonitorAdmissionInput): boolean {
    const header = input.header;
    if (header === undefined || header === null || header === '') {
      return false;
    }
    const setup = this.setup;
    if (setup.status !== 'on') return this.refuse('disabled', input);
    if (typeof header !== 'string' || header.length > MAX_HEADER_LENGTH) {
      return this.refuse('secret', input);
    }
    if (input.storeSlug !== setup.storeSlug) return this.refuse('slug', input);
    if (!input.canaryShape) return this.refuse('shape', input);
    // SHA-256 dos dois lados: comprimentos sempre iguais (32 bytes), entao
    // `timingSafeEqual` nunca lanca e o tempo nao depende de quantos bytes do
    // segredo o candidato acertou.
    if (!timingSafeEqual(digestOf(header), setup.secretDigest)) {
      return this.refuse('secret', input);
    }

    this.logger.log(
      JSON.stringify({
        event: 'synthetic_monitor.admitted',
        route: 'public-order.create',
        replaces: 'captcha',
        ...this.sourceRefOf(input),
      }),
    );
    return true;
  }

  private refuse(
    reason: SyntheticMonitorAdmissionRefusal,
    input: SyntheticMonitorAdmissionInput,
  ): false {
    const now = this.now();
    if (now - this.refusalWindowStart >= REFUSAL_LOG_WINDOW_MS) {
      this.refusalWindowStart = now;
      this.refusalsInWindow = 0;
    }
    this.refusalsInWindow += 1;
    if (this.refusalsInWindow <= REFUSAL_LOG_MAX_PER_WINDOW) {
      this.logger.warn(
        JSON.stringify({
          event: 'synthetic_monitor.admission_refused',
          route: 'public-order.create',
          reason,
          ...this.sourceRefOf(input),
        }),
      );
    }
    return false;
  }

  private sourceRefOf(input: SyntheticMonitorAdmissionInput) {
    return typeof input.sourceIp === 'string' && input.sourceIp.length > 0
      ? {
          sourceRef: pseudonymousOperationalRef(
            input.sourceIp,
            this.pseudonymKey,
          ),
        }
      : {};
  }
}
