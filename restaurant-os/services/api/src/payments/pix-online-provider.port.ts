/**
 * PORTA DE SAIDA DO PIX ONLINE — quem recebe o dinheiro e PARTE DO CONTRATO.
 *
 * O defeito que esta porta existe para tornar impossivel: `PagSeguroClient` le
 * a credencial de `ConfigService` e so dela. Uma unica variavel de ambiente,
 * um unico token, uma unica conta bancaria — e treze filiais de treze donos
 * diferentes gerando QR que credita SEMPRE a mesma conta. Nao ha teste de
 * unidade que pegue isso, porque cada teste isolado passa: o codigo esta
 * certo, a conta e que era uma so. `tenantId` aparece ZERO vezes naquele
 * arquivo, e era esse o furo.
 *
 * A correcao nao e "passar o tenantId adiante". E tornar a pergunta
 * inescapavel: nao existe provedor de Pix neste sistema que nao esteja
 * amarrado a um escopo. `PixOnlineProviderRegistry.for(escopo)` e o UNICO
 * caminho para obter um provedor, e ele devolve algo que ja sabe de quem e a
 * conta. Sem credencial para aquela filial, a resposta e um erro tipado — e
 * jamais o silencioso "usa a global".
 *
 * `accountRef` fecha o laco. Ele e o identificador OPACO da conta que recebe,
 * conforme o proprio provedor a nomeia, e viaja junto com toda cobranca criada.
 * E o que permite uma prova por execucao: cobranca da filial A carrega o
 * accountRef de A, e nenhum outro. Sem esse campo, "cada um recebe o seu" e
 * uma afirmacao sobre o codigo; com ele, e uma asserção sobre o dado.
 */

/**
 * A QUEM pertence o dinheiro desta cobranca. Ambos os campos sao obrigatorios
 * de proposito: o tenant sozinho nao basta porque a conta bancaria e por
 * FILIAL (duas lojas do mesmo dono podem ter CNPJ e conta distintos), e a
 * filial sozinha nao basta porque nenhuma consulta neste sistema roda sem o
 * tenant que a isola.
 */
export interface PixOnlineScope {
  tenantId: string;
  branchId: string;
}

export type PixOnlineEnvironment = 'sandbox' | 'production';

export interface PixOnlineChargeInput {
  /** Referencia LOCAL da cobranca — a mesma que vira chave de idempotencia. */
  referenceId: string;
  amountCents: number;
  expiresAtIso: string;
  idempotencyKey: string;
  /** Nome de quem paga, quando o sistema sabe. Conta de mesa e anonima. */
  payerName?: string;
}

export interface PixOnlineCharge {
  providerChargeId: string;
  qrText: string | null;
  qrImageUrl: string | null;
  status: string;
  expiresAtIso: string | null;
  /**
   * Conta que RECEBE, como o provedor a identifica. Nao e segredo (e um
   * numero de conta de recebimento, nao uma credencial) e por isso pode ser
   * gravado e auditado. E a prova materializada de que o dinheiro foi para o
   * lugar certo.
   */
  accountRef: string;
}

/**
 * O QUE O PROVEDOR DIZ SOBRE DISPUTA — tres formas, e nenhuma delas e "nao
 * pago".
 *
 * Ate 02/09/2026 `in_mediation`, `charged_back` e `refunded` chegavam a
 * liquidacao como `paid: false`, o mesmo balde de "o cliente ainda nao pagou".
 * Quem liquida nao tinha como distinguir dinheiro que nunca entrou de dinheiro
 * que entrou e SAIU POR FORCA, e por isso nao distinguia: a cobranca ficava
 * SETTLED com a conta ja debitada do outro lado.
 *
 *  - `MEDIATION`: o cliente abriu contestacao; o valor pode estar retido e
 *    pode voltar. O razao NAO muda ate o desfecho;
 *  - `CHARGEBACK`: o estorno forcado foi consumado. O razao recebe a reversao;
 *  - `REFUNDED`: o pagamento foi devolvido NO PROVEDOR. So e disputa quando
 *    nao ha `RefundIntent` nosso — com ele, e a nossa propria devolucao
 *    chegando, e o saga de estorno e quem escreve o razao.
 */
export type ProviderDisputeSignal = 'MEDIATION' | 'CHARGEBACK' | 'REFUNDED';

/**
 * O QUE O AVISO DE CHARGEBACK RESPONDE: quais PAGAMENTOS ele cobre.
 *
 * So isto, de proposito. O estado da cobranca e decidido pela reconsulta do
 * pagamento, o mesmo caminho do topico `payment`; o chargeback e apenas um
 * ponteiro. Todo outro campo que o provedor mande (valor, prazo, cobertura)
 * e tratado como opcional e nao entra na porta ate haver formato medido.
 */
export interface ProviderChargebackNotice {
  chargebackId: string;
  /** Ids dos pagamentos, como TEXTO — o provedor os manda como numero. */
  paymentIds: string[];
}

export interface PixOnlineChargeStatus {
  providerChargeId: string;
  /** true SO quando o provedor confirma pagamento liquidado. */
  paid: boolean;
  providerStatus: string;
  /**
   * Disputa em curso ou consumada, lida do `status` cru. OPCIONAL na porta
   * porque o trilho legado nao a produz; ausente le-se como "sem disputa
   * conhecida", que e o que aquele trilho sempre afirmou.
   */
  dispute?: ProviderDisputeSignal | null;
  /**
   * Id do objeto que o estorno exige. No PagBank o pedido (ORDE_) e a cobranca
   * (CHAR_) sao entidades diferentes e so a segunda pode ser cancelada; no
   * Mercado Pago pagamento e um so e este campo repete o id. A porta esconde a
   * diferenca porque quem estorna nao deveria precisar saber de qual provedor
   * veio o dinheiro.
   */
  refundableChargeId: string | null;
  /** Id do objeto ja estornado — a prova que uma retentativa perdida encontra. */
  refundedChargeId: string | null;
  /**
   * Centavos que o provedor afirma JA ter devolvido nesta cobranca.
   *
   * Existe pelo mesmo motivo que `paidCents`: sem ele, uma retentativa cuja
   * resposta se perdeu encontraria a cobranca marcada como estornada e teria de
   * ACREDITAR que o valor devolvido foi o pedido. Com ele, o comprovante e
   * conferido por centavo antes de virar linha no razao. Null = o provedor nao
   * informou valor legivel, que e diferente de zero.
   */
  refundedCents: number | null;
  /**
   * QUANTAS DEVOLUCOES O PROVEDOR LISTA neste pagamento, contando as que ainda
   * estao em andamento e excluindo so as recusadas/canceladas.
   *
   * Existe porque `status` e `refundedCents` nao enxergam a devolucao que
   * ainda nao terminou (ou a parcial feita no painel com o pagamento ainda
   * `approved`): o worker de estorno leria "pago, nada devolvido" e mandaria
   * OUTRA devolucao. Com este numero acima de zero o worker nunca envia POST.
   *
   * OPCIONAL e anulavel: null/ausente = o provedor nao informou a lista. Ai
   * valem `status` e `refundedCents`, que sao o que sempre valeu.
   */
  providerRefundCount?: number | null;
  /** Autorizado e nao capturado. So cartao chega aqui; Pix devolve null. */
  authorizedChargeId: string | null;

  /**
   * Centavos que o provedor afirma ter CAPTURADO. E o numero que a liquidacao
   * confere contra `PaymentCharge.amountCents` antes de levar dinheiro ao
   * razao: um pago de 10 centavos nunca liquida uma conta de 5.000. Null = o
   * provedor nao informou valor legivel.
   */
  paidCents: number | null;

  /*
   * OS DOIS CAMPOS QUE TORNAM O FECHAMENTO DO MES POSSIVEL.
   *
   * `PaymentCharge.feeCents` e `settlementDate` existem no schema desde sempre
   * e vivem NULOS, com um comentario explicando por que: o PagBank nao manda
   * taxa nem data de repasse em lugar nenhum da consulta de pedido, e eles so
   * aparecem no extrato — o mesmo endpoint que falta. Sem eles nao ha como
   * casar o deposito do provedor com o que foi vendido, e a conciliacao D+1
   * (PX-01/PX-02) era impossivel de provar por ausencia de dado, nao por falta
   * de codigo.
   *
   * O Mercado Pago devolve os dois na propria consulta do pagamento
   * (`fee_details` e `money_release_date`, medido em 25/08/2026). Por isso eles
   * entram na PORTA e nao no adapter: quem conserta a conciliacao e quem
   * consome, e ele nao pode precisar saber de qual provedor veio o dinheiro.
   *
   * Continuam ANULAVEIS de proposito. Zero seria a mentira pior — afirmaria
   * taxa nenhuma — e provedor que nao informa tem de poder dizer "nao sei".
   */
  feeCents: number | null;
  settlementDateIso: string | null;
}

export interface PixOnlineRefundInput {
  refundableChargeId: string;
  amountCents: number;
  idempotencyKey: string;
}

/** Identidade da reserva que deve ser comprovada antes de devolver dinheiro. */
export interface PixOnlineChargeIdentity {
  referenceId: string;
  amountCents: number;
}

export interface PixOnlineRefund {
  providerRefundId: string;
  status: string;
  /** Valor CONFIRMADO pelo provedor — ja validado contra o pedido. */
  refundedCents: number;
}

/**
 * Um provedor JA AMARRADO a uma conta. Repare que nenhum metodo recebe escopo:
 * quando voce tem esta instancia em maos, a pergunta "de quem e o dinheiro?"
 * ja foi respondida e nao pode mais ser respondida errado.
 */
export interface PixOnlineProvider {
  /** Nome do provedor: `pagseguro`, `mercadopago`. Vai para log e auditoria. */
  readonly provider: string;
  readonly environment: PixOnlineEnvironment;
  /** Conta que recebe. Ver `PixOnlineCharge.accountRef`. */
  readonly accountRef: string;

  createPixCharge(input: PixOnlineChargeInput): Promise<PixOnlineCharge>;
  /**
   * Consulta AUTORITATIVA — o webhook nunca decide "pago". Quem decide e esta
   * resposta, buscada com a credencial da conta que recebeu.
   */
  consultCharge(
    providerChargeId: string,
    expected?: PixOnlineChargeIdentity,
  ): Promise<PixOnlineChargeStatus>;
  refundPixCharge(input: PixOnlineRefundInput): Promise<PixOnlineRefund>;

  /**
   * A COBRANCA SEM ID DO PROVEDOR — achada pela NOSSA referencia externa.
   *
   * O caso que isto salva e o mesmo do cartao (ver `CardOnlineProvider`):
   * quando `createPixCharge` lanca do NOSSO lado da conversa (credencial
   * recem-trocada, 4xx, timeout no meio do envio), a linha fica `PENDING` sem
   * `providerChargeId` — e a excecao nao prova que o provedor deixou de criar
   * e cobrar. Toda cobranca sai com `external_reference = charge.id`, entao o
   * provedor sabe responder por ela.
   *
   * `null` e resposta BOA: o provedor nao conhece a referencia, a criacao
   * realmente nao chegou, e a linha pode seguir para a expiracao local sem
   * dinheiro preso. Falha de TRANSPORTE lanca, para a varredura contar em vez
   * de concluir.
   *
   * OPCIONAL de proposito: o trilho legado (PagBank) nao tem busca por
   * referencia, e exigir o metodo aqui obrigaria todo double de teste a
   * inventar uma. Quem consome trata a ausencia como "sem busca possivel" — a
   * reserva abandonada continua expirando localmente, que e a rede que ja
   * existia.
   */
  findChargeByReference?(
    externalReference: string,
  ): Promise<{ providerChargeId: string } | null>;

  /**
   * O AVISO DE CHARGEBACK TRAZ O ID DO CHARGEBACK, nao do pagamento.
   *
   * Esta consulta so traduz um no outro. Devolve `null` quando o provedor nao
   * conhece o id (resposta BOA: nao ha o que reentregar) e LANCA em falha de
   * transporte, para o webhook pedir reentrega em vez de concluir "nada".
   *
   * OPCIONAL pelo mesmo motivo de `findChargeByReference`: o trilho legado
   * nao tem esta consulta e nenhum duble de teste deveria precisar inventa-la.
   */
  findChargeback?(
    chargebackId: string,
  ): Promise<ProviderChargebackNotice | null>;

  /**
   * TODOS os pagamentos com esta referencia externa — so leitura.
   *
   * `findChargeByReference` devolve UM id (o aprovado, se houver) e serve a
   * quem quer liquidar. Quem precisa AFIRMAR "nunca foi cobrado" ou "ja foi
   * devolvido" (a disposicao dos estornos mortos) precisa ver todos, e saber
   * se a lista veio inteira: `complete=false` nunca vira "nada encontrado".
   *
   * OPCIONAL pelo mesmo motivo dos vizinhos: o trilho legado nao tem busca.
   */
  listChargesByReference?(
    externalReference: string,
  ): Promise<ProviderReferenceSearch>;
}

/** Resultado da busca exaustiva por referencia externa. */
export interface ProviderReferenceSearch {
  /** true so quando o total informado pelo provedor bate com a lista lida. */
  complete: boolean;
  providerChargeIds: string[];
}

export type PixOnlineUnavailableReason =
  /** A filial nunca vinculou uma conta de recebimento. */
  | 'NO_ACCOUNT_LINKED'
  /** Vinculo existe mas foi revogado pelo lojista no painel do provedor. */
  | 'ACCOUNT_REVOKED'
  /** Credencial existe e nao pode ser aberta (cofre fora, chave trocada). */
  | 'CREDENTIAL_UNREADABLE'
  /** Pix online desligado para esta filial por configuracao. */
  | 'DISABLED_FOR_BRANCH';

/**
 * A recusa TIPADA — e a razao de esta porta existir.
 *
 * O caminho perigoso nao e o erro: e o fallback. "Sem credencial da filial,
 * usa a do sistema" e uma linha que qualquer pessoa escreveria achando que
 * esta sendo prestativa, e que manda o dinheiro do cliente para a conta
 * errada sem nenhum sintoma — o QR nasce, o cliente paga, a comanda fecha. So
 * o extrato bancario, meses depois, conta a verdade.
 *
 * Por isso a ausencia de credencial e um ERRO e nao um valor: quem chama nao
 * tem como confundi-lo com sucesso, e nao existe provedor `default` nesta
 * hierarquia para cair dentro.
 */
export class PixOnlineProviderUnavailableError extends Error {
  readonly name = 'PixOnlineProviderUnavailableError';
  readonly code = 'PIX_ONLINE_PROVIDER_UNAVAILABLE';

  constructor(
    readonly reason: PixOnlineUnavailableReason,
    /** Mensagem FIXA por razao — nunca ecoa credencial nem identidade. */
    message: string,
  ) {
    super(message);
  }
}

export const PIX_ONLINE_UNAVAILABLE_MESSAGES: Readonly<
  Record<PixOnlineUnavailableReason, string>
> = Object.freeze({
  NO_ACCOUNT_LINKED:
    'Esta filial ainda nao vinculou uma conta de recebimento para Pix online.',
  ACCOUNT_REVOKED:
    'O vinculo da conta de recebimento foi revogado no provedor; refaca a autorizacao.',
  CREDENTIAL_UNREADABLE:
    'Credencial da conta de recebimento indisponivel para leitura.',
  DISABLED_FOR_BRANCH: 'Pix online desabilitado para esta filial.',
});

export function pixOnlineUnavailable(
  reason: PixOnlineUnavailableReason,
): PixOnlineProviderUnavailableError {
  return new PixOnlineProviderUnavailableError(
    reason,
    PIX_ONLINE_UNAVAILABLE_MESSAGES[reason],
  );
}

export const PIX_ONLINE_PROVIDER_REGISTRY = Symbol(
  'PIX_ONLINE_PROVIDER_REGISTRY',
);

/**
 * O UNICO caminho para obter um provedor de Pix. Nao ha construtor publico de
 * provedor em lugar nenhum deste modulo por decisao, e nao por acaso: enquanto
 * `new AlgumClient()` for possivel fora daqui, alguem vai instanciar um com a
 * credencial global e o furo volta.
 */
export interface PixOnlineProviderRegistry {
  /**
   * Devolve o provedor da filial ou LANCA `PixOnlineProviderUnavailableError`.
   * Nunca devolve `null`, e nunca devolve o provedor de outra filial.
   */
  for(scope: PixOnlineScope): Promise<PixOnlineProvider>;

  /**
   * Responde "esta filial consegue cobrar?" SEM abrir credencial e sem lancar.
   * Existe para a tela poder esconder o botao; jamais para decidir cobranca —
   * quem cobra chama `for()` e trata a recusa.
   */
  availableFor(scope: PixOnlineScope): Promise<boolean>;
}
