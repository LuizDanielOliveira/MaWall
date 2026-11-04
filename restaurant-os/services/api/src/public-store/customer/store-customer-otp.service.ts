import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
// Importe de VALOR, e nao `import type`: o Nest injeta por `design:paramtypes`.
import { ConfigService } from '@nestjs/config';
import {
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  CaptchaService,
  type CaptchaVerdict,
} from '../../antifraud/captcha.service';
import type { QuoteQuotaStore } from '../../common/quota-window.store';
import { PrismaService } from '../../database/prisma.service';
import type { StoreCustomerOtp } from '@prisma/client';
import { customerOtpTrialAllowsPhone } from '../../config/release-capabilities';
import { TwilioVerifyService } from '../../messaging/twilio-verify.service';
import {
  MESSAGING_PORT,
  type MessagingChannel,
  type MessengerPort,
} from '../../messaging/messaging.port';
import { storedChannelOf } from '../../messaging/messaging-provider.factory';
import { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import { opaqueOperationalRef } from '../../observability/safe-log';
import {
  hashPublicStoreIp,
  resolvePublicStoreIpHashSalt,
} from '../../rate-limit/account-rate-limit.tracker';
import { FAIL_CLOSED_KEY_PREFIX } from '../../rate-limit/redis-throttler.storage';
import type { ResolvedStore } from '../public-store-resolver.service';
import { publicStoreTokenKeyring } from '../public-store-token-keyring';
import { QUOTE_QUOTA_STORE } from '../quote-quota.service';
import {
  StoreCustomerAccountService,
  type VerifiedLogin,
} from './store-customer-account.service';
import { normalizeBrazilianMobile } from './store-customer-phone';
import { otpInvalid } from './store-customer.errors';
import { StoreCustomerSessionResolver } from './store-customer.guard';

/** Seis digitos, cinco minutos, cinco tentativas por desafio (D8). */
export const OTP_CODE_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
/** O que a tela le para desabilitar o "reenviar" — ancorado no teto por telefone. */
export const OTP_RESEND_AFTER_SECONDS = 30;

/**
 * OS TETOS DO PEDIDO DE CODIGO (S-02, itens 2 e 5), todos no MESMO contador
 * atomico da casa (`QuoteQuotaStore`, Lua no Redis, chaves `closed:`):
 *
 *   IP        20 em 10 min  — frouxo de proposito: CGNAT de operadora poe um
 *                             bairro atras do mesmo endereco;
 *   telefone   3 em 10 min e 10 em 24 h, na rede E globalmente — abrir outra
 *                             loja nao multiplica os codigos para a pessoa;
 *                             quem recebe tres codigos e nao entra
 *                             nao precisa de um quarto;
 *   filial    `publicOtpHourlyCap`/hora (coluna propria, default 30) — o unico
 *                             freio AGREGADO contra o SMS pumping;
 *   tenant    `CUSTOMER_OTP_DAILY_BUDGET`/dia (default 500) — a conta e do
 *                             restaurante; esgotar acende alerta na central.
 *
 * Trava do telefone: 3 desafios ESGOTADOS (5 erros cada) em 1 h → 24 h sem
 * envio para aquele numero. O `request` continua respondendo 202.
 */
const IP_LIMIT = 20;
const IP_WINDOW_MS = 600_000;
const PHONE_SHORT_LIMIT = 3;
const PHONE_SHORT_WINDOW_MS = 600_000;
const PHONE_DAY_LIMIT = 10;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FAILED_CHALLENGES_LIMIT = 3;
const PHONE_LOCK_MS = DAY_MS;
const DEFAULT_BRANCH_HOURLY_CAP = 30;
const DEFAULT_DAILY_BUDGET = 500;
/** O provedor tem este prazo; o 202 nao espera mais que isso. */
const DELIVERY_TIMEOUT_MS = 5_000;

export type OtpRequestOutcome = {
  challengeId: string;
  resendAfterSeconds: number;
};

/**
 * Por que UM codigo nao foi enviado — vai para o log estruturado (sem
 * telefone, sem IP), nunca para a resposta.
 */
export type OtpRefusal =
  | 'invalid_phone'
  | 'captcha_failed'
  | 'captcha_unavailable'
  | 'captcha_skipped'
  | 'ip_cap'
  | 'phone_locked'
  | 'phone_cap'
  | 'global_phone_cap'
  | 'branch_cap'
  | 'tenant_budget'
  | 'store_degraded'
  | 'no_messenger'
  | 'delivery_failed';

/**
 * O CODIGO DE UMA VEZ — a porta de entrada da conta do cliente (D8, S-02).
 *
 * `request` responde 202 `{ challengeId, resendAfterSeconds }` SEMPRE: telefone
 * invalido, captcha reprovado, teto batido, telefone travado, orcamento
 * esgotado, provedor caido — tudo devolve o mesmo corpo com um `challengeId`
 * que nao vale nada. A rota anonima nao pode ser um oraculo de "este numero
 * existe" nem de "qual teto eu bati".
 *
 * `verify` responde 400 `CUSTOMER_OTP_INVALID` UNIFORME para codigo errado,
 * vencido, consumido, substituido ou desafio desconhecido. So o caminho
 * feliz fala: 200 com a sessao.
 *
 * O HASH DO CODIGO e HMAC-SHA256(`keyring.current`, `challengeId:code`): um
 * `sha256(code)` de 10^6 valores e uma tabela de consulta pronta; com o
 * segredo e o id do desafio dentro, um dump do banco nao vira codigo nenhum.
 */
@Injectable()
export class StoreCustomerOtpService {
  private readonly logger = new Logger(StoreCustomerOtpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(QUOTE_QUOTA_STORE) private readonly store: QuoteQuotaStore,
    private readonly signals: PublicStorefrontSignalsService,
    private readonly accounts: StoreCustomerAccountService,
    private readonly sessions: StoreCustomerSessionResolver,
    /*
     * `@Optional` nos dois, pelo contrato do controller da loja: um servico
     * montado a mao num spec nao tem captcha nem provedor, e o comportamento
     * correto e o FAIL-CLOSED — sem captcha nenhum codigo sai (`skipped` aqui
     * e recusa, ao contrario do checkout), sem provedor nenhum codigo sai. Em
     * producao a capacidade `PUBLIC_CUSTOMER_LOGIN` ja garante os dois.
     */
    @Optional() private readonly captcha?: CaptchaService,
    @Optional()
    @Inject(MESSAGING_PORT)
    private readonly messenger?: MessengerPort,
    @Optional() private readonly verifyProvider?: TwilioVerifyService,
  ) {}

  async request(
    store: ResolvedStore,
    input: { phone: string; captchaToken?: string; ip: string; now?: Date },
  ): Promise<OtpRequestOutcome> {
    const now = input.now ?? new Date();
    const scope = { tenantId: store.tenantId, branchId: store.branchId };

    const phoneE164 = normalizeBrazilianMobile(input.phone);
    if (!phoneE164) return this.decoy(scope, 'invalid_phone');
    if (!this.trialAllows(phoneE164)) return this.decoy(scope, 'invalid_phone');

    /*
     * CAPTCHA ESTRITO, E MAIS QUE ESTRITO. `captchaAdmission(verdict, {strict})`
     * do checkout deixa `skipped` passar (captcha desligado = decisao do
     * operador de vender sem ele). Aqui NAO: um pedido de codigo sem captcha e
     * uma maquina de mandar codigos para qualquer numero do Brasil com a
     * marca do restaurante. So `passed` envia; `skipped`, `failed` e
     * `unavailable` recebem o mesmo 202 sem envio.
     */
    const verdict: CaptchaVerdict = this.captcha
      ? await this.captcha.verify(
          input.captchaToken,
          input.ip,
          'customer-login',
        )
      : 'skipped';
    if (verdict !== 'passed') {
      return this.decoy(
        scope,
        verdict === 'failed'
          ? 'captcha_failed'
          : verdict === 'unavailable'
            ? 'captcha_unavailable'
            : 'captcha_skipped',
      );
    }

    const salt = resolvePublicStoreIpHashSalt(this.config);
    const ipHash = hashPublicStoreIp(salt, store.branchId, input.ip);

    // Do mais barato ao mais caro, e do individual ao agregado: um IP que ja
    // estourou nao gasta a cota da filial; um telefone travado idem.
    const ip = await this.reserve(
      `ip:${store.tenantId}:${ipHash}`,
      IP_LIMIT,
      IP_WINDOW_MS,
    );
    if (ip === 'degraded') return this.decoy(scope, 'store_degraded');
    if (ip === 'refused') return this.decoy(scope, 'ip_cap');

    const lock = await this.store.peek(this.lockKey(store.tenantId, phoneE164));
    if (lock.degraded) return this.decoy(scope, 'store_degraded');
    if (lock.used > 0) return this.decoy(scope, 'phone_locked');

    const phoneShort = await this.reserve(
      `phone10m:${store.tenantId}:${phoneE164}`,
      PHONE_SHORT_LIMIT,
      PHONE_SHORT_WINDOW_MS,
    );
    if (phoneShort === 'degraded') return this.decoy(scope, 'store_degraded');
    if (phoneShort === 'refused') return this.decoy(scope, 'phone_cap');

    const phoneDay = await this.reserve(
      `phone24h:${store.tenantId}:${phoneE164}`,
      PHONE_DAY_LIMIT,
      DAY_MS,
    );
    if (phoneDay === 'degraded') return this.decoy(scope, 'store_degraded');
    if (phoneDay === 'refused') return this.decoy(scope, 'phone_cap');

    // O numero e o mesmo destinatario em qualquer tenant. HMAC de proposito
    // separado, com o sal GLOBAL da plataforma: Redis nao recebe o telefone.
    const phoneRef = otpPhoneRef(salt, phoneE164);
    for (const [window, limit, windowMs] of [
      ['10m', PHONE_SHORT_LIMIT, PHONE_SHORT_WINDOW_MS],
      ['24h', PHONE_DAY_LIMIT, DAY_MS],
    ] as const) {
      const globalPhone = await this.reserve(
        `global-phone:${window}:v1:${phoneRef}`,
        limit,
        windowMs,
      );
      if (globalPhone === 'degraded')
        return this.decoy(scope, 'store_degraded');
      if (globalPhone === 'refused')
        return this.decoy(scope, 'global_phone_cap');
    }

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicOtpHourlyCap: true },
    });
    const branchCap = Math.max(
      1,
      settings?.publicOtpHourlyCap ?? DEFAULT_BRANCH_HOURLY_CAP,
    );
    const branch = await this.reserve(
      `branch:${store.tenantId}:${store.branchId}`,
      branchCap,
      HOUR_MS,
    );
    if (branch === 'degraded') return this.decoy(scope, 'store_degraded');
    if (branch === 'refused') return this.decoy(scope, 'branch_cap');

    const budget = this.dailyBudget();
    const tenant = await this.store.reserve(
      `${FAIL_CLOSED_KEY_PREFIX}otp:tenant:${store.tenantId}`,
      budget,
      DAY_MS,
    );
    if (tenant.degraded) return this.decoy(scope, 'store_degraded');
    if (!tenant.allowed) {
      // O ALERTA: a conta e do restaurante, a reputacao e da plataforma. Sai
      // pela mesma porta dos outros sinais do link (flood service assina).
      this.signals.customerOtpBudgetExhausted(scope, {
        budget,
        resetInMs: tenant.resetInMs,
      });
      return this.decoy(scope, 'tenant_budget');
    }

    const useVerify =
      this.channel() === 'sms' &&
      this.config.get<string>('CUSTOMER_OTP_SMS_PROVIDER') === 'twilio-verify';
    if (useVerify ? !this.verifyProvider : !this.messenger)
      return this.decoy(scope, 'no_messenger');
    let providerServiceSid: string | null = null;
    if (useVerify) {
      try {
        providerServiceSid = this.verifyProvider!.serviceSid();
      } catch {
        return this.decoy(scope, 'no_messenger');
      }
    }

    const challengeId = randomUUID();
    // Verify owns its code. The initial hash is unguessable even to an old binary.
    const code = useVerify
      ? randomBytes(32).toString('hex')
      : randomInt(0, 10 ** OTP_CODE_LENGTH)
          .toString()
          .padStart(OTP_CODE_LENGTH, '0');
    const keyring = publicStoreTokenKeyring(this.config);
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
    const channel = this.channel();

    const networkName = await this.networkName(store);

    await this.prisma.$transaction(async (tx) => {
      // UPDATE de zero linhas nao trava a chave logica. Sem esta trava, duas
      // primeiras emissoes poderiam ambas substituir zero e criar codigo vivo.
      const lockKey = `store-customer-otp:${store.tenantId}:${phoneRef}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS "locked"`;
      /*
       * REEMISSAO SUBSTITUI: so o desafio mais novo vale. Sem isto, tres
       * codigos vivos por telefone triplicariam as tentativas do atacante.
       *
       * POR TELEFONE NA REDE, e nao por filial (revisao adversarial 1b, M4):
       * o desafio e da PESSOA. Com o teto por telefone tenant-wide (3/10 min)
       * distribuido em tres filiais, cada uma teria um codigo vivo e o "so o
       * mais novo vale" seria mentira — 15 palpites em vez de 5. Por isso a
       * consulta e a unica deste arquivo sem `branchId`, declarada em
       * `TENANT_WIDE_ALLOWLIST` com `phoneE164` como chave de identidade.
       */
      await tx.storeCustomerOtp.updateMany({
        where: {
          tenantId: store.tenantId,
          phoneE164,
          consumedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: now },
      });
      await tx.storeCustomerOtp.create({
        data: {
          id: challengeId,
          tenantId: store.tenantId,
          branchId: store.branchId,
          phoneE164,
          codeHash: hashOtpCode(keyring.current, challengeId, code),
          ...(useVerify
            ? { verificationProvider: 'TWILIO_VERIFY', providerServiceSid }
            : {}),
          channel: storedChannelOf(channel),
          expiresAt,
          sourceIpHash: ipHash,
        },
        select: { id: true },
      });
    });

    try {
      if (useVerify) {
        const receipt = await this.verifyProvider!.start(
          phoneE164,
          AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        );
        // A concurrent resend may have replaced this challenge while Twilio replied.
        await this.prisma.storeCustomerOtp.updateMany({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: challengeId,
            verificationProvider: 'TWILIO_VERIFY',
            providerServiceSid: receipt.serviceSid,
            providerVerificationSid: null,
            consumedAt: null,
            supersededAt: null,
          },
          data: { providerVerificationSid: receipt.verificationSid },
        });
      } else
        await this.messenger!.sendOtp({
          toE164: phoneE164,
          code,
          networkName,
          expiresInMinutes: Math.round(OTP_TTL_MS / 60_000),
          idempotencyKey: challengeId,
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        });
    } catch (error) {
      // O desafio fica no banco (vence em 5 min) e a resposta e a MESMA: o
      // cliente ve "codigo enviado" e nao recebe nada — pede de novo. Um 503
      // aqui diria ao robo que o provedor caiu, e ele voltaria depois.
      this.logger.warn(
        JSON.stringify({
          event: 'customer_otp_delivery_failed',
          channel,
          branchRef: opaqueOperationalRef(
            `${store.tenantId}:${store.branchId}`,
          ),
          detail: error instanceof Error ? error.name : 'unknown',
        }),
      );
    }

    return { challengeId, resendAfterSeconds: OTP_RESEND_AFTER_SECONDS };
  }

  async verify(
    store: ResolvedStore,
    input: {
      challengeId: string;
      code: string;
      privacyNoticeVersion?: string;
      /** O Bearer que o aparelho ja tinha, para a rotacao (S-07). */
      authorization?: unknown;
      now?: Date;
    },
  ): Promise<VerifiedLogin> {
    const now = input.now ?? new Date();
    const challenge = await this.prisma.storeCustomerOtp.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: input.challengeId,
      },
      select: {
        id: true,
        phoneE164: true,
        codeHash: true,
        verificationProvider: true,
        providerServiceSid: true,
        providerVerificationSid: true,
        providerApprovedAt: true,
        expiresAt: true,
        attempts: true,
        consumedAt: true,
        supersededAt: true,
      },
    });
    if (
      !challenge ||
      challenge.consumedAt !== null ||
      challenge.supersededAt !== null ||
      challenge.expiresAt.getTime() <= now.getTime() ||
      challenge.attempts >= OTP_MAX_ATTEMPTS
    ) {
      throw otpInvalid();
    }
    if (!this.trialAllows(challenge.phoneE164)) throw otpInvalid();

    /*
     * A CATRACA E ATOMICA E VEM ANTES DA COMPARACAO (revisao adversarial 1b,
     * M1). A pre-checagem acima e so o atalho barato: 200 requisicoes em
     * paralelo, cada uma de um IP, leem todas `attempts = 0` e passariam por
     * ela. O que limita mesmo e este CAS — `attempts < 5` DENTRO do `where`,
     * junto com "vivo, nao consumido, nao substituido" — e o `count !== 1`
     * que recusa quem nao conseguiu a vaga. Assim, por desafio, no maximo
     * cinco hashes sao comparados, aconteca o que acontecer no meio.
     *
     * O codigo CERTO tambem gasta uma vaga: o desafio e de uso unico, e a
     * repeticao com o aceite de privacidade (400 e reenvio do MESMO codigo)
     * custa a segunda das cinco — sobram tres.
     */
    const taken = await this.prisma.storeCustomerOtp.updateMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: challenge.id,
        consumedAt: null,
        supersededAt: null,
        expiresAt: { gt: now },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      data: { attempts: { increment: 1 } },
    });
    if (taken.count !== 1) throw otpInvalid();

    const keyring = publicStoreTokenKeyring(this.config);
    const matchesLocal = () =>
      keyring.verification.some((secret) =>
        hashesMatch(
          hashOtpCode(secret, challenge.id, input.code),
          challenge.codeHash,
        ),
      );
    const matches =
      challenge.verificationProvider === 'TWILIO_VERIFY'
        ? challenge.providerApprovedAt !== null
          ? matchesLocal()
          : await this.verifyExternalCode(store, challenge, input.code, now)
        : (challenge.verificationProvider === 'LOCAL' ||
            challenge.verificationProvider === undefined) &&
          matchesLocal();

    if (!matches) {
      /*
       * A TRAVA DO TELEFONE decide pela RELEITURA, nunca pela linha velha:
       * com a leitura antiga em 0 e cinco erros simultaneos, `0 + 1 >= 5`
       * nunca dispararia e o numero nao travaria. Perdedores paralelos podem
       * ler 5 ao mesmo tempo e registrar o esgotamento mais de uma vez — a
       * trava chega MAIS CEDO sob ataque, nunca mais tarde; no uso humano
       * (sequencial) e exatamente uma vez.
       */
      const after = await this.prisma.storeCustomerOtp.findFirst({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: challenge.id,
        },
        select: { attempts: true },
      });
      if ((after?.attempts ?? challenge.attempts + 1) >= OTP_MAX_ATTEMPTS) {
        await this.recordExhaustedChallenge(
          store.tenantId,
          challenge.phoneE164,
        );
      }
      throw otpInvalid();
    }

    /*
     * O CONSENTIMENTO E DECIDIDO ANTES DE CONSUMIR O CODIGO. Conta nova (ou
     * reativada) sem `privacyNoticeVersion` recebe 400 e o desafio continua
     * valendo: a tela marca o aceite e reenvia o MESMO codigo. Consumir antes
     * obrigaria a pessoa a pedir outro codigo por ter esquecido uma caixa.
     */
    const rotateSessionId = (
      await this.sessions.resolve(store, input.authorization, now)
    )?.sessionId;
    const login = await this.accounts.loginVerified({
      tenantId: store.tenantId,
      branchId: store.branchId,
      phoneE164: challenge.phoneE164,
      privacyNoticeVersion: input.privacyNoticeVersion ?? null,
      rotateSessionId: rotateSessionId ?? null,
      now,
      // Consome o desafio DENTRO da mesma decisao (CAS): dois `verify`
      // simultaneos com o mesmo codigo produzem UMA sessao.
      beforeIssue: async (tx) => {
        // Revalida a linha no consumo: resend/expiracao podem ter acontecido
        // depois da reserva de tentativa. O relogio real tambem pode avancar.
        const consumeNow = input.now ?? new Date();
        const consumed = await tx.storeCustomerOtp.updateMany({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: challenge.id,
            consumedAt: null,
            supersededAt: null,
            expiresAt: { gt: consumeNow },
          },
          data: { consumedAt: consumeNow },
        });
        if (consumed.count !== 1) throw otpInvalid();
      },
    });
    return login;
  }

  // ---------------------------------------------------------------------------

  private trialAllows(phoneE164: string): boolean {
    return customerOtpTrialAllowsPhone(
      {
        CUSTOMER_OTP_TRIAL_MODE: this.config.get('CUSTOMER_OTP_TRIAL_MODE'),
        CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: this.config.get(
          'CUSTOMER_OTP_TRIAL_ALLOWED_PHONES',
        ),
      },
      phoneE164,
    );
  }

  private async verifyExternalCode(
    store: ResolvedStore,
    challenge: Pick<
      StoreCustomerOtp,
      'id' | 'phoneE164' | 'providerServiceSid' | 'providerVerificationSid'
    >,
    code: string,
    now: Date,
  ): Promise<boolean> {
    if (
      !this.verifyProvider ||
      !challenge.providerServiceSid ||
      !challenge.providerVerificationSid
    )
      return false;
    try {
      const approved = await this.verifyProvider.check({
        toE164: challenge.phoneE164,
        serviceSid: challenge.providerServiceSid,
        verificationSid: challenge.providerVerificationSid,
        code,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      if (!approved) return false;
      // Keep a HMAC of the approved code, never the code itself. This permits an
      // explicit privacy-notice retry after Verify has consumed its OTP. Local CAS
      // still governs issuance of exactly one session, including concurrent checks.
      const cached = await this.prisma.storeCustomerOtp.updateMany({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: challenge.id,
          verificationProvider: 'TWILIO_VERIFY',
          providerServiceSid: challenge.providerServiceSid,
          providerVerificationSid: challenge.providerVerificationSid,
          providerApprovedAt: null,
          consumedAt: null,
          supersededAt: null,
          expiresAt: { gt: now },
        },
        data: {
          providerApprovedAt: now,
          codeHash: hashOtpCode(
            publicStoreTokenKeyring(this.config).current,
            challenge.id,
            code,
          ),
        },
      });
      return cached.count === 1;
    } catch {
      return false;
    }
  }

  private async reserve(
    suffix: string,
    limit: number,
    windowMs: number,
  ): Promise<'ok' | 'refused' | 'degraded'> {
    const reservation = await this.store.reserve(
      `${FAIL_CLOSED_KEY_PREFIX}otp:${suffix}`,
      limit,
      windowMs,
    );
    if (reservation.degraded) return 'degraded';
    return reservation.allowed ? 'ok' : 'refused';
  }

  private lockKey(tenantId: string, phoneE164: string) {
    return `${FAIL_CLOSED_KEY_PREFIX}otp:lock:${tenantId}:${phoneE164}`;
  }

  /**
   * Um desafio chegou a 5 erros. Tres desses na mesma hora para o mesmo
   * telefone e alguem tentando adivinhar — trava 24 h. `used` e lido, e nao
   * `allowed`, pelo motivo escrito em `CheckoutAttemptGuardService`: a reserva
   * que ATINGE o patamar ainda responde `allowed`.
   */
  private async recordExhaustedChallenge(tenantId: string, phoneE164: string) {
    try {
      const failed = await this.store.reserve(
        `${FAIL_CLOSED_KEY_PREFIX}otp:failed:${tenantId}:${phoneE164}`,
        FAILED_CHALLENGES_LIMIT,
        HOUR_MS,
      );
      if (failed.used >= FAILED_CHALLENGES_LIMIT) {
        await this.store.reserve(
          this.lockKey(tenantId, phoneE164),
          1,
          PHONE_LOCK_MS,
        );
      }
    } catch (error) {
      // A trava nunca derruba a recusa: o 400 sai do mesmo jeito.
      this.logger.warn(
        JSON.stringify({
          event: 'customer_otp_lock_failed',
          detail: error instanceof Error ? error.name : 'unknown',
        }),
      );
    }
  }

  /**
   * A resposta que nao envia nada e nao denuncia nada: um `challengeId`
   * aleatorio que o `verify` nunca vai encontrar. A causa fica no log
   * estruturado (sem telefone, sem IP) para o operador medir.
   */
  private decoy(
    scope: { tenantId: string; branchId: string },
    reason: OtpRefusal,
  ): OtpRequestOutcome {
    this.logger.log(
      JSON.stringify({
        event: 'customer_otp_not_sent',
        reason,
        branchRef: opaqueOperationalRef(`${scope.tenantId}:${scope.branchId}`),
      }),
    );
    return {
      challengeId: randomUUID(),
      resendAfterSeconds: OTP_RESEND_AFTER_SECONDS,
    };
  }

  private channel(): MessagingChannel {
    const raw = this.config.get<string>('CUSTOMER_OTP_CHANNEL', 'noop');
    return raw === 'whatsapp' || raw === 'sms' || raw === 'fake' ? raw : 'noop';
  }

  private dailyBudget(): number {
    const raw = Number(
      this.config.get<string | number>(
        'CUSTOMER_OTP_DAILY_BUDGET',
        DEFAULT_DAILY_BUDGET,
      ),
    );
    return Number.isFinite(raw) && raw >= 0
      ? Math.trunc(raw)
      : DEFAULT_DAILY_BUDGET;
  }

  /**
   * A marca da mensagem (S-02, item 6): o nome da REDE, nunca o endereco da
   * filial. `Tenant` e modelo global no contrato de isolamento (sem
   * `tenantId` proprio), como `StoreAccountGate` ja explica; o `select` traz
   * duas colunas escalares.
   */
  private async networkName(store: ResolvedStore): Promise<string> {
    if (store.brandId) return store.name;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: store.tenantId },
      select: { publicNetworkName: true, name: true },
    });
    return (
      tenant?.publicNetworkName?.trim() || tenant?.name?.trim() || store.name
    );
  }
}

/** Identidade global do destinatario sem PII em chaves Redis/locks. */
function otpPhoneRef(salt: string, phoneE164: string): string {
  return createHmac('sha256', salt)
    .update('store-customer-otp-global-phone:v1:')
    .update(phoneE164)
    .digest('hex');
}

export function hashOtpCode(secret: string, challengeId: string, code: string) {
  return createHmac('sha256', secret)
    .update(`${challengeId}:${code}`)
    .digest('hex');
}

function hashesMatch(candidate: string, stored: string) {
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(stored, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
