/**
 * ADAPTER DE CARTAO DO MERCADO PAGO — token-only, na conta DO RESTAURANTE.
 *
 * O QUE ESTE ARQUIVO NAO TEM, e e a caracteristica que importa: nenhum campo
 * de portador. Nao ha `number`, nao ha `expMonth`, nao ha `securityCode`, nao
 * ha `holder`. O que entra e um `cardToken` que o SDK do provedor emitiu
 * DENTRO do navegador, contra a chave publica da conta que recebe, e que so o
 * provedor consegue trocar por um cartao. O PAN nunca existe deste lado — nao
 * em variavel, nao em log, nao em corpo de requisicao — e e exatamente isso que
 * reduz a exposicao a dados de cartao. Isso nao certifica, por si so,
 * ausencia de obrigacoes PCI-DSS; o escopo precisa de avaliacao propria.
 *
 * A segunda caracteristica e a mesma de `mercadopago.client.ts`: a credencial
 * CHEGA NO CONSTRUTOR e nao ha `this.config` aqui. A classe nao sabe ler
 * variavel de ambiente, entao nao tem como cair no fallback que mandaria a
 * venda de treze restaurantes para uma conta so. Quem constroi e o registry,
 * que resolve POR FILIAL. Ver `card-online-provider.port.ts`.
 *
 * ---------------------------------------------------------------------------
 * O QUE FOI MEDIDO E O QUE NAO FOI — e por que a diferenca esta escrita aqui.
 *
 * A conta Mercado Pago real ja esta vinculada, e o perfil beta habilita Pix
 * e cartao. Isso nao fecha `BLK-CARD-001` (docs/program/blockers.md): KYC,
 * antifraude, 3DS e escopo PCI precisam de evidencias e aceite especificos.
 * Testes com transporte simulado provam o contrato do adapter, nao uma
 * liquidacao na conta real nem a homologacao operacional completa.
 *
 * O mapeamento abaixo segue o contrato PUBLICADO do provedor. Onde ele e
 * ambiguo, o codigo nao afirma pago nem recusado sem prova. O perfil beta
 * atual permite cartao real; nao confundir essa habilitacao com homologacao
 * concluida. As provas de captura e devolucao reais continuam pendentes de
 * execucao autorizada, enquanto Challenge deterministico e testado no
 * sandbox do provedor. Este adapter nao muda flags nem credenciais.
 * ---------------------------------------------------------------------------
 */

import {
  IntegrationAdapterError,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  isMercadoPagoAccountMismatch,
  mercadoPagoErrorCauses,
  PaymentAccountMismatchError,
} from './payment-account-mismatch';
import {
  hasMercadoPagoPaymentMethodCause,
  isMercadoPagoPaymentMethodUnresolved,
  PaymentMethodUnresolvedError,
} from './payment-method-unresolved';
import {
  cardOnlineUnavailable,
  type CardDeclineReason,
  type CardOnlineCharge,
  type CardOnlineChargeInput,
  type CardOnlineChargeIdentity,
  type CardOnlineOutcome,
  type CardOnlinePortrait,
  type CardOnlineProvider,
  type CardOnlineChargeStatus,
} from './card-online-provider.port';
import {
  centavosParaReais,
  disputaDoStatus,
  exigeCorpo,
  objeto,
  reaisParaCentavos,
  somaDasTaxas,
  texto,
  type MercadoPagoCredential,
} from './mercadopago.client';
import type { PixOnlineEnvironment } from './pix-online-provider.port';

const BASE_URL = 'https://api.mercadopago.com';

/**
 * A credencial do cartao e a do Pix MAIS a chave publica.
 *
 * Ela nao entra em `MercadoPagoCredential` porque o Pix nao a usa, e um campo
 * que so metade dos consumidores preenche vira, com o tempo, um campo que
 * ninguem sabe se pode confiar. Aqui ela e obrigatoria pelo tipo: um provedor
 * de cartao sem chave publica nao pode ser construido, porque a loja nao teria
 * como tokenizar nada.
 */
export interface MercadoPagoCardCredential extends MercadoPagoCredential {
  publicKey: string;
}

/** Status em que o dinheiro esta COMPROVADAMENTE capturado. */
const STATUS_APROVADO = 'approved';
/**
 * `approved` sem `accredited` existe: aceito, ainda nao creditado. Tratar isso
 * como pago fecharia o pedido antes de o dinheiro entrar. Mesma doutrina de
 * `mercadopago.client.ts`, e de proposito a mesma constante conceitual.
 */
const DETALHE_CREDITADO = 'accredited';
const STATUS_RECUSADO = 'rejected';

/**
 * O QUE O CLIENTE LE quando o cartao nao passa.
 *
 * Regras destas frases, iguais as do PagBank: dizem o que fazer AGORA, nao
 * repetem nada que o provedor escreveu, nao citam dado do portador e — no caso
 * de antifraude — NAO dizem que foi antifraude. Contar a um fraudador qual
 * verificacao pegou ele e dar o mapa; contar a um cliente honesto que ele
 * pareceu fraude e pior ainda. Nos dois casos a saida util e a mesma.
 *
 * CURTAS DE PROPOSITO (regra do dono de 03/10/2026: "mensagem com no maximo 2
 * linhas"; revisao de UX da R3, B1). A loja mostra a frase depois do titulo
 * "Nao foi possivel pagar com cartao." no mesmo bloco da recusa na criacao
 * (`MENSAGEM_DE_RECUSA_NA_CRIACAO`), e as frases antigas, de 90 a 160
 * caracteres, davam 3 a 4 linhas a 360 px — justamente na recusa mais comum
 * com cartao real. Por isso: "Nada foi cobrado: " e o que corrigir, no maximo
 * 46 caracteres (o spec prende). A SAIDA nao mora mais na frase: o bloco da
 * loja ja traz "Trocar para Pix" (ou outra forma) e "Usar outro cartao".
 * "Nada foi cobrado" e verdade em todas: esta tabela so e lida com o desfecho
 * DECLINED (status `rejected`), em que o provedor nao capturou nada.
 */
const CARD_DECLINE_MESSAGES: Record<CardDeclineReason, string> = {
  INSUFFICIENT_FUNDS: 'Nada foi cobrado: o cartão está sem limite.',
  CARD_DATA: 'Nada foi cobrado: confira os dados do cartão.',
  AUTHENTICATION: 'Nada foi cobrado: confirme no app do banco.',
  // A mesma frase do GENERIC, de proposito: nao dizer que foi antifraude.
  ANTIFRAUD: 'Nada foi cobrado: este cartão não passou.',
  ISSUER_UNAVAILABLE: 'Nada foi cobrado: o banco não respondeu.',
  CALL_ISSUER: 'Nada foi cobrado: libere a compra no banco.',
  GENERIC: 'Nada foi cobrado: este cartão não passou.',
};

/**
 * `status_detail` -> o que o cliente deve fazer.
 *
 * TABELA e nao cadeia de regex, ao contrario do PagBank — e a diferenca e do
 * provedor, nao de estilo. O PagBank devolve texto livre do emissor, onde so
 * da para procurar palavras; o Mercado Pago publica um conjunto FECHADO de
 * codigos. Com conjunto fechado, uma tabela e verificavel: da para ler a lista
 * inteira e ver o que falta. Uma cadeia de regex sobre codigos estaveis so
 * esconderia quais deles ninguem tratou.
 *
 * O `default` de quem nao esta na tabela e `GENERIC`, e isso e deliberado:
 * codigo novo do provedor vira a frase mais neutra, nunca uma afirmacao
 * especifica que a gente nao tem como sustentar.
 */
const DETALHE_DE_RECUSA: Readonly<Record<string, CardDeclineReason>> =
  Object.freeze({
    cc_rejected_insufficient_amount: 'INSUFFICIENT_FUNDS',

    cc_rejected_bad_filled_card_number: 'CARD_DATA',
    cc_rejected_bad_filled_date: 'CARD_DATA',
    cc_rejected_bad_filled_security_code: 'CARD_DATA',
    cc_rejected_bad_filled_other: 'CARD_DATA',
    cc_rejected_card_error: 'CARD_DATA',

    cc_rejected_3ds_challenge: 'AUTHENTICATION',
    cc_rejected_3ds_mandatory: 'AUTHENTICATION',

    cc_rejected_high_risk: 'ANTIFRAUD',
    cc_rejected_blacklist: 'ANTIFRAUD',

    // Os dois casos em que O MESMO CARTAO passa depois de o portador falar com
    // o banco. Ver a nota de `CALL_ISSUER` na porta.
    cc_rejected_call_for_authorize: 'CALL_ISSUER',
    cc_rejected_card_disabled: 'CALL_ISSUER',

    /*
     * PARCELAS INVALIDAS NAO E "confira os dados do cartao".
     *
     * O cartao esta correto; o que o emissor recusou foi a quantidade de
     * parcelas. Mandar conferir numero e validade faria o cliente reler
     * dezesseis digitos certos e tentar de novo exatamente o mesmo erro.
     * `GENERIC` ao menos aponta para uma saida que existe.
     */
    cc_rejected_invalid_installments: 'GENERIC',
    cc_rejected_duplicated_payment: 'GENERIC',
    cc_rejected_max_attempts: 'GENERIC',
    cc_rejected_other_reason: 'GENERIC',
  });

function classificarRecusa(detalhe: string | null): CardDeclineReason {
  if (!detalhe) return 'GENERIC';
  return DETALHE_DE_RECUSA[detalhe] ?? 'GENERIC';
}

/**
 * QUATRO DIGITOS, ou nada.
 *
 * A coluna `cardLast4` tem CHECK no banco exigindo exatamente quatro digitos.
 * Esta funcao existe para que uma resposta fora do contrato — o provedor
 * devolvendo o PAN inteiro num campo renomeado, um envelope novo — vire `null`
 * AQUI, na fronteira, em vez de virar um INSERT recusado la no fim (bom) ou,
 * pior, um dado de portador viajando ate o banco antes de ser recusado.
 */
function ultimosQuatro(valor: unknown): string | null {
  const bruto = texto(valor);
  if (!bruto) return null;
  return /^[0-9]{4}$/.test(bruto) ? bruto : null;
}

export class MercadoPagoCardClient implements CardOnlineProvider {
  readonly provider = 'mercadopago';

  constructor(
    private readonly credential: MercadoPagoCardCredential,
    private readonly http: IntegrationHttpTransport,
  ) {}

  get environment(): PixOnlineEnvironment {
    return this.credential.environment;
  }

  get accountRef(): string {
    return this.credential.accountRef;
  }

  get publicKey(): string {
    return this.credential.publicKey;
  }

  /**
   * Cabecalhos. PRIVADO e sem retorno guardado: o token so existe dentro do
   * objeto que vai para o transporte, e nunca em campo de instancia que um
   * `JSON.stringify(this)` de log alcancaria.
   */
  private headers(
    idempotencyKey: string,
    deviceId?: string | null,
  ): Record<string, string> {
    return {
      Authorization: `Bearer ${this.credential.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Idempotency-Key': idempotencyKey,
      /*
       * O PERFIL DE DISPOSITIVO VIAJA EM CABECALHO, e nao no corpo — e o
       * contrato do provedor, nao escolha nossa.
       *
       * Omitido quando nao ha device: mandar `X-meli-session-id` vazio e pior
       * que nao mandar, porque afirma uma coleta que nao aconteceu.
       */
      ...(deviceId ? { 'X-meli-session-id': deviceId } : {}),
    };
  }

  /**
   * O nome do COMPRADOR partido em dois, porque o provedor pede assim.
   *
   * A primeira palavra e o primeiro nome e TODO o resto e o sobrenome — e nao
   * "primeira e ultima". "LUIZ DANIEL DE OLIVEIRA" vira `LUIZ` + `DANIEL DE
   * OLIVEIRA`: descartar o meio inventaria um nome que ninguem digitou, e nome
   * que nao bate e sinal RUIM na analise, nao neutro.
   *
   * NAO E O NOME DO TITULAR DO CARTAO. Ver `buyerName` na porta.
   */
  private nomeDoPagador(
    nome: string | null | undefined,
  ): { first_name: string; last_name?: string } | null {
    const limpo = (nome ?? '').trim().replace(/\s+/gu, ' ');
    if (!limpo) return null;
    const espaco = limpo.indexOf(' ');
    /*
     * UMA PALAVRA SO MANDA UMA PALAVRA SO.
     *
     * Isto devolvia `{ first_name: 'Maria', last_name: 'Maria' }`, contra o que
     * o proprio docstring acima diz: nome que nao bate e sinal RUIM, nao
     * neutro. Nome repetido nos dois campos e padrao de dado sintetico — a
     * assinatura que o antifraude procura. Quem monta o bloco faz spread, entao
     * o campo ausente simplesmente nao aparece.
     */
    if (espaco < 0) return { first_name: limpo };
    return {
      first_name: limpo.slice(0, espaco),
      last_name: limpo.slice(espaco + 1),
    };
  }

  /**
   * O BLOCO DE APROVACAO INTEIRO, montado num lugar so.
   *
   * Ele e OMITIDO POR COMPLETO quando nao ha nada de verdade para dizer —
   * `additional_info: {}` afirma "nao ha informacao sobre esta compra", que e
   * pior que o silencio para quem esta calculando risco.
   *
   * Cada campo aqui e documentado pelo provedor como fator de aprovacao, e
   * NENHUM deles e coleta nova: itens, nome, telefone e IP ja existiam neste
   * pedido e simplesmente nao viajavam.
   */
  private informacaoAdicional(
    input: CardOnlineChargeInput,
  ): Record<string, unknown> | null {
    /*
     * CINTO E SUSPENSORIO CONTRA O ITEM ZERADO.
     *
     * `centavosParaReais` LANCA quando o valor nao e inteiro positivo, e ela e
     * chamada logo abaixo. Quem monta a lista ja descarta o item nao positivo
     * (`PublicOrderService.itensDoTicket`), e mesmo assim o filtro se repete
     * aqui: uma funcao que LANCA por valor invalido nunca pode ser a unica
     * coisa entre um campo DECORATIVO e a cobranca nao existir.
     *
     * Foi exatamente esse o defeito: um brinde de R$ 0,00 no carrinho estourava
     * a excecao durante a montagem do corpo, virava desfecho `unknown`, e a
     * cobranca ficava PENDING para sempre com o pedido morrendo na expiracao.
     */
    const positivos = (input.items ?? []).filter(
      (item) =>
        Number.isInteger(item.unitPriceCents) &&
        item.unitPriceCents > 0 &&
        Number.isInteger(item.quantity) &&
        item.quantity > 0,
    );
    /*
     * A CESTA TEM DE PAGAR A CONTA, OU NAO VAI CESTA NENHUMA.
     *
     * `items` traz so produto e complemento; o valor cobrado e o TOTAL do
     * ticket, que soma taxa de entrega e subtrai cupom. Em todo pedido com
     * entrega ou desconto os dois numeros divergem — e mandar uma cesta de
     * R$ 40 junto de uma cobranca de R$ 47 e PIOR que nao mandar nada: a
     * ausencia e neutra para o motor de risco, a inconsistencia e sinal.
     *
     * Somar em CENTAVOS e nao em reais e deliberado: comparar float com float
     * depois de duas divisoes por 100 e como a divergencia volta calada.
     *
     * Preferimos calar a mentir. No dia em que a taxa e o desconto viajarem
     * como linhas proprias, a conta fecha e a cesta volta sozinha.
     */
    const somaCentavos = positivos.reduce(
      (soma, item) => soma + item.unitPriceCents * item.quantity,
      0,
    );
    const cestaFechaAConta = somaCentavos === input.amountCents;
    const itens =
      positivos.length > 0 && cestaFechaAConta
        ? positivos.map((item, indice) => ({
            id: String(indice + 1),
            title: item.title.slice(0, 256),
            quantity: item.quantity,
            unit_price: centavosParaReais(item.unitPriceCents),
            /*
             * `others` E NAO `food`, e a diferenca foi MEDIDA:
             * `GET https://api.mercadopago.com/item_categories` devolve 23 ids
             * e `food` nao esta entre eles (art, baby, coupons, donations,
             * computing, cameras, video_games, television, car_electronics,
             * electronics, automotive, entertainment, fashion, games, home,
             * musical, phones, services, learnings, tickets, travels,
             * virtual_goods, others).
             *
             * O campo nao e validado — o provedor aceitou `food` com 2xx —, e
             * e justamente por isso que o erro era invisivel: mandavamos um
             * valor fora do vocabulario, ele era ignorado, e o comentario
             * antigo prometia uma comparacao com o padrao do ramo que nunca
             * aconteceu. Valor de fora do vocabulario nao e sinal, e ruido com
             * cara de sinal.
             */
            category_id: 'others',
          }))
        : null;
    const pagador = {
      ...(this.nomeDoPagador(input.buyerName) ?? {}),
      ...(this.telefoneDoPagador(input.buyerPhone) ?? {}),
    };
    const bloco: Record<string, unknown> = {
      ...(itens ? { items: itens } : {}),
      ...(Object.keys(pagador).length > 0 ? { payer: pagador } : {}),
      ...(this.ipDoComprador(input.buyerIp)
        ? { ip_address: this.ipDoComprador(input.buyerIp) }
        : {}),
    };
    return Object.keys(bloco).length > 0 ? bloco : null;
  }

  /**
   * `11987654321` -> `{ area_code: '11', number: '987654321' }`.
   *
   * DEZ OU ONZE DIGITOS, e nada fora disso. Um numero curto demais nao tem DDD
   * para separar, e mandar um DDD inventado e pior que omitir: e afirmar uma
   * origem que nao se sabe. Numeros com codigo de pais (`55...`) sao aceitos
   * pela retirada do prefixo, porque e assim que muita gente digita.
   */
  private telefoneDoPagador(
    bruto: string | null | undefined,
  ): { phone: { area_code: string; number: string } } | null {
    if (!bruto) return null;
    let digitos = bruto.replace(/\D+/gu, '');
    if (digitos.length > 11 && digitos.startsWith('55')) {
      digitos = digitos.slice(2);
    }
    if (digitos.length < 10 || digitos.length > 11) return null;
    return {
      phone: { area_code: digitos.slice(0, 2), number: digitos.slice(2) },
    };
  }

  /**
   * O IP, conferido antes de sair.
   *
   * NAO E VALIDACAO POR RIGOR: um valor torto aqui (cabecalho de proxy com
   * lista, `unknown`, string vazia) faria o provedor ler uma origem falsa em
   * vez de nenhuma — e uma origem falsa e pior para a nota de risco do que a
   * ausencia. Aceita IPv4 e IPv6 pela forma, sem tentar decidir se o endereco
   * existe.
   */
  private ipDoComprador(bruto: string | null | undefined): string | null {
    const limpo = (bruto ?? '').trim();
    if (limpo.length === 0 || limpo.length > 45) return null;
    const ipv4 = /^(\d{1,3}\.){3}\d{1,3}$/u;
    const ipv6 = /^[0-9A-Fa-f:]+$/u;
    if (ipv4.test(limpo)) {
      return limpo.split('.').every((parte) => Number(parte) <= 255)
        ? limpo
        : null;
    }
    return ipv6.test(limpo) && limpo.includes(':') ? limpo : null;
  }

  /**
   * O descritor de fatura: 13 caracteres, sem acento e sem pontuacao exotica.
   *
   * TREZE E O UNICO NUMERO QUE O PROVEDOR PUBLICA ("um texto de ate 13
   * caracteres que sera exibido na fatura do cartao do comprador"). O 22 que
   * estava aqui era heranca do trilho anterior, de outro provedor — e um
   * descritor acima do limite nao volta como erro: ele e truncado do lado de
   * la, em lugar que ninguem escolheu.
   *
   * O provedor rejeita o que sai desse formato, e uma cobranca reprovada por
   * causa do nome da loja na fatura seria a pior troca possivel — por isso a
   * limpeza acontece aqui e o campo some se nao sobrar nada legivel.
   */
  private descritorDeFatura(bruto: string | null | undefined): string | null {
    const limpo = (bruto ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/gu, '')
      .replace(/[^A-Za-z0-9 ]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
      .slice(0, 13)
      .trim();
    return limpo.length >= 3 ? limpo : null;
  }

  /**
   * Uma unica tentativa por comando, sempre preservando o pedido de 3DS.
   *
   * Um erro HTTP ou de transporte nao prova que a cobranca deixou de nascer
   * no PSP. Repetir com o mesmo token e um corpo diferente pode esconder
   * esse resultado ou consumir novamente um token de uso unico. A excecao
   * sobe para o fluxo de resultado desconhecido; a conciliacao existente
   * recupera o pagamento pela referencia antes de decidir seu desfecho.
   *
   * Nem mesmo um 4xx citando three_d_secure_mode autoriza retirar a
   * autenticacao: corrigir a integracao/conta exige diagnostico proprio.
   */
  private postDaCobranca(input: CardOnlineChargeInput) {
    return this.http.request({
      method: 'POST',
      url: `${BASE_URL}/v1/payments`,
      headers: this.headers(input.idempotencyKey, input.deviceId),
      body: JSON.stringify({
        transaction_amount: centavosParaReais(input.amountCents),
        token: input.cardToken,
        installments: input.installments,
        payment_method_id: input.paymentMethodId,
        ...(input.issuerId ? { issuer_id: input.issuerId } : {}),
        description: (input.description ?? 'Pedido').slice(0, 100),
        external_reference: input.referenceId,
        /*
         * CAPTURA NA HORA, e a alternativa esta escrita no lugar certo.
         *
         * Autorizar agora e capturar so no aceite seria melhor para o dinheiro
         * (recusa vira cancelamento, que devolve limite na hora e nao custa
         * MDR) e exige um passo de captura DENTRO do caminho do aceite, que
         * hoje nao existe. Capturar aqui reusa, byte a byte, o ciclo que o Pix
         * ja tem provado: PAID no ticket, migracao no aceite, estorno pela
         * `RefundIntent` na recusa e na expiracao.
         */
        capture: true,
        /*
         * Valor documentado da Payments API: optional permite ao emissor
         * exigir o desafio. Nunca omitir esse campo numa retentativa.
         * A homologacao de Challenge usa sandbox; nao alterar a credencial
         * de producao nem usar valores de modo inexistentes.
         */
        three_d_secure_mode: 'optional',
        notification_url: this.credential.notificationUrl,
        payer: {
          email: input.payerEmail,
          ...(input.payerCustomerId
            ? { type: 'customer', id: input.payerCustomerId }
            : {}),
          ...(input.payerDocument
            ? {
                identification: {
                  type: 'CPF',
                  number: input.payerDocument,
                },
              }
            : {}),
        },
        /*
         * O QUE VAI NA FATURA DO CARTAO — e nao e cosmetico.
         *
         * Sem `statement_descriptor`, a fatura mostra o nome do intermediario.
         * Uma linha que o cliente nao reconhece e o comeco de um chargeback por
         * "nao fui eu" — e chargeback nao custa so o valor: piora a reputacao
         * da conta com o proprio provedor, que e o mesmo motor que decide as
         * proximas aprovacoes.
         */
        ...(this.descritorDeFatura(input.statementDescriptor)
          ? {
              statement_descriptor: this.descritorDeFatura(
                input.statementDescriptor,
              ),
            }
          : {}),
        ...(this.informacaoAdicional(input)
          ? { additional_info: this.informacaoAdicional(input) }
          : {}),
      }),
    });
  }

  /**
   * A SEGUNDA CHANCE DO CARTAO — `GET /v1/payments/{id}`.
   *
   * Ate esta funcao existir, o trilho do cartao liquidava SO na resposta
   * sincrona de `createCardCharge`. Um pagamento que voltasse `in_process`, ou
   * `approved` sem `accredited`, ou cuja liberacao falhasse por um soluco de
   * rede, ficava `PENDING` para sempre — e o ticket do pedido, RETIDO para
   * sempre junto. Dinheiro cobrado do cliente, pedido invisivel para a loja,
   * sem nada vermelho em lugar nenhum.
   *
   * O Pix nunca teve esse buraco porque sempre teve `consultCharge`. Isto e o
   * mesmo remedio, no mesmo formato.
   *
   * `paid` E CONSERVADOR e usa a MESMA regra do caminho sincrono: `approved` E
   * `accredited`. `approved` sozinho existe e significa "aceito, ainda nao
   * creditado" — dar por pago ali liberaria a comida antes de o dinheiro
   * entrar. Como a varredura reconsulta de novo no proximo ciclo, esperar custa
   * minutos; errar custa o prato.
   *
   * TRANSPORTE SEM CORPO NAO VIRA "NAO PAGO". Um 5xx ou uma resposta fora do
   * contrato LANCA, e quem chama trata como falha transitoria. Devolver
   * `paid: false` num erro de rede seria afirmar, sobre dinheiro, uma coisa que
   * nao se sabe — e a varredura gravaria isso como veredito.
   */
  async consultCharge(
    providerChargeId: string,
    expected: CardOnlineChargeIdentity,
  ): Promise<CardOnlineChargeStatus> {
    const response = await this.http.request({
      method: 'GET',
      url: `${BASE_URL}/v1/payments/${encodeURIComponent(providerChargeId)}`,
      /*
       * A CONSULTA NAO E IDEMPOTENTE NO SENTIDO DE ESCRITA — ela nao cria nada.
       * Mandar `X-Idempotency-Key` aqui reaproveitaria a chave de uma CRIACAO e
       * e exatamente o tipo de coisa que faz o provedor devolver a resposta
       * gravada em vez do estado de agora, que e tudo o que esta consulta quer.
       */
      headers: {
        Authorization: `Bearer ${this.credential.accessToken}`,
        Accept: 'application/json',
      },
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CARD_CONSULT_FAILED', response);
    }
    const corpo = exigeCorpo(response, 'MERCADOPAGO_CARD_CONSULT_MALFORMED');
    this.assertPaymentIdentity(corpo, expected, providerChargeId);
    const status = texto(corpo.status) ?? '';
    const detalhe = texto(corpo.status_detail);
    const pago = status === STATUS_APROVADO && detalhe === DETALHE_CREDITADO;
    return {
      paid: pago,
      /*
       * Os tres campos de dinheiro so existem quando ha dinheiro. Preencher
       * `paidCents` de um pagamento nao aprovado seria afirmar um valor
       * recebido que nao foi — e e esse numero que a conciliacao compara.
       */
      paidCents: pago ? reaisParaCentavos(corpo.transaction_amount) : null,
      feeCents: pago ? somaDasTaxas(corpo) : null,
      settlementDateIso: pago ? texto(corpo.money_release_date) : null,
      providerStatus: status,
      providerStatusDetail: detalhe,
      /*
       * A DISPUTA, e quanto o provedor diz ja ter devolvido — lidos aqui pelo
       * mesmo mapeamento do Pix, porque no Mercado Pago pagamento e uma
       * entidade so. E NO CARTAO que o chargeback acontece, e ate 02/09/2026
       * este era justamente o trilho que o colapsava em `paid: false`.
       */
      dispute: disputaDoStatus(status),
      refundedCents: reaisParaCentavos(corpo.transaction_amount_refunded),
    };
  }

  /**
   * A BUSCA POR REFERENCIA — `GET /v1/payments/search?external_reference=...`.
   *
   * O CASO QUE ISTO SALVA e o pior de todos, e ele nao e teorico: quando a
   * CRIACAO da cobranca lanca (credencial recem-trocada, 4xx, timeout no meio
   * do envio), a linha fica `PENDING` sem `providerChargeId`. Nossa excecao
   * aconteceu do NOSSO lado da conversa e nao prova que nada nasceu do lado de
   * la — o pagamento pode ter sido criado e cobrado.
   *
   * Sem esta busca, aquela linha nao tem id para consultar e some da
   * conciliacao: dinheiro cobrado no provedor, invisivel aqui, ticket retido
   * ate expirar. Era exatamente o furo que a primeira versao da varredura
   * deixou aberta, e ele ficava no caso MAIS provavel.
   *
   * A CHAVE E O NOSSO PROPRIO ID: toda cobranca sai com
   * `external_reference = charge.id`.
   *
   * `null` NAO E FALHA, e a distincao importa: significa que o provedor nao
   * conhece aquela referencia, ou seja, a criacao realmente nao chegou. A linha
   * pode seguir para a expiracao sem medo de estar deixando dinheiro preso.
   * Falha de TRANSPORTE lanca, para a varredura contar em vez de concluir.
   *
   * MAIS DE UM RESULTADO NAO ACONTECE por construcao (a referencia e o id
   * unico da nossa cobranca), mas se acontecer pegamos o PRIMEIRO APROVADO e,
   * na falta dele, o primeiro: entre dois retratos do mesmo pedido, o que tem
   * dinheiro e o que decide.
   */
  async findChargeByReference(
    externalReference: string,
    amountCents: number,
  ): Promise<(CardOnlineChargeStatus & { providerChargeId: string }) | null> {
    const response = await this.http.request({
      method: 'GET',
      url:
        `${BASE_URL}/v1/payments/search?external_reference=` +
        encodeURIComponent(externalReference),
      headers: {
        Authorization: `Bearer ${this.credential.accessToken}`,
        Accept: 'application/json',
      },
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CARD_SEARCH_FAILED', response);
    }
    /*
     * VALIDADOR PROPRIO, e nao `exigeCorpo` — a diferenca importa.
     *
     * `exigeCorpo` exige um `id` no topo, que e a forma da resposta de UM
     * pagamento. A busca devolve um envelope (`paging` + `results`) e nao tem
     * `id` nenhum: passar por la reprovaria toda resposta boa.
     *
     * A DOUTRINA CONTINUA A MESMA, e ela existe porque ja custou caro: um 200
     * com HTML de gateway na frente, ou um envelope de schema novo, NAO e prova
     * de "nao existe pagamento". Sem `results` legivel a resposta e recusada
     * como erro RETENTAVEL — nunca convertida em `null`, que a varredura leria
     * como "pode deixar expirar".
     */
    const corpo = objeto(response.body);
    const resultados =
      corpo && Array.isArray(corpo.results) ? corpo.results : null;
    if (!resultados) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CARD_SEARCH_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }
    if (resultados.length === 0) return null;

    const objetos = resultados.map((item) => {
      const payment = objeto(item);
      this.assertPaymentIdentity(payment, {
        referenceId: externalReference,
        amountCents,
      });
      return payment;
    });
    const aprovado = objetos.find(
      (item) =>
        texto(item.status) === STATUS_APROVADO &&
        texto(item.status_detail) === DETALHE_CREDITADO,
    );
    const escolhido = aprovado ?? objetos[0];
    const id = String(escolhido.id);

    const status = texto(escolhido.status) ?? '';
    const detalhe = texto(escolhido.status_detail);
    const pago = status === STATUS_APROVADO && detalhe === DETALHE_CREDITADO;
    return {
      providerChargeId: id,
      paid: pago,
      paidCents: pago ? reaisParaCentavos(escolhido.transaction_amount) : null,
      feeCents: pago ? somaDasTaxas(escolhido) : null,
      settlementDateIso: pago ? texto(escolhido.money_release_date) : null,
      providerStatus: status,
      providerStatusDetail: detalhe,
    };
  }

  async createCardCharge(
    input: CardOnlineChargeInput,
  ): Promise<CardOnlineCharge> {
    const response = await this.postDaCobranca(input);
    const challengeRequested = true;
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CARD_CHARGE_FAILED', response);
    }
    const corpo = exigeCorpo(response, 'MERCADOPAGO_CARD_CHARGE_MALFORMED');
    this.assertPaymentIdentity(corpo, input);

    const status = texto(corpo.status) ?? '';
    const detalhe = texto(corpo.status_detail);
    const desafio = this.desafioDe(corpo);
    const outcome = this.desfecho(status, detalhe, desafio !== null);

    const cartao = objeto(corpo.card);
    const portrait: CardOnlinePortrait = {
      brand: texto(corpo.payment_method_id),
      last4: ultimosQuatro(cartao?.last_four_digits),
      authorizationCode: texto(corpo.authorization_code),
      threeDSStatus: this.statusDoTresDS(outcome, detalhe),
    };

    const declineReason =
      outcome === 'DECLINED' ? classificarRecusa(detalhe) : null;
    const pago = outcome === 'AUTHORIZED';

    return {
      providerChargeId: String(corpo.id),
      outcome,
      providerStatus: detalhe ? `${status}/${detalhe}` : status,
      providerStatusDetail: detalhe,
      challengeRequested,
      declineReason,
      customerMessage: declineReason
        ? CARD_DECLINE_MESSAGES[declineReason]
        : null,
      /*
       * O DESAFIO SO VIAJA NO DESFECHO QUE E DESAFIO.
       *
       * `desfecho()` ja faz a recusa vencer, mas o CAMPO continuava preenchido:
       * um `DECLINED` carregando `challenge` e um convite para o proximo
       * consumidor desenhar a tela de autenticacao a partir da presenca do
       * bloco, em vez do desfecho — e mandar o cliente digitar a senha do banco
       * para autorizar uma compra que ja morreu. Anular aqui torna a
       * inconsistencia impossivel de representar, em vez de proibida por
       * convencao.
       */
      challenge: outcome === 'CHALLENGE' ? desafio : null,
      card: portrait,
      paidCents: pago ? reaisParaCentavos(corpo.transaction_amount) : null,
      feeCents: pago ? somaDasTaxas(corpo) : null,
      settlementDateIso: pago ? texto(corpo.money_release_date) : null,
      accountRef: String(corpo.collector_id),
    };
  }

  /** A response is evidence only for this reservation and receiving account. */
  private assertPaymentIdentity(
    payment: Record<string, unknown> | null,
    expected: CardOnlineChargeIdentity,
    providerChargeId?: string,
  ): asserts payment is Record<string, unknown> {
    const identifier = (value: unknown): string | null => {
      if (typeof value === 'string' && value.trim() && value === value.trim()) {
        return value;
      }
      return typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value > 0
        ? String(value)
        : null;
    };
    const id = identifier(payment?.id);
    const captured =
      payment?.status === STATUS_APROVADO &&
      payment.status_detail === DETALHE_CREDITADO;
    const capturedDispute =
      expected.hasCapturedPayment === true &&
      disputaDoStatus(texto(payment?.status) ?? '') !== null;
    if (
      !payment ||
      !id ||
      (providerChargeId !== undefined && id !== providerChargeId) ||
      identifier(payment.collector_id) !== this.credential.accountRef ||
      payment.currency_id !== 'BRL' ||
      payment.external_reference !== expected.referenceId ||
      payment.live_mode !== (this.credential.environment === 'production') ||
      // Captured amount divergences retain their provider ID and the existing
      // AMOUNT_UNVERIFIED path in PaymentChargesService. A non-paid response
      // of another amount cannot authorize decline, expiry or a challenge.
      (!captured &&
        !capturedDispute &&
        reaisParaCentavos(payment.transaction_amount) !== expected.amountCents)
    ) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED',
        'Nao foi possivel confirmar a identidade financeira do pagamento.',
        true,
      );
    }
  }

  /**
   * A ORDEM DESTAS QUATRO PERGUNTAS E O CONTRATO.
   *
   * Recusa e captura sao FATOS do provedor e vencem qualquer outra leitura:
   * um pagamento `rejected` que por acaso trouxesse um bloco de desafio junto
   * continua sendo uma recusa, e desenhar o desafio nesse caso mandaria o
   * cliente autenticar uma compra que ja morreu.
   *
   * So depois disso o desafio e considerado — porque `pending/pending_challenge`
   * e a unica situacao em que ele significa alguma coisa. E o que sobra e
   * `IN_PROCESS`, que e o balde honesto do "nao e pago e nao e recusado":
   * analise de antifraude, autorizado sem captura, revisao manual.
   */
  private desfecho(
    status: string,
    detalhe: string | null,
    temDesafio: boolean,
  ): CardOnlineOutcome {
    if (status === STATUS_RECUSADO) return 'DECLINED';
    if (status === STATUS_APROVADO && detalhe === DETALHE_CREDITADO) {
      return 'AUTHORIZED';
    }
    if (temDesafio) return 'CHALLENGE';
    return 'IN_PROCESS';
  }

  /**
   * O bloco de desafio, quando ele existe E esta completo.
   *
   * Sem `external_resource_url` nao ha para onde mandar o navegador, e devolver
   * um desafio pela metade produziria uma tela de autenticacao vazia. Nesse
   * caso o retorno e `null` e o pagamento cai em `IN_PROCESS` — que e a
   * verdade: o provedor nao decidiu e nos nao temos como ajudar a decidir.
   */
  private desafioDe(
    corpo: Record<string, unknown>,
  ): CardOnlineCharge['challenge'] {
    const info = objeto(corpo.three_ds_info);
    const url = texto(info?.external_resource_url);
    if (!url) return null;
    return { externalResourceUrl: url, creq: texto(info?.creq) };
  }

  /**
   * O QUE SABEMOS sobre a autenticacao — e so isso.
   *
   * O provedor nao publica um campo de status do 3-D Secure na resposta do
   * pagamento; o que existe sao dois sinais indiretos. Preencher este campo
   * com um valor inventado seria pior que deixa-lo nulo: ele vai para uma
   * coluna que alguem vai ler durante uma disputa de chargeback, onde a
   * pergunta e literalmente "houve autenticacao?".
   */
  private statusDoTresDS(
    outcome: CardOnlineOutcome,
    detalhe: string | null,
  ): string | null {
    if (outcome === 'CHALLENGE') return 'CHALLENGE_REQUIRED';
    if (detalhe === 'cc_rejected_3ds_challenge') return 'CHALLENGE_FAILED';
    if (detalhe === 'cc_rejected_3ds_mandatory') return 'CHALLENGE_REQUIRED';
    return null;
  }

  /**
   * Traduz a recusa do provedor SEM ecoar o corpo.
   *
   * Corpo de erro de gateway de pagamento carrega dado do pagador e, em alguns
   * casos, eco de cabecalho. Sobe o codigo e a classificacao; o detalhe fica no
   * provedor, onde ja esta.
   */
  private recusa(code: string, response: HttpResponse): Error {
    if (
      code === 'MERCADOPAGO_CARD_CHARGE_FAILED' &&
      isMercadoPagoPaymentMethodUnresolved(response)
    ) {
      return new PaymentMethodUnresolvedError();
    }
    if (
      code === 'MERCADOPAGO_CARD_CHARGE_FAILED' &&
      !hasMercadoPagoPaymentMethodCause(response.body) &&
      isMercadoPagoAccountMismatch(response)
    ) {
      return new PaymentAccountMismatchError();
    }
    /*
     * 401/403 nao e "provedor fora do ar": e o lojista tendo revogado a
     * autorizacao no painel dele. Retentar nao resolve, e marcar a filial como
     * quebrada assusta a toa — o certo e mandar refazer o vinculo, que e um
     * clique. A excecao e a mesma que o registry lanca, para que quem trata nao
     * precise saber se a revogacao foi descoberta antes ou durante a cobranca.
     */
    if (response.status === 401 || response.status === 403) {
      return cardOnlineUnavailable('ACCOUNT_REVOKED');
    }

    const corpo = objeto(response.body);
    const mpCode = corpo ? texto(corpo.error) : null;
    const erro = new IntegrationAdapterError(
      code,
      `Provedor recusou com HTTP ${response.status}${
        mpCode ? ` (${mpCode})` : ''
      }.`,
      response.status >= 500 || response.status === 429,
    );
    /*
     * OS CODIGOS DE `cause[]` SAO O PROVEDOR NOMEANDO O CAMPO RECUSADO — e
     * jogar isso fora ja custou um dia de diagnostico: um 400 (bad_request) de
     * producao chegou ao log so como fingerprint, sem dizer SE o defeito era
     * token, parcela, CPF ou valor. So os codigos viajam (sem `description` e
     * sem `data`, que podem carregar eco do payload); quem loga decide exibir.
     */
    erro.providerCauses = mercadoPagoErrorCauses(corpo);
    // O status viaja junto porque `recusaComprovadaNaCriacao` so aceita o 400
    // de validacao como prova de que nenhum pagamento nasceu: 404, 408 e 409
    // tambem chegam aqui como nao retentaveis (revisao de pagamento da R3, m2).
    erro.httpStatus = response.status;
    return erro;
  }
}
