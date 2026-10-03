import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
// Importe de VALOR, e não `import type`: o Nest injeta por `design:paramtypes`,
// que o TypeScript só emite para tipos que existem em runtime. Trocar por
// `import type` faz o provider subir com `undefined` no lugar da configuração —
// e o keyring do hash de origem quebra só quando alguém pedir comida.
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { opaqueOperationalRef } from '../observability/safe-log';
import { PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED_MESSAGE } from './public-store-error-copy';
import { ipBucketOf } from '../security/client-ip';
import { publicStoreTokenKeyring } from './public-store-token-keyring';
import { QUOTE_QUOTA_STORE } from './quote-quota.service';
import type { QuoteQuotaStore } from '../common/quota-window.store';

/** As duas chaves de escopo, e só elas — igual a `QuoteQuotaService`. */
export type CheckoutScope = { tenantId: string; branchId: string };

export const PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED =
  'PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED';

/**
 * 429, e não 503 — o contraste com `DeliveryQuoteQuotaExceededException` é
 * deliberado e vale a explicação.
 *
 * Aquela recusa é 503 porque o problema é da LOJA (o orçamento de consultas da
 * hora acabou) e o cliente na tela não fez nada de errado. Esta é 429 porque o
 * problema é a TAXA DESTA ORIGEM: quem está do outro lado tentou pagar mais
 * vezes em poucos minutos do que qualquer pessoa tentaria. Trocar os dois
 * códigos mandaria o cliente esperar pela loja quando ele é quem precisa parar,
 * e vice-versa.
 *
 * A RECUSA É EXPLÍCITA, e isso é uma escolha com custo. Um 429 com `Retry-After`
 * conta ao robô que ele bateu num limite — informação que ele usa para trocar de
 * IP. A alternativa (resposta opaca, como a da isca `website`) esconderia o
 * limite do robô e também do cliente legítimo atrás de um CGNAT, que ficaria
 * sem saber por que o pagamento parou e ligaria para a loja. Escolhemos ser
 * claros: o robô que rotaciona IP passaria pelo limite de qualquer jeito — é o
 * captcha e a detecção por loja que o pegam —, enquanto o cliente confuso é um
 * dano certo.
 */
export class PublicCheckoutAttemptsExceededException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED,
        // A garantia de dinheiro vem PRIMEIRO — ver o modulo da frase.
        message: PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED_MESSAGE,
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * TENTATIVAS DE PAGAMENTO ONLINE POR ORIGEM.
 *
 * Quatro em quinze minutos. O número sai do comportamento de gente: quem erra o
 * CVV tenta de novo, quem descobre que o cartão estourou troca de cartão, e
 * ninguém legítimo passa disso sem desistir e ligar para a loja. Um robô de
 * teste de cartão precisa de MILHARES de tentativas para que o ataque valha a
 * pena — quatro por quarto de hora torna a origem inútil para ele.
 *
 * A janela é longa de propósito. Um teto por minuto seria contornado com uma
 * pausa de sessenta segundos entre as tentativas, o que para um robô não é
 * custo nenhum; quinze minutos transforma "esperar" numa despesa real de
 * infraestrutura.
 */
const ATTEMPT_LIMIT = 4;
const ATTEMPT_WINDOW_MS = 900_000;

/**
 * RECUSA EM SÉRIE NA MESMA LOJA — o padrão que denuncia teste de cartão.
 *
 * Cinco recusas de pagamento online na mesma filial em dez minutos. Uma loja
 * normal recusa cartão de vez em quando (limite estourado, cartão vencido); o
 * que ela não faz é recusar cinco em dez minutos, porque o cliente que teve o
 * cartão negado desiste ou paga de outro jeito — ele não volta mais quatro
 * vezes.
 */
const DECLINE_THRESHOLD = 5;
const DECLINE_WINDOW_MS = 600_000;

/**
 * O TERCEIRO ANEL DO CHECKOUT PÚBLICO — o que sabe o que os outros dois não
 * conseguem ver.
 *
 * O QUE JÁ EXISTIA, E POR QUE NÃO BASTA. O repositório já tem dois limites em
 * cima de `POST /s/:slug/orders`: `@Throttle` por IP (5 pedidos em 10 minutos)
 * e o teto horário agregado da filial (`publicOrderHourlyCap`). Nenhum dos dois
 * foi escrito para cartão, e nenhum dos dois consegue ser:
 *
 *   - o `@Throttle` é POR ROTA e não enxerga o corpo. Ele conta igual o pedido
 *     que paga em dinheiro na porta e o que passa um cartão de terceiro na
 *     conta do lojista, quando o risco dos dois não é remotamente o mesmo;
 *   - o teto da filial protege a COZINHA de excesso de pedido, e ele é agregado
 *     — não distingue mil clientes de um robô, e a lição do AF3 (registrada em
 *     `public-order-antifraude.spec.ts`) é que ele não pode contar recusa, ou a
 *     defesa vira arma contra a própria loja.
 *
 * Este serviço acrescenta o que falta: um limite que só conta TENTATIVA DE
 * PAGAMENTO ONLINE, e um detector de recusa em série por loja.
 *
 * REUSA O CONTADOR, NÃO A POLÍTICA. As duas contagens usam `QuoteQuotaStore` —
 * o mesmo contador atômico com Lua no Redis e queda para memória que a cota de
 * cotação já usa. Escrever um segundo contador significaria repetir o script
 * atômico, o fallback degradado e a memoização de conexão, e é assim que dois
 * limites do mesmo sistema acabam com dois comportamentos diferentes quando o
 * Redis pisca.
 *
 * POR QUE A CONTAGEM POR ORIGEM CONTA AS RECUSAS E A DA LOJA NÃO PODE CONTAR.
 * A distinção é a lição do AF3 aplicada com precisão. Um contador POR ORIGEM
 * que soma as próprias tentativas recusadas só fecha a porta para quem está
 * batendo nela — é o efeito desejado. Um contador POR FILIAL que somasse
 * recusas entregaria ao atacante o botão de fechar a loja para todo mundo. Por
 * isso o detector de série AVISA e nunca RECUSA: ele conta o evento do
 * atacante, e a única coisa que ele produz é um humano informado.
 */
@Injectable()
export class CheckoutAttemptGuardService {
  private readonly logger = new Logger(CheckoutAttemptGuardService.name);

  constructor(
    @Inject(QUOTE_QUOTA_STORE) private readonly store: QuoteQuotaStore,
    private readonly signals: PublicStorefrontSignalsService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Recusa a tentativa quando esta origem já gastou a cota da janela.
   *
   * CHAMAR SÓ PARA PAGAMENTO ONLINE. Aplicar isto ao pedido que paga na entrega
   * seria um segundo teto por IP em cima do `@Throttle` que já existe, mais
   * apertado, e cobraria de quem paga em dinheiro o preço de um risco que só o
   * cartão tem.
   *
   * O QUE ESTE LIMITE IMPEDE: o robô ingênuo, que dispara de um punhado de
   * endereços — e ele é a maioria do volume.
   *
   * O QUE ELE NÃO IMPEDE, e nenhum limite por origem impede: rotação de IP. O
   * `QuoteQuotaService` já escreveu por que, e vale igual aqui — com CGNAT ou um
   * /64 de IPv6 o mesmo autor troca de endereço a cada requisição, de graça.
   * Contra o ataque distribuído quem trabalha é o captcha (custo por tentativa)
   * e a detecção de recusa em série (que enxerga a loja inteira, não a origem).
   */
  async assertWithinAttempts(scope: CheckoutScope, sourceIp: string) {
    const reservation = await this.store.reserve(
      this.attemptKey(scope, sourceIp),
      ATTEMPT_LIMIT,
      ATTEMPT_WINDOW_MS,
    );

    if (reservation.degraded) this.warnDegraded(scope);
    if (reservation.allowed) return;

    // Nunca zero: zero mandaria o cliente tentar de novo agora e cair na mesma
    // recusa. Mesmo cuidado de `QuoteQuotaReservation.retryAfterSeconds`.
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(reservation.resetInMs / 1_000),
    );
    throw new PublicCheckoutAttemptsExceededException(retryAfterSeconds);
  }

  /**
   * Uma tentativa de pagamento online desta loja foi RECUSADA pelo provedor.
   *
   * NÃO recusa nada e NÃO lança: devolver erro daqui faria a detecção derrubar
   * o caminho que ela observa. O efeito é um alerta na central — a mesma central
   * onde o gerente já olha mesa atrasada e estoque zerado.
   *
   * APROVAÇÃO NÃO ZERA A JANELA, e essa é a decisão que faz o detector
   * funcionar. O instinto é medir "recusas seguidas" e reiniciar a contagem no
   * primeiro sucesso — mas o teste de cartão em massa PRODUZ sucessos: achar os
   * cartões que funcionam é o objetivo inteiro do ataque. Um detector que
   * zerasse no sucesso ficaria cego exatamente contra o que dá nome a ele.
   * Contamos recusas na janela, e ponto.
   *
   * É CONTAGEM, E NÃO TAXA, e isso tem um limite conhecido: uma loja de volume
   * muito alto pode acumular cinco recusas legítimas em dez minutos e receber o
   * alerta sem estar sob ataque. Aceitamos esse lado do erro porque os dois
   * custos não se parecem — o falso positivo custa uma olhada na central, e o
   * falso negativo custa chargeback e o risco de o adquirente derrubar a conta
   * do lojista.
   */
  async recordOnlinePaymentDecline(scope: CheckoutScope) {
    try {
      const reservation = await this.store.reserve(
        this.declineKey(scope),
        DECLINE_THRESHOLD,
        DECLINE_WINDOW_MS,
      );

      /*
       * O PATAMAR É LIDO EM `used`, E NÃO EM `allowed`.
       *
       * `reserve` só incrementa enquanto cabe, então na chamada que ATINGE o
       * teto ele ainda responde `allowed: true` com `used === limit`, e só a
       * seguinte vem recusada. Olhar para `allowed` faria o detector disparar
       * na SEXTA recusa de um patamar de cinco — um erro de um que ninguém
       * notaria lendo o código e que nenhum teste de unidade do contador
       * pegaria, porque o contador está certo; quem estaria lendo errado é
       * este método. `used` é o número real de recusas na janela nos dois
       * casos, inclusive quando a reserva é negada.
       */
      if (reservation.used < DECLINE_THRESHOLD) return;

      this.signals.cardTestingSuspected(scope, {
        declines: reservation.used,
        windowMs: DECLINE_WINDOW_MS,
        resetInMs: reservation.resetInMs,
      });
    } catch (error) {
      /*
       * A DETECÇÃO NUNCA DERRUBA O PAGAMENTO.
       *
       * Este método roda no caminho que está respondendo ao cliente sobre uma
       * cobrança. Se o contador falhar, quem não pode pagar a conta é o pedido:
       * perder o alerta é ruim, perder a venda por causa do alerta é pior. Mesma
       * razão já escrita em `PublicStorefrontSignalsService.emit`.
       */
      this.logger.warn(
        JSON.stringify({
          event: 'public_checkout_decline_detector_failed',
          branchRef: opaqueOperationalRef(
            `${scope.tenantId}:${scope.branchId}`,
          ),
          detail: error instanceof Error ? error.name : 'unknown',
        }),
      );
    }
  }

  /**
   * `pcka` = public checkout attempt. O prefixo separa este contador do da cota
   * de cotação dentro do MESMO Redis: sem ele as duas políticas dividiriam
   * chave para o mesmo par (tenant, filial) e uma consumiria o teto da outra.
   *
   * O IP entra HASHEADO com sal por filial, pela mesma razão de
   * `PublicOrderService.hashIp`: IP é dado pessoal sob a LGPD e reconhecer um
   * repetidor não exige guardar o endereço de ninguém. O sal por filial também
   * impede correlacionar o mesmo visitante entre lojas diferentes a partir das
   * chaves do Redis.
   *
   * O endereco entra pelo BALDE (`ipBucketOf`): IPv6 conta por /64, senao quem
   * testa cartao gira o endereco temporario e cada tentativa nasce com teto
   * zerado (seg m10, onda R3). IPv4 igual a antes.
   */
  private attemptKey(scope: CheckoutScope, sourceIp: string) {
    const origin = createHash('sha256')
      .update(
        `${publicStoreTokenKeyring(this.config).current}:${scope.branchId}:${ipBucketOf(sourceIp)}`,
      )
      .digest('hex');
    return `pcka:${scope.tenantId}:${scope.branchId}:${origin}`;
  }

  /** `pckd` = public checkout decline. Por FILIAL: o padrão é da loja. */
  private declineKey(scope: CheckoutScope) {
    return `pckd:${scope.tenantId}:${scope.branchId}`;
  }

  /**
   * Redis fora do ar enfraquece os dois limites: cada instância passa a contar
   * sozinha, então o teto efetivo vira N vezes o configurado. Continua sendo
   * melhor que fechar o checkout da plataforma inteira por causa de um contador
   * — mas precisa aparecer, senão o dono acha que o limite está valendo.
   */
  private warnDegraded(scope: CheckoutScope) {
    this.logger.warn(
      JSON.stringify({
        event: 'public_checkout_attempt_counter_degraded',
        branchRef: opaqueOperationalRef(`${scope.tenantId}:${scope.branchId}`),
        consequencia:
          'contagem local ao processo; o teto por origem vale por instancia',
      }),
    );
  }
}
