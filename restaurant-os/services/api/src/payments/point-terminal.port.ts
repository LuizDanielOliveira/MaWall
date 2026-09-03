/**
 * PORTA DA MAQUININHA — o trilho em que o cartao esta PRESENTE.
 *
 * Os outros dois trilhos deste modulo cobram alguem que esta longe: o Pix
 * online manda um QR para o celular do cliente, e o cartao online recebe um
 * token que o navegador dele emitiu. Este aqui e o oposto — o cliente esta na
 * mesa, o cartao esta na mao dele, e o que viaja e uma ORDEM para um aparelho
 * fisico que pertence ao restaurante.
 *
 * Isso muda tres coisas de forma estrutural, e cada uma delas esta escrita como
 * tipo aqui em vez de como convencao:
 *
 * 1. NAO HA RESPOSTA SINCRONA. `POST` de intencao devolve "a maquininha
 *    recebeu", e nao "o cliente pagou". Entre uma coisa e outra existe uma
 *    pessoa procurando o cartao na carteira, digitando senha, e as vezes
 *    desistindo. Um adapter que devolvesse `paid` aqui estaria inventando; por
 *    isso `createIntent` devolve `PointIntentSnapshot` com estado ABERTO, e
 *    quem decide "pago" e a consulta autoritativa ou o webhook — nunca o POST.
 *
 * 2. CANCELAR E UMA CORRIDA. O garcom toca "cancelar" no mesmo segundo em que o
 *    cliente encosta o cartao. Se cancelarmos a linha localmente e a maquininha
 *    tiver capturado, existe dinheiro sem cobranca — o pior estado possivel,
 *    porque ninguem procura o que nao esta registrado. Por isso `cancelIntent`
 *    devolve um veredito de TRES valores e nao um booleano: cancelou, nao deu
 *    (ja estava pago) ou nao sei. Em "nao sei" a linha continua aberta e a
 *    conciliacao resolve.
 *
 * 3. O VALOR VAI EM CENTAVOS. Ver `PointIntentInput.amountCents`.
 *
 * COMO NO PIX E NO CARTAO, quem recebe e parte do contrato: nao existe
 * maquininha "do sistema". `PointTerminalRegistry.for(escopo)` devolve um
 * provedor ja amarrado a conta da filial, ou lanca.
 */

import type { PixOnlineEnvironment } from './pix-online-provider.port';

export interface PointScope {
  tenantId: string;
  branchId: string;
}

/**
 * O QUE A MAQUININHA VAI PEDIR AO CLIENTE.
 *
 * `credit` e `debit` sao trilhos DIFERENTES para o dinheiro, e nao um detalhe
 * de apresentacao: debito liquida em D+1 e nao parcela; credito liquida em D+30
 * (ou por parcela) e tem MDR maior. Colapsar os dois faria o fechamento do mes
 * somar dinheiro que ainda nao existe.
 *
 * Nao ha `pix` aqui, e a ausencia e deliberada: o Pix da mesa JA e resolvido
 * pelo QR que `PaymentChargesService` emite — o cliente lê com o proprio
 * celular, e o dinheiro cai na mesma conta. Acrescentar um caminho de Pix pela
 * maquininha criaria uma segunda forma de fazer a mesma coisa, com uma segunda
 * conciliacao, sem nada em troca.
 */
export type PointPaymentKind = 'credit' | 'debit';

export interface PointIntentInput {
  /**
   * O ID DO APARELHO, e ele nao vem de configuracao.
   *
   * Vem da linha de `PaymentTerminal` daquela FILIAL. Mandar a comanda de uma
   * filial para a maquininha de outra e a mesma classe de defeito que cobrar na
   * conta errada, com um agravante: aqui existe um cliente parado na mesa
   * esperando um aparelho que esta a trezentos quilometros dele acordar.
   */
  deviceId: string;
  /**
   * CENTAVOS, e nao reais — e esta e a diferenca mais perigosa deste arquivo.
   *
   * `POST /v1/payments` (Pix e cartao online) recebe `transaction_amount` em
   * REAIS, com casa decimal. A API da maquininha recebe `amount` em CENTAVOS,
   * inteiro. Mesmo provedor, mesma credencial, unidades diferentes.
   *
   * Passar reais onde se espera centavos cobra R$ 0,45 de uma conta de R$ 45,00;
   * o contrario cobra R$ 4.500,00. Nenhum dos dois erra de um jeito que alguem
   * perceba na hora — o primeiro so aparece no fechamento, e o segundo aparece
   * na reclamacao do cliente. Por isso este campo se chama `amountCents`, o do
   * outro adapter converte explicitamente, e ha prova de unidade nos dois.
   */
  amountCents: number;
  kind: PointPaymentKind;
  /** Parcelas. So faz sentido em credito; debito exige 1. */
  installments: number;
  /**
   * A NOSSA referencia da cobranca. E ela que amarra o que a maquininha fez ao
   * `PaymentCharge` — sem ela, um webhook que chega depois de um reinicio nao
   * tem como encontrar a linha que ele confirma.
   */
  externalReference: string;
  /** Chave de idempotencia. E o proprio id da cobranca. */
  idempotencyKey: string;
  /**
   * A maquininha imprime o comprovante? Decisao da LOJA, nao nossa.
   *
   * Algumas casas imprimem sempre (o cliente pede), outras nunca (economia de
   * bobina, e o comprovante vai por e-mail do proprio provedor). O default e
   * imprimir: um comprovante a mais custa papel, um a menos custa uma discussao
   * no caixa.
   */
  printReceipt: boolean;
}

/**
 * ONDE A INTENCAO ESTA AGORA — o vocabulario inteiro, sem balde de "outros".
 *
 *  - `OPEN`: criada, a maquininha ainda nao mostrou nada;
 *  - `ON_TERMINAL`: a maquininha esta pedindo o cartao ao cliente;
 *  - `PROCESSING`: cartao lido, autorizando com o emissor;
 *  - `FINISHED`: aprovado. E o UNICO estado em que existe dinheiro;
 *  - `CANCELED`: cancelado (pelo garcom, pelo cliente, ou por tempo);
 *  - `ERROR`: a maquininha ou o emissor recusaram.
 *
 * `UNKNOWN` NAO EXISTE nesta lista de proposito. Um estado que o adapter nao
 * reconhece nao vira "desconhecido silencioso" — ele derruba a leitura com erro
 * retentavel, e a cobranca fica aberta. A alternativa seria um balde onde
 * estados novos do provedor caem e param de ser notados.
 */
export type PointIntentState =
  'OPEN' | 'ON_TERMINAL' | 'PROCESSING' | 'FINISHED' | 'CANCELED' | 'ERROR';

export interface PointIntentSnapshot {
  /** Id da INTENCAO no provedor. Nao e o id do pagamento. */
  intentId: string;
  state: PointIntentState;
  /**
   * O id do PAGAMENTO, que so existe depois de aprovado.
   *
   * Sao duas entidades diferentes, e confundi-las quebra a conciliacao: a
   * intencao e "pedi para a maquininha cobrar"; o pagamento e "o dinheiro
   * entrou". Estornar exige o segundo; acompanhar exige o primeiro.
   */
  paymentId: string | null;
  /** Centavos que o provedor afirma ter capturado. Null = nao informou. */
  paidCents: number | null;
  /** Retrato do instrumento. Nunca contem PAN. */
  card: {
    brand: string | null;
    last4: string | null;
    /** NSU/autorizacao — o numero que o cliente ve no comprovante de papel. */
    authorizationCode: string | null;
  };
  /** Motivo legivel da recusa, em `ERROR`. Nunca o texto cru do provedor. */
  declineReason: string | null;
}

/**
 * O VEREDITO DO CANCELAMENTO, em tres valores.
 *
 *  - `CANCELED`: o provedor confirmou. A maquininha parou.
 *  - `ALREADY_PAID`: chegou tarde — o cliente ja tinha encostado o cartao. NAO
 *    e um erro: e a informacao mais importante que esta chamada pode devolver,
 *    porque quem chama precisa liquidar em vez de reabrir a conta.
 *  - `UNKNOWN`: nao deu para saber. A cobranca fica ABERTA e a conciliacao
 *    resolve. Fechar aqui seria escolher entre duas mentiras.
 */
export type PointCancelVerdict = 'CANCELED' | 'ALREADY_PAID' | 'UNKNOWN';

/** Um aparelho, como o provedor o descreve. */
export interface PointDevice {
  id: string;
  /** Nome que o lojista reconhece. Pode ser o modelo, pode ser o apelido. */
  label: string;
  /**
   * O aparelho aceita ordens pela API?
   *
   * A maquininha tem modos: no modo autonomo o garcom digita o valor nela
   * mesma, e ela IGNORA intencoes vindas da rede. Parear um aparelho nesse modo
   * produz o pior sintoma possivel — o garcom toca "Debito" no MaWall, nada
   * acontece na maquininha, e nao ha erro em lugar nenhum. Por isso o modo
   * viaja no retrato e a tela de pareamento o mostra.
   */
  acceptsRemoteOrders: boolean;
}

export interface PointTerminalProvider {
  readonly provider: string;
  readonly environment: PixOnlineEnvironment;
  readonly accountRef: string;

  /** Os aparelhos da conta desta filial, para a tela de pareamento. */
  listDevices(): Promise<PointDevice[]>;

  /**
   * Coloca o aparelho no modo que aceita ordens pela rede.
   *
   * Existe como verbo proprio porque a alternativa e pedir ao lojista que
   * navegue no menu de um aparelho que ele talvez nem tenha em maos agora.
   */
  enableRemoteOrders(deviceId: string): Promise<void>;

  /**
   * Devolve o aparelho ao modo autonomo — o desfazer de `enableRemoteOrders`.
   *
   * Parear troca o modo de uma maquininha FISICA para "recebe ordem pela
   * rede", e nesse modo ela para de aceitar valor digitado. Desparear so
   * apagando a linha deixava o garcom com um aparelho que nem recebe pedido
   * do sistema nem aceita valor: o pior dos dois modos. Este verbo existe para
   * que a saida seja tao remota quanto a entrada.
   */
  disableRemoteOrders(deviceId: string): Promise<void>;

  createIntent(input: PointIntentInput): Promise<PointIntentSnapshot>;

  /** Consulta AUTORITATIVA. O webhook nunca decide "pago". */
  consultIntent(intentId: string): Promise<PointIntentSnapshot>;

  cancelIntent(input: {
    deviceId: string;
    intentId: string;
  }): Promise<PointCancelVerdict>;
}

export type PointUnavailableReason =
  | 'NO_ACCOUNT_LINKED'
  | 'ACCOUNT_REVOKED'
  | 'CREDENTIAL_UNREADABLE'
  /** A filial nao tem maquininha pareada. */
  | 'NO_TERMINAL_PAIRED'
  /** Pareada, mas em modo que ignora ordens da rede. */
  | 'TERMINAL_NOT_ACCEPTING'
  | 'DISABLED_FOR_BRANCH'
  /**
   * O provedor nao respondeu, ou respondeu fora do contrato, na hora de
   * listar aparelhos ou trocar o modo de um. Ate 03/09/2026 isso escapava de
   * `discover`/`pair`/`activate` como `IntegrationAdapterError` puro — 500,
   * "Internal server error" em ingles na faixa vermelha do dono. E o setimo
   * motivo porque tem saida propria: esperar e tentar de novo, sem mexer em
   * conta nem em aparelho.
   */
  | 'PROVIDER_UNREACHABLE';

export class PointTerminalUnavailableError extends Error {
  readonly name = 'PointTerminalUnavailableError';
  readonly code = 'POINT_TERMINAL_UNAVAILABLE';

  constructor(
    readonly reason: PointUnavailableReason,
    message: string,
  ) {
    super(message);
  }
}

export const POINT_UNAVAILABLE_MESSAGES: Readonly<
  Record<PointUnavailableReason, string>
> = Object.freeze({
  NO_ACCOUNT_LINKED:
    'Esta filial ainda nao vinculou uma conta de recebimento para a maquininha.',
  ACCOUNT_REVOKED:
    'O vinculo da conta de recebimento foi revogado no provedor; refaca a autorizacao.',
  CREDENTIAL_UNREADABLE:
    'Credencial da conta de recebimento indisponivel para leitura.',
  NO_TERMINAL_PAIRED:
    'Nenhuma maquininha esta pareada com esta filial. Pareie uma em Configuracoes para cobrar no cartao pela mesa.',
  TERMINAL_NOT_ACCEPTING:
    'A maquininha desta filial esta em modo autonomo e ignora cobrancas enviadas pelo sistema. Habilite o modo integrado em Configuracoes.',
  DISABLED_FOR_BRANCH: 'Maquininha desabilitada para esta filial.',
  PROVIDER_UNREACHABLE:
    'O provedor da maquininha nao respondeu agora. Nada foi alterado; tente de novo em instantes.',
});

export function pointUnavailable(
  reason: PointUnavailableReason,
): PointTerminalUnavailableError {
  return new PointTerminalUnavailableError(
    reason,
    POINT_UNAVAILABLE_MESSAGES[reason],
  );
}

export const POINT_TERMINAL_REGISTRY = Symbol('POINT_TERMINAL_REGISTRY');

export interface PointTerminalRegistry {
  for(scope: PointScope): Promise<PointTerminalProvider>;
  /** "Esta filial consegue cobrar na maquininha?" sem abrir credencial. */
  availableFor(scope: PointScope): Promise<boolean>;
}
