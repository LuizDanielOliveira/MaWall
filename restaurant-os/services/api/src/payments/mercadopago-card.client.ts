/**
 * ADAPTER DE CARTAO DO MERCADO PAGO — token-only, na conta DO RESTAURANTE.
 *
 * O QUE ESTE ARQUIVO NAO TEM, e e a caracteristica que importa: nenhum campo
 * de portador. Nao ha `number`, nao ha `expMonth`, nao ha `securityCode`, nao
 * ha `holder`. O que entra e um `cardToken` que o SDK do provedor emitiu
 * DENTRO do navegador, contra a chave publica da conta que recebe, e que so o
 * provedor consegue trocar por um cartao. O PAN nunca existe deste lado — nao
 * em variavel, nao em log, nao em corpo de requisicao — e e exatamente isso
 * que mantem a empresa FORA do escopo do PCI-DSS.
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
 * `mercadopago.client.ts` abre dizendo "medido contra a API em 25/08/2026,
 * conta de producao". ESTE arquivo nao pode dizer isso, e escrever a mesma
 * frase por simetria seria a pior coisa que este comentario poderia fazer.
 *
 * O trilho de cartao esta atras de `BLK-CARD-001` (docs/program/blockers.md),
 * que e `BLOCKED_EXTERNAL_CONTRACT` com dono Owner/Payments/Legal: aprovar
 * provider e modelo, KYC, 3DS, antifraude e escopo PCI e decisao humana que
 * ainda nao foi tomada. Sem ela nao ha conta habilitada para cobrar cartao, e
 * portanto nao ha como medir. O proprio registro do bloqueio nomeia o trabalho
 * que ele autoriza mesmo assim: "adapter token-only e fake" — que e este
 * arquivo e o dubla de teste ao lado dele.
 *
 * Logo: o mapeamento abaixo e escrito contra o contrato PUBLICADO do provedor,
 * e nao contra uma resposta observada. Onde o contrato publicado e ambiguo, o
 * codigo FALHA FECHADO (nao afirma pago, nao afirma recusado) em vez de
 * escolher. A homologacao que destrava BLK-CARD-001 e quem promove qualquer
 * uma destas linhas de "documentado" para "medido"; ate la, `PUBLIC_CARD_ONLINE`
 * resolve `false` em producao e nada disto executa contra dinheiro real.
 * ---------------------------------------------------------------------------
 */

import {
  IntegrationAdapterError,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  cardOnlineUnavailable,
  type CardDeclineReason,
  type CardOnlineCharge,
  type CardOnlineChargeInput,
  type CardOnlineOutcome,
  type CardOnlinePortrait,
  type CardOnlineProvider,
} from './card-online-provider.port';
import {
  centavosParaReais,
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
 */
const CARD_DECLINE_MESSAGES: Record<CardDeclineReason, string> = {
  INSUFFICIENT_FUNDS:
    'O cartão não tem limite disponível para este valor. Tente outro cartão ou outra forma de pagamento.',
  CARD_DATA:
    'Confira os dados do cartão (número, validade e código de segurança) e tente novamente.',
  AUTHENTICATION:
    'A verificação com o banco emissor não foi concluída. Refaça o pagamento e conclua a confirmação no aplicativo do seu banco.',
  ANTIFRAUD:
    'Não foi possível concluir a compra com este cartão. Use outro cartão ou outra forma de pagamento.',
  ISSUER_UNAVAILABLE:
    'O banco emissor não respondeu a tempo. Tente novamente em alguns minutos ou use outra forma de pagamento.',
  CALL_ISSUER:
    'O banco precisa liberar esta compra. Autorize no aplicativo do banco ou ligue para o número do verso do cartão e tente de novo.',
  GENERIC:
    'Não foi possível concluir o pagamento com este cartão. Tente outro cartão ou outra forma de pagamento.',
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
  ): { first_name: string; last_name: string } | null {
    const limpo = (nome ?? '').trim().replace(/\s+/gu, ' ');
    if (!limpo) return null;
    const espaco = limpo.indexOf(' ');
    if (espaco < 0) return { first_name: limpo, last_name: limpo };
    return {
      first_name: limpo.slice(0, espaco),
      last_name: limpo.slice(espaco + 1),
    };
  }

  async createCardCharge(
    input: CardOnlineChargeInput,
  ): Promise<CardOnlineCharge> {
    const response = await this.http.request({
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
         * O DESAFIO DO EMISSOR PRECISA SER PEDIDO — e nao era.
         *
         * Sem este campo o provedor assume `three_d_secure_mode: 'not_supported'`,
         * e "nao suportado" nao significa "sem 3DS": significa que o antifraude
         * NAO TEM PARA ONDE ESCALAR. Diante de uma compra que ele considera de
         * risco, a unica saida que sobra e recusar — `cc_rejected_high_risk`,
         * que foi exatamente o que a primeira cobranca real desta loja recebeu.
         *
         * Toda a maquinaria do desafio ja existia deste lado antes deste campo:
         * `desfecho()` le `pending_challenge`, `desafioDe()` monta o bloco, a
         * porta carrega `challenge`, e a vitrine tem tela para ele. Estava tudo
         * pronto e nada podia disparar, porque nos nunca pedimos. E o mesmo
         * desenho de defeito da regra do perfil de dispositivo: a peca inteira
         * construida e o interruptor desligado.
         *
         * `optional` E NAO `mandatory`, e a diferenca e dinheiro. Em `optional`
         * o desafio so aparece quando o provedor julga necessario — a compra de
         * baixo risco segue direto, sem passo a mais. Em `mandatory` TODA compra
         * ganharia uma tela do banco no meio, o que troca uma recusa ocasional
         * por atrito permanente em cima de quem ja ia pagar.
         *
         * O QUE MUDA NO RESULTADO: parte do que hoje volta `rejected` passa a
         * voltar `pending_challenge` com uma URL do emissor. Isso e uma venda
         * que estava perdida virando uma venda que depende do cliente confirmar
         * — e o ticket continua RETIDO ate a liquidacao, entao a loja nunca
         * separa comida por causa de um desafio que ninguem respondeu.
         */
        three_d_secure_mode: 'optional',
        notification_url: this.credential.notificationUrl,
        payer: {
          email: input.payerEmail,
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
         * O QUE ESTA SENDO COMPRADO — documentado pelo provedor como fator de
         * aprovacao, e a razao e concreta: uma cobranca sem item e
         * indistinguivel de um teste de cartao. Com os itens, o antifraude ve
         * um pedido de comida com preco coerente.
         *
         * Omitido inteiro quando nao ha item, em vez de um array vazio: `items:
         * []` afirma "esta compra nao tem itens", que e falso e pior que o
         * silencio.
         */
        ...(input.items?.length
          ? {
              additional_info: {
                items: input.items.map((item, indice) => ({
                  id: String(indice + 1),
                  title: item.title.slice(0, 256),
                  quantity: item.quantity,
                  unit_price: centavosParaReais(item.unitPriceCents),
                })),
                ...(this.nomeDoPagador(input.buyerName)
                  ? { payer: this.nomeDoPagador(input.buyerName) }
                  : {}),
              },
            }
          : {}),
      }),
    });

    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CARD_CHARGE_FAILED', response);
    }
    const corpo = exigeCorpo(response, 'MERCADOPAGO_CARD_CHARGE_MALFORMED');

    /*
     * O accountRef vem da RESPOSTA e nao da credencial guardada — mesma
     * doutrina de `createPixCharge`, e aqui ela vale ainda mais.
     *
     * Se a credencial de uma filial for trocada pela de outra (erro de
     * migracao, vinculo refeito no lugar errado, copia no cofre), o campo
     * guardado continuaria dizendo o que esperavamos enquanto a venda iria
     * para outro lugar. `collector_id` e o provedor dizendo de QUEM e a conta
     * que acabou de receber. Quem confere, confere contra a resposta.
     */
    const collector = corpo.collector_id;
    const contaQueRecebeu =
      typeof collector === 'number' || typeof collector === 'string'
        ? String(collector)
        : null;
    if (!contaQueRecebeu) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CARD_WITHOUT_COLLECTOR',
        'Provedor nao informou a conta que recebe.',
        true,
      );
    }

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
      accountRef: contaQueRecebeu,
    };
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
    return new IntegrationAdapterError(
      code,
      `Provedor recusou com HTTP ${response.status}${
        mpCode ? ` (${mpCode})` : ''
      }.`,
      response.status >= 500 || response.status === 429,
    );
  }
}
