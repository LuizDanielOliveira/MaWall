/**
 * CAPTCHA DO CHECKOUT PÚBLICO — a configuração, e o direito de estar ausente.
 *
 * POR QUE ESTA DEFESA EXISTE. A documentação do PagBank recomenda captcha no
 * checkout e diz o motivo em voz alta: sem ele o site vira alvo de robô
 * testando cartão roubado. O nosso checkout público é ANÔNIMO — sem login, sem
 * cadastro, com o slug da loja publicado de propósito. É literalmente o cenário
 * que eles descrevem. O prejuízo não é nosso na primeira hora: é do LOJISTA,
 * que leva chargeback de cartão que nunca foi dele e pode ter a conta derrubada
 * pelo adquirente por taxa de recusa.
 *
 * POR QUE ELA NASCE DESLIGADA, E POR QUE ISSO NÃO É COVARDIA. Captcha exige uma
 * conta num terceiro (Cloudflare ou Google), um par de chaves e um widget
 * renderizado na tela. Um servidor que EXIGE o token sem que nada disso exista
 * não fica mais seguro — ele fica fechado: todo cliente recebe 400 e a loja
 * para de vender. Então a ausência da configuração significa DESLIGADO, e o
 * `PublicOrderService` continua se defendendo com o que já tem (isca `website`,
 * tempo mínimo de preenchimento, tetos por IP e por filial).
 *
 * O QUE ESTE ARQUIVO SE RECUSA A FAZER: adivinhar. Não existe fallback de uma
 * env para outra, não existe "se tem `TURNSTILE_SECRET` em algum lugar então
 * ligue", não existe chave embutida. Provedor, segredo e chave pública são três
 * declarações explícitas do operador — porque uma chave adivinhada errado
 * produz o pior estado dos três: o painel diz que o captcha está ligado, o
 * provedor recusa todo token, e a loja para de vender sem ninguém entender.
 *
 * PARCIALMENTE CONFIGURADO É ERRO, E ERRO ALTO. Se o operador nomeia o provedor
 * e esquece o segredo, o silêncio seria a falha mais cara possível: o checkout
 * seguiria aberto e desprotegido enquanto o deploy parecia ter ligado a defesa.
 * Por isso o estado é `misconfigured` e quem o consome recusa o boot — o mesmo
 * desenho que `release-capabilities` usa para contradição de capability.
 */

/**
 * Os dois provedores com verificação server-side gratuita e contrato estável.
 *
 * O nome do provedor é declarado, e não inferido do formato da chave: as duas
 * famílias de chave já se pareceram o suficiente para um palpite errar, e um
 * palpite errado aqui manda o token para o `siteverify` do provedor errado, que
 * responde "inválido" para todo mundo.
 */
export type CaptchaProvider = 'turnstile' | 'recaptcha';

export const CAPTCHA_VERIFY_URL: Record<CaptchaProvider, string> = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  recaptcha: 'https://www.google.com/recaptcha/api/siteverify',
};

export type CaptchaConfig = {
  provider: CaptchaProvider;
  /** SEGREDO. Nunca sai deste processo a não ser para o `siteverify`. */
  secret: string;
  /**
   * A chave PÚBLICA, que o widget da loja precisa para renderizar.
   *
   * Ela viaja para o storefront dentro de `GET /public/v1/s/:slug` de
   * propósito: é assim que ligar o captcha vira uma variável de ambiente em vez
   * de um deploy novo do app da loja. Chave de site é pública por desenho dos
   * dois provedores — ela aparece no HTML de qualquer site que use captcha.
   */
  siteKey: string;
  verifyUrl: string;
  /**
   * Manda o IP do cliente junto na verificação?
   *
   * DESLIGADO POR PADRÃO, e isso é uma escolha de privacidade, não um
   * esquecimento. IP é dado pessoal sob a LGPD e este repositório já trata
   * assim (`PublicOrderService.hashIp` guarda hash com sal por filial, nunca o
   * endereço). Mandar o IP melhora a pontuação do provedor, mas é uma
   * transferência de dado pessoal a terceiro — decisão do operador, tomada
   * explicitamente, e não efeito colateral de ligar o captcha.
   */
  sendRemoteIp: boolean;
  timeoutMs: number;
  /** Exact deployment hosts; never derived from a request Host header. */
  allowedHostnames: string[];
};

export type CaptchaSetup =
  | { status: 'off' }
  | { status: 'on'; config: CaptchaConfig }
  | { status: 'misconfigured'; missing: string[] };

export const CAPTCHA_ENV = {
  provider: 'PUBLIC_CHECKOUT_CAPTCHA_PROVIDER',
  secret: 'PUBLIC_CHECKOUT_CAPTCHA_SECRET',
  siteKey: 'PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY',
  timeoutMs: 'PUBLIC_CHECKOUT_CAPTCHA_TIMEOUT_MS',
  sendRemoteIp: 'PUBLIC_CHECKOUT_CAPTCHA_SEND_IP',
  hostnames: 'PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES',
} as const;

/**
 * Teto e piso do tempo de espera pelo provedor.
 *
 * O piso existe porque um valor microscópico transformaria toda verificação em
 * `unavailable` e a política de indisponibilidade decidiria tudo — o captcha
 * viraria decoração. O teto existe porque este `await` acontece com o cliente
 * parado na tela de pagamento: dez segundos é o limite do que dá para chamar de
 * espera, e acima disso é melhor decidir sem o provedor.
 */
const TIMEOUT_MIN_MS = 500;
const TIMEOUT_MAX_MS = 10_000;
const TIMEOUT_DEFAULT_MS = 3_000;

function isProvider(value: string): value is CaptchaProvider {
  return value === 'turnstile' || value === 'recaptcha';
}

function trimmed(read: (key: string) => unknown, key: string) {
  const value = read(key);
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Lê o ambiente e devolve um dos três estados. Função PURA de propósito: a
 * decisão "esta loja tem captcha?" precisa ser testável sem subir o Nest, sem
 * rede e sem `process.env` — é ela que decide se o checkout público exige um
 * token, e uma regra dessas não pode depender de integração para ser provada.
 */
export function resolveCaptchaSetup(
  read: (key: string) => unknown,
): CaptchaSetup {
  // Credentials and hostnames remain text-only. A malformed typed value must
  // never turn an explicitly configured defense into the absent/off state.
  const invalidText = [
    CAPTCHA_ENV.provider,
    CAPTCHA_ENV.secret,
    CAPTCHA_ENV.siteKey,
    CAPTCHA_ENV.hostnames,
  ].filter((key) => {
    const value = read(key);
    return value !== undefined && typeof value !== 'string';
  });
  if (invalidText.length > 0)
    return { status: 'misconfigured', missing: invalidText };

  const provider = trimmed(read, CAPTCHA_ENV.provider);
  const secret = trimmed(read, CAPTCHA_ENV.secret);
  const siteKey = trimmed(read, CAPTCHA_ENV.siteKey);

  // Nenhuma das três declarada = o operador não quis captcha. É o caminho de
  // quem sobe o repositório hoje e precisa continuar funcionando.
  if (!provider && !secret && !siteKey) return { status: 'off' };

  const missing: string[] = [];
  if (!provider) missing.push(CAPTCHA_ENV.provider);
  if (!secret) missing.push(CAPTCHA_ENV.secret);
  if (!siteKey) missing.push(CAPTCHA_ENV.siteKey);
  if (missing.length > 0) return { status: 'misconfigured', missing };

  // Provedor escrito errado é `misconfigured`, e nunca "desligado": cair para
  // desligado por causa de um typo é exatamente a falha silenciosa que este
  // arquivo inteiro existe para impedir.
  if (!isProvider(provider)) {
    return { status: 'misconfigured', missing: [CAPTCHA_ENV.provider] };
  }
  // Matches the public descriptor parser; a typo must fail boot, not storefront loading.
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(siteKey)) {
    return { status: 'misconfigured', missing: [CAPTCHA_ENV.siteKey] };
  }

  const hostnames = trimmed(read, CAPTCHA_ENV.hostnames);
  const allowedHostnames = hostnames
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  if (
    (provider === 'turnstile' && allowedHostnames.length === 0) ||
    allowedHostnames.length > 100 ||
    allowedHostnames.some(
      (host) =>
        host.length > 253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(
          host,
        ),
    )
  ) {
    return { status: 'misconfigured', missing: [CAPTCHA_ENV.hostnames] };
  }

  return {
    status: 'on',
    config: {
      provider,
      secret,
      siteKey,
      verifyUrl: CAPTCHA_VERIFY_URL[provider],
      sendRemoteIp:
        read(CAPTCHA_ENV.sendRemoteIp) === true ||
        trimmed(read, CAPTCHA_ENV.sendRemoteIp) === 'true',
      // validateEnv normalizes the timeout to a number before ConfigService
      // reaches the Nest provider; raw process.env readers still supply text.
      timeoutMs: resolveTimeout(read(CAPTCHA_ENV.timeoutMs)),
      allowedHostnames: [...new Set(allowedHostnames)],
    },
  };
}

/**
 * Valor ilegível cai no padrão em vez de derrubar o boot: errar o tempo de
 * espera é uma imprecisão, não um buraco de segurança — diferente de errar a
 * chave, que é.
 */
function resolveTimeout(raw: unknown): number {
  const parsed =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Number(raw.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return TIMEOUT_DEFAULT_MS;
  return Math.min(TIMEOUT_MAX_MS, Math.max(TIMEOUT_MIN_MS, Math.trunc(parsed)));
}
