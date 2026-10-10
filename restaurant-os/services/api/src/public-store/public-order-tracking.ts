import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  PaymentChargeStatus,
  PublicOrderTicketStatus,
  RefundIntentOutcome,
  RefundIntentStatus,
} from '@prisma/client';
import { sanitizeText } from './sanitize';

/**
 * A JORNADA QUE O CLIENTE VÊ — e a allow-list do que atravessa a fronteira.
 *
 * Módulo PURO de propósito: entra um retrato do que o banco disse, sai o corpo
 * do `GET /t/:token`. Sem Prisma, sem Nest, sem `Date.now()`. O motivo não é
 * elegância — é que este é o único ponto onde o domínio interno (o `Order` da
 * cozinha, a `DeliveryOrder` da Central) encosta numa resposta anônima. Com a
 * tradução espalhada pelo controller, a próxima refatoração que "só" acrescenta
 * um `select` vaza endereço, telefone do entregador ou id interno para um link
 * que circula em grupo de família. Aqui o vazamento tem de ser escrito à mão,
 * dentro de um tipo fechado, e o teste de conjunto exato quebra na hora.
 *
 * A ALLOW-LIST É ESTE ARQUIVO. `PublicTrackingView` tem treze campos e o
 * mapeador é a única fábrica deles. O que NÃO sai, e por quê:
 *
 *   - nome/telefone/placa do entregador → o link é compartilhado; rastrear
 *     pessoa exige política de privacidade que não começou;
 *   - endereço e coordenada → quem tem o link passaria a saber onde mora quem
 *     pediu, e o cliente já sabe o próprio endereço;
 *   - id interno do pedido e nome do operador → nada disso ajuda quem espera
 *     comida, e os dois são munição para engenharia social contra a loja.
 *
 * Sem mapa e sem geometria nesta primeira passada: a decisão está registrada em
 * `docs/plano-link-publico.md` (§8.2/K3) e é do dono, não de quem implementa.
 */

/**
 * O VOCABULÁRIO PÚBLICO. Sete degraus mais três desfechos.
 *
 * Os degraus são os do plano (§B2): o cliente sente `PRONTO` — principalmente
 * na retirada, onde ele é quem vai buscar. A modalidade decide a palavra do
 * quarto degrau (`PRONTO` na entrega, `PRONTO_PARA_RETIRAR` no balcão) e a
 * retirada termina ali.
 *
 * OS TRÊS DESFECHOS, E NÃO UM. O plano lista só `RECUSADO`, porque olhou o
 * caminho feliz e a recusa. O dado produz mais dois estados terminais hoje, e
 * colapsá-los em `RECUSADO` faria a tela mentir de um jeito caro:
 *
 *   - `EXPIRADO` é o ticket que ninguém revisou em 6 h. Dizer "a loja não pôde
 *     aceitar" nesse caso afirma uma decisão que não houve — e a frase de cada
 *     um manda o cliente fazer coisas diferentes (esperar contato x pedir de
 *     novo);
 *   - `CANCELADO` é o pedido interno cancelado depois do aceite. Sem ele a tela
 *     ficaria parada em "em preparo" para sempre, que é exatamente o defeito
 *     que o §B3 existe para fechar do lado da recusa. Desde a §C3a ele tem uma
 *     SEGUNDA origem, e nenhuma das duas e a loja recusando: a desistencia do
 *     proprio cliente antes da revisao — ver `CANCELADO_PELO_CLIENTE`.
 */
export const JOURNEY_STEPS = [
  'PENDING_REVIEW',
  'ACEITO',
  'EM_PREPARO',
  'PRONTO',
  'PRONTO_PARA_RETIRAR',
  'SAIU_PARA_ENTREGA',
  'ENTREGUE',
  'RECUSADO',
  'EXPIRADO',
  'CANCELADO',
] as const;

export type JourneyStep = (typeof JOURNEY_STEPS)[number];

/**
 * QUEM CONSTA COMO REVISOR QUANDO QUEM DESISTIU FOI O CLIENTE (C3a).
 *
 * `reviewedBy` e texto livre e ja carrega um sentinela do mesmo tipo
 * (`auto-accept`, do aceite automatico), entao gravar o portador do token aqui
 * nao inventa um usuario que nao existe: quem auditar ve que a decisao foi do
 * cliente em vez de encontrar o campo vazio e ter de adivinhar. `reviewedBy` de
 * operador e sempre um UUID, entao nao ha colisao possivel.
 *
 * O QUE ELE NAO DECIDE MAIS: o desfecho. Quem diz que o ticket foi cancelado e
 * `PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER`, valor proprio no enum. A
 * versao anterior desta frente gravava `REJECTED` com esta marca, e o defeito
 * so aparece fora do recorte do storefront: `alerts-engine.service.ts` conta
 * `REJECTED` como "a loja recusou" e dispara alerta pela TAXA DE RECUSA — toda
 * desistencia de cliente engordava a taxa e o gerente levava alerta numa noite
 * em que nao errou nada. Com valor proprio, o contador exclui a desistencia por
 * CONSTRUCAO, sem filtro novo em lugar nenhum.
 */
export const CANCELADO_PELO_CLIENTE = 'customer-cancel';

/**
 * O que fica gravado em `rejectReason` no cancelamento do cliente.
 *
 * NAO viaja para a tela do cliente (a projecao so devolve `rejectReason` no
 * desfecho `RECUSADO`); existe para a fila do operador, que le a mesma coluna.
 * Sem a frase, o ticket sumiria da caixa de entrada como "recusado" sem motivo
 * nenhum e o proximo turno procuraria o colega que recusou em silencio.
 */
export const MOTIVO_CANCELAMENTO_DO_CLIENTE =
  'Cancelado pelo cliente pelo link, antes da revisao da loja';

/**
 * QUEM CONSTA COMO REVISOR QUANDO NINGUEM REVISOU — o pedido retido que nao
 * conseguiu nascer cobravel.
 *
 * Acontece quando a filial exige pagamento antes e o provedor recusou emitir o
 * QR. O ticket ja passou pelo commit, entao nao ha transacao para abortar: ele
 * e recusado logo em seguida, e o cliente recebe o erro na mesma resposta.
 *
 * Sentinela proprio ao lado de `auto-accept` e `customer-cancel` pelo mesmo
 * motivo dos dois: `reviewedBy` vazio obriga o proximo turno a procurar o
 * colega que recusou em silencio, e aqui nao houve colega nenhum.
 */
export const SEM_COBRANCA = 'no-charge';

/**
 * O que fica gravado em `rejectReason` quando o QR nao pode ser emitido.
 *
 * NAO viaja para a tela do cliente — ele ja leu "tente enviar o pedido de
 * novo", que e o que ele precisa FAZER. Esta frase e para quem abrir a lista de
 * recusados e precisar entender por que uma sequencia delas apareceu numa noite
 * em que ninguem recusou nada: o provedor de pagamento e que estava fora.
 */
export const MOTIVO_SEM_COBRANCA =
  'Recusado automaticamente: a cobranca do pre-pagamento nao pode ser emitida';

/** Janela prometida, em ISO-8601. Duas pontas ou nenhuma. */
export type PromisedWindow = { from: string; to: string };

/**
 * O PAGAMENTO ONLINE na língua do cliente. Quatro palavras, e cada uma manda
 * fazer uma coisa diferente: esperar, nada, pagar de novo, conferir a volta do
 * dinheiro. O ledger interno tem seis estados e mais um jornal de estorno —
 * nada disso atravessa: `SETTLED` é "pago" para quem pediu, e a diferença entre
 * pago e conciliado é problema do caixa, não de quem está com fome.
 *
 * `CARD_REFUSED` (onda R4, 03/10/2026) é a quinta, e só sai para quem pediu
 * por ela (`emitCardRefused`, ver `readPublicTrackingPaymentView`): o cartão
 * foi recusado — pelo emissor ou pelo provedor na criação — e nada foi
 * cobrado. Antes ela caía em `EXPIRED`, e a tela de quem perdeu a resposta 402
 * dizia "o prazo de pagamento terminou" sobre um cartão que ninguém deixou
 * vencer (revisão de pagamento da R3, N4).
 */
export type PublicPaymentStatus =
  | 'PENDING'
  | 'PAID'
  | 'REFUND_PENDING'
  | 'EXPIRED'
  | 'REFUNDED'
  | 'CARD_REFUSED';

/**
 * O corpo historico do `GET /t/:token`. Treze campos, nem um a mais — e desde
 * a Loja App v5 (29/09/2026) um bloco OPCIONAL de onze chaves
 * (`PublicTrackingV5Keys`) que so e anexado quando o interruptor D30 esta
 * ligado; com ele desligado, o corpo continua sendo exatamente estes treze.
 */
export type PublicTrackingView = {
  journeyStep: JourneyStep;
  /** Modalidade publica fechada; nunca exponha o enum interno inteiro. */
  fulfillment: 'PICKUP' | 'DELIVERY';
  promisedWindow: PromisedWindow | null;
  totalCents: number;
  placedAt: string;
  serverNow: string;
  rejectReason: string | null;
  /** `null` quando o pedido não tem cobrança online — o caso comum. */
  paymentStatus: PublicPaymentStatus | null;
  /**
   * A LOJA AINDA NAO RECEBEU ESTE PEDIDO, porque ele ainda nao foi pago.
   *
   * POR QUE ISTO NAO E UM DEGRAU NOVO DA JORNADA. `journeyStep` e um enum
   * fechado que a vitrine valida item a item: um valor novo derruba a tela de
   * quem esta com a aba aberta desde antes do deploy — e quem esta com a aba
   * aberta e exatamente quem acabou de pedir. Um booleano novo, ao contrario, e
   * ignorado em silencio por uma tela antiga, que continua mostrando o que
   * mostrava.
   *
   * E `PENDING_REVIEW` continua sendo a verdade sobre o TICKET: ninguem da loja
   * revisou este pedido. O que este campo acrescenta e outra coisa — que
   * ninguem da loja pode revisar ainda, porque ele nem chegou la.
   *
   * `false` para a esmagadora maioria dos pedidos, inclusive os que pagam Pix
   * online numa filial que nao exige pagamento antes: naqueles a loja recebeu o
   * pedido na hora, e o QR e uma conveniencia.
   */
  awaitingPayment: boolean;
  /**
   * O QUE FALTA PARA PAGAR — presente so enquanto ainda ha o que pagar.
   *
   * ESTE CAMPO E O QUE FAZ O F5 FUNCIONAR. O copia-e-cola vivia so na resposta
   * do POST, na memoria da aba que enviou o pedido; quem fechasse a aba,
   * trocasse de aparelho ou recarregasse via "aguardando pagamento" sem nada
   * para pagar, e o pedido morria na expiracao. Com a retencao do metodo online
   * virando invariante em 01/09/2026, isso deixou de ser um incomodo e virou
   * venda perdida por construcao: nenhum pedido online chega a loja sem pagar.
   *
   * `null` na esmagadora maioria dos pedidos — pagamento na porta, cartao (que
   * nao tem QR), e todo pedido ja pago ou ja decidido. So aparece onde ha uma
   * cobranca Pix viva sobre um pedido que ainda espera pagamento.
   *
   * NAO E SEGREDO NOVO. Quem tem o link ja ve o total, a modalidade e o estado
   * do pedido; o copia-e-cola serve para PAGAR aquele pedido, e o pior que
   * alguem com o link pode fazer com ele e pagar a conta de outra pessoa. O
   * `providerChargeId`, o valor da cobranca e o `settleError` continuam do lado
   * de dentro — o cliente precisa saber como pagar, nao com que provedor a loja
   * trabalha.
   */
  paymentAction: {
    /** Copia-e-cola do Pix. */
    qrCodeText: string;
    /** `null` quando o provedor nao devolve imagem. */
    qrCodeImageUrl: string | null;
    /** ISO. Depois disto o QR nao serve mais, e a tela precisa dizer isso. */
    expiresAt: string;
  } | null;
  /**
   * O NUMERO DO PEDIDO na lingua do balcao ("Pedido #2534") — o mesmo `code`
   * curto que a cozinha grita e o entregador confere. `null` antes do aceite,
   * porque so o pedido interno o tem; a tela cai no titulo de estado.
   *
   * PODE atravessar a fronteira anonima: e um codigo curto gerado pela casa,
   * sem PII, e quem pergunta ja possui o token — que e o verdadeiro segredo.
   * O id interno continua proibido; este campo existe exatamente para a tela
   * nunca precisar dele.
   */
  displayCode: string | null;
  /**
   * PARA QUANDO o pedido foi agendado, em ISO. `null` e o pedido de sempre.
   *
   * POR QUE ELE ATRAVESSA A FRONTEIRA (29/08/2026). Ate aqui o agendamento
   * vivia SO na memoria de quem acabou de enviar — `DoneScreen` o recebia como
   * prop de sessao. Quem reabria o link no celular do marido, ou depois de
   * fechar a aba, via um pedido que dizia "confirmando com a loja" e nao dizia
   * PARA QUANDO. O link de acompanhamento existe justamente para circular e
   * sobreviver ao aparelho; um campo que morre no `reload` nao cumpre isso.
   *
   * PASSA NA REGRA DA ALLOW-LIST. Nao e PII e nao e identificador: e uma hora
   * que o proprio cliente escolheu e ja leu na tela de envio. Quem tem o link
   * ja sabe o pedido inteiro — saber que ele e para as 20:30 nao acrescenta
   * poder nenhum a quem nao deveria te-lo.
   *
   * NAO E UM DEGRAU NOVO, pelo mesmo motivo de `awaitingPayment`: `journeyStep`
   * e enum fechado que a vitrine valida item a item, e um valor novo derruba a
   * tela de quem esta com a aba aberta desde antes do deploy. Um campo novo e
   * ignorado em silencio por uma tela antiga.
   */
  scheduledFor: string | null;
  /**
   * O CODIGO DA PORTA, para o cliente ler em voz alta quando o motoboy chegar.
   *
   * `null` na esmagadora maioria dos pedidos, e por tres motivos diferentes que
   * a tela nao precisa distinguir: a entrega nao exige codigo (pago no
   * aplicativo, ou abaixo de R$ 100,00 na porta), o pedido e de retirada, ou o
   * codigo JA foi usado — conferido pelo motoboy ou liberado pela loja.
   *
   * SO APARECE EM `SAIU_PARA_ENTREGA`, e a janela curta e deliberada. O link
   * de acompanhamento circula em grupo de familia; um codigo publicado desde o
   * aceite fica horas legivel para todo mundo que recebeu o print, e nesse
   * intervalo ele nao protege nada — ninguem esta na porta. Da saida ate a
   * baixa, quem tem o link e quem esta esperando a comida.
   *
   * E ELE SOME DEPOIS DE GASTO. Um codigo ja conferido continuar na tela
   * ensinaria o cliente a ditar um numero que o servidor vai recusar, e a
   * recusa pareceria defeito do sistema na porta do predio.
   *
   * POR QUE NAO E UM DEGRAU NOVO DA JORNADA, pelo mesmo motivo de
   * `awaitingPayment` e `scheduledFor`: `journeyStep` e enum fechado que a
   * vitrine valida item a item, e um valor novo derruba a tela de quem esta
   * com a aba aberta desde antes do deploy. Um campo novo e ignorado em
   * silencio por uma tela antiga, que continua mostrando o que mostrava.
   */
  deliveryCode: string | null;
};

/**
 * AS ONZE CHAVES DA LOJA APP V5 (29/09/2026, plano 09-plan-v1 §3.2 / D14 /
 * D30). Todas OPCIONAIS no contrato do cliente (`allowedKeys` tolerante em
 * `apps/menu/src/public-response-schemas.ts`): ausente = a API e velha ou a
 * emissao ainda esta desligada, e a tela continua mostrando o que mostrava.
 *
 * O QUE ATRAVESSA, E O QUE FICA:
 *
 *   - marcos (`acceptedAt`, `readyAt`, `dispatchedAt`, `deliveredAt`): horas,
 *     sem nome de quem fez;
 *   - `items`: nome, quantidade e preco unitario — NUNCA a observacao do item
 *     ("deixe com a vizinha Maria", codigo do portao) — S-04 (5);
 *   - `courier`: primeiro nome e tipo de veiculo — NUNCA placa, telefone,
 *     documento ou foto — S-04 (3). So chega aqui quando o DONO ligou
 *     `publicTrackingShowsCourier` E o TRABALHADOR consentiu no portal dele
 *     (`Courier.shareWithCustomersConsentVersion`); quem monta o retrato e que
 *     decide isso, e a projecao publica o que recebeu;
 *   - `courierPosition`: so no degrau `SAIU_PARA_ENTREGA`, so quando ESTE
 *     pedido e a proxima parada da corrida (a corrida tem varias, e a posicao
 *     na parada de outro cliente entregaria o endereco dele), so quando a
 *     leitura e FRESCA (ate 120 s) e arredondada a 4 casas — S-04 (2);
 *   - `mapImageUrl`: imagem estatica com LOJA + ENTREGADOR, nunca o destino
 *     (`tracking-map.ts`); a casa do cliente e desenhada pela tela a partir
 *     da coordenada que so o aparelho que pediu tem — S-04 (1)/(4);
 *   - `review`: a nota que o proprio cliente deu, para a tela nao pedir duas
 *     vezes;
 *   - `serviceMode`/`tableLabel`: pedido na mesa (1c) — a etiqueta da mesa,
 *     nunca o id.
 *
 *   E NAO EXISTE `destination`: quem tem o link passaria a saber onde mora
 *   quem pediu. A prova negativa mora em `public-order-tracking.spec.ts`.
 */
export type PublicTrackingV5Keys = {
  acceptedAt: string | null;
  readyAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  items: Array<{ name: string; quantity: number; unitCents: number }> | null;
  courier: { firstName: string; vehicle: string } | null;
  courierPosition: { latitude: number; longitude: number; at: string } | null;
  mapImageUrl: string | null;
  review: { rating: number } | null;
  serviceMode: 'TABLE' | null;
  tableLabel: string | null;
};

/** Frescor maximo da posicao do entregador publicada ao cliente (S-04). */
export const COURIER_POSITION_FRESH_MS = 120_000;

/**
 * O retrato ADICIONAL da Loja App v5, montado por quem le o banco
 * (`TrackingV5EnrichmentService`) e entregue a projecao ja filtrado pelas
 * configuracoes da filial e pelo consentimento do entregador. Tudo opcional e
 * tudo `null`-avel: a projecao nunca inventa um dado que o retrato nao trouxe.
 */
export type TrackingV5Snapshot = {
  /** Linhas do `itemsSnapshot`, SEM `note`. `null` = filial nao mostra itens. */
  items?: Array<{ name: string; quantity: number; unitCents: number }> | null;
  /** Ultimo item pronto na praca (`OrderItem.readyAt` maximo). */
  readyAt?: Date | null;
  /** Conclusao da retirada/mesa, quando nao ha corrida que diga a hora. */
  concludedAt?: Date | null;
  /**
   * Os marcos da corrida lidos pelo enriquecimento. So valem quando o retrato
   * base (`delivery`) nao os trouxe — o controller historico nao os seleciona.
   */
  dispatchedAt?: Date | null;
  deliveredAt?: Date | null;
  /** `null` = dono desligou, entregador nao consentiu ou nao ha entregador. */
  courier?: { firstName: string; vehicle: string } | null;
  /** Ultima posicao conhecida do entregador, CRUA (a projecao filtra). */
  courierPosition?: { latitude: number; longitude: number; at: Date } | null;
  /** ESTE pedido e a proxima parada da corrida? Falso por padrao. */
  isCurrentStop?: boolean;
  /** URL ja construida por `tracking-map.ts`; `null` = mapa desligado/teto. */
  mapImageUrl?: string | null;
  review?: { rating: number } | null;
  /** So preenchido quando o ticket nasceu de uma mesa (o enriquecimento le `tableId`). */
  table?: { label: string } | null;
};

/**
 * O retrato que o controller lê do banco. Cada peça é opcional porque cada uma
 * pode legitimamente não existir: ticket não aceito não tem `Order`; retirada
 * não tem corrida; e entrega aceita sem coordenada confirmada TAMBÉM não tem
 * corrida (o furo A1 do plano) — a jornada precisa continuar honesta nos três
 * casos, em vez de travar esperando uma linha que nunca vai nascer.
 */
export type TrackingSnapshot = {
  ticket: {
    status: PublicOrderTicketStatus;
    channel: OrderChannel;
    totalCents: number;
    createdAt: Date;
    reviewedAt: Date | null;
    rejectReason: string | null;
    /**
     * Quando a loja recebeu o pedido. `null` = ainda nao recebeu, e a unica
     * causa disso e pre-pagamento pendente numa filial que exige pagar antes.
     *
     * OPCIONAL na assinatura para nao quebrar os construtores de retrato que
     * existiam antes desta coluna — e ausente significa RECEBIDO, que e a
     * verdade historica: ate esta frente, todo pedido chegava a loja no
     * instante em que era gravado.
     */
    releasedToStoreAt?: Date | null;
    /**
     * A hora agendada, quando o pedido tem uma.
     *
     * OPCIONAL pelo mesmo motivo de `releasedToStoreAt`: os construtores de
     * retrato anteriores a este campo nao o carregam, e ausente significa "para
     * agora" — a verdade de todo pedido que existia antes de D2.
     */
    scheduledFor?: Date | null;
    /**
     * A mesa, quando o pedido nasceu do QR (1c). Opcional pelo mesmo motivo
     * dos irmaos: retratos antigos nao a carregam, e ausente = nao e mesa.
     */
    tableId?: string | null;
  };
  order: {
    status: OrderStatus;
    /**
     * O codigo curto do balcao ("2534"). Opcional pelo mesmo motivo do prazo:
     * construtores de retrato anteriores a esta coluna nao o carregam, e
     * ausente vira `displayCode: null` — a tela cai no titulo de estado.
     */
    code?: string | null;
    /**
     * O PRAZO DA RETIRADA congelado no aceite (§A3).
     *
     * Opcional porque o retrato de um ticket ainda nao aceito nao tem pedido
     * nenhum, e porque pedido de ENTREGA nao usa esta coluna: a promessa dele
     * mora na corrida. Quando existe, vence a faixa de preparo — ver
     * `promisedWindowOf`.
     *
     * `Order.promisedAt` NAO entra: la `null` significa "para agora" e um valor
     * significa hora AGENDADA, e nada disso decide a janela que o cliente le.
     */
    promisedDeadlineAt?: Date | null;
  } | null;
  delivery: {
    status: DeliveryStatus;
    promisedAt: Date | null;
    promisedDeadlineAt: Date | null;
    /**
     * O codigo sorteado no despacho, quando esta entrega exige um.
     *
     * OPCIONAL na assinatura pelo mesmo motivo de `releasedToStoreAt` e
     * `scheduledFor`: os construtores de retrato anteriores a esta coluna nao
     * a carregam, e ausente significa "esta entrega nao tem codigo" — a
     * verdade historica de toda entrega criada antes desta frente.
     */
    deliveryCode?: string | null;
    /** Quando o motoboy acertou o codigo. Gasto, some da tela do cliente. */
    deliveryCodeVerifiedAt?: Date | null;
    /** Quando a loja liberou sem o codigo. Gasto tambem, pelo mesmo motivo. */
    deliveryCodeWaivedAt?: Date | null;
    /** Os dois marcos da corrida (v5). Opcionais: retrato antigo nao os traz. */
    dispatchedAt?: Date | null;
    deliveredAt?: Date | null;
  } | null;
  /** Faixa de preparo da filial, usada quando não há promessa congelada. */
  prepMinutes: { min: number; max: number } | null;
  /** A cobrança do pré-pagamento, quando o pedido teve uma. */
  charge: {
    status: PaymentChargeStatus;
    paidAt: Date | null;
    /*
     * O QR VIAJA ATE AQUI PARA QUE O PEDIDO POSSA SER PAGO DE OUTRO LUGAR.
     *
     * Ate 01/09/2026 o copia-e-cola so existia na resposta do POST, ou seja, na
     * memoria da aba que enviou o pedido. Quem fechasse a aba, trocasse de
     * aparelho ou desse F5 via "aguardando pagamento" e NAO TINHA COMO PAGAR —
     * o pedido morria na expiracao. Isso passou a ser critico no mesmo dia em
     * que a retencao do metodo online virou invariante: antes, uma filial sem
     * `paymentFirst` ainda mandava o pedido para a cozinha e o QR era so
     * conveniencia; agora nenhum pedido online chega a loja sem pagar, entao um
     * QR irrecuperavel e uma venda perdida por construcao.
     *
     * `null` em cobranca de cartao (nao tem QR) e enquanto a fase 2 nao emitiu.
     */
    qrText: string | null;
    qrImageUrl: string | null;
    expiresAt: Date | null;
    /**
     * A cobrança de CARTÃO terminou FAILED por recusa (do emissor ou do
     * provedor na criação), lida do marcador por `cardRefusalReasonOf` no
     * controller — o marcador em si não entra no retrato.
     *
     * OPCIONAL pelo mesmo motivo de `releasedToStoreAt`: os construtores de
     * retrato anteriores a este campo não o carregam, e ausente significa "não
     * sei", que publica o `EXPIRED` de sempre.
     */
    refusedByCard?: boolean;
  } | null;
  /** Journal sanitizado; nenhum recibo ou identificador do PSP atravessa. */
  refundIntent?: {
    status: RefundIntentStatus;
    outcome: RefundIntentOutcome | null;
  } | null;
  /** O retrato da Loja App v5. Ausente = comportamento historico. */
  v5?: TrackingV5Snapshot | null;
};

/** Teto de gravação do motivo (`public-order-inbox.service.ts`), repetido aqui. */
export const REJECT_REASON_MAX = 280;

/**
 * Como a projecao decide o que emitir. `emitV5Keys` e o interruptor de D30;
 * quem o liga e `emitsTrackingV5Keys`, nunca a projecao (que nao le relogio
 * nem ambiente).
 */
export type ProjectPublicTrackingOptions = {
  emitV5Keys?: boolean;
  /**
   * O cliente declarou que o parser dele aceita `CARD_REFUSED` em
   * `paymentStatus`. Sem isso a cobrança recusada continua `EXPIRED`: o enum é
   * FECHADO na loja (`schemas:paymentStatus`), e um valor novo derruba a
   * resposta inteira de quem está com a aba antiga aberta.
   */
  emitCardRefused?: boolean;
};

/**
 * A REGRA D30 — quando a API pode comecar a emitir as onze chaves novas.
 *
 * O PROBLEMA QUE ELA FECHA. A tela de acompanhamento do storefront valida a
 * resposta contra `allowedKeys` e recarrega a cada 25 s. Quem estava com a
 * aba aberta ANTES do deploy da loja nova roda o bundle antigo, cuja lista nao
 * conhece `items`, `courier`, `mapImageUrl`...: uma chave nova ali falha a
 * validacao, tres falhas seguidas viram `trackError`, e a tela morre na mao de
 * quem esta esperando comida. Um marcador na requisicao resolveria, mas
 * tocaria `api.track`, que esta congelado (plano §9).
 *
 * A REGRA. A API so emite as chaves novas quando `now >= TRACKING_V5_KEYS_EMIT_AFTER`
 * (ISO-8601, env/setting operada pelo dono), e esse instante e fixado em
 * >= 24 h DEPOIS do ultimo deploy da loja que alargou `allowedKeys` (onda 0
 * registrou o carimbo; a onda 5 repete a conta no evidence). Em 24 h toda aba
 * aberta antes do deploy segura um ticket terminal ou expirado (TTL de 6 h) —
 * nao ha mais bundle antigo consultando pedido vivo.
 *
 * FAIL-CLOSED: variavel ausente, vazia ou com data invalida = NAO emite. A
 * consequencia de errar para o lado do "nao" e a tela antiga continuar
 * funcionando; a de errar para o "sim" e a tela antiga quebrar.
 *
 * PURA, como o resto do arquivo: recebe o texto e o relogio, e por isso o
 * teste prova os tres ramos sem tocar `process.env` nem `Date.now()`.
 */
export function emitsTrackingV5Keys(
  emitAfterIso: string | null | undefined,
  now: Date,
): boolean {
  if (typeof emitAfterIso !== 'string' || emitAfterIso.trim() === '') {
    return false;
  }
  const emitAfter = Date.parse(emitAfterIso.trim());
  if (!Number.isFinite(emitAfter)) return false;
  return now.getTime() >= emitAfter;
}

export function projectPublicTracking(
  snapshot: TrackingSnapshot,
  serverNow: Date = new Date(),
  options: ProjectPublicTrackingOptions = {},
): PublicTrackingView | (PublicTrackingView & PublicTrackingV5Keys) {
  const step = journeyStepOf(snapshot);

  // A ORDEM DAS CHAVES É PARTE DO CONTRATO: a prova do storefront compara
  // `Object.keys(body)` com a lista inteira, e é assim que uma chave nova
  // acrescentada "só para a tela" derruba o teste em vez de estrear em
  // produção.
  //
  // AS CHAVES DA V5 ENTRAM SO COM O INTERRUPTOR (D30, ver `emitsTrackingV5Keys`)
  // e SEMPRE DEPOIS das treze historicas, para que o corpo antigo continue
  // byte-identico quando o interruptor esta desligado — inclusive os campos de
  // pagamento (`paymentStatus`, `awaitingPayment`, `paymentAction`), que o
  // trilho congelado (`payment-rail-freeze.spec.ts`) exige intactos.
  const base: PublicTrackingView = {
    journeyStep: step,
    fulfillment:
      snapshot.ticket.channel === OrderChannel.DELIVERY ? 'DELIVERY' : 'PICKUP',
    promisedWindow: promisedWindowOf(snapshot, step),
    totalCents: snapshot.ticket.totalCents,
    placedAt: snapshot.ticket.createdAt.toISOString(),
    serverNow: serverNow.toISOString(),
    // Só no desfecho que tem motivo. Motivo em pedido aceito seria resto de
    // uma recusa anterior do mesmo ticket aparecendo por baixo do aceite.
    rejectReason:
      step === 'RECUSADO'
        ? publicRejectReason(snapshot.ticket.rejectReason)
        : null,
    paymentStatus: publicPaymentStatus(
      snapshot.charge,
      snapshot.refundIntent ?? null,
      options.emitCardRefused === true,
    ),
    /*
     * `=== null` e nao `!`: ausente (retrato antigo) significa RECEBIDO, e um
     * teste de veracidade transformaria todo pedido de todo construtor antigo
     * em "aguardando pagamento" — inclusive os ja entregues.
     *
     * A comparacao tambem para no desfecho: um ticket recusado, expirado ou
     * cancelado nao esta esperando pagamento nenhum, ainda que tenha morrido
     * sem nunca ter sido liberado. Dizer "aguardando pagamento" ali mandaria o
     * cliente pagar um pedido que nao existe mais.
     */
    awaitingPayment:
      step === 'PENDING_REVIEW' && snapshot.ticket.releasedToStoreAt === null,
    /*
     * AS QUATRO CONDICOES, e cada uma remove um jeito de a tela mentir.
     *
     * ESPERANDO PAGAMENTO — a mesma expressao de `awaitingPayment`, e nao uma
     * segunda leitura dela: mostrar um QR sobre um pedido ja liberado, recusado
     * ou expirado mandaria alguem pagar por comida que ninguem vai fazer.
     *
     * COBRANCA AINDA ABERTA — `PENDING`. Uma cobranca paga, cancelada ou
     * estornada nao tem o que cobrar, e repetir o QR ali convidaria ao pagamento
     * em duplicidade.
     *
     * QR EMITIDO — a fase 2 pode nao ter rodado ainda. Sem esta condicao o
     * campo apareceria como um bloco de pagamento vazio.
     *
     * DENTRO DO PRAZO — o QR morre antes do ticket, de proposito. Depois do
     * vencimento ele nao e so inutil: um pagamento que chega quando o pedido ja
     * expirou transforma o estorno em obrigacao.
     */
    paymentAction:
      step === 'PENDING_REVIEW' &&
      snapshot.ticket.releasedToStoreAt === null &&
      snapshot.charge?.status === PaymentChargeStatus.PENDING &&
      snapshot.charge.qrText &&
      snapshot.charge.expiresAt &&
      snapshot.charge.expiresAt.getTime() > serverNow.getTime()
        ? {
            qrCodeText: snapshot.charge.qrText,
            qrCodeImageUrl: snapshot.charge.qrImageUrl ?? null,
            expiresAt: snapshot.charge.expiresAt.toISOString(),
          }
        : null,
    // Gerado pela casa e curto por construcao; o teto so blinda contra um
    // dado historico fora do padrao virar parede de texto num link anonimo.
    displayCode: snapshot.order?.code?.slice(0, 12) ?? null,
    // `?? null` e nao `?.`: retrato antigo (sem a coluna) e pedido para agora
    // produzem a MESMA resposta, que e a verdade nos dois casos.
    scheduledFor: snapshot.ticket.scheduledFor?.toISOString() ?? null,
    /*
     * AS TRES CONDICOES, e cada uma fecha um jeito de a tela errar.
     *
     * SAIU E NAO CHEGOU — `step === 'SAIU_PARA_ENTREGA'`. Antes disso ninguem
     * esta na porta e o codigo so estaria exposto de graca; depois disso a
     * entrega acabou e um codigo na tela de um pedido entregue nao tem uso
     * nenhum.
     *
     * EXISTE CODIGO — a esmagadora maioria das entregas nao exige um. Sem
     * esta condicao a tela desenharia um bloco vazio em todo pedido que sai.
     *
     * AINDA NAO FOI GASTO — conferido pelo motoboy ou liberado pela loja, o
     * codigo morreu. Continuar mostrando ensinaria o cliente a ditar um numero
     * que o servidor recusa, na porta, com o motoboy esperando.
     */
    deliveryCode:
      step === 'SAIU_PARA_ENTREGA' &&
      snapshot.delivery?.deliveryCode &&
      !snapshot.delivery.deliveryCodeVerifiedAt &&
      !snapshot.delivery.deliveryCodeWaivedAt
        ? snapshot.delivery.deliveryCode
        : null,
  };

  if (!options.emitV5Keys) return base;
  return { ...base, ...projectV5Keys(snapshot, step, serverNow) };
}

/**
 * As onze chaves da v5, na ordem do contrato. Cada `null` abaixo e uma decisao
 * escrita, nao um `undefined` que sobrou: a tela precisa distinguir "a API nao
 * sabe" de "a API sabe que nao ha".
 */
function projectV5Keys(
  snapshot: TrackingSnapshot,
  step: JourneyStep,
  serverNow: Date,
): PublicTrackingV5Keys {
  const v5 = snapshot.v5 ?? {};
  const naRua = step === 'SAIU_PARA_ENTREGA';
  // Mesa pelo ticket (retrato novo) ou pelo enriquecimento (que so preenche
  // `table` quando leu um `tableId`): as duas fontes dizem a mesma coisa.
  const mesa = Boolean(snapshot.ticket.tableId) || Boolean(v5.table);

  return {
    // O aceite e o `reviewedAt` de um ticket ACEITO — no recusado a mesma
    // coluna e a hora da recusa, e publica-la como "aceito as" mentiria.
    acceptedAt:
      snapshot.ticket.status === PublicOrderTicketStatus.ACCEPTED
        ? (snapshot.ticket.reviewedAt?.toISOString() ?? null)
        : null,
    readyAt: v5.readyAt?.toISOString() ?? null,
    dispatchedAt:
      (snapshot.delivery?.dispatchedAt ?? v5.dispatchedAt)?.toISOString() ??
      null,
    // So no desfecho ENTREGUE: uma hora de entrega num pedido em preparo
    // seria o carimbo de uma corrida anterior aparecendo por baixo.
    deliveredAt:
      step === 'ENTREGUE'
        ? ((
            snapshot.delivery?.deliveredAt ??
            v5.deliveredAt ??
            v5.concludedAt ??
            null
          )?.toISOString() ?? null)
        : null,
    // Copiado campo a campo, e nao espalhado: um `note` que chegasse no
    // retrato por engano morreria aqui, no ultimo lugar antes da fronteira.
    items:
      v5.items?.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitCents: item.unitCents,
      })) ?? null,
    // O entregador so importa enquanto esta na rua; antes disso ele nem foi
    // escolhido, e depois a corrida acabou.
    courier:
      naRua && v5.courier
        ? { firstName: v5.courier.firstName, vehicle: v5.courier.vehicle }
        : null,
    courierPosition: publicCourierPosition(v5, naRua, serverNow),
    mapImageUrl: naRua ? (v5.mapImageUrl ?? null) : null,
    review: v5.review ? { rating: v5.review.rating } : null,
    serviceMode: mesa ? 'TABLE' : null,
    tableLabel: mesa ? (v5.table?.label ?? null) : null,
  };
}

/**
 * A POSICAO DO ENTREGADOR, com as tres travas de S-04 (2):
 *
 *   1. so enquanto ESTE pedido esta na rua — no `ENTREGUE` o campo some no
 *      mesmo instante, porque a partir dali a posicao e a do proximo cliente;
 *   2. so quando este pedido e a PROXIMA parada da corrida (`isCurrentStop`):
 *      uma corrida tem varias paradas, e o cliente A vendo a moto parada na
 *      casa do cliente B recebe o endereco de B com carimbo de hora;
 *   3. so quando a leitura e FRESCA (ate `COURIER_POSITION_FRESH_MS`): uma
 *      posicao de vinte minutos atras e o lugar onde o entregador ESTEVE, que
 *      nao ajuda quem espera e ainda desenha um trajeto.
 *
 * E arredondada a 4 casas (~11 m): precisao de rua, nao de porta.
 */
function publicCourierPosition(
  v5: TrackingV5Snapshot,
  naRua: boolean,
  serverNow: Date,
): PublicTrackingV5Keys['courierPosition'] {
  const posicao = v5.courierPosition;
  if (!naRua || !posicao || v5.isCurrentStop !== true) return null;
  if (
    !Number.isFinite(posicao.latitude) ||
    !Number.isFinite(posicao.longitude)
  ) {
    return null;
  }
  const idade = serverNow.getTime() - posicao.at.getTime();
  if (idade < 0 || idade > COURIER_POSITION_FRESH_MS) return null;
  return {
    latitude: arredonda4(posicao.latitude),
    longitude: arredonda4(posicao.longitude),
    at: posicao.at.toISOString(),
  };
}

function arredonda4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * O ESTADO DA COBRANÇA, traduzido para o que o cliente precisa FAZER.
 *
 * `SETTLED` é `PAID`: o dinheiro entrou e a diferença (conciliado com a conta
 * do caixa) não muda nada para quem pediu.
 *
 * `CANCELLED` é o estado ambíguo e por isso `paidAt` decide. Cobrança cancelada
 * DEPOIS de paga é estorno — o dinheiro está voltando, e a tela precisa dizer
 * isso ou o cliente liga achando que perdeu. Cancelada sem nunca ter sido paga
 * é um código morto, e para o cliente é indistinguível de vencido: nos dois
 * casos aquele Pix não serve mais.
 *
 * `FAILED` cai no mesmo balde de vencido pela mesma régua: o que o cliente faz
 * é combinar o pagamento com a loja, não descobrir qual erro o provedor deu.
 * A EXCEÇÃO (R4) é a recusa do cartão, para quem pediu o vocabulário novo
 * (`emitCardRefused`): ali "vencido" é falso — o cartão foi recusado na hora e
 * nada foi cobrado —, e `CARD_REFUSED` diz isso sem dizer POR QUE (o motivo
 * fino fica no 402 e no marcador interno).
 */
export function publicPaymentStatus(
  charge: TrackingSnapshot['charge'],
  refundIntent: TrackingSnapshot['refundIntent'] = null,
  emitCardRefused = false,
): PublicPaymentStatus | null {
  if (!charge) return null;
  if (refundIntent) {
    if (refundIntent.status === RefundIntentStatus.SUCCEEDED) {
      if (refundIntent.outcome === RefundIntentOutcome.REFUNDED)
        return 'REFUNDED';
      if (refundIntent.outcome === RefundIntentOutcome.NOT_CAPTURED)
        return 'EXPIRED';
    }
    // Cancelamento tambem cria intent preventivo para pagamento tardio. O
    // journal pendente nao prova captura nem dinheiro sendo devolvido.
    const paymentConfirmed =
      Boolean(charge.paidAt) ||
      charge.status === PaymentChargeStatus.PAID ||
      charge.status === PaymentChargeStatus.SETTLED;
    return paymentConfirmed ? 'REFUND_PENDING' : 'PENDING';
  }
  switch (charge.status) {
    case PaymentChargeStatus.PAID:
    case PaymentChargeStatus.SETTLED:
      return 'PAID';
    case PaymentChargeStatus.PENDING:
      return 'PENDING';
    case PaymentChargeStatus.CANCELLED:
      return charge.paidAt ? 'REFUNDED' : 'EXPIRED';
    case PaymentChargeStatus.FAILED:
      // `paidAt` nulo de novo, como no CANCELLED: recusa com dinheiro
      // registrado nao existe pelo CAS que grava o FAILED, e se um dia
      // existir, "nada foi cobrado" nao pode ser a frase.
      return emitCardRefused && charge.refusedByCard === true && !charge.paidAt
        ? 'CARD_REFUSED'
        : 'EXPIRED';
    case PaymentChargeStatus.EXPIRED:
      return 'EXPIRED';
    // DISPUTA E CHARGEBACK (10/10/2026). Antes caiam no `default` e viravam
    // EXPIRED, e a tela do cliente dizia "Nada foi cobrado" sobre dinheiro que
    // entrou. Em disputa o valor entrou e esta retido no provedor: para quem
    // pediu, o pagamento existe. Chargeback consumado e dinheiro que voltou ao
    // cliente por forca: para ele, e devolucao.
    case PaymentChargeStatus.DISPUTED:
      return 'PAID';
    case PaymentChargeStatus.CHARGED_BACK:
      return 'REFUNDED';
    default: {
      // Exaustivo de proposito: um estado novo de cobranca tem de decidir aqui
      // o que o cliente le, em vez de cair calado em "nada foi cobrado".
      const naoTratado: never = charge.status;
      return naoTratado;
    }
  }
}

/**
 * Onde o pedido está, na língua do cliente.
 *
 * A ordem das perguntas é a regra: primeiro o que o TICKET decidiu (é ele quem
 * sabe se houve recusa, expiração ou aceite), depois o pedido interno, e a
 * corrida só entra para dizer que a comida saiu da loja.
 */
export function journeyStepOf(snapshot: TrackingSnapshot): JourneyStep {
  const { ticket, order, delivery } = snapshot;

  if (ticket.status === PublicOrderTicketStatus.REJECTED) return 'RECUSADO';
  // DUAS HISTORIAS, DOIS STATUS. Colapsar a desistencia em "RECUSADO" faria a
  // tela dizer "a loja nao pode aceitar" para quem apertou Cancelar — e o
  // cliente ligaria para reclamar de uma recusa que nao houve. O status ja
  // carrega a diferenca, entao nao ha marca nenhuma para ler aqui.
  if (ticket.status === PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER) {
    return 'CANCELADO';
  }
  if (ticket.status === PublicOrderTicketStatus.EXPIRED) return 'EXPIRADO';
  if (ticket.status === PublicOrderTicketStatus.PENDING_REVIEW) {
    return 'PENDING_REVIEW';
  }

  // Aceito, mas o pedido interno não veio: ou o `orderId` ainda não foi ligado,
  // ou alguém apagou o pedido. Nos dois casos "aceito" é a última coisa
  // verdadeira que dá para dizer — inventar preparo aqui seria prometer uma
  // cozinha que ninguém consultou.
  if (!order) return 'ACEITO';

  if (order.status === OrderStatus.CANCELLED) return 'CANCELADO';

  const pickup = ticket.channel !== OrderChannel.DELIVERY;

  /*
   * A CORRIDA VENCE A COZINHA quando a comida já saiu — e só aí.
   *
   * Corrida CANCELADA não é pedido cancelado: a Central pode cancelar a corrida
   * e a loja refazer o despacho, e hoje ninguém sequer escreve esse estado
   * (§C3/F1 do plano). Quem decide o desfecho do cliente é o pedido interno,
   * conferido logo acima.
   *
   * E A COZINHA NUNCA "ENTREGA" UM PEDIDO COM CORRIDA VIVA (28/08, medido em
   * producao): quando a praca conclui e o PDV baixa o passe, `Order.status`
   * vira DELIVERED — que no salao significa "chegou a mesa". Num pedido de
   * ENTREGA isso acontecia MINUTOS antes de o entregador sair, e a tela do
   * cliente pulava direto para "Entregue · bom apetite!" com a comida ainda
   * no balcao. Com corrida viva o teto da cozinha e PRONTO: "Saiu para
   * entrega" so quando a Central despacha, "Entregue" so quando ela entrega
   * (a pagina de Rotas hoje; a visao do entregador amanha).
   */
  if (delivery) {
    if (delivery.status === DeliveryStatus.DELIVERED) return 'ENTREGUE';
    if (delivery.status === DeliveryStatus.DISPATCHED) {
      return 'SAIU_PARA_ENTREGA';
    }
    switch (order.status) {
      case OrderStatus.DELIVERED:
      case OrderStatus.READY:
        return 'PRONTO';
      case OrderStatus.PARTIALLY_READY:
      case OrderStatus.IN_PREPARATION:
        return 'EM_PREPARO';
      default:
        return 'ACEITO';
    }
  }

  switch (order.status) {
    case OrderStatus.DELIVERED:
      // Sem corrida nao ha outra autoridade de chegada: retirada retirada,
      // e a entrega sem corrida (furo A1) mantem o comportamento historico —
      // congelar em PRONTO aqui seria uma jornada que nunca termina.
      return 'ENTREGUE';
    case OrderStatus.READY:
      return pickup ? 'PRONTO_PARA_RETIRAR' : 'PRONTO';
    case OrderStatus.PARTIALLY_READY:
    case OrderStatus.IN_PREPARATION:
      return 'EM_PREPARO';
    default:
      // DRAFT e SENT: a comanda existe e a praça ainda não pegou o item.
      return 'ACEITO';
  }
}

/**
 * A JANELA PROMETIDA — congelada quando existe, derivada quando não.
 *
 * A promessa congelada (`promisedDeadlineAt` da corrida) é a fonte preferida do
 * FIM da janela: é o número que a loja assumiu no aceite e o mesmo que a
 * pontualidade mede. Desde §A3/F5 ela existe — o aceite do link a grava, e o
 * balcão e o canal gravam a delas.
 *
 * ELA TRAZ UMA PONTA SÓ, e essa é a parte fácil de errar: o COMEÇO continua
 * saindo de `reviewedAt + prepMinutesMin`, porque a promessa é um prazo, não um
 * intervalo. Quem chamar este módulo sem a faixa de preparo de um pedido aceito
 * recebe `null` — a janela some da tela justamente onde a loja se comprometeu.
 *
 * Sem promessa congelada (retirada, entrega sem corrida), a janela inteira sai
 * da faixa da filial ancorada no instante do aceite: é exatamente o que o
 * cliente já leu na loja ("Pronto em 20–40 min"), só que contado a partir de
 * quando a loja assumiu o pedido em vez de flutuar com o relógio de quem olha.
 *
 * `null` antes do aceite e nos desfechos, porque nesses estados não há promessa
 * nenhuma — e uma janela em pedido recusado seria a tela mandando esperar.
 */
export function promisedWindowOf(
  snapshot: TrackingSnapshot,
  step: JourneyStep = journeyStepOf(snapshot),
): PromisedWindow | null {
  if (snapshot.ticket.status !== PublicOrderTicketStatus.ACCEPTED) return null;
  if (step === 'CANCELADO') return null;

  const base = snapshot.ticket.reviewedAt ?? null;
  /*
   * UMA CADEIA DE PREFERÊNCIA PARA O FIM DA JANELA, e ela é o coração desta
   * função: pedido (retirada) → corrida (entrega) → faixa de preparo.
   *
   * As duas primeiras são a promessa CONGELADA no aceite; a terceira é a
   * derivação que existia quando ninguém congelava nada. Enquanto ela era o
   * único caminho, o dono que trocasse "20–40" por "40–60" às 20h reescrevia o
   * que a loja prometeu a quem pediu às 19h — o cliente abria a mesma tela do
   * mesmo pedido e lia outro horário.
   *
   * As colunas do PEDIDO só existem na retirada, e as da CORRIDA só na entrega:
   * não há pedido com as duas, e é por isso que uma cadeia basta no lugar de
   * uma regra por modalidade.
   */
  const frozen =
    snapshot.order?.promisedDeadlineAt ??
    snapshot.delivery?.promisedDeadlineAt ??
    null;
  const prep = snapshot.prepMinutes;

  const from =
    base && prep ? new Date(base.getTime() + prep.min * 60_000) : null;
  const to =
    frozen ??
    (base && prep ? new Date(base.getTime() + prep.max * 60_000) : null);

  if (!from || !to) return null;

  return janelaEntre(from, to);
}

/**
 * As duas pontas em ISO, com a inversão resolvida.
 *
 * Promessa congelada mais apertada que o piso do preparo produziria uma janela
 * invertida na tela ("entre 19:40 e 19:20"). Quem manda é a promessa: o começo
 * cede.
 */
function janelaEntre(from: Date, to: Date): PromisedWindow {
  return {
    from: (from > to ? to : from).toISOString(),
    to: to.toISOString(),
  };
}

/**
 * O MOTIVO DA RECUSA, tratado na SAÍDA — que é a única chance que existe.
 *
 * O texto é escrito por um operador autenticado e gravado cru: `reject()` faz
 * `trim().slice(0, 280)` e nada mais. A casa sanitiza na entrada justamente
 * porque há vários consumidores, mas essa gravação não passa por
 * `sanitizeText`, e este arquivo não pode consertar aquele — então trata aqui,
 * antes de o texto virar tela de cliente, mensagem de WhatsApp (§B4) ou linha
 * de comanda.
 *
 * REMOVE a marcação em vez de escapá-la em entidades: o consumidor não é
 * necessariamente HTML — o storefront é React, que escaparia de novo e
 * mostraria `&lt;b&gt;` literal ao cliente. Sem `<` nem `>` no texto, nenhum
 * consumidor pode ser enganado, e a frase continua legível.
 *
 * Reusa `sanitizeText`, e com ela vem a remoção de URL. É perda declarada: um
 * "peça pelo nosso site" perde o endereço. Um segundo sanitizador aqui seria
 * uma segunda verdade sobre o que é texto seguro nesta fronteira, e a próxima
 * correção iria para um só dos dois.
 */
export function publicRejectReason(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = sanitizeText(
    // Tag inteira primeiro (`<b>x</b>` vira `x`), depois qualquer sinal solto
    // que tenha sobrado — senão `<script` sem fechamento atravessaria.
    raw.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' '),
    REJECT_REASON_MAX,
  );
  return cleaned.length > 0 ? cleaned : null;
}
