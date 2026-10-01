import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CAPTCHA_ENV,
  resolveCaptchaSetup,
  type CaptchaConfig,
} from './captcha.config';

/**
 * O veredito da verificação, com QUATRO valores e não dois.
 *
 * `passed`/`failed` seria uma simplificação que esconde a decisão mais
 * importante deste arquivo. Um booleano obriga a escolher, no momento de
 * escrever a chamada de rede, o que fazer quando o provedor não responde — e
 * quem escreve aquela linha sempre escolhe `false` (parece o lado seguro) ou
 * `true` (parece o lado gentil), sem que ninguém revise a escolha. Separando
 * `unavailable` de `failed`, a política vira uma função com nome, testável e
 * revisável, em `captchaAdmission`.
 *
 *   `skipped`     — não há captcha configurado. Não é falha de ninguém.
 *   `passed`      — o provedor afirmou que o token é de gente.
 *   `failed`      — o provedor afirmou que não é, ou o token não veio, ou veio
 *                   com tamanho que nenhum provedor emite.
 *   `unavailable` — não conseguimos perguntar (rede, timeout, 5xx, corpo
 *                   ilegível). NÃO é um veredito sobre o cliente.
 */
export type CaptchaVerdict = 'skipped' | 'passed' | 'failed' | 'unavailable';

/**
 * Teto de tamanho do token.
 *
 * Turnstile emite tokens de até ~2 KB e o reCAPTCHA fica na mesma ordem. Aceitar
 * qualquer tamanho transformaria esta rota anônima num amplificador: o atacante
 * manda 10 MB no campo e nós repassamos 10 MB para a Cloudflare, de graça, em
 * cada requisição. O corte acontece ANTES da rede, e é `failed` e não erro de
 * validação, porque a resposta ao robô não deve explicar o que ele errou.
 */
const MAX_TOKEN_LENGTH = 4_096;

/**
 * VERIFICAÇÃO DO CAPTCHA — a única coisa que o servidor pode acreditar.
 *
 * O token que chega no corpo não prova nada sozinho: ele é um texto opaco que
 * qualquer um pode inventar. A prova é a resposta do `siteverify` do provedor,
 * que só ele consegue produzir porque só ele tem o segredo do par. Por isso a
 * verificação é server-side e não tem atalho: nenhum caminho deste arquivo
 * aceita um token sem perguntar.
 *
 * O QUE ESTA DEFESA IMPEDE. O robô comum de teste de cartão — o que abre o
 * `POST` direto, sem navegador, e dispara centenas de tentativas por minuto
 * variando o número do cartão. Ele não consegue resolver o desafio porque não
 * executa o JavaScript do provedor, e é essa a população que faz volume.
 *
 * O QUE ELA NÃO IMPEDE, e precisa estar escrito para ninguém confiar demais:
 *
 *   - fazenda de resolução humana (serviço pago que resolve captcha por
 *     centavos) — contra isso vale o limite por origem e a detecção de recusa
 *     em série, não o captcha;
 *   - navegador automatizado com sessão real, que arranca um token legítimo por
 *     tentativa;
 *   - o cliente legítimo que teve o cartão roubado e está pagando de boa fé com
 *     ele. Captcha responde "é gente?", nunca "é o dono do cartão?" — quem
 *     responde a segunda pergunta é o 3DS e o antifraude do provedor.
 *
 * NUNCA REGISTRA O TOKEN. Nem em erro, nem truncado. Token de captcha é
 * credencial de uso único: um token em log é um token que alguém pode reusar
 * dentro da janela de validade, e log é justamente o lugar de onde dado vaza
 * sem que ninguém perceba.
 */
@Injectable()
export class CaptchaService {
  private readonly logger = new Logger(CaptchaService.name);
  private readonly config: CaptchaConfig | null;

  constructor(configService: ConfigService) {
    const setup = resolveCaptchaSetup((key) => configService.get<unknown>(key));

    if (setup.status === 'misconfigured') {
      /*
       * O BOOT PARA AQUI, DE PROPÓSITO.
       *
       * Um captcha meio configurado é pior que nenhum: o operador acredita que
       * ligou a defesa, o checkout continua aberto e desprotegido, e nada na
       * tela desmente. As duas alternativas a recusar o boot são piores —
       * "cair para desligado" esconde o erro exatamente de quem precisa vê-lo,
       * e "exigir mesmo assim" fecha a loja com 400 em todo pedido.
       *
       * É o mesmo desenho do preflight de `release-capabilities`, que recusa
       * subir nomeando a contradição em vez de escolher um lado sozinho.
       */
      throw new Error(
        `Captcha do checkout publico configurado pela metade: falta ${setup.missing.join(', ')}. ` +
          `Declare provedor, segredo e chave publica; Turnstile tambem requer ${CAPTCHA_ENV.hostnames}. ` +
          'Nenhuma chave/provedor significa captcha desligado.',
      );
    }

    this.config = setup.status === 'on' ? setup.config : null;

    this.logger.log(
      this.config
        ? `Captcha do checkout publico ATIVO (${this.config.provider}).`
        : 'Captcha do checkout publico desligado: nenhuma env declarada.',
    );
  }

  /** O captcha está ligado neste processo? */
  get enabled() {
    return this.config !== null;
  }

  /**
   * A chave PÚBLICA para a loja renderizar o widget, ou `null` quando desligado.
   *
   * Devolver `null` em vez de omitir o campo é deliberado: a tela precisa
   * distinguir "não tem captcha" de "não perguntei ainda", e chave que some
   * conforme o caso é o que faz o cliente virar `undefined`.
   */
  get publicDescriptor(): { provider: string; siteKey: string } | null {
    if (!this.config) return null;
    return { provider: this.config.provider, siteKey: this.config.siteKey };
  }

  /**
   * `remoteIp` é o IP CRU, e só é usado se o operador pediu explicitamente
   * (ver `sendRemoteIp`). Ele não é registrado aqui em hipótese nenhuma.
   */
  async verify(
    token: string | undefined | null,
    remoteIp?: string,
    expectedAction: 'checkout' | 'customer-login' = 'checkout',
  ): Promise<CaptchaVerdict> {
    const config = this.config;
    if (!config) return 'skipped';

    const candidate = typeof token === 'string' ? token.trim() : '';
    // Token ausente com captcha ligado é `failed` e não erro de validação: a
    // tela velha (aba aberta antes de o captcha ser ligado) e o robô mandam
    // exatamente a mesma coisa, e nós não devemos ensinar qual campo falta.
    if (!candidate || candidate.length > MAX_TOKEN_LENGTH) return 'failed';

    const body = new URLSearchParams({
      secret: config.secret,
      response: candidate,
    });
    if (config.sendRemoteIp && remoteIp) body.set('remoteip', remoteIp);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);

    try {
      const response = await fetch(config.verifyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: controller.signal,
      });

      // 4xx aqui é problema NOSSO (segredo errado, corpo malformado), não do
      // cliente. Tratar como `failed` culparia quem está com fome por um erro de
      // configuração; `unavailable` manda a decisão para a política, que sabe
      // que tipo de pedido pode passar sem a prova.
      if (!response.ok) return 'unavailable';

      const payload: unknown = await response.json();
      if (typeof payload !== 'object' || payload === null) return 'unavailable';

      const success = (payload as { success?: unknown }).success;
      // `success` precisa ser o booleano `true`. Qualquer outra coisa —
      // inclusive a string "true" — é contrato desconhecido, e adivinhar o
      // contrato do provedor num caminho de segurança é como não ter o caminho.
      if (success === true) {
        const proof = payload as { hostname?: unknown; action?: unknown };
        if (
          config.allowedHostnames.length &&
          (typeof proof.hostname !== 'string' ||
            !config.allowedHostnames.includes(proof.hostname.toLowerCase()))
        )
          return 'failed';
        if (config.provider === 'turnstile' && proof.action !== expectedAction)
          return 'failed';
        return 'passed';
      }
      if (success === false) return 'failed';
      return 'unavailable';
    } catch (error) {
      // Timeout, DNS, TLS, socket. Nada disso é veredito sobre o cliente.
      this.logger.warn(
        JSON.stringify({
          event: 'captcha_verify_unavailable',
          provider: config.provider,
          // Só o NOME do erro. Mensagem de erro de rede às vezes carrega a URL
          // completa com query, e a query desta chamada tem o segredo dentro
          // do corpo — o nome é o que basta para o plantão distinguir timeout
          // de DNS.
          detail: error instanceof Error ? error.name : 'unknown',
        }),
      );
      return 'unavailable';
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * A POLÍTICA, separada da chamada de rede — e a razão de `strict` existir.
 *
 * Quando o provedor não responde, as duas saídas são ruins e a escolha certa
 * DEPENDE DO QUE ESTÁ SENDO PROTEGIDO:
 *
 *   - deixar passar (fail-open) entrega ao atacante um botão de desligar a
 *     defesa: basta ele conseguir que a Cloudflare pareça fora do ar para nós;
 *   - recusar (fail-closed) transforma uma instabilidade de terceiro em "toda
 *     loja da plataforma parou de vender", que é o dano que o repositório já
 *     recusou em `RedisQuoteQuotaStore` ("fechar toda cotacao da plataforma por
 *     causa de um contador seria pior").
 *
 * Então a política é assimétrica pelo VALOR EM RISCO, e não por gosto:
 *
 *   `strict: false` — pedido que paga na entrega (dinheiro, cartão na porta,
 *     Pix na chave). Se um robô passar, o pior caso é um trote: comida que a
 *     loja pode recusar na revisão, sem cartão de terceiro envolvido. Deixar
 *     passar durante uma queda da Cloudflare é o mal menor.
 *
 *   `strict: true` — pagamento ONLINE com cartão. Aqui o pior caso é o robô
 *     testar cartão roubado na conta do lojista: chargeback, taxa de recusa e
 *     risco de o adquirente derrubar a conta. Uma janela de indisponibilidade
 *     do captcha é exatamente quando esse ataque vale a pena, e a loja continua
 *     vendendo — só que pelas formas de pagamento que não tocam cartão.
 *
 * `skipped` sempre passa: quem não configurou captcha não pode ser barrado por
 * ele.
 */
export function captchaAdmission(
  verdict: CaptchaVerdict,
  options: { strict: boolean },
): 'allow' | 'refuse' {
  switch (verdict) {
    case 'skipped':
    case 'passed':
      return 'allow';
    case 'failed':
      return 'refuse';
    case 'unavailable':
      return options.strict ? 'refuse' : 'allow';
  }
}
