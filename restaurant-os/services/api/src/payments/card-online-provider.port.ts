/**
 * PORTA DE SAIDA DO CARTAO ONLINE — o gemeo de `pix-online-provider.port.ts`,
 * e pelo mesmo motivo estrutural.
 *
 * O trilho de cartao que existia antes desta porta chamava
 * `PagSeguroClient.createCardCharge` DIRETO de `payment-charges.service.ts`, e
 * gravava `provider: 'pagseguro'` como literal na linha. `PagSeguroClient` le a
 * credencial de `ConfigService`: uma variavel de ambiente, um token, uma conta
 * bancaria. O resultado e identico ao furo que o Pix ja teve — toda venda de
 * cartao de toda filial de todo cliente creditando a MESMA conta, sem nenhum
 * sintoma no caminho. A diferenca e que no cartao ninguem le um QR antes de
 * pagar: o cliente digita dezesseis digitos e confia.
 *
 * A correcao e a mesma e nao e uma verificacao a mais: e a AUSENCIA de um
 * caminho. Nao existe, neste modulo, construtor publico de provedor de cartao;
 * `CardOnlineProviderRegistry.for(escopo)` e a unica porta, e ela devolve algo
 * que ja sabe de quem e a conta ou lanca. Nao ha provedor `default` para cair
 * dentro.
 *
 * O QUE ESTA PORTA ACRESCENTA sobre a do Pix, e por que:
 *
 *  - `publicKey`. O cartao e cifrado (ou, no Mercado Pago, TOKENIZADO) dentro
 *    do navegador com a chave publica DA CONTA QUE RECEBE. Publicar a chave de
 *    uma conta enquanto se cobra em outra produz uma recusa muda no ultimo
 *    toque; e publicar a chave global do MaWall enquanto o dinheiro vai para o
 *    lojista e a mesma inversao do furo do Pix, vista do outro lado. Por isso
 *    ela viaja NA PORTA, amarrada a mesma instancia que vai cobrar;
 *
 *  - `CHALLENGE` como desfecho de primeira classe. Ver `CardOnlineOutcome`.
 */

import type {
  PixOnlineEnvironment,
  ProviderDisputeSignal,
} from './pix-online-provider.port';

/** Mesma forma do escopo do Pix: conta bancaria e por FILIAL, sempre. */
export interface CardOnlineScope {
  tenantId: string;
  branchId: string;
}

/**
 * O QUE O NAVEGADOR MANDA — e repare no que NAO esta aqui.
 *
 * Nao ha numero, validade, CVV nem nome impresso. O que atravessa e um
 * `cardToken`: um identificador de uso unico que o SDK do provedor emitiu
 * DENTRO do navegador, contra a chave publica da conta que recebe. Nosso
 * servidor nunca ve o PAN — nao em log, nao em DTO, nao em banco — e e isso, e
 * so isso, que mantem a empresa fora do escopo do PCI-DSS.
 *
 * O tipo e a fronteira. Um campo a mais aqui e um campo a mais atravessando o
 * nosso processo, e a revisao que o acrescentar tem de justificar exatamente
 * isso.
 */
export interface CardOnlineChargeInput {
  /** Referencia LOCAL — a mesma que vira chave de idempotencia no provedor. */
  referenceId: string;
  amountCents: number;
  installments: number;
  /**
   * O token do cartao, emitido no navegador. Opaco: nao e lido, nao e
   * recortado, nao e gravado e nao aparece em log nenhum.
   */
  cardToken: string;
  /**
   * Bandeira, como o provedor a nomeia (`master`, `visa`, `elo`...). Vem do
   * navegador porque quem descobre a bandeira e o SDK, a partir dos primeiros
   * digitos — que nunca chegam aqui.
   */
  paymentMethodId: string;
  /** Emissor, quando o SDK o resolve. Ausencia e legitima e nao bloqueia. */
  issuerId?: string | null;
  /**
   * E-mail do pagador. O Mercado Pago EXIGE um; quando o cliente nao informou,
   * quem chama decide o que mandar — esta porta nao inventa endereco.
   */
  payerEmail: string;
  /** Server-proven PSP customer binding, never accepted from a public DTO. */
  payerCustomerId?: string;
  /** CPF do titular, quando o cliente informou. Digitos, sem mascara. */
  payerDocument?: string | null;
  /**
   * NOME DE QUEM FEZ O PEDIDO — e nao o do titular do cartao.
   *
   * A DISTINCAO E DELIBERADA E CUSTOU UMA VOLTA ATRAS. A primeira versao deste
   * campo carregava o nome impresso no cartao, e o comentario de
   * `chargeReservedCard` explica por que aquilo estava errado: o nome do
   * titular foi RETIRADO do caminho do servidor de proposito, porque ele e dado
   * de portador e "um parametro a menos aqui e um campo a menos na fronteira do
   * escopo PCI". O provedor ja o recebe na tokenizacao, dentro dos iframes
   * dele; trazer de volta ao nosso processo para melhorar uma nota de risco
   * seria desfazer uma decisao de seguranca por um ganho marginal.
   *
   * O nome do PEDIDO nao tem esse problema: ele ja e nosso, ja esta gravado no
   * ticket, e e o que o provedor espera em `additional_info.payer` — que
   * descreve quem esta comprando, nao quem e o dono do cartao.
   */
  buyerName?: string | null;
  /**
   * NOME IMPRESSO NO CARTAO — so para provedor que o exige no corpo da
   * cobranca (o PagBank pede `card.holder.name` ao lado do blob cifrado). O
   * Mercado Pago ja o recebe na tokenizacao e ignora este campo. Nao e PAN nem
   * dado sensivel de autenticacao; atravessa e nao e gravado.
   */
  holderName?: string | null;
  /**
   * O PERFIL DE DISPOSITIVO, colhido no navegador pelo `security.js` do
   * provedor e publicado em `window.MP_DEVICE_SESSION_ID`.
   *
   * POR QUE ELE VIAJA PELO NOSSO SERVIDOR em vez de o SDK o anexar sozinho: a
   * coleta automatica do SDK injeta um `<script>` INLINE na pagina da loja, e
   * permitir isso custaria `'unsafe-inline'` em `script-src` — na tela que
   * recebe cartao. O `security.js` e script EXTERNO e propaga o `nonce` da
   * propria tag para o widget que injeta, entao a loja consegue o mesmo dado
   * sem afrouxar nada. Ver `apps/menu/serve.mjs`.
   *
   * AUSENCIA E LEGITIMA e nao bloqueia: bloqueador de conteudo, rede lenta, ou
   * um navegador que nao terminou de coletar antes do toque em "Pagar". A
   * cobranca sai sem ele, com nota de risco pior — que e melhor que nao sair.
   */
  deviceId?: string | null;
  /**
   * O QUE ESTA SENDO COMPRADO, para a analise de risco.
   *
   * O provedor documenta `additional_info` como um dos fatores de aprovacao, e
   * a razao e concreta: uma cobranca sem descricao de item e indistinguivel de
   * um teste de cartao. Com os itens, o antifraude ve um pedido de comida com
   * preco coerente.
   *
   * NAO E FISCAL e nao substitui nada: sao os mesmos nomes e precos que ja
   * viajam no ticket, recortados para o formato do provedor.
   */
  items?: ReadonlyArray<{
    title: string;
    quantity: number;
    unitPriceCents: number;
  }>;
  /**
   * TELEFONE DE QUEM FEZ O PEDIDO — o mesmo que a loja ja exige no checkout.
   *
   * O provedor documenta `additional_info.payer.phone` entre os campos que
   * pesam na aprovacao, e a razao e a mesma dos itens: um comprador com nome e
   * telefone e uma pessoa; um comprador sem nada e um numero de cartao. Nao ha
   * coleta nova aqui — este telefone ja esta gravado no ticket, e sem ele o
   * pedido nem seria aceito.
   *
   * DIGITOS COM DDD, sem mascara. Quem parte em `area_code`/`number` e o
   * adapter, porque o formato e do provedor e nao do dominio.
   */
  buyerPhone?: string | null;
  /**
   * O IP DE ONDE SAIU O PEDIDO, para a analise de risco do provedor.
   *
   * ELE ATRAVESSA E NAO FICA. Esta e a distincao que importa sob a LGPD, e ela
   * e deliberada: o produto GUARDA este endereco apenas como hash com sal por
   * filial (`PublicOrderService.hashIp`), porque para reconhecer um repetidor
   * o hash basta. O provedor precisa do endereco em claro para a decisao de
   * risco — geolocalizacao, reputacao, distancia entre comprador e entrega — e
   * ele ja e o operador que processa este pagamento. O que nao pode acontecer,
   * e nao acontece, e o endereco em claro virar coluna nossa.
   *
   * AUSENCIA E LEGITIMA: atras de proxy mal configurado nao ha o que mandar, e
   * uma cobranca sem IP e melhor que uma cobranca que nao sai.
   */
  buyerIp?: string | null;
  /**
   * O QUE O CLIENTE VAI LER NA FATURA DO CARTAO.
   *
   * Sem isto, a fatura mostra o nome do intermediario — e uma linha que o
   * cliente nao reconhece e o comeco de um chargeback por "nao fui eu". O
   * provedor limita a 22 caracteres; o corte e do adapter.
   */
  statementDescriptor?: string | null;
  description?: string;
  idempotencyKey: string;
}

/**
 * O VOCABULARIO DE RECUSA, e a regra de ouro dele: descreve o que o CLIENTE
 * deve fazer, nunca o que a verificacao viu.
 *
 * SUPERCONJUNTO do vocabulario do PagBank, e nao um segundo vocabulario. Os
 * seis primeiros membros sao os mesmos, com o mesmo significado: eles ja sao
 * consumidos por `payment-charges.service.ts` e pelas frases da loja, e duas
 * listas para a mesma pergunta sao como dois relogios — garantia de divergir.
 *
 * `CALL_ISSUER` e o setimo, e ele existe porque o Mercado Pago distingue um
 * caso que o PagBank nao distinguia: `cc_rejected_call_for_authorize` e
 * `cc_rejected_card_disabled` sao recusas em que O MESMO CARTAO passa depois de
 * um telefonema ou da liberacao no app do banco. Espremer isso em `GENERIC`
 * mandaria o cliente trocar de cartao — nao seria mentira, mas jogaria fora uma
 * venda que a frase certa recupera. Um membro a mais custa uma frase; a fusao
 * custa a compra.
 */
export type CardDeclineReason =
  | 'INSUFFICIENT_FUNDS'
  | 'CARD_DATA'
  | 'AUTHENTICATION'
  | 'ANTIFRAUD'
  | 'ISSUER_UNAVAILABLE'
  | 'CALL_ISSUER'
  | 'GENERIC';

/**
 * AS QUATRO COISAS QUE PODEM TER ACONTECIDO — e nenhuma delas e "excecao".
 *
 *  - `AUTHORIZED`: capturado. Ha dinheiro.
 *  - `DECLINED`: o emissor disse nao. E FATO gravado, e nao falha: virar
 *    excecao apagaria QUAL cartao foi recusado, que e a unica coisa que o
 *    suporte consegue usar depois.
 *  - `IN_PROCESS`: antifraude analisando, ou autorizado sem captura. Nao e pago
 *    e nao e recusado — afirmar qualquer extremo aqui seria inventar.
 *  - `CHALLENGE`: o emissor quer autenticar o portador (3-D Secure) ANTES de
 *    decidir.
 *
 * O QUARTO EXISTE PORQUE O SILENCIO SOBRE ELE E UM DEFEITO. No desenho do
 * Mercado Pago o desafio 3DS nao e uma sessao pedida antes (como no PagBank):
 * ele volta NA RESPOSTA do pagamento, com uma URL para o navegador abrir. Sem
 * este desfecho, essa resposta cairia no balde de `IN_PROCESS` e a cobranca
 * ficaria PENDING para sempre — o cliente esperando um desafio que ninguem
 * desenhou, ate o pedido expirar. Perder a venda em silencio e o pior dos
 * mundos: nao ha erro para investigar e nao ha dinheiro.
 */
export type CardOnlineOutcome =
  'AUTHORIZED' | 'DECLINED' | 'IN_PROCESS' | 'CHALLENGE';

/**
 * O RETRATO DO CARTAO — quatro campos, e nenhum deles capaz de conter PAN.
 *
 * `last4` tem CHECK no banco exigindo exatamente quatro digitos: se um
 * mapeamento futuro tentar escrever o numero inteiro aqui, o INSERT falha em
 * vez de vazar.
 */
export interface CardOnlinePortrait {
  brand: string | null;
  last4: string | null;
  authorizationCode: string | null;
  threeDSStatus: string | null;
}

/**
 * O QUE O NAVEGADOR PRECISA PARA DESENHAR O DESAFIO DO BANCO.
 *
 * Sao dados do PROVEDOR para o EMISSOR; nada aqui e nosso e nada aqui e
 * segredo do portador. A senha do cliente e o app do banco vivem dentro do
 * iframe que esta URL abre, e nunca passam por esta API.
 */
export interface CardOnlineChallenge {
  externalResourceUrl: string;
  /** Payload que o emissor espera de volta no POST do iframe. */
  creq: string | null;
}

export interface CardOnlineCharge {
  providerChargeId: string;
  outcome: CardOnlineOutcome;
  /** Status cru do provedor. Vai para auditoria, nunca para o cliente. */
  providerStatus: string;
  providerStatusDetail: string | null;
  /** Preenchido SO em `DECLINED`. */
  declineReason: CardDeclineReason | null;
  /** Frase pronta para o cliente ler. Preenchida so em `DECLINED`. */
  customerMessage: string | null;
  /** Preenchido SO em `CHALLENGE`. */
  challenge: CardOnlineChallenge | null;
  /**
   * A REQUISICAO ENVIADA INCLUIU SUPORTE A 3DS?
   *
   * Descreve o parametro enviado pelo adapter; nao comprova que o emissor
   * apresentou um desafio, autenticou o titular ou concedeu liability shift.
   * Essas conclusoes exigem os campos e comprovantes especificos do provedor.
   *
   * O adapter Mercado Pago envia `three_d_secure_mode: optional`. Uma falha
   * nao autoriza repetir o POST removendo 3DS; o resultado incerto deve ser
   * recuperado pela referencia/idempotencia, sem uma nova cobranca silenciosa.
   */
  challengeRequested: boolean;
  card: CardOnlinePortrait;
  /** Centavos que o provedor afirma ter capturado. Null = nao informou. */
  paidCents: number | null;
  feeCents: number | null;
  settlementDateIso: string | null;
  /** Conta que RECEBEU. A prova materializada, por execucao. */
  accountRef: string;
}

/**
 * O QUE O PROVEDOR DIZ SOBRE UMA COBRANCA QUE JA EXISTE.
 *
 * A PECA QUE FALTAVA NO TRILHO DO CARTAO, e a ausencia dela custou um pedido
 * pago que a loja nunca viu.
 *
 * O Pix sempre teve duas chances de liquidar: a notificacao do provedor e uma
 * varredura que RECONSULTA quando a notificacao nao chega. O cartao tinha uma
 * so — a resposta sincrona de `createCardCharge`. Qualquer desfecho que nao
 * fosse `approved` + `accredited` naquele instante virava `IN_PROCESS`, e dali
 * nao saia mais: `resolveAuthoritativeProvider` resolvia o provedor de PIX para
 * toda cobranca do Mercado Pago, entao uma cobranca de CARTAO ou era consultada
 * pelo endpoint errado ou nao era consultada de jeito nenhum.
 *
 * O resultado e o pior estado que este produto pode produzir: dinheiro cobrado
 * do cliente, ticket retido para sempre, e nenhuma tela em lugar nenhum
 * dizendo que ele existe.
 *
 * A FORMA E A MESMA DO PIX de proposito (`paid`, `paidCents`, `feeCents`,
 * `settlementDateIso`): quem liquida ja sabe ler esse formato, e um segundo
 * formato para a mesma pergunta seria a garantia de que um dos dois envelhece
 * errado.
 */
export interface CardOnlineChargeStatus {
  paid: boolean;
  paidCents: number | null;
  feeCents: number | null;
  settlementDateIso: string | null;
  /** Status cru do provedor, para auditoria. Nunca vai para o cliente. */
  providerStatus: string;
  providerStatusDetail: string | null;
  /**
   * Disputa em curso ou consumada — ver `ProviderDisputeSignal` na porta do
   * Pix. E no cartao que ela quase sempre acontece, e ate 02/09/2026 o cartao
   * era justamente o trilho que a colapsava em `paid: false`.
   */
  dispute?: ProviderDisputeSignal | null;
  /**
   * Centavos que o provedor afirma JA ter devolvido (ou tirado por
   * chargeback). E o valor que o razao reverte quando a disputa se consuma;
   * null = nao informou, e ai a reversao assume o valor inteiro da cobranca.
   */
  refundedCents?: number | null;
}

/**
 * Um provedor JA AMARRADO a uma conta. Nenhum metodo recebe escopo: quando
 * voce tem esta instancia, "de quem e o dinheiro?" ja foi respondido e nao
 * pode mais ser respondido errado.
 */
export type CardOnlineChargeIdentity = Pick<
  CardOnlineChargeInput,
  'referenceId' | 'amountCents'
> & {
  /** Persisted capture, including AMOUNT_UNVERIFIED; permits dispute recovery. */
  hasCapturedPayment?: boolean;
};

export interface CardOnlineProvider {
  /**
   * RECONSULTA UMA COBRANCA QUE JA EXISTE — a segunda chance do cartao.
   *
   * Chamado pela varredura de conciliacao quando a cobranca ficou `PENDING`
   * alem do razoavel. O `providerChargeId` e o id que o provedor devolveu na
   * criacao; sem ele nao ha o que consultar.
   */
  consultCharge(
    providerChargeId: string,
    expected: CardOnlineChargeIdentity,
  ): Promise<CardOnlineChargeStatus>;
  /**
   * ACHA A COBRANCA QUANDO NEM O ID DELA NOS SOBROU.
   *
   * O BURACO QUE ISTO FECHA e o mais traicoeiro do trilho: quando a CRIACAO da
   * cobranca lanca — credencial recem-trocada, 4xx do provedor, timeout no meio
   * do envio — a linha fica `PENDING` sem `providerChargeId`. E o provedor pode
   * ter criado o pagamento assim mesmo: a excecao aconteceu do nosso lado da
   * conversa, e nao prova que nada nasceu do lado de la.
   *
   * `consultCharge` nao alcanca essa linha, porque ela nao tem id para
   * consultar. Sem esta busca, a "segunda chance" tem um furo exatamente no
   * caso em que o dinheiro tem mais chance de estar preso: cobrado no provedor,
   * invisivel para nos, ticket retido ate expirar.
   *
   * A CHAVE E O NOSSO PROPRIO ID. Toda cobranca viaja com
   * `external_reference = charge.id` (e a mesma coisa na chave de
   * idempotencia), entao o provedor sabe responder por ele. Devolve `null`
   * quando nao existe pagamento nenhum com aquela referencia — que e a resposta
   * boa: significa que a criacao realmente nao chegou, e a linha pode seguir
   * para a expiracao sem dinheiro preso.
   */
  findChargeByReference(
    externalReference: string,
    amountCents: number,
  ): Promise<(CardOnlineChargeStatus & { providerChargeId: string }) | null>;
  readonly provider: string;
  readonly environment: PixOnlineEnvironment;
  readonly accountRef: string;
  /**
   * A chave PUBLICA da conta que recebe — a que o navegador usa para tokenizar.
   *
   * PODE SER NULA, e isso nao e um descuido: contas vinculadas antes de esta
   * coluna existir nao a tem, e o provedor pode nao devolve-la. Nula significa
   * "esta filial nao oferece cartao" — a loja simplesmente nao mostra o
   * formulario, que e infinitamente melhor que mostra-lo e falhar no ultimo
   * toque. Ver `resolveOnlineCardPolicy`.
   */
  readonly publicKey: string | null;

  createCardCharge(input: CardOnlineChargeInput): Promise<CardOnlineCharge>;
}

export type CardOnlineUnavailableReason =
  | 'NO_ACCOUNT_LINKED'
  | 'ACCOUNT_REVOKED'
  | 'CREDENTIAL_UNREADABLE'
  | 'NO_PUBLIC_KEY'
  | 'ENVIRONMENT_MISMATCH'
  | 'DISABLED_FOR_BRANCH';

/**
 * A recusa TIPADA — a razao de esta porta existir, dita uma vez mais porque no
 * cartao ela custa mais caro.
 *
 * "Sem credencial da filial, usa a do sistema" e uma linha que qualquer pessoa
 * escreveria achando que esta ajudando, e que credita a conta errada sem
 * nenhum sintoma. Ausencia de credencial e um ERRO e nao um valor: quem chama
 * nao tem como confundi-lo com sucesso.
 */
export class CardOnlineProviderUnavailableError extends Error {
  readonly name = 'CardOnlineProviderUnavailableError';
  readonly code = 'CARD_ONLINE_PROVIDER_UNAVAILABLE';

  constructor(
    readonly reason: CardOnlineUnavailableReason,
    message: string,
  ) {
    super(message);
  }
}

export const CARD_ONLINE_UNAVAILABLE_MESSAGES: Readonly<
  Record<CardOnlineUnavailableReason, string>
> = Object.freeze({
  NO_ACCOUNT_LINKED:
    'Esta filial ainda nao vinculou uma conta de recebimento para cartao online.',
  ACCOUNT_REVOKED:
    'O vinculo da conta de recebimento foi revogado no provedor; refaca a autorizacao.',
  CREDENTIAL_UNREADABLE:
    'Credencial da conta de recebimento indisponivel para leitura.',
  NO_PUBLIC_KEY:
    'A conta vinculada nao publicou a chave usada para proteger o cartao no navegador; refaca a autorizacao.',
  ENVIRONMENT_MISMATCH:
    'A chave publica e a credencial desta conta sao de ambientes diferentes (teste e producao); refaca a autorizacao.',
  DISABLED_FOR_BRANCH: 'Cartao online desabilitado para esta filial.',
});

export function cardOnlineUnavailable(
  reason: CardOnlineUnavailableReason,
): CardOnlineProviderUnavailableError {
  return new CardOnlineProviderUnavailableError(
    reason,
    CARD_ONLINE_UNAVAILABLE_MESSAGES[reason],
  );
}

export const CARD_ONLINE_PROVIDER_REGISTRY = Symbol(
  'CARD_ONLINE_PROVIDER_REGISTRY',
);

export interface CardOnlineProviderRegistry {
  /**
   * Devolve o provedor da filial ou LANCA. Nunca devolve `null`, e nunca
   * devolve o provedor de outra filial.
   */
  for(scope: CardOnlineScope): Promise<CardOnlineProvider>;

  /**
   * Responde "esta filial consegue cobrar no cartao?" SEM abrir credencial e
   * sem lancar, devolvendo junto a chave publica que a loja precisa publicar.
   *
   * Existe para a tela decidir se desenha o formulario; jamais para decidir
   * cobranca — quem cobra chama `for()` e trata a recusa. Entre esta consulta e
   * a cobranca o lojista pode ter revogado o vinculo no painel do provedor, e
   * so a tentativa real descobre isso.
   */
  publicKeyFor(scope: CardOnlineScope): Promise<string | null>;
}
