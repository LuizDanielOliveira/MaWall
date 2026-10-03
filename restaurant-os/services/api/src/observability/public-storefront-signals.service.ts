import { Injectable, Logger } from '@nestjs/common';
import {
  MetricsService,
  type PublicOrderRefusalReason,
} from './metrics.service';
import { opaqueOperationalRef } from './safe-log';

/** As duas chaves de escopo, e so elas — igual a `QuoteQuotaService`. */
export type PublicStorefrontScope = { tenantId: string; branchId: string };

/**
 * O que esta pressionando o link publico agora.
 *
 *   `order_cap`      — os tetos agregados da filial estao recusando pedido;
 *   `delivery_quote` — o orcamento pago de cotacao da hora acabou e a loja
 *                      virou so-retirada sem ninguem ter decidido isso;
 *   `card_testing`   — pagamento online da mesma loja sendo recusado em serie,
 *                      que e a assinatura de robo testando cartao roubado.
 *
 * Sao tres porque a acao do operador e outra em cada um: no primeiro ele
 * decide se aperta ou afrouxa os tetos (ou despublica o link), no segundo nao
 * ha o que apertar — a loja esta cega para entrega ate a janela reabrir —, e no
 * terceiro a decisao nem e sobre volume: e pausar o pagamento online e falar
 * com o adquirente antes que o chargeback chegue.
 */
export type PublicStorefrontPressureKind =
  | 'order_cap'
  | 'delivery_quote'
  | 'card_testing'
  | 'address_lookup'
  /**
   * Loja App v5 (B2, S-02): o orcamento DIARIO de codigos de login do tenant
   * (`CUSTOMER_OTP_DAILY_BUDGET`) acabou. A partir daqui nenhum cliente da rede
   * consegue entrar na conta ate a janela reabrir — e a conta das mensagens e
   * do restaurante. Ou o movimento e real e o teto esta baixo, ou alguem esta
   * usando a loja para bombardear numeros com a marca dela.
   */
  | 'otp_budget'
  /**
   * Onda R1 (02/10/2026, decisao D4): cadastros de conta DEMAIS nesta filial na
   * ultima hora. O telefone da conta nao e verificado, entao uma rajada de
   * cadastros e a forma de alguem ocupar numeros alheios (e o opt-in de
   * marketing deles) em serie. Acende no patamar de aviso; acima do teto o
   * cadastro e recusado (`refused: true` na metadata).
   */
  | 'account_registrations'
  /**
   * Onda R1 (02/10/2026, achado X8): a loja EXIGE conta, mas o login da
   * plataforma esta indisponivel (captcha mal configurado, capacidade
   * desligada). Em vez de zerar os pedidos, o pedido entra como visitante — e
   * este aviso diz ao dono que a exigencia esta suspensa e por que.
   */
  | 'account_login_unavailable';

/**
 * Por que o endereco nao virou ponto (28/09/2026): `postal_code` e nenhuma base
 * de CEP respondeu; `geocoder` e o CEP resolveu e o mapa nao devolveu ponto.
 */
export type PublicAddressLookupFailureCause = 'postal_code' | 'geocoder';

export type PublicStorefrontPressure = {
  scope: PublicStorefrontScope;
  kind: PublicStorefrontPressureKind;
  /** Recusas acumuladas na janela corrente, incluindo a que disparou. */
  refusals: number;
  /** Tamanho da janela observada. */
  windowMs: number;
  /**
   * Ate quando a condicao vale por decurso (epoch ms).
   *
   * Quem consome isto e o motor de varredura, que roda em OUTRO processo e nao
   * enxerga a janela em memoria daqui: sem esta data ele nao teria como saber
   * se um alerta empurrado continua valendo ou ja passou.
   */
  activeUntilMs: number;
  /** Qual teto recusou. `null` quando a pressao nao vem de teto de pedido. */
  reason: PublicOrderRefusalReason | null;
  /** So em `address_lookup`: onde a localizacao do endereco falhou. */
  lookupCause?: PublicAddressLookupFailureCause;
  /** So em `account_registrations`: o teto da hora e se ele ja recusou. */
  registrationLimit?: number;
  registrationRefused?: boolean;
  /**
   * So em `account_login_unavailable`: por que a exigencia nao vale —
   * login da plataforma fora, ou o teto de cadastro da filial fechado (M1).
   */
  accountRequirementCause?: 'LOGIN_UNAVAILABLE' | 'REGISTRATION_CAPPED';
};

export type PublicStorefrontPressureHandler = (
  pressure: PublicStorefrontPressure,
) => void;

/**
 * Janela e patamar da recusa por teto de PEDIDO.
 *
 * Uma recusa isolada e uma loja que bateu o proprio limite numa noite cheia —
 * operacao normal. Alertar nela ensinaria o operador a ignorar o alerta, que e
 * o unico jeito de perder um alerta para sempre. Dez em dez minutos e outra
 * coisa: significa que a demanda CONTINUA chegando depois que o teto fechou, e
 * as duas leituras possiveis (rush de verdade ou enxurrada) exigem um humano.
 *
 * O numero e sobre o RITMO DE CHEGADA depois do teto, e nao sobre o teto — que
 * e configuravel por filial e por isso nao serve de patamar.
 */
const ORDER_CAP_WINDOW_MS = 600_000;
const ORDER_CAP_THRESHOLD = 10;

/**
 * A cota de cotacao dispara na PRIMEIRA recusa.
 *
 * Nao e uma taxa: quando ela fecha, todo cliente de entrega daquela loja passa
 * a receber 503 ate a janela reabrir. A condicao e binaria, visivel para quem
 * esta na tela, e a loja nao escolheu isso.
 */
const DELIVERY_QUOTE_THRESHOLD = 1;

/**
 * O ENDERECO QUE NAO VIRA PONTO (28/09/2026): tres em dez minutos.
 *
 * Em producao a loja passou uma noite respondendo "Nao conseguimos localizar
 * esse endereco" para CEP valido, porque a unica base de CEP derrubava a
 * conexao do servidor — e ninguem soube ate um cliente reclamar. Uma falha
 * isolada e um cliente numa rua que o mapa nao conhece; tres em dez minutos na
 * mesma loja e o servico de localizacao fora, com todo cliente de entrega
 * batendo na mesma parede.
 */
const ADDRESS_LOOKUP_WINDOW_MS = 600_000;
const ADDRESS_LOOKUP_THRESHOLD = 3;

/**
 * Quanto tempo o aviso "a loja exige conta, mas o login esta fora" continua
 * valendo depois do ULTIMO pedido que passou pela trava. Cada pedido novo
 * renova; quinze minutos sem pedido pela trava e o motor encerra o alerta.
 */
const ACCOUNT_LOGIN_UNAVAILABLE_ACTIVE_MS = 15 * 60_000;

/**
 * Acima disto o mapa e varrido. A chave e (tenant, filial, tipo), entao o
 * conjunto e limitado pelo numero de filiais — a varredura existe para uma
 * plataforma grande, nao para conter entrada de visitante.
 */
const SWEEP_ABOVE_ENTRIES = 1_000;

/**
 * O QUE FALTAVA: o ataque ao link publico nao acendia nada.
 *
 * Nenhuma regra de alerta citava `public_order` e o `/metrics` so tinha as
 * series da cota de cotacao. O 503 do teto — o sinal mais forte que o sistema
 * tem, porque significa "a loja acabou de fechar a porta para todo mundo" —
 * morria dentro de uma excecao. Quem descobria o ataque era a cozinha, depois
 * de a comida estar feita.
 *
 * Este servico e a PORTA UNICA por onde os eventos do link viram numero e
 * viram aviso. Um chamador so, uma chamada so: quem recusa nao precisa saber
 * se existe metrica, alerta, os dois ou nenhum.
 *
 * POR QUE ELE MORA EM `observability/` E NAO EM `operational-alerts/`. Quem
 * produz o sinal e o caminho publico (`QuoteQuotaService`, `PublicOrderService`)
 * e o modulo deles nao importa o de alertas. `ObservabilityModule` e `@Global`,
 * entao um provider daqui chega a qualquer serviço sem que nenhum modulo
 * precise ser reescrito. O motor de alertas assina o `onPressure` no boot e
 * fecha o circuito — invertendo a dependencia em vez de criar um ciclo entre os
 * dois modulos.
 *
 * POR QUE EMPURRA EM VEZ DE ESPERAR A VARREDURA. As recusas por teto nao
 * existem em lugar nenhum do banco (recusar nao grava nada, de proposito), e em
 * producao o motor de varredura roda no WORKER, outro processo. Um contador em
 * memoria lido pela varredura seria sempre zero justamente quando importa.
 */
@Injectable()
export class PublicStorefrontSignalsService {
  private readonly logger = new Logger(PublicStorefrontSignalsService.name);
  private readonly windows = new Map<
    string,
    { refusals: number; expiresAtMs: number }
  >();
  private handler: PublicStorefrontPressureHandler | null = null;

  constructor(private readonly metrics: MetricsService) {}

  /**
   * Assinante unico, e nao lista.
   *
   * Ha exatamente um consumidor legitimo (o motor de alertas) e ele e um
   * singleton do processo. Uma lista aceitaria registro duplicado num reboot de
   * modulo em teste e o operador receberia o mesmo alerta duas vezes sem que
   * nada no codigo parecesse errado.
   */
  onPressure(handler: PublicStorefrontPressureHandler) {
    this.handler = handler;
  }

  /**
   * Cotacao aceita SEM sessao de carrinho.
   *
   * So metrica, e de proposito: isto NAO e pressao, e uma tela velha. Fazer
   * disso alerta acordaria alguem por causa de uma aba que o cliente deixou
   * aberta desde ontem. O numero existe para uma decisao unica — quando ele
   * zerar, a sessao pode passar a ser obrigatoria sem derrubar ninguem.
   *
   * SEM ESCOPO, como as duas irmas de metrica pura acima. Receber a filial e
   * ignora-la faria a assinatura prometer um recorte por loja que o `/metrics`
   * nao pode ter (a serie viraria uma por cliente da plataforma) e que este
   * metodo nao usa para mais nada.
   */
  quoteWithoutCartSession() {
    this.metrics.observeQuoteWithoutCartSession();
  }

  /** Um pedido do link nasceu. So metrica: nascer nao e pressao. */
  ticketCreated() {
    this.metrics.observePublicOrderTicket('created');
  }

  /** O operador venceu o CAS e o pedido passou a existir no dominio interno. */
  ticketAccepted() {
    this.metrics.observePublicOrderTicket('accepted');
  }

  /** O cliente venceu o CAS de cancelamento. */
  ticketCancelledByCustomer() {
    this.metrics.observePublicOrderTicket('cancelled');
  }

  /** O operador recusou na caixa de entrada. A TAXA disso vira alerta na varredura. */
  ticketRejectedByOperator() {
    this.metrics.observePublicOrderTicket('rejected');
  }

  /**
   * Um teto agregado da filial recusou um pedido (503) e nada foi gravado.
   *
   * A filial vai para o LOG hasheado e NUNCA para o rotulo da serie, pela razao
   * ja escrita em `QuoteQuotaService.reserve`: o `/metrics` desta API e
   * afirmado por teste como livre de identificador de cliente, e uma serie por
   * filial cresceria com o numero de clientes da plataforma. Quem precisa do
   * numero por filial tem o `GET /v1/storefront/config`, autenticado e
   * escopado.
   */
  orderRefusedByCap(
    scope: PublicStorefrontScope,
    reason: PublicOrderRefusalReason,
  ) {
    this.metrics.observePublicOrderRefused(reason);
    const pressure = this.accumulate(
      scope,
      'order_cap',
      ORDER_CAP_WINDOW_MS,
      ORDER_CAP_THRESHOLD,
      reason,
    );
    if (pressure) this.emit(pressure);
  }

  /**
   * A cota paga de cotacao da hora acabou.
   *
   * `resetInMs` e o que a propria reserva calculou — a janela real, e nao um
   * numero adivinhado aqui. E ele que vira o "ate HH:MM" da mensagem e o
   * `activeUntilMs` que permite ao motor de varredura, em outro processo,
   * resolver o alerta sozinho quando a hora virar.
   *
   * A metrica desta recusa ja existe (`restaurant_os_public_quote_quota_total`
   * com `outcome="refused"`, escrita por `QuoteQuotaService.record`) e por isso
   * nao e contada de novo aqui: contar duas vezes o mesmo evento em duas series
   * diferentes e como nao ter nenhuma das duas.
   */
  deliveryQuoteQuotaExhausted(scope: PublicStorefrontScope, resetInMs: number) {
    const safeResetInMs =
      Number.isFinite(resetInMs) && resetInMs > 0 ? Math.trunc(resetInMs) : 0;
    const pressure = this.accumulate(
      scope,
      'delivery_quote',
      safeResetInMs,
      DELIVERY_QUOTE_THRESHOLD,
      null,
    );
    if (pressure) this.emit(pressure);
  }

  /**
   * A cotacao nao conseguiu transformar o endereco em ponto e o cliente
   * recebeu 503 "Nao conseguimos localizar esse endereco".
   *
   * Metrica por causa (sem filial, pela regra do `/metrics`) e pressao por
   * filial: a terceira falha em dez minutos vira alerta na central, e ele se
   * encerra sozinho quando a janela passa sem falha nova.
   */
  addressLookupFailed(
    scope: PublicStorefrontScope,
    cause: PublicAddressLookupFailureCause,
  ) {
    this.metrics.observePublicAddressLookupFailure(cause);
    const pressure = this.accumulate(
      scope,
      'address_lookup',
      ADDRESS_LOOKUP_WINDOW_MS,
      ADDRESS_LOOKUP_THRESHOLD,
      null,
    );
    if (pressure) this.emit({ ...pressure, lookupCause: cause });
  }

  /**
   * Recusa de pagamento online em SERIE na mesma loja — teste de cartao.
   *
   * NAO PASSA POR `accumulate`, e a excecao merece a explicacao. As duas
   * pressoes acima nascem de eventos que so existem no processo que recusou, e
   * por isso a contagem delas mora aqui, em memoria. Esta nasce de um contador
   * COMPARTILHADO (o mesmo `QuoteQuotaStore` com Redis que os tetos usam), e a
   * razao e o ataque: teste de cartao chega distribuido, entao uma contagem por
   * processo dividiria as recusas entre as N instancias e o patamar nunca
   * fecharia — o detector ficaria cego justamente na forma de ataque que ele
   * existe para pegar. Quem conta e `CheckoutAttemptGuardService`; aqui so
   * chega o veredito ja formado.
   *
   * `resetInMs` vem da MESMA reserva que decidiu, e nao de um relogio local: e
   * ele que vira o `activeUntilMs` com que o motor de varredura, em outro
   * processo, resolve o alerta sozinho quando a janela passar.
   */
  cardTestingSuspected(
    scope: PublicStorefrontScope,
    observed: { declines: number; windowMs: number; resetInMs: number },
  ) {
    const resetInMs =
      Number.isFinite(observed.resetInMs) && observed.resetInMs > 0
        ? Math.trunc(observed.resetInMs)
        : observed.windowMs;

    this.emit({
      scope,
      kind: 'card_testing',
      refusals: observed.declines,
      windowMs: observed.windowMs,
      activeUntilMs: Date.now() + resetInMs,
      reason: null,
    });
  }

  /**
   * O orcamento diario de codigos de login do TENANT acabou (Loja App v5, S-02
   * item 2). Dispara na PRIMEIRA recusa, como a cota de cotacao: a condicao e
   * binaria e ninguem da loja escolheu isso. `resetInMs` vem da MESMA reserva
   * que recusou, e vira o `activeUntilMs` com que o motor de varredura, em
   * outro processo, fecha o alerta sozinho quando a janela reabrir.
   */
  customerOtpBudgetExhausted(
    scope: PublicStorefrontScope,
    observed: { budget: number; resetInMs: number },
  ) {
    const resetInMs =
      Number.isFinite(observed.resetInMs) && observed.resetInMs > 0
        ? Math.trunc(observed.resetInMs)
        : 86_400_000;
    this.emit({
      scope,
      kind: 'otp_budget',
      refusals: observed.budget,
      windowMs: 86_400_000,
      activeUntilMs: Date.now() + resetInMs,
      reason: null,
    });
  }

  /**
   * CADASTROS DEMAIS NA FILIAL (onda R1, D4). A contagem e COMPARTILHADA (o
   * mesmo `QuoteQuotaStore` com Redis dos tetos de conta), pelo mesmo motivo
   * do teste de cartao: uma rajada distribuida dividiria as contagens entre as
   * instancias e o patamar nunca fecharia. Aqui so chega o veredito, com a
   * janela da propria reserva — e ela que vira o `activeUntilMs` com que o
   * motor encerra o alerta sozinho quando a hora virar.
   */
  customerRegistrationSurge(
    scope: PublicStorefrontScope,
    observed: {
      registrations: number;
      limit: number;
      resetInMs: number;
      refused: boolean;
    },
  ) {
    const resetInMs =
      Number.isFinite(observed.resetInMs) && observed.resetInMs > 0
        ? Math.trunc(observed.resetInMs)
        : 3_600_000;
    this.emit({
      scope,
      kind: 'account_registrations',
      refusals: observed.registrations,
      windowMs: 3_600_000,
      activeUntilMs: Date.now() + resetInMs,
      reason: null,
      registrationLimit: observed.limit,
      registrationRefused: observed.refused,
    });
  }

  /**
   * A TRAVA DO "EXIGIR CONTA" ABRIU (onda R1, X8): um pedido de uma loja que
   * exige conta entrou como VISITANTE porque o login da plataforma esta fora
   * — ou porque o teto de cadastro da filial fechou e o cliente novo nao
   * consegue abrir conta nesta hora (M1, revisao de seguranca da R1+R2).
   * Dispara a cada pedido (o servico de alertas ja segura a uma escrita por
   * minuto por filial e causa) e vale por quinze minutos depois do ultimo.
   */
  customerAccountRequirementSuspended(
    scope: PublicStorefrontScope,
    cause: 'LOGIN_UNAVAILABLE' | 'REGISTRATION_CAPPED',
  ) {
    this.emit({
      scope,
      kind: 'account_login_unavailable',
      refusals: 1,
      windowMs: ACCOUNT_LOGIN_UNAVAILABLE_ACTIVE_MS,
      activeUntilMs: Date.now() + ACCOUNT_LOGIN_UNAVAILABLE_ACTIVE_MS,
      reason: null,
      accountRequirementCause: cause,
    });
  }

  /**
   * Contagem por janela, no mesmo desenho de `MemoryQuoteQuotaStore`: todo o
   * ler-decidir-escrever acontece num trecho SINCRONO. O laco de eventos do
   * Node nao interrompe codigo sincrono, entao duas requisicoes concorrentes
   * no mesmo processo nao conseguem intercalar leitura e escrita — e mover
   * qualquer coisa daqui para fora reabriria a corrida.
   */
  private accumulate(
    scope: PublicStorefrontScope,
    kind: PublicStorefrontPressureKind,
    windowMs: number,
    threshold: number,
    reason: PublicOrderRefusalReason | null,
  ): PublicStorefrontPressure | null {
    const now = Date.now();
    this.sweep(now);

    const key = `${scope.tenantId}\u0000${scope.branchId}\u0000${kind}`;
    const current = this.windows.get(key);
    const open = current && current.expiresAtMs > now ? current : null;
    // Janela ancorada na PRIMEIRA recusa dela, e nao no relogio de parede: com
    // janelas alinhadas o parque inteiro reiniciaria a contagem no mesmo
    // instante e o patamar ficaria cego na virada.
    const window = open ?? { refusals: 0, expiresAtMs: now + windowMs };
    window.refusals += 1;
    this.windows.set(key, window);

    if (window.refusals < threshold) return null;

    return {
      scope,
      kind,
      refusals: window.refusals,
      windowMs,
      activeUntilMs: window.expiresAtMs,
      reason,
    };
  }

  /**
   * O aviso NUNCA pode derrubar a recusa.
   *
   * Este metodo roda dentro do caminho que responde 503 ao cliente. Se o motor
   * de alertas lancar — e ele escreve no banco —, quem paga nao pode ser a
   * defesa: o teto precisa continuar recusando mesmo com o alerta quebrado. O
   * `catch` registra com a filial HASHEADA, porque correlacionar duas linhas do
   * mesmo restaurante e o que o plantao precisa e saber qual restaurante e,
   * nao.
   */
  private emit(pressure: PublicStorefrontPressure) {
    const handler = this.handler;
    if (!handler) return;
    try {
      handler(pressure);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'public_storefront_pressure_handler_failed',
          kind: pressure.kind,
          branchRef: opaqueOperationalRef(
            `${pressure.scope.tenantId}:${pressure.scope.branchId}`,
          ),
          detail: error instanceof Error ? error.name : 'unknown',
        }),
      );
    }
  }

  private sweep(now: number) {
    if (this.windows.size <= SWEEP_ABOVE_ENTRIES) return;
    for (const [key, window] of this.windows) {
      if (window.expiresAtMs <= now) this.windows.delete(key);
    }
  }
}
