import { z } from 'zod';
import { isIP } from 'node:net';
import {
  RedisConfigurationError,
  resolveRedisConnection,
} from './redis-connection';
import {
  DEFAULT_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS,
  MAX_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS,
  MIN_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS,
  outboxDatabaseTiming,
} from './outbox-database-timeout';
import { parseTenantGuardCanaryConfig } from '../database/tenant-guard.policy';
import { IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS } from '../webhooks/ifood-webhook-ip-allowlist';
import { customerOtpTrialConfigured } from './release-capabilities';

const optionalMfaEncryptionKey = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(
      /^[a-fA-F0-9]{64}$/,
      'MFA_ENCRYPTION_KEY deve conter exatamente 32 bytes em hexadecimal',
    )
    .optional(),
);

const optionalPositiveInteger = z.preprocess(
  (value) => (value === '' || value === undefined ? undefined : value),
  z.coerce.number().int().positive().optional(),
);

const optionalLongSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(32).max(512).optional(),
);

/**
 * Como `optionalLongSecret`, mas o piso e a comparacao com os outros segredos
 * correm sobre o valor APARADO — o que o codigo de fato usa (achado m1 da
 * revisao de seguranca da onda R0, 02/10/2026). Com a conta crua, trinta
 * espacos e `ab` passavam no `min(32)` e o middleware da ponte (que apara)
 * usava uma chave HMAC de 2 bytes. So vazio depois do `trim` vira ausente.
 */
const optionalTrimmedLongSecret = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}, z.string().min(32).max(512).optional());

const optionalHexKey = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
);

const tokenKeyVersion = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]{0,31}$/)
    .optional(),
);

const optionalCommitSha = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(
      /^[0-9a-f]{40}$/,
      'commit precisa ser um SHA-1 completo em minusculas',
    )
    .optional(),
);

/** Texto opcional cru. String vazia no `.env` significa AUSENTE, nao "". */
const optionalText = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.string().trim().min(1).max(512).optional(),
);

/**
 * URL publica opcional, https OBRIGATORIO. http aqui nao e uma configuracao
 * mais fraca — e uma imagem que o navegador BLOQUEIA como mixed content numa
 * pagina https, entao a foto some sem erro visivel no servidor.
 */
const optionalHttpsUrl = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z
    .string()
    .trim()
    .url()
    .startsWith('https://', 'a URL publica precisa ser https')
    .max(512)
    .optional(),
);

const kafkaTopicPattern = /^[A-Za-z0-9._-]{1,249}$/;

function isValidKafkaBroker(value: string) {
  if (
    !value ||
    [...value].some((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 || /\s/.test(character);
    })
  ) {
    return false;
  }
  try {
    const parsed = new URL(`tcp://${value}`);
    const port = Number(parsed.port);
    return (
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash &&
      (parsed.pathname === '' || parsed.pathname === '/') &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65_535
    );
  } catch {
    return false;
  }
}

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().default(3333),
    LISTEN_HOST: z
      .string()
      .refine(
        (value) => isIP(value) !== 0,
        'LISTEN_HOST must be an IPv4 or IPv6 address',
      )
      .default('0.0.0.0'),

    // RASTREABILIDADE DE RELEASE. Precisam existir no schema porque o Zod
    // DESCARTA chave não declarada: `validateEnv` devolve `parsed.data`, então
    // uma variável ausente daqui simplesmente não chega ao `ConfigService`.
    /**
     * Commit publicado. A Railway injeta `RAILWAY_GIT_COMMIT_SHA` sozinha; o
     * `APP_GIT_SHA` existe para quem constrói fora dela (Docker, CI próprio) e
     * tem precedência quando os dois aparecem.
     *
     * Sem isto, "está no ar" e "é o release aprovado" são afirmações
     * independentes — e foi exatamente essa distância que deixou o frontend
     * servir cabeçalhos de uma versão que o repositório não descreve mais.
     */
    APP_GIT_SHA: optionalCommitSha,
    RAILWAY_GIT_COMMIT_SHA: optionalCommitSha,
    /**
     * Instante do BUILD, em ISO-8601. Não confundir com o start do processo:
     * um contêiner reiniciado às 3h não virou um artefato novo, e reportar o
     * uptime como se fosse data de build produz uma evidência falsa. Ausente,
     * o endpoint devolve `null` em vez de inventar.
     */
    APP_BUILD_AT: z.string().datetime().optional(),
    APP_SCHEMA_MIGRATION_HEAD: z
      .string()
      .regex(/^\d{14}_[a-z0-9_]+$/)
      .optional(),
    APP_SCHEMA_FINGERPRINT: z
      .string()
      .regex(/^sha256:[0-9a-f]{16}$/)
      .optional(),

    // Kill switches canonicos do candidato. Permanecem opcionais no schema
    // para que N-1 ainda inicialize durante rollback; o preflight de producao
    // exige declaracao explicita de todos eles.
    PUBLIC_STOREFRONT: z.enum(['true', 'false']).optional(),
    PUBLIC_PICKUP: z.enum(['true', 'false']).optional(),
    PUBLIC_DELIVERY: z.enum(['true', 'false']).optional(),
    PUBLIC_PIX_ONLINE: z.enum(['true', 'false']).optional(),
    PUBLIC_CARD_ONLINE: z.enum(['true', 'false']).optional(),
    /*
     * A MAQUININHA ERA A UNICA DAS TREZE QUE NAO ESTAVA AQUI.
     *
     * `TERMINAL_PAYMENTS` entrou no catalogo de capacidades em 26/08/2026 e nao
     * entrou nesta lista. As outras doze estao todas, e a assimetria e o
     * defeito: sem a declaracao a variavel nao passa pelo enum ('true'/'false'),
     * entao um `TERMINAL_PAYMENTS=1` ou `=yes` no painel viraria "desligado" em
     * silencio, sem uma linha de erro no boot, num trilho que move dinheiro.
     *
     * O conserto de uma linha vale menos que a prova ao lado dele: um caso em
     * `release-capabilities.spec.ts` percorre `RELEASE_CAPABILITY_KEYS` e exige
     * que TODA capacidade tenha declaracao aqui. Capacidade nova nasce
     * reprovando ate alguem escrever a linha — que e a unica forma de a
     * decima-quarta nao repetir isto.
     */
    TERMINAL_PAYMENTS: z.enum(['true', 'false']).optional(),
    // A Smart pela API de Orders (15/10/2026): mesma regra do legado acima, e a
    // prova que a cobra e a mesma que nasceu do esquecimento dele.
    TERMINAL_ORDERS: z.enum(['true', 'false']).optional(),
    TERMINAL_ORDERS_CERTIFICATION_STATE: z
      .enum(['UNVERIFIED', 'HOMOLOGATION_CERTIFIED', 'PRODUCTION_CERTIFIED'])
      .default('UNVERIFIED'),
    PUBLIC_VOUCHER_ON_DELIVERY: z.enum(['true', 'false']).optional(),
    AI_MODE: z
      .enum(['off', 'shadow', 'read-only', 'confirm', 'autonomous'])
      .optional(),
    IFOOD_ENABLED: z.enum(['true', 'false']).optional(),
    IFOOD_ORDERS_ENABLED: z.enum(['true', 'false']).optional(),
    IFOOD_MANAGEMENT_ENABLED: z.enum(['true', 'false']).optional(),
    IFOOD_PRODUCTION_GRANT_KEY: z.string().optional(),
    INTEGRATION_WRITES_ENABLED: z.enum(['true', 'false']).optional(),
    IMPERSONATION_ENABLED: z.enum(['true', 'false']).optional(),
    IMPERSONATION_ACCESS_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(900)
      .default(300),
    SELF_SERVICE_ONBOARDING: z.enum(['true', 'false']).optional(),
    DELIVERY_ENABLED: z.enum(['true', 'false']).optional(),
    PUBLIC_COUPON: z.enum(['true', 'false']).optional(),
    PUBLIC_ADDRESS_MAP: z.enum(['true', 'false']).optional(),
    // O portal do entregador por link. Resolve `false` sem DELIVERY_ENABLED.
    COURIER_LINK: z.enum(['true', 'false']).optional(),
    // Loja App v5 (29/09/2026). A conta do cliente por codigo no celular:
    // resolve `false` sem captcha ativo, canal real e credencial do cofre
    // (release-capabilities.ts). A mesa pelo QR: resolve `false` sem
    // PUBLIC_STOREFRONT. As duas nascem `false` nos cinco servicos.
    PUBLIC_CUSTOMER_LOGIN: z.enum(['true', 'false']).optional(),
    PUBLIC_CUSTOMER_PASSWORD_LOGIN: z.enum(['true', 'false']).optional(),
    CUSTOMER_ACCOUNT_PUBLIC_ORIGIN: optionalHttpsUrl,
    CUSTOMER_SAVED_CARDS_ENABLED: z.enum(['true', 'false']).optional(),
    PUBLIC_TABLE: z.enum(['true', 'false']).optional(),
    /*
     * SINAPSE CHEGADA — o TETO do ambiente (Entregas V3 8.3). OFF e o
     * interruptor global: nada e lido nem gravado. Ausente vale OBSERVE (o
     * comportamento de antes). ASSIST aqui NAO liga a sugestao sozinho: o
     * modo efetivo e o menor entre este teto, a chave do tenant
     * `SINAPSE_ARRIVAL_ASSIST_ENABLED` e o modo da filial.
     */
    SINAPSE_ARRIVAL_MODE: z.preprocess(
      (value) =>
        typeof value === 'string' ? value.trim().toUpperCase() : value,
      z.enum(['OFF', 'OBSERVE', 'ASSIST']).optional(),
    ),

    /*
     * SINAPSE CHEGADA — TETO GLOBAL DA MATRIZ PAGA (Entregas V3 8.6). Elementos
     * (origem x destino) do Mapbox Matrix por minuto, para o parque inteiro.
     * Ausente ou 0 = nenhuma chamada, mesmo com a filial pedindo MAPBOX: o
     * ambiente, a filial (orcamento diario) e o `MAPBOX_TOKEN` precisam
     * deixar. Nada aqui liga despacho, preco ou promessa.
     */
    SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE: z.coerce
      .number()
      .int()
      .min(0)
      .max(100_000)
      .optional(),

    /*
     * CAPTCHA DO CHECKOUT PÚBLICO — as cinco são opcionais e o captcha fica
     * DESLIGADO sem elas, pelo mesmo desenho das chaves VAPID acima: um
     * servidor sem chave não deve fingir que se defende.
     *
     * As três primeiras andam JUNTAS. Declarar uma e esquecer outra não cai
     * para desligado — `CaptchaService` recusa o boot nomeando a que falta,
     * porque um captcha meio configurado deixa o checkout aberto enquanto o
     * deploy parece ter ligado a defesa. Nenhuma delas é adivinhada a partir de
     * outra env: provedor, segredo e chave pública são três declarações.
     *
     * ANTES DE LIGAR: a loja precisa renderizar o widget do provedor e mandar
     * o token em `captchaToken`. Ligar isto com um storefront antigo em cache
     * faz todo pedido virar recusa — a chave pública viaja em
     * `GET /public/v1/s/:slug` exatamente para que a tela consiga se adaptar
     * sozinha, mas uma aba já aberta não consegue.
     */
    PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: z
      .enum(['turnstile', 'recaptcha'])
      .optional(),
    PUBLIC_CHECKOUT_CAPTCHA_SECRET: z.string().min(8).optional(),
    PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: z.string().min(8).optional(),
    PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: z.string().min(1).max(25_399).optional(),
    PUBLIC_CHECKOUT_CAPTCHA_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(10_000)
      .optional(),
    // Transferir o IP do cliente ao provedor do captcha é decisão explícita do
    // operador (LGPD), e não efeito colateral de ligar a defesa.
    PUBLIC_CHECKOUT_CAPTCHA_SEND_IP: z.enum(['true', 'false']).optional(),

    /*
     * A ADMISSAO DO CANARIO (02/10/2026, decisao D6 — ver
     * `antifraud/synthetic-monitor-admission.ts`). As duas andam JUNTAS
     * (superRefine abaixo): segredo de >= 32 bytes que o `synthetic-monitor`
     * manda em `x-synthetic-monitor-admission`, e o slug da filial-sentinela,
     * o UNICO onde ele vale. Ausentes = admissao desligada, e o canario volta
     * a esbarrar no captcha. Nunca igual a outro segredo da API.
     */
    SYNTHETIC_MONITOR_ADMISSION_SECRET: optionalTrimmedLongSecret,
    /*
     * A PONTE DA LOJA FALA PELO CLIENTE (02/10/2026, achado X11) — ver
     * `security/client-ip.ts`. Segredo de >= 32 bytes COMPARTILHADO com o
     * servico `menu` (mesmo nome la): com ele, login/cadastro/renovacao do
     * cliente que passam pela ponte chegam com o IP do cliente, e nao com o
     * da saida da ponte (um balde de teto unico para todas as lojas).
     * Ausente = cabecalho ignorado, o comportamento de antes. Nunca igual a
     * outro segredo da API (superRefine abaixo).
     */
    STOREFRONT_CLIENT_IP_SECRET: optionalTrimmedLongSecret,
    SYNTHETIC_MONITOR_STORE_SLUG: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(
          /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/,
          'SYNTHETIC_MONITOR_STORE_SLUG precisa ser o slug exato da filial-sentinela (minusculas, digitos e hifen)',
        )
        .optional(),
    ),

    /*
     * LOGIN DO CLIENTE DA LOJA PUBLICA (Loja App v5, 29/09/2026, D8).
     *
     * `CUSTOMER_OTP_CHANNEL` e por onde o codigo de 6 digitos sai: `whatsapp`
     * (BSP / Cloud API) ou `sms` sao canais REAIS e exigem a credencial em
     * `MESSAGING_PROVIDER_SECRET_REF` como referencia do cofre — o regex e o
     * mesmo de MAIL_PROVIDER_SECRET_REF: recusa segredo cru e refs `env:`.
     * `fake` captura em memoria (dev/teste) e `noop` falha alto; os dois sao
     * proibidos em producao (superRefine abaixo) e NUNCA ligam a capacidade
     * PUBLIC_CUSTOMER_LOGIN, nem fora de producao. Default `noop`: um
     * ambiente que nao decidiu nao manda mensagem para ninguem.
     *
     * `CUSTOMER_OTP_DAILY_BUDGET` e o teto de codigos por TENANT por dia (com
     * alerta ao estourar): o codigo custa dinheiro e o slug e publico.
     * `CUSTOMER_SESSION_DAYS` e a validade ABSOLUTA do bearer da conta (a
     * deslizante, 30 dias sem uso, e constante do servico).
     *
     * `PUBLIC_STORE_IP_HASH_SALT` e o sal dos hashes de IP dos tetos por
     * origem e por conta (S-19). Opcional: ausente, o servico cai para
     * `keyring.current` com AVISO no boot — o comportamento de hoje —, e o
     * custo dessa queda e que uma rotacao de PUBLIC_STORE_TOKEN_SECRET zera
     * todos os tetos por IP de uma vez. Nunca igual a SECRETS_MASTER_KEY nem
     * a PUBLIC_STORE_TOKEN_SECRET (superRefine).
     */
    CUSTOMER_OTP_CHANNEL: z
      .enum(['whatsapp', 'sms', 'fake', 'noop'])
      .default('noop'),
    CUSTOMER_OTP_DAILY_BUDGET: z.coerce
      .number()
      .int()
      .min(0)
      .max(100_000)
      .default(500),
    CUSTOMER_SESSION_DAYS: z.coerce.number().int().min(7).max(365).default(90),
    /*
     * O TETO DE CADASTRO POR FILIAL (onda R1, decisao D4 do dono). Contas
     * criadas por hora em UMA filial: acima do aviso a central operacional
     * acende; no teto o cadastro e recusado (429
     * CUSTOMER_REGISTRATION_BRANCH_LIMIT) ate a hora virar. Os tetos por IP
     * (30/h) e por telefone (5/h) continuam iguais. Folgados de proposito: uma
     * promocao no Instagram traz dezenas de cadastros legitimos numa hora.
     */
    CUSTOMER_REGISTRATION_BRANCH_ALERT_PER_HOUR: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(30),
    CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(120),
    CUSTOMER_OTP_SMS_PROVIDER: z
      .enum(['twilio-messaging', 'twilio-verify'])
      .default('twilio-messaging'),
    CUSTOMER_OTP_TRIAL_MODE: z.enum(['true', 'false']).default('false'),
    CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: z.string().max(100).optional(),
    MESSAGING_TWILIO_VERIFY_SERVICE_SID: z
      .string()
      .regex(/^VA[0-9a-fA-F]{32}$/)
      .optional(),
    MESSAGING_PROVIDER_SECRET_REF: z
      .string()
      .regex(
        /^(sealed|scoped):v\d+:/,
        'MESSAGING_PROVIDER_SECRET_REF deve ser uma referencia sealed:/scoped: do cofre, nunca segredo cru ou env:',
      )
      .optional(),
    PUBLIC_STORE_IP_HASH_SALT: z.string().min(32).max(256).optional(),

    // Somente identificadores/remetente. API key secret usa o cofre acima;
    // nenhum segredo TWILIO_* plaintext é aceito como transporte de produção.
    MESSAGING_TWILIO_ACCOUNT_SID: z
      .string()
      .regex(/^AC[0-9a-fA-F]{32}$/)
      .optional(),
    MESSAGING_TWILIO_API_KEY_SID: z
      .string()
      .regex(/^SK[0-9a-fA-F]{32}$/)
      .optional(),
    MESSAGING_TWILIO_FROM: z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/)
      .optional(),
    MESSAGING_TWILIO_MESSAGING_SERVICE_SID: z
      .string()
      .regex(/^MG[0-9a-fA-F]{32}$/)
      .optional(),

    LOGIN_LOCKOUT_MAX_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(3)
      .max(50)
      .default(10),
    LOGIN_LOCKOUT_DURATION_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(1440)
      .default(15),
    // Guard runtime de isolamento de tenant no Prisma. Em produção o
    // preflight exige `canary` (API candidate) ou `enforce` (frota inteira).
    TENANT_GUARD_MODE: z.enum(['off', 'log', 'canary', 'enforce']).optional(),
    TENANT_GUARD_CANARY_SCOPES: z.string().max(8_192).optional(),
    // ENTREGA DE ALERTA fora da tela (Web Push). As tres sao opcionais e o canal
    // fica DESLIGADO sem elas — de propósito: um servidor sem chave nao deve
    // fingir que avisa. Gere o par com `pnpm --filter api gerar:chaves-vapid`;
    // nao existe conta, cadastro nem provedor por tras disso.
    //
    // A privada e SEGREDO: quem a tiver pode enviar aviso em nome do sistema
    // para qualquer aparelho inscrito.
    VAPID_PUBLIC_KEY: z.string().min(80).optional(),
    VAPID_PRIVATE_KEY: z.string().min(40).optional(),
    VAPID_SUBJECT: z.string().min(5).optional(),
    DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(10),
    /** Limite contratado/operacional usado para alertar 80% e 90%. */
    DATABASE_STORAGE_LIMIT_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    // Teto por statement na conexão. 0 desliga (padrão do PostgreSQL), o que
    // deixa uma query patológica segurar um slot do pool indefinidamente —
    // inclusive o slot que /health/ready usa. Jobs longos elevam por transação.
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(600_000)
      .default(10_000),
    HEALTH_DATABASE_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10_000)
      .default(2_000),
    HEALTH_OUTBOX_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10_000)
      .default(2_000),
    // Orcamento TOTAL do graceful shutdown, em ms. O entrypoint le este valor
    // CRU (antes de o Nest validar o env), em telemetry/graceful-shutdown.ts;
    // aqui ele so e documentado e validado na forma. Vazio = derivado: worker
    // BullMQ recebe drenagem (3 s) + BACKGROUND_JOBS_LOCK_DURATION_MS + reserva
    // de flush (10 s), para que um job em voo termine antes do watchdog; API e
    // consumer Kafka ficam em 30 s. Tem de caber no `drainingSeconds` do
    // manifesto Railway do servico — scripts/check-deploy-contract.mjs fixa a
    // relacao para os defaults. Teto = lock maximo (15 min) + 13 s.
    GRACEFUL_SHUTDOWN_TIMEOUT_MS: z.preprocess(
      (value) => (value === '' || value === undefined ? undefined : value),
      z.coerce.number().int().min(100).max(913_000).optional(),
    ),

    // A API de parceiros e webhooks são opt-in. Segredos só se tornam
    // obrigatórios quando a capacidade é habilitada, evitando crash de deploy
    // em ambientes que ainda não a promovem.
    PARTNER_API_ENABLED: z.enum(['true', 'false']).default('false'),
    PARTNER_API_DOCS_ENABLED: z.enum(['true', 'false']).default('false'),
    PARTNER_API_KEY_PEPPER: optionalLongSecret,
    PARTNER_CURSOR_SECRET: optionalLongSecret,
    PARTNER_API_MAX_PAGE_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(500)
      .default(100),
    PARTNER_CURSOR_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(24 * 60 * 60)
      .default(3_600),
    WEBHOOKS_ENABLED: z.enum(['true', 'false']).default('false'),
    /**
     * Rotas de entrada dos eventos do iFood (`POST /webhooks/providers/ifood`,
     * a URL unica por app, e `POST /webhooks/providers/ifood/:publicId`, a
     * forma antiga por conexao).
     *
     * SEPARADA de `WEBHOOKS_ENABLED`, que governa o fan-out de SAIDA e por
     * isso exige Kafka e o relay do outbox. Esta aqui e so entrada: depende de
     * URL publica HTTPS registrada no Portal do parceiro e da allowlist de IP
     * no proxy, e nada mais. Nasce `false` porque, ate isso existir, quem
     * traz os eventos e o polling que ja roda.
     *
     * Precisa estar declarada: `validateEnv` devolve `parsed.data`, e chave
     * nao declarada e DESCARTADA pelo zod — a variavel existiria no ambiente,
     * o `ConfigService` leria `undefined`, e a rota ficaria morta em silencio.
     */
    IFOOD_WEBHOOK_ENABLED: z.enum(['true', 'false']).default('false'),
    /**
     * Header `x-request-homologation: true` nas chamadas do Financial v3.
     *
     * O sandbox do iFood so responde o modulo Financial com este header; em
     * PRODUCAO ele faz o parceiro devolver dado de HOMOLOGACAO no lugar do
     * extrato real — comissao, repasse e conciliacao da loja sairiam de um
     * conjunto sintetico com carimbo de verdade. Por isso e ambiente, nunca
     * configuracao de conexao, nasce `false` e o preflight de producao
     * recusa o deploy com ele ligado (`FINANCIAL_HOMOLOGATION_HEADER_IN_PRODUCTION`).
     */
    IFOOD_FINANCIAL_HOMOLOGATION_HEADER: z
      .enum(['true', 'false'])
      .default('false'),
    /**
     * Quanto tempo a rota do iFood espera o CLAIM duravel.
     *
     * Existe porque o 202 e um acknowledgment definitivo: o parceiro nao
     * reentrega evento confirmado. Responder antes de qualquer escrita durar
     * transformaria um restart no meio da requisicao em evento que nunca
     * existiu. Desde P1-4 o claim grava o corpo autenticado junto do recibo,
     * entao o orcamento protege SO o claim (uma transacao curta) — o parser
     * e a persistencia correm depois, no processador assincrono. Falha ou
     * timeout do claim vira 503 para redelivery. Nunca existe budget
     * zero/202 sem recibo.
     */
    IFOOD_WEBHOOK_ACK_BUDGET_MS: z.coerce
      .number()
      .int()
      .min(1)
      .max(4_500)
      .default(2_500),
    /**
     * IPs de ORIGEM aceitos na rota do webhook do iFood (P2-6), separados
     * por virgula. Conferidos contra `req.ip` ANTES do HMAC; fora da lista e
     * 401 sem detalhe. O default sao os 5 IPs publicados pelo parceiro.
     * String VAZIA desliga a conferencia — necessario onde o proxy da frente
     * nao preserva o IP de origem (`TRUST_PROXY` precisa estar certo para a
     * lista funcionar; ver docs/ifood-homologacao-runbook.md).
     */
    IFOOD_WEBHOOK_ALLOWED_IPS: z
      .string()
      .default(IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS.join(',')),
    WEBHOOK_SIGNING_TOLERANCE_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(3_600)
      .default(300),
    WEBHOOK_DELIVERY_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(30_000)
      .default(5_000),
    WEBHOOK_CLAIM_STATEMENT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(10_000)
      .default(2_000),
    WEBHOOK_KEY_ROTATION_GRACE_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(3_600)
      .default(600),
    WEBHOOK_GLOBAL_CONCURRENCY: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),
    WEBHOOK_TENANT_CONCURRENCY: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(2),
    WEBHOOK_MAX_RESPONSE_BYTES: z.coerce
      .number()
      .int()
      .min(1_024)
      .max(1024 * 1024)
      .default(64 * 1024),
    WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(8),
    NUVEM_FISCAL_ENABLED: z.enum(['true', 'false']).default('false'),
    SECRETS_MASTER_KEY: optionalHexKey,
    SECRETS_MASTER_KEY_VERSION: z.coerce.number().int().positive().default(1),
    SECRETS_MASTER_KEY_PREVIOUS: optionalHexKey,
    SECRETS_MASTER_KEY_PREVIOUS_VERSION: optionalPositiveInteger,

    DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),

    REDIS_URL: z.string().trim().optional(),
    REDIS_HOST: z.string().trim().min(1).optional(),
    REDIS_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
    BACKGROUND_JOBS_MODE: z
      .enum(['auto', 'queue', 'inline', 'off'])
      .default('auto'),
    BACKGROUND_JOBS_ROLE: z
      .enum(['auto', 'api', 'worker', 'all'])
      .default('auto'),
    FLEET_PROCESS_ROLE: z
      .enum(['api', 'critical', 'outbound', 'analytics', 'kafka'])
      .optional(),
    BACKGROUND_JOBS_TOPOLOGY: z.enum(['legacy', 'lanes']).default('legacy'),
    BACKGROUND_JOBS_WORKER_LANES: z
      .string()
      .max(128)
      .refine((value) => {
        if (value === '') return true;
        if (value === 'all') return true;
        const lanes = value
          .split(',')
          .map((lane) => lane.trim())
          .filter(Boolean);
        return (
          lanes.length > 0 &&
          lanes.length === new Set(lanes).size &&
          lanes.every((lane) =>
            ['critical', 'outbound', 'analytics'].includes(lane),
          )
        );
      }, 'BACKGROUND_JOBS_WORKER_LANES deve conter lanes validas e unicas')
      .default(''),
    BACKGROUND_JOBS_DRAIN_LEGACY: z.enum(['true', 'false']).default('false'),
    WORKER_HEALTH_ENABLED: z.enum(['true', 'false']).default('false'),
    BACKGROUND_JOBS_QUEUE_PREFIX: z
      .string()
      .regex(/^[a-zA-Z0-9_-]+$/)
      .default('restaurant-os'),
    BACKGROUND_JOBS_CONCURRENCY: z.coerce
      .number()
      .int()
      .min(1)
      .max(16)
      .default(3),
    BACKGROUND_JOBS_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    BACKGROUND_JOBS_BACKOFF_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60_000)
      .default(1_000),
    BACKGROUND_JOBS_LOCK_DURATION_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(15 * 60_000)
      .default(120_000),
    BACKGROUND_JOBS_STARTUP_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .max(60_000)
      .default(10_000),
    BACKGROUND_JOBS_LEASE_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(15 * 60_000)
      .default(300_000),
    BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(5_000),
    BACKGROUND_JOBS_HEARTBEAT_TTL_MS: z.coerce
      .number()
      .int()
      .min(3_000)
      .max(5 * 60_000)
      .default(15_000),
    BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(5_000),
    BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS: z.coerce
      .number()
      .int()
      .min(3_000)
      .max(5 * 60_000)
      .default(15_000),
    BACKGROUND_JOBS_MAX_LAG_MULTIPLIER: z.coerce
      .number()
      .int()
      .min(2)
      .max(20)
      .default(3),
    BACKGROUND_JOBS_REDRIVE_ENABLED: z.enum(['true', 'false']).default('false'),
    BACKGROUND_JOBS_DISCARD_ENABLED: z.enum(['true', 'false']).default('false'),
    BACKGROUND_JOB_SCHEDULERS_ENABLED: z
      .enum(['true', 'false'])
      .default('true'),
    /*
     * FAXINA da fila de mortos. `auto` liga, como os vizinhos que existem para
     * evitar acumulo — mas ela continua subordinada a
     * BACKGROUND_JOBS_DISCARD_ENABLED: "descarte desligado" precisa significar
     * que NADA descarta, nem a maquina. Esta chave existe para o caso oposto:
     * manter a porta do operador aberta e parar so a limpeza automatica.
     */
    DEAD_LETTER_SWEEP_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    DEAD_LETTER_SWEEP_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .max(3_600_000)
      .default(60_000),
    PROJECTIONS_SCHEDULER_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    PROJECTIONS_SCHEDULER_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(60_000)
      .default(2_000),
    DEADLINE_MONITOR_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    DEADLINE_MONITOR_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(5 * 60_000)
      .default(5_000),
    LOAD_MONITOR_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    LOAD_MONITOR_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(15 * 60_000)
      .default(15_000),
    ALERTS_ENGINE_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    ALERTS_ENGINE_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(5_000)
      .max(15 * 60_000)
      .default(60_000),
    PUBLIC_ORDER_EXPIRY_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    PUBLIC_ORDER_EXPIRY_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(60 * 60_000)
      .default(5 * 60_000),
    // Pronto pelo tempo (15/11/2026): o vigia do pronto vencido. So avisa na
    // Central; nunca escreve status. `auto` liga, como os vizinhos criticos.
    // O piso de 10 s protege a lane critica; o teto de 5 min ainda deixa o
    // aviso chegar no mesmo minuto em que o gerente pediu.
    READY_OVERDUE_SCAN_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    READY_OVERDUE_SCAN_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .max(5 * 60_000)
      .default(30_000),
    // Consumidor de fila das duas tarefas de dinheiro que o monitor inline
    // (dev-only) nunca executou em producao: varredura de cobranca presa e
    // execucao de RefundIntent. `auto` liga, como os vizinhos criticos.
    PAYMENT_RECONCILE_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    PAYMENT_RECONCILE_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .max(60 * 60_000)
      .default(5 * 60_000),
    REALTIME_REDIS_ADAPTER_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    REALTIME_REDIS_EMITTER_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    REALTIME_AUTH_REVALIDATE_MS: z.coerce
      .number()
      .min(5_000)
      .max(60_000)
      .default(30_000),

    OUTBOX_RELAY_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    OUTBOX_REDRIVE_ENABLED: z.enum(['true', 'false']).default('false'),
    OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(MIN_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS)
      .max(MAX_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS)
      .default(DEFAULT_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS),
    OUTBOX_RELAY_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(60_000)
      .default(1_000),
    OUTBOX_LOCK_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(15 * 60_000)
      .default(120_000),
    OUTBOX_LOCK_HEARTBEAT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(5 * 60_000)
      .default(20_000),
    OUTBOX_PUBLISH_MAX_WAIT_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(15 * 60_000)
      .default(5 * 60_000),
    OUTBOX_QUARANTINE_HEARTBEAT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(5 * 60_000)
      .default(20_000),
    OUTBOX_QUARANTINE_TTL_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(15 * 60_000)
      .default(120_000),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(10),
    OUTBOX_RETRY_BASE_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60_000)
      .default(1_000),
    OUTBOX_RETRY_MAX_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(15 * 60_000)
      .default(60_000),
    OUTBOX_OBSERVABILITY_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(10_000),
    OUTBOX_SNAPSHOT_MAX_AGE_MS: z.coerce
      .number()
      .int()
      .min(3_000)
      .max(5 * 60_000)
      .default(30_000),
    KAFKA_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    KAFKA_CLIENT_ID: z
      .string()
      .regex(/^[a-zA-Z0-9._-]{1,64}$/)
      .default('restaurant-os-api'),
    KAFKA_BROKERS: z.string().max(4_096).optional(),
    KAFKA_SSL: z.enum(['true', 'false']).default('false'),
    KAFKA_SSL_CA: z.string().optional(),
    KAFKA_SSL_CERT: z.string().optional(),
    KAFKA_SSL_KEY: z.string().optional(),
    KAFKA_SASL_MECHANISM: z
      .enum(['plain', 'scram-sha-256', 'scram-sha-512'])
      .optional(),
    KAFKA_SASL_USERNAME: z
      .string()
      .refine((value) => value.trim().length > 0)
      .optional(),
    KAFKA_SASL_PASSWORD: z
      .string()
      .refine((value) => value.trim().length > 0)
      .optional(),
    KAFKA_CONNECTION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(30_000)
      .default(5_000),
    KAFKA_REQUEST_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(15_000),
    KAFKA_RETRY_INITIAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10_000)
      .default(300),
    KAFKA_RETRY_MAX_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(30_000)
      .default(3_000),
    KAFKA_RETRY_COUNT: z.coerce.number().int().min(1).max(20).default(5),
    KAFKA_MAX_MESSAGE_BYTES: z.coerce
      .number()
      .int()
      .min(1_024)
      .max(10 * 1_024 * 1_024)
      .default(1_048_576),
    KAFKA_IDEMPOTENT: z.enum(['true', 'false']).default('false'),
    KAFKA_ALLOW_AUTO_TOPIC_CREATION: z.enum(['true', 'false']).default('false'),
    KAFKA_CONSUMER_ENABLED: z.enum(['true', 'false']).default('false'),
    KAFKA_CONSUMER_CLIENT_ID: z
      .string()
      .regex(/^[a-zA-Z0-9._-]{1,64}$/)
      .default('restaurant-os-consumer'),
    KAFKA_CONSUMER_GROUP_ID: z
      .string()
      .regex(/^[a-z][a-z0-9._-]{2,127}$/)
      .default('restaurant-os.realtime-v1'),
    KAFKA_CONSUMER_TOPICS: z.string().max(4_096).default(''),
    KAFKA_CONSUMER_DLQ_TOPIC: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,249}$/)
      .optional(),
    KAFKA_CONSUMER_FROM_BEGINNING: z.enum(['true', 'false']).default('false'),
    KAFKA_CONSUMER_PARTITIONS_CONCURRENTLY: z.coerce
      .number()
      .int()
      .min(1)
      .max(16)
      .default(1),
    KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT: z.coerce
      .number()
      .int()
      .min(2)
      .max(100)
      .default(3),
    KAFKA_CONSUMER_SESSION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(6_000)
      .max(5 * 60_000)
      .default(30_000),
    KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(3_000),
    KAFKA_CONSUMER_HEARTBEAT_TTL_MS: z.coerce
      .number()
      .int()
      .min(3_000)
      .max(5 * 60_000)
      .default(15_000),
    // Park de particao (incidente de 14/08/2026): falha dentro do eachMessage
    // nao derruba mais o processo; a particao espera com backoff exponencial
    // e refaz seek para o MESMO offset ate a dependencia voltar.
    KAFKA_CONSUMER_PARK_BACKOFF_INITIAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60_000)
      .default(1_000),
    KAFKA_CONSUMER_PARK_BACKOFF_MAX_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(5 * 60_000)
      .default(30_000),
    // Espera limitada pelo publisher realtime antes de o consumer assinar os
    // topicos; expirado o prazo, o boot falha fail-closed como antes.
    KAFKA_CONSUMER_REALTIME_READY_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(120_000)
      .default(10_000),

    WEBHOOK_DELIVERY_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(60_000)
      .default(1_000),
    INTEGRATION_SYNC_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('false'),
    INTEGRATION_SYNC_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(60_000)
      .default(1_000),
    INTEGRATION_SYNC_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(10),

    JWT_ACCESS_SECRET: z.string().min(10, 'JWT_ACCESS_SECRET muito curto'),
    JWT_REFRESH_SECRET: z.string().min(10, 'JWT_REFRESH_SECRET muito curto'),

    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    AUTH_OWNER_INVITE_TTL_MINUTES: z.coerce
      .number()
      .int()
      .min(10)
      .max(7 * 24 * 60)
      .default(24 * 60),
    AUTH_PASSWORD_RESET_TTL_MINUTES: z.coerce
      .number()
      .int()
      .min(10)
      .max(24 * 60)
      .default(60),
    // A URL crua nunca aparece em producao. Este opt-in existe apenas para
    // desenvolvimento/teste enquanto nao ha um provedor de e-mail instalado.
    AUTH_ACTION_LINK_DEV_EXPOSE: z.enum(['true', 'false']).default('false'),

    // ── E-mail transacional (MAIL-001) — DEFAULT-OFF ───────────────────────
    // `noop` falha alto se alguem ligar o envio sem provedor; `fake` captura
    // em memoria para dev/teste; `resend` e o provedor REAL (adapter em
    // src/mail/resend.mailer.ts), que so entrega com a credencial do cofre.
    // Envio so acontece com MAIL_ENABLED=true, e o superRefine abaixo proibe
    // ligar em producao com noop/fake — eles nao entregam nada.
    MAIL_ENABLED: z.enum(['true', 'false']).default('false'),
    MAIL_PROVIDER: z.enum(['noop', 'fake', 'resend']).default('noop'),
    MAIL_FROM_ADDRESS: z.string().email().optional(),
    MAIL_FROM_NAME: z.string().min(1).max(120).optional(),
    /**
     * Remetente usado pelo adapter do Resend enquanto nao houver dominio
     * proprio verificado — sem dominio, o provedor so aceita este endereco.
     */
    MAIL_RESEND_FROM_FALLBACK: z
      .string()
      .email()
      .default('onboarding@resend.dev'),
    /**
     * Teto do request ao provedor. O maximo (30s) e estritamente menor que o
     * teto de transporte do MailService (60s), que por sua vez e menor que a
     * janela de reclaim do journal: quem desiste primeiro e sempre o adapter.
     */
    MAIL_RESEND_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(30_000)
      .default(15_000),
    /**
     * Referencia de COFRE (sealed:/scoped:) para a credencial do provedor real
     * quando BLK-EMAIL-001 destravar. O regex rejeita segredo cru e tambem
     * refs `env:`: credencial de provedor de e-mail nunca viaja legivel em
     * variavel de ambiente — ela nasce selada pelo SecretResolverService.
     */
    MAIL_PROVIDER_SECRET_REF: z
      .string()
      .regex(
        /^(sealed|scoped):v\d+:/,
        'MAIL_PROVIDER_SECRET_REF deve ser uma referencia sealed:/scoped: do cofre, nunca segredo cru ou env:',
      )
      .optional(),

    // ── Signup self-service (ONB-SELF-001) — DEFAULT-OFF ──────────────────
    // Funil PUBLICO de criacao de conta. Nasce desligado (kill switch fechado):
    // com false, a rota POST /public/v1/signup responde 404 indistinguivel de
    // rota inexistente. O superRefine abaixo proibe ligar em producao enquanto
    // e-mail real (BLK-EMAIL-001) e billing (BLK-BILLING-001) nao existirem —
    // o unico caminho de criacao de conta em producao segue o assistido.
    SELF_SIGNUP_ENABLED: z.enum(['true', 'false']).default('false'),

    // ── Cobranca de assinatura SaaS (BILL-SAAS-001) — DEFAULT-OFF ──────────
    // Nenhum provider real existe (BLK-BILLING-001, decisao do dono). O
    // lifecycle (tick de renovacao/dunning/cancelamento) so roda com
    // BILLING_LIFECYCLE_ENABLED=true E um provider de cobranca habilitado;
    // `disabled` falha alto, `fake` cobra em memoria (dev/teste). O
    // superRefine abaixo proibe ligar em producao enquanto so existir fake.
    BILLING_LIFECYCLE_ENABLED: z.enum(['true', 'false']).default('false'),
    BILLING_CHARGE_PROVIDER: z
      .enum(['disabled', 'fake', 'mercadopago'])
      .default('disabled'),
    /*
     * O UNICO TOKEN GLOBAL DE MERCADO PAGO LEGITIMO NESTE SISTEMA.
     *
     * O bloco do OAuth mais abaixo diz, com todas as letras, que NAO existe
     * `MERCADOPAGO_TOKEN` de aplicacao porque um token global significaria uma
     * conta recebendo o dinheiro de todo mundo. Aquilo continua valendo — e
     * este campo e a excecao que confirma a regra, nao um furo nela.
     *
     * A diferenca e a DIRECAO. La quem recebe e o restaurante, e por isso a
     * credencial tem de ser dele (OAuth, por filial, revogavel por ele). Aqui
     * quem recebe e o MaWall, de todos os assinantes: uma credencial por
     * tenant seria o absurdo simetrico — cada restaurante pagando a
     * mensalidade para a propria conta.
     *
     * A regra que separa os dois casos, para quem chegar aqui depois: a
     * credencial pertence a quem RECEBE.
     */
    MERCADOPAGO_SAAS_ACCESS_TOKEN: z.string().optional(),
    /** Para onde o provedor avisa sobre a cobranca da mensalidade. */
    MERCADOPAGO_SAAS_WEBHOOK_URL: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), {
        message:
          'MERCADOPAGO_SAAS_WEBHOOK_URL precisa ser https: o provedor recusa callback em texto claro',
      })
      .optional(),
    /** Segredo de assinatura do webhook da assinatura, gerado no painel. */
    MERCADOPAGO_SAAS_WEBHOOK_SECRET: z.string().optional(),
    /*
     * Cadencia do relogio da regua (`SubscriptionLifecycleMonitor`). Uma hora
     * por padrao: a regua conta em DIAS, entao minutos nao mudam degrau nenhum
     * e um intervalo curto so multiplicaria varredura de banco.
     *
     * O minimo de 60s existe para que ninguem consiga transformar isto num laco
     * ocupado por engano — o tick abre transacao por assinatura, e um intervalo
     * de milissegundos seria uma negacao de servico contra o proprio banco.
     */
    BILLING_LIFECYCLE_TICK_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .default(3_600_000),

    // Chave exclusiva para envelopes AES-256-GCM de segredos TOTP. Nunca use
    // JWT_ACCESS_SECRET aqui. Em desenvolvimento ausente, MFA falha fechado;
    // em produção a chave é obrigatória durante o bootstrap.
    MFA_ENCRYPTION_KEY: optionalMfaEncryptionKey,
    MFA_ENCRYPTION_KEY_VERSION: z.coerce.number().int().positive().default(1),
    MFA_ENCRYPTION_KEY_PREVIOUS: optionalMfaEncryptionKey,
    MFA_ENCRYPTION_KEY_PREVIOUS_VERSION: optionalPositiveInteger,
    MFA_ISSUER: z.string().min(1).max(64).default('MaWall Restaurant OS'),
    MFA_ENROLLMENT_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(3600)
      .default(600),
    MFA_CHALLENGE_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(900)
      .default(300),
    MFA_STEP_UP_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(900)
      .default(300),
    FINANCIAL_STEP_UP_DISCOUNT_CENTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000_000)
      .default(5_000),

    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    FRONTEND_URL: z.string().optional(),
    RAILWAY_PUBLIC_DOMAIN: z.string().optional(),
    TRUST_PROXY: z.string().optional(),

    // ── Storefront público (link de pedidos do cliente final) ──────────────
    PUBLIC_STORE_ENABLED: z.enum(['true', 'false']).default('false'),
    /**
     * Origem do app `apps/menu`, que em produção tem domínio próprio.
     *
     * Recebe CORS sem credenciais somente em `/api/public/v1/*`. Nunca entra
     * na allowlist administrativa: um XSS na loja não pode ler uma sessão do
     * backoffice nem mesmo por um GET protegido.
     */
    PUBLIC_STORE_ORIGIN: z.string().optional(),
    /**
     * Chave PRÓPRIA para o hash do token de acompanhamento. Não reusa
     * `SECRETS_MASTER_KEY`: aquela é `optionalHexKey` e num deploy padrão vem
     * `undefined`, o que tornaria o segredo vazio e o token forjável por
     * qualquer um. Aqui a obrigatoriedade é verificada no superRefine.
     */
    PUBLIC_STORE_TOKEN_SECRET: optionalHexKey,
    /** Identificador nao secreto incluido no fingerprint de configuracao. */
    PUBLIC_STORE_HMAC_VERSION: tokenKeyVersion.default('1'),
    /** Chave anterior aceita somente para verify/replay durante rotacao. */
    PUBLIC_STORE_TOKEN_SECRET_PREVIOUS: optionalHexKey,
    PUBLIC_STORE_HMAC_PREVIOUS_VERSION: tokenKeyVersion,
    /** Teto por IP+loja para criação de pedido anônimo. */
    PUBLIC_STORE_ORDER_LIMIT: z.coerce.number().int().min(1).max(60).default(5),
    PUBLIC_STORE_ORDER_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(3_600)
      .default(600),
    /** Teto por IP+loja para leitura do cardápio. */
    PUBLIC_STORE_READ_LIMIT: z.coerce
      .number()
      .int()
      .min(10)
      .max(600)
      .default(120),
    // ── Armazenamento de MIDIA (logo, capa, foto de produto) ───────────────
    /**
     * Hoje o dono COLA um endereco de imagem; com `r2` ele passa a enviar o
     * arquivo. Nasce `disabled` porque a credencial e do dono e ainda nao
     * existe — e desligado aqui e um estado NOMEADO: a rota responde 503 com
     * `MEDIA_STORAGE_NOT_CONFIGURED`, nunca 500, nunca sucesso silencioso.
     *
     * Com `r2`, as cinco variaveis abaixo viram OBRIGATORIAS no boot (ver o
     * superRefine). O motivo e o mesmo de `PUBLIC_STORE_ENABLED` exigir
     * `TRUST_PROXY`: uma capacidade meio configurada falha longe da causa —
     * aqui, num `S3Client` sem credencial que so erra quando o dono clica em
     * "enviar", com uma mensagem da AWS que nao aponta para variavel nenhuma.
     */
    MEDIA_STORAGE_DRIVER: z.enum(['r2', 'disabled']).default('disabled'),
    /** Conta Cloudflare: define o endpoint `<id>.r2.cloudflarestorage.com`. */
    MEDIA_R2_ACCOUNT_ID: optionalText,
    MEDIA_R2_BUCKET: optionalText,
    /**
     * Credencial de ESCRITA no bucket. Nunca chega ao navegador: o frontend
     * recebe apenas uma URL assinada, de validade curta, para uma unica chave.
     */
    MEDIA_R2_ACCESS_KEY_ID: optionalText,
    MEDIA_R2_SECRET_ACCESS_KEY: optionalText,
    /**
     * Dominio publico de LEITURA do bucket (r2.dev ou dominio proprio). E o
     * prefixo do que vai para o `<img src>`, por isso https e verificado aqui e
     * de novo na hora de montar cada URL.
     */
    MEDIA_PUBLIC_BASE_URL: optionalHttpsUrl,

    HTTP_ACCESS_LOG_ENABLED: z.enum(['true', 'false']).default('true'),
    METRICS_ENABLED: z.enum(['true', 'false']).default('true'),
    /**
     * Chave de desligar a medida de campo do navegador (`POST /public/v1/rum`).
     *
     * Nasce ligada porque a amostragem que de fato economiza requisicao mora no
     * NAVEGADOR (`VITE_RUM_SAMPLE_RATE`, default zero nos dois apps): sem
     * alguem publicar a loja com amostragem, esta rota nao recebe nada. Ela
     * existe para o caminho inverso — desligar a coleta em minutos, sem
     * esperar uma esteira, se a serie virar custo ou ruido.
     */
    RUM_ENABLED: z.enum(['true', 'false']).default('true'),
    METRICS_TOKEN: z
      .string()
      .refine(
        (value) => value.length === 0 || value.length >= 32,
        'METRICS_TOKEN muito curto',
      )
      .optional(),
    LOG_PSEUDONYM_KEY: optionalLongSecret,
    AUTH_COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).optional(),
    AUTH_COOKIE_PARTITIONED: z.enum(['true', 'false']).optional(),

    // Lista (separada por vírgula) de e-mails que podem provisionar novas contas
    // (tenants) pela área de plataforma. Vazio = ninguém é super-admin.
    SUPER_ADMIN_EMAILS: z.string().optional(),

    // CoreAI/Sinapse. O modo sem chave é explícito e determinístico. Selecionar
    // um provider de rede sem sua credencial faz o processo recusar o boot.
    // O Claude (`anthropic`) é o provedor principal; a OpenAI está em retirada
    // e o preflight de produção a recusa.
    AI_PROVIDER: z
      .enum(['deterministic', 'openai', 'anthropic'])
      .default('deterministic'),
    // Aceite explícito, em produção, do provedor que recebe os dados
    // minimizados (suboperador LGPD). `none` mantém a parede de produção:
    // AI_MODE efetivo off com qualquer provedor de rede.
    AI_PRODUCTION_APPROVED_PROVIDER: z
      .enum(['none', 'anthropic'])
      .default('none'),
    OPENAI_API_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(20).optional(),
    ),
    OPENAI_DEFAULT_MODEL: z
      .enum(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])
      .default('gpt-5.6-terra'),
    OPENAI_COMPLEX_MODEL: z
      .enum(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])
      .default('gpt-5.6-sol'),
    OPENAI_FAST_MODEL: z
      .enum(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])
      .default('gpt-5.6-luna'),
    OPENAI_DEFAULT_REASONING_EFFORT: z
      .enum(['none', 'low', 'medium', 'high', 'xhigh', 'max'])
      .default('medium'),
    OPENAI_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(120_000)
      .default(30_000),
    OPENAI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(1),
    // A primeira faixa é stateless por decisão de privacidade. `true` não
    // é aceito até existir uma decisão de retenção separada.
    OPENAI_STORE_RESPONSES: z.literal('false').default('false'),
    AI_SAFETY_IDENTIFIER_SECRET: optionalLongSecret,
    ANTHROPIC_API_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(20).optional(),
    ),
    // Um modelo por classe de carga. Só entram modelos com preço revisado em
    // `core-ai/common/ai-cost.ts`; trocar a narração do dia para o Haiku é
    // uma variável, não um deploy de código.
    ANTHROPIC_DEFAULT_MODEL: z
      .enum(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
      .default('claude-opus-5-5'),
    ANTHROPIC_COMPLEX_MODEL: z
      .enum(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
      .default('claude-opus-5-5'),
    ANTHROPIC_FAST_MODEL: z
      .enum(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
      .default('claude-opus-5-5'),
    // Esforço usado quando a rota não pede um. No Claude o thinking é sempre
    // ligado; o esforço é o controle de profundidade, latência e custo.
    ANTHROPIC_DEFAULT_EFFORT: z
      .enum(['low', 'medium', 'high', 'xhigh', 'max'])
      .default('medium'),
    // `default`: numa recusa por política, a própria API refaz o pedido no
    // modelo recomendado (mesma chamada). `off` desliga o fallback.
    ANTHROPIC_REFUSAL_FALLBACK: z.enum(['default', 'off']).default('default'),
    // Pesquisa na web da Sinapse (busca do Claude, US$ 10 a cada 1.000
    // buscas). `on`: cada pessoa liga por pergunta; `off`: some para todos.
    AI_WEB_SEARCH: z.enum(['on', 'off']).default('on'),
    AI_CHAT_STREAMING: z.enum(['on', 'off']).default('on'),
    AI_CHAT_HISTORY_TOKENS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(200_000)
      .default(40_000),
    AI_CHAT_SUMMARY_MODEL: z
      .enum(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'])
      .default('claude-haiku-5-5'),
    AI_CHAT_DEEP_DEADLINE_MS: z.coerce
      .number()
      .int()
      .min(75_000)
      .max(300_000)
      .default(120_000),
    AI_CHAT_MEMORY: z.enum(['on', 'off']).default('on'),
    AI_CHAT_ATTACHMENTS: z.enum(['on', 'off']).default('off'),
    AI_CHAT_ATTACHMENTS_DAILY_LIMIT: z.coerce
      .number()
      .int()
      .min(1)
      .max(300)
      .default(30),
    AI_WEB_FETCH: z.enum(['on', 'off']).default('on'),
    AI_WEB_FETCH_MAX_FETCHES: z.coerce.number().int().min(1).max(5).default(2),
    AI_WEB_FETCH_BLOCKED_DOMAINS: z.string().max(2000).default(''),
    // Buscas por pesquisa; cada uma e cobrada a parte.
    AI_WEB_SEARCH_MAX_SEARCHES: z.coerce
      .number()
      .int()
      .min(1)
      .max(5)
      .default(3),
    // O default do SDK é 10 min / 2 retries. Numa rota HTTP síncrona com laço
    // de tool-use, isso vira uma requisição de dezenas de minutos.
    ANTHROPIC_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(120_000)
      .default(30_000),
    ANTHROPIC_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(1),
    EVIDENCE_CACHE_TTL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(24 * 60 * 60_000)
      .default(180_000),
    // Legacy compatibility only: AI has no per-account monetary allowance.
    AI_DAILY_COST_CAP_CENTS: z.coerce
      .number()
      .int()
      .min(0)
      .max(1_000_000_000)
      .default(0),
    AUTOPILOT_ENABLED: z.enum(['true', 'false']).default('false'),
    PATTERN_MONITOR_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    PATTERN_MONITOR_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .max(24 * 60 * 60_000)
      .default(30 * 60_000),
    OUTCOME_MONITOR_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    OUTCOME_MONITOR_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .max(24 * 60 * 60_000)
      .default(5 * 60_000),
    INITIATIVE_MONITOR_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    // Segundo gate de rollout: permanece false ate Initiative ganhar
    // atomicidade, idempotencia temporal, RBAC e timezone por filial.
    INITIATIVE_ROLLOUT_ENABLED: z.enum(['true', 'false']).default('false'),
    INITIATIVE_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .max(24 * 60 * 60_000)
      .default(10 * 60_000),
    CONSOLIDATION_MONITOR_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    CONSOLIDATION_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(5 * 60_000)
      .max(7 * 24 * 60 * 60_000)
      .default(6 * 60 * 60_000),
    // A1 (Sinapse Evolução): eventos de domínio publicados pelo outbox
    // antecipam os ticks de cognição (outcome/initiative) — o intervalo dos
    // monitores vira heartbeat de fallback. Debounce agrupa rajadas de
    // serviço; cooldown limita a frequência por monitor.
    EVENT_COGNITION_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    EVENT_COGNITION_DEBOUNCE_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(60_000)
      .default(5_000),
    EVENT_COGNITION_COOLDOWN_MS: z.coerce
      .number()
      .int()
      .min(5_000)
      .max(30 * 60_000)
      .default(60_000),

    /*
     * O RELOGIO DA RETENCAO — declarado aqui em 29/08/2026.
     *
     * As duas chaves abaixo JA EXISTIAM e ja eram lidas: `retention.monitor.ts`
     * cobra as duas em serie (`habilitado()`, linha 316) e `retention.service`
     * cobra a segunda de qualquer chamador (`assertPurgeAuthorization`, linha
     * 856). O que nao existia era a DECLARACAO. Elas nao apareciam neste schema
     * nem no preflight de producao, entao:
     *
     *   - ninguem que lesse a configuracao do sistema descobria que existiam;
     *   - `ConfigService.get('RETENTION_SWEEP_ENABLED', 'false')` respondia com
     *     o proprio default para sempre, e o relogio ficava parado sem que nada
     *     ficasse vermelho em lugar nenhum;
     *   - um erro de digitacao (`RETENTION_SWEEP_ENABLE=true`) seria aceito em
     *     silencio, porque nao havia chave declarada para conferir.
     *
     * Declarar aqui NAO liga nada: o default continua `'false'`, exatamente
     * como o codigo ja se comportava. Ligar em producao e ato do dono, e o
     * preflight (`checkRetentionDecision`) passa a cobrar que a decisao seja
     * ESCRITA — inclusive quando a decisao e "nao ligar".
     */
    RETENTION_SWEEP_ENABLED: z.enum(['true', 'false']).default('false'),
    /*
     * A trava de purga. Vale para o relogio E para o CLI: `purge()` recusa sem
     * ela, com mensagem propria. Separada de `RETENTION_SWEEP_ENABLED` de
     * proposito — uma liga o AGENDADOR, a outra autoriza APAGAR, e um operador
     * precisa poder parar o agendador sem revogar a autorizacao (ou o inverso)
     * durante um incidente.
     */
    RETENTION_PURGE_ENABLED: z.enum(['true', 'false']).default('false'),
    /*
     * Intervalo entre varreduras. Piso de uma hora: a politica conta em DIAS, e
     * um relogio mais rapido que isso so multiplica transacao `Serializable`
     * sem antecipar corte nenhum. Teto de sete dias para um prazo de guarda nao
     * virar mensal por descuido de digitacao.
     */
    RETENTION_SWEEP_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60 * 60_000)
      .max(7 * 24 * 60 * 60_000)
      .default(24 * 60 * 60_000),
    /** Teto por (tenant, classe) em cada passagem. `purge()` limita a 1.000. */
    RETENTION_SWEEP_BATCH: z.coerce
      .number()
      .int()
      .min(1)
      .max(1_000)
      .default(200),
    /*
     * A PRIMEIRA varredura e no BOOT (02/09/2026), e nao um intervalo depois.
     *
     * Antes, um processo que reiniciasse a cada menos de 24 h nunca purgava
     * nada — o relogio existia, estava ligado, e nao batia (LGPD-01). Atraso
     * base curto para o boot terminar (pool, migracoes, readiness) antes de
     * uma transacao `Serializable` entrar na fila; teto de uma hora para o
     * "atraso" nao virar um segundo intervalo escondido. Zero e valido.
     */
    RETENTION_SWEEP_BOOT_DELAY_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(60 * 60_000)
      .default(30_000),
    /*
     * Jitter uniforme somado ao atraso base. Varias replicas sobem juntas num
     * deploy; sem espalhar, disputariam o mesmo tenant no mesmo segundo e a
     * segunda recuaria com falha no log a cada deploy. Zero desliga o jitter.
     */
    RETENTION_SWEEP_BOOT_JITTER_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(60 * 60_000)
      .default(60_000),

    // ROTAS & ENTREGAS. Provedores externos, todos OPCIONAIS (degradação graciosa):
    //  - MAPBOX_TOKEN: liga o ROTEAMENTO COM TRÂNSITO AO VIVO (Mapbox driving-traffic).
    //    Ausente → cai na reserva SE houver uma declarada; sem ela, em linha
    //    reta, que mede menos que a rua e se identifica como `source: 'straight'`.
    //    Token de SERVIDOR e SEM restrição de URL — o porquê está logo abaixo.
    //  - OSRM_URL / NOMINATIM_URL: são a CONDIÇÃO de cada reserva, não um
    //    override dela. Ausentes, nenhuma chamada sai para servidor público —
    //    era por padrão que o endereço e as coordenadas do cliente vazavam.
    /**
     * Token de SERVIDOR. Compra Directions, Isochrone e Geocoding server-side e
     * nunca chega ao navegador — `routing-provider.publicMapboxToken` só devolve
     * um valor que comece com `pk.`.
     *
     * O que decide este token não é o prefixo, é a RESTRIÇÃO. Uma chamada de
     * servidor não manda `Referer`, então um token restrito por URL toma 403 —
     * e o `routing-provider` engole o erro com `if (!res.ok) return null`, o que
     * derruba a precisão sem deixar rastro no log. Prefira um `pk.*` dedicado,
     * com os escopos públicos mínimos e sem restrição de URL; use `sk.*` apenas
     * se alguma API escolhida exigir escopo secreto, porque a partir daí o
     * vazamento deixa de custar o mapa e passa a custar a conta.
     */
    MAPBOX_TOKEN: z.string().optional(),
    /**
     * Token do NAVEGADOR (`pk.*`, restrito por URL no painel da Mapbox).
     *
     * Existe separado porque uma variável só não consegue servir aos dois: um
     * `pk.` restrito por URL faz as chamadas server-side de rota e área de
     * entrega tomarem 403 — e `routing-provider.ts` engole o erro com
     * `if (!res.ok) return null`, então a precisão cai sem nada aparecer.
     */
    MAPBOX_PUBLIC_TOKEN: z
      .string()
      .refine((value) => value === '' || value.startsWith('pk.'), {
        message:
          'MAPBOX_PUBLIC_TOKEN precisa ser um token publico (pk.*): ele vai para o navegador',
      })
      .optional(),
    /*
     * OSRM_URL passou a ser a CONDICAO da reserva de roteirizacao (19/09/2026).
     *
     * Ate esta data, ausente, `routing-provider.ts` caia em
     * `https://router.project-osrm.org` — o servidor de DEMONSTRACAO do
     * projeto, publico e sem contrato. A URL da rota nao leva um endereco:
     * leva o PAR de coordenadas `origem;destino`. A origem e a loja, fixa; o
     * destino e a porta de quem pediu, com precisao de metros. A sequencia de
     * destinos ao longo de um dia desenha a carteira de clientes do
     * restaurante para um terceiro, no log de acesso dele.
     *
     * Mesma decisao do NOMINATIM_URL, logo abaixo, e pelo mesmo motivo. Agora
     * a reserva so existe com instancia PROPRIA declarada aqui. Sem ela e sem
     * Mapbox, a rota degrada para linha reta — que mede MENOS que a rua, e
     * isso e taxa de entrega e pagamento de entregador. Producao tem
     * `MAPBOX_TOKEN`, entao esse ramo so acende quando o Mapbox cai; a queda
     * ja grita no log, e a linha reta se identifica como `source: 'straight'`.
     */
    OSRM_URL: z.string().url().optional(),
    /*
     * NOMINATIM_URL passou a ser a CONDICAO da reserva (29/08/2026).
     *
     * Ate esta data, ausente, `geocoding-provider.ts` caia em
     * `https://nominatim.openstreetmap.org` — e o endereco COMPLETO do cliente
     * (rua, numero, bairro, cidade) saia na query string para um servidor
     * publico de terceiro, sem contrato, sem operador definido e sem acordo de
     * tratamento. Nao havia sintoma: a cotacao respondia certo.
     *
     * Agora o fallback so existe se houver instancia PROPRIA declarada aqui.
     * Sem esta variavel o provedor devolve `null` e a cotacao degrada para "sem
     * coordenada" — que e um resultado pior, e e o resultado CERTO.
     */
    NOMINATIM_URL: z.string().url().optional(),

    // M3 — Pix integrado (PagSeguro/PagBank). Token ausente = recurso
    // DESLIGADO com erro claro; sandbox é o default e produção exige opt-in.
    PAGSEGURO_TOKEN: z.string().optional(),
    PAGSEGURO_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
    /*
     * PARA ONDE O PAGSEGURO AVISA — declarado NO PEDIDO, nao no painel.
     *
     * O painel de sandbox do PagBank nao tem cadastro de webhook (o menu tem
     * Tokens, Transacoes, Logs e cartoes de teste, e mais nada), entao um
     * `notification_urls` ausente no corpo do pedido significa que o callback
     * nunca sai — e o unico caminho de descoberta vira a varredura do
     * reconciliador. Funciona, mas troca segundos por um ciclo inteiro, e
     * deixa o caminho do webhook sem exercicio nenhum ate producao.
     *
     * OPCIONAL DE PROPOSITO: ausente, o corpo sai como antes e a rede de
     * seguranca assume. O que nao pode existir e uma URL adivinhada a partir
     * de CORS_ORIGIN ou FRONTEND_URL — apontariam o provedor para o app web,
     * nao para a API, e o erro so apareceria como "webhook nunca chega".
     *
     * `https` obrigatorio: o provedor recusa callback em texto claro, e falhar
     * aqui no boot e melhor do que descobrir no primeiro pagamento real.
     */
    PAGSEGURO_WEBHOOK_URL: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), {
        message:
          'PAGSEGURO_WEBHOOK_URL precisa ser https: o provedor recusa callback em texto claro',
      })
      .optional(),
    /*
     * AUTENTICIDADE DO CALLBACK — fail-closed por padrao.
     *
     * O PagBank assina cada notificacao com `x-authenticity-token` (SHA-256
     * de `{token}-{corpo cru}`). `required` recusa com 401 qualquer callback
     * sem o header valido. `off` existe SO para homologar o esquema em
     * sandbox: em PAGSEGURO_ENV=production o boot e reprovado (superRefine
     * abaixo) e a politica em runtime ignora o valor de qualquer forma.
     */
    PAGSEGURO_WEBHOOK_AUTHENTICITY: z
      .enum(['required', 'off'])
      .default('required'),
    /*
     * CARTAO ONLINE NO LINK — as duas chaves que ficam do lado do NAVEGADOR.
     *
     * `PAGSEGURO_CARD_PUBLIC_KEY` e a chave PUBLICA de criptografia do PagBank.
     * Publica-la e o desenho do provedor: ela existe justamente para cifrar o
     * cartao dentro do navegador do cliente, e sem ela a unica alternativa
     * seria o numero passar pelo nosso servidor — que e o que mantem (ou
     * destroi) a propriedade de ficar FORA do escopo PCI-DSS. Ela viaja no
     * payload publico da loja; o `PAGSEGURO_TOKEN` acima NUNCA.
     *
     * Ausente = cartao DESLIGADO, mesmo com a capability e a filial ligadas.
     * Sem chave nao ha o que oferecer, e oferecer assim mesmo produziria uma
     * tela que aceita os dezesseis digitos e falha no ultimo toque.
     *
     * `PAGSEGURO_CARD_3DS` declara se a loja exige autenticacao do emissor.
     * Ausente = `required`, que e o lado seguro: sem 3DS o prejuizo de um
     * chargeback e do LOJISTA, e essa nao pode ser a escolha silenciosa de
     * quem esqueceu de configurar. `off` e uma decisao explicita, feita para
     * homologacao em sandbox enquanto o emissor da sessao 3DS nao existe deste
     * lado (ver o documento de certificacao do cartao).
     */
    PAGSEGURO_CARD_PUBLIC_KEY: z.string().optional(),
    PAGSEGURO_CARD_3DS: z.enum(['required', 'off']).optional(),
    /*
     * IDENTIDADE DO PAGADOR — o provedor recusa cobranca sem ela.
     *
     * Medido contra o sandbox REAL em 18/08/2026: `POST /orders` sem
     * `customer.email` e `customer.tax_id` responde 400 com
     * `40001 must not be null`, e so os tres campos juntos (mais `name`)
     * devolvem 201. Foi a primeira resposta de verdade que revelou isso —
     * nenhum teste contra transporte falso poderia ter pego.
     *
     * Nao ha de onde derivar: `Branch` e `Tenant` guardam apenas `name`, e o
     * ticket do link publico guarda nome e telefone. Pedir CPF na mesa para
     * emitir um QR mataria o recurso, e inventar um CPF valido-por-formato
     * gravaria no extrato do dono uma identidade que nao existe — ou a de uma
     * pessoa real.
     *
     * Por isso e o dado do PROPRIO ESTABELECIMENTO: quem responde pela cobranca
     * e ele. Opcionais aqui para o boot nao quebrar em quem nao usa Pix; a
     * ausencia falha NOMEADA na hora de cobrar
     * (`PAGSEGURO_PAYER_IDENTITY_MISSING`), e nao como 500 opaco.
     */
    /*
     * ATENCAO: PRECISA SER DIFERENTE DO E-MAIL DA CONTA DO LOJISTA.
     *
     * O provedor recusa com `40002 buyer email must not be equals to merchant
     * email` — medido em 18/08/2026, depois de esta variavel ter sido
     * preenchida com o e-mail da empresa, que era a escolha obvia e e
     * justamente a proibida. Use um endereco proprio para cobranca
     * (ex.: `pagador@suaempresa.com.br`).
     */
    PAGSEGURO_PAYER_EMAIL: z.string().email().optional(),
    PAGSEGURO_PAYER_TAX_ID: z.string().min(11).max(18).optional(),
    PIX_CHARGE_RECONCILER_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('false'),

    /*
     * MERCADO PAGO — Pix que credita a conta DO RESTAURANTE.
     *
     * Repare no que NAO existe aqui: nao ha `MERCADOPAGO_TOKEN`. E deliberado.
     * Um token de acesso nesta lista seria uma conta so, global, recebendo o
     * dinheiro de todos os restaurantes — que e exatamente o defeito que este
     * trilho existe para nao repetir (ver `pix-online-provider.port.ts`). As
     * credenciais de recebimento moram em `IntegrationConnection`, uma por
     * filial, seladas com escopo. As variaveis abaixo sao apenas a identidade
     * da APLICACAO MaWall, que e a mesma para todo mundo.
     *
     * Nao ha `MERCADOPAGO_ENV` tambem por decisao: o proprio token declara o
     * ambiente no prefixo (`APP_USR-` producao, `TEST-` teste) e derivar dele e
     * a unica forma que nao permite um token de producao rodando sob um rotulo
     * de sandbox.
     */
    MERCADOPAGO_CLIENT_ID: z.string().optional(),
    MERCADOPAGO_CLIENT_SECRET: z.string().optional(),
    /*
     * Precisa ser BYTE A BYTE o `callback_url` cadastrado na aplicacao: o
     * Mercado Pago compara a string na troca do `code` e recusa por barra final
     * sobrando. Medido em 25/08/2026 na aplicacao 194744422882179.
     */
    MERCADOPAGO_REDIRECT_URI: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), {
        message: 'MERCADOPAGO_REDIRECT_URI precisa ser https',
      })
      .optional(),
    /*
     * Para onde o provedor avisa. Vai em CADA cobranca (`notification_url` por
     * pagamento, confirmado gravado na medicao de 25/08/2026) e nao depende da
     * configuracao do painel — que aponta para uma aplicacao so e nao
     * sobreviveria a um lojista com webhook proprio.
     */
    MERCADOPAGO_WEBHOOK_URL: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), {
        message:
          'MERCADOPAGO_WEBHOOK_URL precisa ser https: o provedor recusa callback em texto claro',
      })
      .optional(),
    /** Segredo de assinatura do webhook (`x-signature`), gerado no painel. */
    MERCADOPAGO_WEBHOOK_SECRET: z.string().optional(),
    /*
     * PAGBANK CONNECT — a conta PagBank do RESTAURANTE, vinculada por OAuth,
     * como segunda opcao ao lado do Mercado Pago. `CLIENT_ID`/`CLIENT_SECRET`
     * sao da aplicacao Connect criada UMA vez com o token da conta da
     * plataforma (`PAGBANK_PLATFORM_TOKEN`, ou `PAGSEGURO_TOKEN` na ausencia);
     * o redirect tem de ser o mesmo cadastrado na aplicacao. `PAGBANK_WEBHOOK_URL`
     * e a URL declarada em cada pedido e termina num segredo de caminho (24+
     * caracteres) que o controller confere.
     */
    PAGBANK_CONNECT_CLIENT_ID: z.string().optional(),
    PAGBANK_CONNECT_CLIENT_SECRET: z.string().optional(),
    PAGBANK_CONNECT_REDIRECT_URI: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), {
        message: 'PAGBANK_CONNECT_REDIRECT_URI precisa ser https',
      })
      .optional(),
    PAGBANK_CONNECT_ENV: z.enum(['sandbox', 'production']).optional(),
    PAGBANK_PLATFORM_TOKEN: z.string().optional(),
    PAGBANK_WEBHOOK_URL: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), {
        message:
          'PAGBANK_WEBHOOK_URL precisa ser https: o provedor recusa callback em texto claro',
      })
      .optional(),
    /*
     * `MERCADOPAGO_CARD_THREE_DS` viveu aqui por algumas horas de 28/08/2026 e
     * morreu no mesmo dia: o modo `mandatory` que ela oferecia nao existe no
     * contrato do `/v1/payments` (so `not_supported`/`optional`), e o provedor
     * respondia ao valor desconhecido com 500 interno sem causa — tres
     * cobrancas reais morreram assim. O 3DS agora e literal `optional` no
     * proprio client de cartao, sem chave nenhuma para reintroduzir o membro
     * invalido.
     */

    // Trilhos regulados: o binario nunca confunde "codigo pronto" com
    // homologacao concluida. Escrita nasce desligada e falha fechado ate o
    // estado de certificacao corresponder ao ambiente solicitado.
    TEF_ENABLED: z.enum(['true', 'false']).default('false'),
    TEF_PROVIDER: z.enum(['sitef']).default('sitef'),
    TEF_ENV: z.enum(['homologation', 'production']).default('homologation'),
    TEF_CERTIFICATION_STATE: z
      .enum(['UNVERIFIED', 'HOMOLOGATION_CERTIFIED', 'PRODUCTION_CERTIFIED'])
      .default('UNVERIFIED'),
    NFCE_ISSUANCE_ENABLED: z.enum(['true', 'false']).default('false'),
    NFCE_ISSUANCE_ENV: z
      .enum(['homologation', 'production'])
      .default('homologation'),
    NFCE_CERTIFICATION_STATE: z
      .enum(['UNVERIFIED', 'HOMOLOGATION_CERTIFIED', 'PRODUCTION_CERTIFIED'])
      .default('UNVERIFIED'),
  })
  .superRefine((env, ctx) => {
    if (!customerOtpTrialConfigured(env)) {
      ctx.addIssue({
        code: 'custom',
        path: ['CUSTOMER_OTP_TRIAL_ALLOWED_PHONES'],
        message:
          'Trial exige de 1 a 5 celulares brasileiros distintos no formato +55DD9XXXXXXXX.',
      });
    }
    // ── Login do cliente da loja publica (Loja App v5) ─────────────────────
    // `fake` engole o codigo em memoria: em producao seria um login que nunca
    // chega a ninguem, com a tela dizendo "enviamos". Canal real sem a
    // credencial do cofre falharia em TODO envio, um a um — barrar no boot e
    // mais honesto. (`noop` e permitido em producao: e o estado "nao decidi",
    // que falha alto e nunca liga a capacidade.)
    if (env.NODE_ENV === 'production' && env.CUSTOMER_OTP_CHANNEL === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['CUSTOMER_OTP_CHANNEL'],
        message:
          'CUSTOMER_OTP_CHANNEL=fake e exclusivo de desenvolvimento e teste: em producao use whatsapp, sms ou noop',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      (env.CUSTOMER_OTP_CHANNEL === 'whatsapp' ||
        env.CUSTOMER_OTP_CHANNEL === 'sms') &&
      !env.MESSAGING_PROVIDER_SECRET_REF
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MESSAGING_PROVIDER_SECRET_REF'],
        message:
          'CUSTOMER_OTP_CHANNEL=whatsapp|sms em producao exige MESSAGING_PROVIDER_SECRET_REF (referencia sealed:/scoped: do cofre)',
      });
    }
    if (
      env.PUBLIC_STORE_IP_HASH_SALT &&
      (env.PUBLIC_STORE_IP_HASH_SALT === env.SECRETS_MASTER_KEY ||
        env.PUBLIC_STORE_IP_HASH_SALT === env.PUBLIC_STORE_TOKEN_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_STORE_IP_HASH_SALT'],
        message:
          'PUBLIC_STORE_IP_HASH_SALT nao pode repetir SECRETS_MASTER_KEY nem PUBLIC_STORE_TOKEN_SECRET: sao dominios de confianca diferentes',
      });
    }
    // ── Admissao do canario (D6, 02/10/2026) ───────────────────────────────
    // Tudo ou nada: segredo sem slug seria uma porta sem endereco, e slug sem
    // segredo uma porta que ninguem abre — os dois sao erro de operador que
    // o boot (e o preflight de deploy) precisam nomear, nao engolir.
    if (
      Boolean(env.SYNTHETIC_MONITOR_ADMISSION_SECRET) !==
      Boolean(env.SYNTHETIC_MONITOR_STORE_SLUG)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: [
          env.SYNTHETIC_MONITOR_ADMISSION_SECRET
            ? 'SYNTHETIC_MONITOR_STORE_SLUG'
            : 'SYNTHETIC_MONITOR_ADMISSION_SECRET',
        ],
        message:
          'SYNTHETIC_MONITOR_ADMISSION_SECRET e SYNTHETIC_MONITOR_STORE_SLUG andam juntas: declare as duas (admissao do canario ligada) ou nenhuma (desligada)',
      });
    }
    if (
      env.SYNTHETIC_MONITOR_ADMISSION_SECRET &&
      [
        env.SECRETS_MASTER_KEY,
        env.PUBLIC_STORE_TOKEN_SECRET,
        env.PUBLIC_STORE_IP_HASH_SALT,
        env.PUBLIC_CHECKOUT_CAPTCHA_SECRET,
        env.JWT_ACCESS_SECRET,
        env.JWT_REFRESH_SECRET,
      ].includes(env.SYNTHETIC_MONITOR_ADMISSION_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SYNTHETIC_MONITOR_ADMISSION_SECRET'],
        message:
          'SYNTHETIC_MONITOR_ADMISSION_SECRET nao pode repetir outro segredo da API: e uma credencial que vive tambem no servico synthetic-monitor',
      });
    }
    // ── Ponte da loja (X11, 02/10/2026) ─────────────────────────────────────
    // O segredo vive TAMBEM no servico `menu`; repetir outro segredo da API
    // faria o vazamento de um virar a escolha livre de IP do outro (ou vice
    // versa). Inclusive o do canario: sao portas diferentes.
    if (
      env.STOREFRONT_CLIENT_IP_SECRET &&
      [
        env.SECRETS_MASTER_KEY,
        env.PUBLIC_STORE_TOKEN_SECRET,
        env.PUBLIC_STORE_IP_HASH_SALT,
        env.PUBLIC_CHECKOUT_CAPTCHA_SECRET,
        env.JWT_ACCESS_SECRET,
        env.JWT_REFRESH_SECRET,
        env.SYNTHETIC_MONITOR_ADMISSION_SECRET,
      ].includes(env.STOREFRONT_CLIENT_IP_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['STOREFRONT_CLIENT_IP_SECRET'],
        message:
          'STOREFRONT_CLIENT_IP_SECRET nao pode repetir outro segredo da API: e uma credencial compartilhada com o servico menu',
      });
    }

    if (
      env.PAGSEGURO_ENV === 'production' &&
      env.PAGSEGURO_WEBHOOK_AUTHENTICITY === 'off'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAGSEGURO_WEBHOOK_AUTHENTICITY'],
        message:
          'PAGSEGURO_WEBHOOK_AUTHENTICITY=off e exclusivo de sandbox: em producao o callback do PagBank e sempre autenticado',
      });
    }
    /*
     * OAUTH E TUDO-OU-NADA. Meio configurado e pior que desligado: a tela
     * ofereceria "vincular sua conta", o lojista clicaria, autorizaria no
     * Mercado Pago, voltaria — e a troca do `code` falharia por falta de
     * segredo. Ele teria dado a autorizacao e ficaria sem o vinculo, sem saber
     * disso. Reprovar no boot custa um deploy; o outro custa a confianca do
     * cliente na primeira coisa que ele fez no sistema.
     */
    const oauthDeclarado = [
      ['MERCADOPAGO_CLIENT_ID', env.MERCADOPAGO_CLIENT_ID],
      ['MERCADOPAGO_CLIENT_SECRET', env.MERCADOPAGO_CLIENT_SECRET],
      ['MERCADOPAGO_REDIRECT_URI', env.MERCADOPAGO_REDIRECT_URI],
    ] as const;
    const faltando = oauthDeclarado.filter(([, valor]) => !valor);
    if (faltando.length && faltando.length < oauthDeclarado.length) {
      for (const [nome] of faltando) {
        ctx.addIssue({
          code: 'custom',
          path: [nome],
          message:
            `${nome} e obrigatorio quando o OAuth do Mercado Pago e declarado: ` +
            'vinculo pela metade autoriza no provedor e nao grava a credencial',
        });
      }
    }
    /*
     * O OAUTH PRECISA SABER PARA ONDE MANDAR O LOJISTA DE VOLTA.
     *
     * O callback nunca devolve JSON: do outro lado ha um navegador com um
     * lojista dentro, e o resultado vai por redirect para a tela de
     * Configuracoes. O destino e montado sobre `FRONTEND_URL`, e essa variavel
     * e opcional — quando falta, `frontendBase()` devolve string vazia e o
     * `Location` sai RELATIVO. O navegador entao o resolve contra o host da
     * API, e o lojista que acabou de autorizar acesso a conta BANCARIA dele
     * cai num 404 em `api.<dominio>`.
     *
     * O vinculo em si teria funcionado: a credencial foi trocada e gravada
     * antes do redirect. O sintoma e so a tela em branco — o que torna esse
     * defeito pior, nao melhor, porque ele nao se parece com uma falha de
     * configuracao e sim com um sistema quebrado, no exato momento em que a
     * confianca do cliente esta sendo medida.
     *
     * Reprovar no boot custa um deploy; o outro custa a confianca do cliente na
     * primeira coisa que ele fez no sistema — a mesma troca que a regra acima
     * ja faz pelo trio do OAuth.
     */
    if (env.MERCADOPAGO_CLIENT_ID && !env.FRONTEND_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['FRONTEND_URL'],
        message:
          'FRONTEND_URL e obrigatorio quando o OAuth do Mercado Pago e declarado: ' +
          'sem ele o retorno do vinculo sai relativo e cai no host da API',
      });
    }
    /*
     * WEBHOOK SEM SEGREDO NAO E WEBHOOK — e uma rota publica que qualquer um
     * pode chamar dizendo "a cobranca 123 foi paga". A consulta autoritativa
     * protege o dinheiro depois, mas nao ha razao para aceitar o aviso forjado
     * antes.
     */
    if (env.MERCADOPAGO_WEBHOOK_URL && !env.MERCADOPAGO_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['MERCADOPAGO_WEBHOOK_SECRET'],
        message:
          'MERCADOPAGO_WEBHOOK_SECRET e obrigatorio junto de MERCADOPAGO_WEBHOOK_URL: ' +
          'callback sem assinatura aceita aviso de pagamento forjado',
      });
    }
    if (
      env.BILLING_CHARGE_PROVIDER === 'mercadopago' &&
      !env.MERCADOPAGO_SAAS_ACCESS_TOKEN
    ) {
      /*
       * PROVIDER ESCOLHIDO E SEM CREDENCIAL e a configuracao que falha mais
       * tarde e pior: o boot passa, o relogio liga, e cada fatura de cada
       * tenant vira uma recusa por hora. Reprovar aqui custa um deploy; o
       * outro custa uma noite de faturas falhadas e a regua de inadimplencia
       * correndo contra clientes que nao devem nada.
       */
      ctx.addIssue({
        code: 'custom',
        path: ['MERCADOPAGO_SAAS_ACCESS_TOKEN'],
        message:
          'MERCADOPAGO_SAAS_ACCESS_TOKEN e obrigatorio com BILLING_CHARGE_PROVIDER=mercadopago: ' +
          'sem credencial o relogio transformaria cada fatura numa recusa por hora',
      });
    }
    if (
      env.MERCADOPAGO_SAAS_WEBHOOK_URL &&
      !env.MERCADOPAGO_SAAS_WEBHOOK_SECRET
    ) {
      // Webhook sem segredo e uma rota publica que qualquer um pode chamar
      // dizendo "a mensalidade 123 foi paga". Mesma razao do callback do Pix.
      ctx.addIssue({
        code: 'custom',
        path: ['MERCADOPAGO_SAAS_WEBHOOK_SECRET'],
        message:
          'MERCADOPAGO_SAAS_WEBHOOK_SECRET e obrigatorio junto de MERCADOPAGO_SAAS_WEBHOOK_URL',
      });
    }
    if (env.TENANT_GUARD_MODE === 'canary') {
      try {
        parseTenantGuardCanaryConfig(env.TENANT_GUARD_CANARY_SCOPES);
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['TENANT_GUARD_CANARY_SCOPES'],
          message: 'TENANT_GUARD_CANARY_SCOPES invalido',
        });
      }
      if (
        env.NODE_ENV === 'production' &&
        (env.FLEET_PROCESS_ROLE !== 'api' ||
          env.BACKGROUND_JOBS_ROLE !== 'api' ||
          env.BACKGROUND_JOBS_MODE !== 'queue' ||
          env.BACKGROUND_JOB_SCHEDULERS_ENABLED !== 'false' ||
          env.KAFKA_CONSUMER_ENABLED === 'true')
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['TENANT_GUARD_MODE'],
          message:
            'TENANT_GUARD_MODE=canary e exclusivo do processo API sem consumidores locais',
        });
      }
    } else if (env.TENANT_GUARD_CANARY_SCOPES) {
      ctx.addIssue({
        code: 'custom',
        path: ['TENANT_GUARD_CANARY_SCOPES'],
        message: 'TENANT_GUARD_CANARY_SCOPES exige TENANT_GUARD_MODE=canary',
      });
    }
    try {
      resolveRedisConnection({
        get: <T = unknown>(key: string) =>
          env[key as keyof typeof env] as T | undefined,
      });
    } catch (error) {
      if (error instanceof RedisConfigurationError) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [redisIssuePath(error.code)],
          message: error.message,
        });
      } else {
        throw error;
      }
    }
    if (env.AI_PROVIDER === 'openai') {
      if (!env.OPENAI_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['OPENAI_API_KEY'],
          message: 'AI_PROVIDER=openai exige OPENAI_API_KEY',
        });
      }
      if (!env.AI_SAFETY_IDENTIFIER_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['AI_SAFETY_IDENTIFIER_SECRET'],
          message:
            'AI_PROVIDER=openai exige AI_SAFETY_IDENTIFIER_SECRET de 32+ caracteres',
        });
      }
    }
    if (env.AI_PROVIDER === 'anthropic') {
      if (!env.ANTHROPIC_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ANTHROPIC_API_KEY'],
          message: 'AI_PROVIDER=anthropic exige ANTHROPIC_API_KEY',
        });
      }
    }

    if (
      env.KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS >=
      env.KAFKA_CONSUMER_SESSION_TIMEOUT_MS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS'],
        message:
          'KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS deve ser menor que KAFKA_CONSUMER_SESSION_TIMEOUT_MS',
      });
    }
    if (env.PARTNER_API_ENABLED === 'true') {
      if (!env.PARTNER_API_KEY_PEPPER) {
        ctx.addIssue({
          code: 'custom',
          path: ['PARTNER_API_KEY_PEPPER'],
          message:
            'PARTNER_API_KEY_PEPPER é obrigatória quando a API de parceiros está habilitada',
        });
      }
      if (!env.PARTNER_CURSOR_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['PARTNER_CURSOR_SECRET'],
          message:
            'PARTNER_CURSOR_SECRET é obrigatória quando a API de parceiros está habilitada',
        });
      }
    }

    if (env.PUBLIC_STORE_ENABLED === 'true') {
      // Sem `TRUST_PROXY`, `app.set('trust proxy')` nao roda e `req.ip` passa a
      // ser o edge do Railway: TODOS os consumidores caem no mesmo balde e o
      // teto por IP deixa de proteger a loja para virar negacao de servico da
      // plataforma inteira — o primeiro cliente a pedir consome a cota de todo
      // mundo. Falha de boot, nao aviso.
      if (!env.TRUST_PROXY || env.TRUST_PROXY.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TRUST_PROXY'],
          message:
            'TRUST_PROXY e obrigatoria quando PUBLIC_STORE_ENABLED=true: sem ela o rate limit por IP agrupa todos os clientes no endereco do proxy',
        });
      }

      // NOTA: NAO exigimos `NOMINATIM_URL` aqui, e isso e deliberado.
      //
      // Uma versao anterior desta checagem exigia — e guardava a porta errada.
      // O storefront publico NAO usa Nominatim: ele geocodifica com Mapbox v6 e
      // resolve a estrutura do endereco pelo CEP. Quem usa Nominatim e o
      // `delivery.service`, a cotacao do BALCAO, que e autenticada e cujo
      // volume nao depende do link estar ligado.
      //
      // O risco do servidor publico do OpenStreetMap continua real, mas ele
      // pertence ao modulo de delivery — nao a este interruptor.

      if (!env.PUBLIC_STORE_TOKEN_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PUBLIC_STORE_TOKEN_SECRET'],
          message:
            'PUBLIC_STORE_TOKEN_SECRET (hex de 64 chars) e obrigatoria quando PUBLIC_STORE_ENABLED=true',
        });
      }

      if (
        env.PUBLIC_STORE_TOKEN_SECRET &&
        env.PUBLIC_STORE_TOKEN_SECRET === env.SECRETS_MASTER_KEY
      ) {
        // Compartilhar a chave faria o vazamento de um token de pedido publico
        // (que circula em WhatsApp) virar pista sobre a chave que cifra segredo
        // TOTP e credencial de integracao.
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PUBLIC_STORE_TOKEN_SECRET'],
          message:
            'PUBLIC_STORE_TOKEN_SECRET nao pode ser igual a SECRETS_MASTER_KEY: sao dominios de confianca diferentes',
        });
      }

      if (env.PUBLIC_STORE_TOKEN_SECRET_PREVIOUS) {
        if (
          env.PUBLIC_STORE_TOKEN_SECRET_PREVIOUS ===
          env.PUBLIC_STORE_TOKEN_SECRET
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['PUBLIC_STORE_TOKEN_SECRET_PREVIOUS'],
            message:
              'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS deve ser diferente da chave atual',
          });
        }
        if (env.PUBLIC_STORE_TOKEN_SECRET_PREVIOUS === env.SECRETS_MASTER_KEY) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['PUBLIC_STORE_TOKEN_SECRET_PREVIOUS'],
            message:
              'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS nao pode reutilizar SECRETS_MASTER_KEY',
          });
        }
        if (!env.PUBLIC_STORE_HMAC_PREVIOUS_VERSION) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['PUBLIC_STORE_HMAC_PREVIOUS_VERSION'],
            message:
              'PUBLIC_STORE_HMAC_PREVIOUS_VERSION e obrigatoria durante rotacao',
          });
        } else if (
          env.PUBLIC_STORE_HMAC_PREVIOUS_VERSION ===
          env.PUBLIC_STORE_HMAC_VERSION
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['PUBLIC_STORE_HMAC_PREVIOUS_VERSION'],
            message: 'As versoes current e previous devem ser diferentes',
          });
        }
      } else if (env.PUBLIC_STORE_HMAC_PREVIOUS_VERSION) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PUBLIC_STORE_HMAC_PREVIOUS_VERSION'],
          message: 'PUBLIC_STORE_HMAC_PREVIOUS_VERSION exige a chave previous',
        });
      }
    }

    if (env.MEDIA_STORAGE_DRIVER === 'r2') {
      // Mesma disciplina do bloco acima: escolher o driver e afirmar que a
      // credencial existe. Sem qualquer uma das cinco, o adapter seria
      // construido com valor vazio e o erro apareceria no CLIQUE do dono, com
      // uma mensagem da AWS que nao nomeia variavel nenhuma. Falha de boot,
      // nao aviso — e a mensagem diz exatamente qual nome falta.
      for (const key of [
        'MEDIA_R2_ACCOUNT_ID',
        'MEDIA_R2_BUCKET',
        'MEDIA_R2_ACCESS_KEY_ID',
        'MEDIA_R2_SECRET_ACCESS_KEY',
        'MEDIA_PUBLIC_BASE_URL',
      ] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} e obrigatoria quando MEDIA_STORAGE_DRIVER=r2`,
          });
        }
      }
      if (
        env.MEDIA_R2_SECRET_ACCESS_KEY &&
        env.MEDIA_R2_SECRET_ACCESS_KEY === env.MEDIA_R2_ACCESS_KEY_ID
      ) {
        // Id e segredo iguais e quase sempre a mesma variavel copiada duas
        // vezes; o boot recusa antes de o par virar 403 na primeira imagem.
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MEDIA_R2_SECRET_ACCESS_KEY'],
          message:
            'MEDIA_R2_SECRET_ACCESS_KEY nao pode repetir MEDIA_R2_ACCESS_KEY_ID',
        });
      }
    }

    if (env.NODE_ENV === 'production' && env.MAIL_ENABLED === 'true') {
      // Fail-closed: noop nao entrega e fake engole em silencio. Ligar
      // qualquer um dos dois em producao seria mentir para o operador que o
      // convite ou a recuperacao de senha "foi enviada".
      if (env.MAIL_PROVIDER !== 'resend') {
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_ENABLED'],
          message:
            'MAIL_ENABLED=true em producao exige um provedor real de e-mail; noop/fake nao entregam (BLK-EMAIL-001)',
        });
      } else if (!env.MAIL_PROVIDER_SECRET_REF) {
        // Provedor real sem credencial do cofre falharia em TODO envio, um a
        // um, com o journal enchendo de FAILED. Barrar no boot e mais honesto.
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_PROVIDER_SECRET_REF'],
          message:
            'MAIL_PROVIDER=resend com envio ligado exige MAIL_PROVIDER_SECRET_REF (referencia sealed:/scoped: do cofre)',
        });
      } else if (!env.MAIL_FROM_ADDRESS) {
        // Sem remetente proprio o adapter cai no endereco compartilhado de
        // sandbox do Resend, que so entrega para o dono da conta: o convite
        // sairia com status "enviado" e nunca chegaria ao destinatario. Em
        // producao o remetente do dominio verificado e obrigatorio.
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_FROM_ADDRESS'],
          message:
            'MAIL_ENABLED=true com provedor real em producao exige MAIL_FROM_ADDRESS de dominio verificado; o remetente compartilhado do provedor so entrega para o dono da conta',
        });
      }
    }
    if (env.NODE_ENV === 'production' && env.SELF_SIGNUP_ENABLED === 'true') {
      // Fail-closed enquanto BLK-EMAIL-001/BLK-BILLING-001 nao destravarem: sem
      // provedor real de e-mail o convite de verificacao nunca chega ao titular
      // e sem billing o trial nao tem destino pago. Ligar o funil publico em
      // producao nesse estado criaria contas que ninguem consegue ativar. Em
      // producao a variavel simplesmente nao valida — a rota nem nasce.
      ctx.addIssue({
        code: 'custom',
        path: ['SELF_SIGNUP_ENABLED'],
        message:
          'SELF_SIGNUP_ENABLED=true em producao exige provedor real de e-mail e billing definidos (BLK-EMAIL-001/BLK-BILLING-001); o funil publico nasce desligado',
      });
    }
    if (
      env.BILLING_LIFECYCLE_ENABLED === 'true' &&
      env.BILLING_CHARGE_PROVIDER === 'disabled'
    ) {
      // Ligar o relogio sem provider de cobranca criaria transicoes de
      // inadimplencia sem nenhuma cobranca possivel — fail-closed na config.
      ctx.addIssue({
        code: 'custom',
        path: ['BILLING_CHARGE_PROVIDER'],
        message:
          'BILLING_LIFECYCLE_ENABLED=true exige um provider de cobranca (fake em dev/teste); disabled nao cobra',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.BILLING_LIFECYCLE_ENABLED === 'true' &&
      env.BILLING_CHARGE_PROVIDER !== 'mercadopago'
    ) {
      /*
       * A PAREDE ESTREITOU, e nao caiu.
       *
       * Ela dizia "em producao nao existe provider real" e essa frase deixou de
       * ser verdade: o adapter do Mercado Pago existe. O que continua sendo
       * verdade e o que ela protegia — cobranca FAKE em producao seria mentir
       * que a assinatura foi cobrada, e `disabled` ligado com o relogio criaria
       * inadimplencia sem cobranca possivel.
       *
       * Entao a regra passa a nomear o que ela sempre quis dizer, em vez de
       * proibir o mundo inteiro: em producao, com o relogio ligado, o provider
       * precisa ser um que de fato cobre. A verificacao do TOKEN e a proxima
       * regra, e ela e separada de proposito — "provider errado" e "provider
       * certo sem credencial" sao dois consertos diferentes.
       */
      ctx.addIssue({
        code: 'custom',
        path: ['BILLING_LIFECYCLE_ENABLED'],
        message:
          'BILLING_LIFECYCLE_ENABLED=true em producao exige um provider real de cobranca (BILLING_CHARGE_PROVIDER=mercadopago)',
      });
    }
    if (env.WEBHOOKS_ENABLED === 'true' && !env.SECRETS_MASTER_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_MASTER_KEY'],
        message:
          'SECRETS_MASTER_KEY é obrigatória quando webhooks estão habilitados',
      });
    }
    if (env.NUVEM_FISCAL_ENABLED === 'true' && !env.SECRETS_MASTER_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_MASTER_KEY'],
        message:
          'SECRETS_MASTER_KEY e obrigatoria quando Nuvem Fiscal esta habilitada',
      });
    }
    for (const rail of [
      {
        enabled: env.TEF_ENABLED,
        environment: env.TEF_ENV,
        certification: env.TEF_CERTIFICATION_STATE,
        path: 'TEF_CERTIFICATION_STATE',
      },
      {
        enabled: env.NFCE_ISSUANCE_ENABLED,
        environment: env.NFCE_ISSUANCE_ENV,
        certification: env.NFCE_CERTIFICATION_STATE,
        path: 'NFCE_CERTIFICATION_STATE',
      },
    ] as const) {
      if (rail.enabled !== 'true') continue;
      const certified =
        rail.certification === 'PRODUCTION_CERTIFIED' ||
        (rail.environment === 'homologation' &&
          rail.certification === 'HOMOLOGATION_CERTIFIED');
      if (!certified) {
        ctx.addIssue({
          code: 'custom',
          path: [rail.path],
          message: `${rail.path} nao certifica o ambiente ${rail.environment}`,
        });
      }
    }
    const hasPreviousSecretsKey = Boolean(env.SECRETS_MASTER_KEY_PREVIOUS);
    const hasPreviousSecretsVersion = Boolean(
      env.SECRETS_MASTER_KEY_PREVIOUS_VERSION,
    );
    if (hasPreviousSecretsKey !== hasPreviousSecretsVersion) {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_MASTER_KEY_PREVIOUS'],
        message:
          'SECRETS_MASTER_KEY_PREVIOUS e sua versão devem ser definidos juntos',
      });
    }
    if (
      env.SECRETS_MASTER_KEY_PREVIOUS_VERSION === env.SECRETS_MASTER_KEY_VERSION
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_MASTER_KEY_PREVIOUS_VERSION'],
        message: 'Versões de chave de segredos devem ser diferentes',
      });
    }

    if (env.NODE_ENV === 'production') {
      for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
        if (env[key].length < 32) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} deve ter pelo menos 32 caracteres em produção`,
          });
        }
      }

      if (!env.MFA_ENCRYPTION_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['MFA_ENCRYPTION_KEY'],
          message: 'MFA_ENCRYPTION_KEY é obrigatória em produção',
        });
      }

      if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_SECRET'],
          message:
            'JWT_ACCESS_SECRET e JWT_REFRESH_SECRET devem usar segredos distintos',
        });
      }
    }
    if (env.WEBHOOK_TENANT_CONCURRENCY > env.WEBHOOK_GLOBAL_CONCURRENCY) {
      ctx.addIssue({
        code: 'custom',
        path: ['WEBHOOK_TENANT_CONCURRENCY'],
        message:
          'Concorrencia webhook por tenant nao pode exceder a capacidade global',
      });
    }

    const hasPreviousKey = Boolean(env.MFA_ENCRYPTION_KEY_PREVIOUS);
    const hasPreviousVersion = Boolean(env.MFA_ENCRYPTION_KEY_PREVIOUS_VERSION);
    if (hasPreviousKey !== hasPreviousVersion) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY_PREVIOUS'],
        message:
          'MFA_ENCRYPTION_KEY_PREVIOUS e MFA_ENCRYPTION_KEY_PREVIOUS_VERSION devem ser definidos juntos',
      });
    }
    if (
      env.MFA_ENCRYPTION_KEY_PREVIOUS_VERSION === env.MFA_ENCRYPTION_KEY_VERSION
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY_PREVIOUS_VERSION'],
        message: 'A versão anterior deve ser diferente da versão atual',
      });
    }
    if (
      env.MFA_ENCRYPTION_KEY &&
      env.MFA_ENCRYPTION_KEY_PREVIOUS &&
      env.MFA_ENCRYPTION_KEY === env.MFA_ENCRYPTION_KEY_PREVIOUS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY_PREVIOUS'],
        message: 'A chave anterior deve ser diferente da chave atual',
      });
    }
    if (
      env.BACKGROUND_JOBS_HEARTBEAT_TTL_MS <=
      env.BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_HEARTBEAT_TTL_MS'],
        message: 'O TTL do heartbeat deve ser maior que seu intervalo',
      });
    }
    if (
      env.BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS <=
      env.BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS'],
        message: 'A idade maxima do snapshot deve ser maior que o polling',
      });
    }
    const consumesBackgroundQueue =
      env.BACKGROUND_JOBS_MODE === 'queue' &&
      (env.BACKGROUND_JOBS_ROLE === 'worker' ||
        env.BACKGROUND_JOBS_ROLE === 'all');
    const ownedBackgroundLanes = env.BACKGROUND_JOBS_WORKER_LANES.split(',')
      .map((lane) => lane.trim())
      .filter(Boolean);
    const ownsCriticalCapacity =
      env.BACKGROUND_JOBS_TOPOLOGY !== 'lanes' ||
      ownedBackgroundLanes.includes('all') ||
      ownedBackgroundLanes.includes('critical');
    if (
      consumesBackgroundQueue &&
      ownsCriticalCapacity &&
      env.BACKGROUND_JOBS_CONCURRENCY < 3
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_CONCURRENCY'],
        message:
          'O worker da fila requer ao menos 3 execucoes concorrentes para preservar uma faixa critica',
      });
    }
    if (
      consumesBackgroundQueue &&
      env.BACKGROUND_JOBS_TOPOLOGY === 'lanes' &&
      ownedBackgroundLanes.length === 0
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_WORKER_LANES'],
        message: 'Worker em topology=lanes deve declarar ao menos uma lane',
      });
    }
    if (
      env.BACKGROUND_JOBS_DRAIN_LEGACY === 'true' &&
      (!consumesBackgroundQueue ||
        env.BACKGROUND_JOBS_TOPOLOGY !== 'lanes' ||
        !ownsCriticalCapacity)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_DRAIN_LEGACY'],
        message:
          'A drenagem legada pertence somente a um worker de lane critical',
      });
    }
    if (
      consumesBackgroundQueue &&
      env.BACKGROUND_JOBS_CONCURRENCY > Math.max(1, env.DATABASE_POOL_SIZE - 2)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_CONCURRENCY'],
        message:
          'A concorrencia da fila deve reservar ao menos 2 conexoes do pool PostgreSQL',
      });
    }
    if (env.OUTBOX_RETRY_MAX_MS < env.OUTBOX_RETRY_BASE_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_RETRY_MAX_MS'],
        message: 'OUTBOX_RETRY_MAX_MS deve ser maior ou igual ao backoff base',
      });
    }
    if (env.KAFKA_RETRY_MAX_MS < env.KAFKA_RETRY_INITIAL_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['KAFKA_RETRY_MAX_MS'],
        message: 'KAFKA_RETRY_MAX_MS deve cobrir o retry inicial',
      });
    }
    const configuredKafkaPublishBudgetMs =
      env.KAFKA_REQUEST_TIMEOUT_MS * (env.KAFKA_RETRY_COUNT + 1) +
      env.KAFKA_RETRY_MAX_MS * env.KAFKA_RETRY_COUNT +
      5_000;
    if (env.OUTBOX_LOCK_TIMEOUT_MS <= configuredKafkaPublishBudgetMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_LOCK_TIMEOUT_MS'],
        message:
          'O lease do outbox deve exceder o orcamento inicial configurado de publish Kafka com retries e margem',
      });
    }
    if (env.OUTBOX_PUBLISH_MAX_WAIT_MS <= configuredKafkaPublishBudgetMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_PUBLISH_MAX_WAIT_MS'],
        message:
          'O limite absoluto de espera do outbox deve exceder o orcamento configurado de publish Kafka',
      });
    }
    if (env.OUTBOX_LOCK_HEARTBEAT_MS * 3 >= env.OUTBOX_LOCK_TIMEOUT_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_LOCK_HEARTBEAT_MS'],
        message:
          'O heartbeat do outbox deve ocorrer mais de tres vezes dentro do lease',
      });
    }
    const outboxDatabaseBudgetMs = outboxDatabaseTiming(
      env.OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS,
    ).operationDeadlineMs;
    if (outboxDatabaseBudgetMs >= env.OUTBOX_LOCK_HEARTBEAT_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS'],
        message:
          'O prazo total derivado do banco do outbox deve caber antes do proximo heartbeat da lease',
      });
    }
    if (outboxDatabaseBudgetMs >= env.OUTBOX_QUARANTINE_HEARTBEAT_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS'],
        message:
          'O prazo total derivado do banco do outbox deve caber antes do proximo heartbeat da quarentena',
      });
    }
    if (
      env.OUTBOX_QUARANTINE_HEARTBEAT_MS * 3 >=
      env.OUTBOX_QUARANTINE_TTL_MS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_QUARANTINE_HEARTBEAT_MS'],
        message:
          'O heartbeat da quarentena deve ocorrer mais de tres vezes dentro do TTL',
      });
    }
    if (
      env.OUTBOX_SNAPSHOT_MAX_AGE_MS <= env.OUTBOX_OBSERVABILITY_INTERVAL_MS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_SNAPSHOT_MAX_AGE_MS'],
        message: 'A idade maxima do snapshot outbox deve exceder o polling',
      });
    }

    const saslValues = [
      env.KAFKA_SASL_MECHANISM,
      env.KAFKA_SASL_USERNAME,
      env.KAFKA_SASL_PASSWORD,
    ];
    const configuredSaslValues = saslValues.filter(Boolean).length;
    const brokerInput = env.KAFKA_BROKERS?.trim() ?? '';
    const brokerParts = brokerInput ? brokerInput.split(',') : [];
    const brokers = brokerParts.map((broker) => broker.trim()).filter(Boolean);
    const consumerTopics = env.KAFKA_CONSUMER_TOPICS.split(',')
      .map((topic) => topic.trim())
      .filter(Boolean);
    if (env.KAFKA_ENABLED === 'true' && brokers.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['KAFKA_BROKERS'],
        message: 'KAFKA_ENABLED=true exige ao menos um broker',
      });
    }
    if (
      env.OUTBOX_RELAY_ENABLED === 'true' &&
      (env.KAFKA_ENABLED === 'false' || brokers.length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_RELAY_ENABLED'],
        message:
          'OUTBOX_RELAY_ENABLED=true exige Kafka habilitado e ao menos um broker',
      });
    }
    if (
      env.WEBHOOKS_ENABLED === 'true' &&
      (env.KAFKA_ENABLED === 'false' ||
        brokers.length === 0 ||
        env.OUTBOX_RELAY_ENABLED === 'false')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['WEBHOOKS_ENABLED'],
        message:
          'WEBHOOKS_ENABLED=true exige o relay Outbox e Kafka configurados para fan-out duravel',
      });
    }
    if (env.KAFKA_CONSUMER_ENABLED === 'true') {
      if (
        env.KAFKA_ENABLED === 'false' ||
        brokers.length === 0 ||
        consumerTopics.length === 0
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['KAFKA_CONSUMER_TOPICS'],
          message:
            'Kafka consumer exige Kafka habilitado, brokers e allowlist de topics',
        });
      }
      if (
        consumerTopics.length !== new Set(consumerTopics).size ||
        consumerTopics.some((topic) => !kafkaTopicPattern.test(topic))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['KAFKA_CONSUMER_TOPICS'],
          message: 'KAFKA_CONSUMER_TOPICS deve conter topics validos e unicos',
        });
      }
      if (
        !env.KAFKA_CONSUMER_DLQ_TOPIC ||
        consumerTopics.includes(env.KAFKA_CONSUMER_DLQ_TOPIC)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['KAFKA_CONSUMER_DLQ_TOPIC'],
          message:
            'Kafka consumer exige um DLQ topic valido e distinto dos topics consumidos',
        });
      }
      if (
        env.REALTIME_REDIS_ADAPTER_ENABLED !== 'true' ||
        env.REALTIME_REDIS_EMITTER_ENABLED !== 'true'
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['REALTIME_REDIS_EMITTER_ENABLED'],
          message:
            'Kafka consumer exige adapter e emitter Redis explicitamente habilitados',
        });
      }
    }
    if (
      brokerParts.some((broker) => broker.trim().length === 0) ||
      brokers.some((broker) => !isValidKafkaBroker(broker))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['KAFKA_BROKERS'],
        message: 'KAFKA_BROKERS deve conter apenas host:porta validos',
      });
    }
    if (configuredSaslValues !== 0 && configuredSaslValues !== 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['KAFKA_SASL_MECHANISM'],
        message:
          'Mecanismo, usuario e senha Kafka SASL devem ser configurados juntos',
      });
    }
    if (
      Boolean(env.KAFKA_SSL_CERT?.trim()) !== Boolean(env.KAFKA_SSL_KEY?.trim())
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['KAFKA_SSL_CERT'],
        message: 'Certificado e chave Kafka mTLS devem ser configurados juntos',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      (configuredSaslValues > 0 ||
        ((env.KAFKA_ENABLED === 'true' || env.KAFKA_ENABLED === 'auto') &&
          brokers.length > 0)) &&
      env.KAFKA_SSL !== 'true'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['KAFKA_SSL'],
        message: 'Kafka exige TLS em producao',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

function redisIssuePath(code: RedisConfigurationError['code']) {
  switch (code) {
    case 'REDIS_URL_INVALID':
      return 'REDIS_URL';
    case 'REDIS_PORT_INVALID':
      return 'REDIS_PORT';
    default:
      return 'REDIS_HOST';
  }
}

export function validateEnv(config: Record<string, unknown>) {
  const parsed = envSchema.safeParse(config);

  if (!parsed.success) {
    throw new Error(
      `Erro nas variáveis de ambiente:\n${JSON.stringify(
        parsed.error.format(),
        null,
        2,
      )}`,
    );
  }

  return parsed.data;
}
