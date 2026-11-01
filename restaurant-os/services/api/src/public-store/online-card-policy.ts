/**
 * A POLITICA DE CARTAO QUE A LOJA PUBLICA — e as tres coisas que precisam
 * estar de pe ao mesmo tempo para o formulario existir.
 *
 * Funcao pura, fora do controller, pelo mesmo motivo de `payment-intent.ts`: a
 * decisao "esta loja oferece cartao?" tem entradas de origens diferentes
 * (release, banco, conta vinculada) e nenhuma delas e obvia. Num `return` de
 * controller ela viraria uma expressao de cinco linhas que ninguem consegue
 * testar sem subir o Nest inteiro.
 *
 * FALHA FECHADA EM TODOS OS CAMINHOS. Faltando qualquer peca, a resposta e
 * `disabled` — e nao "oferece e da erro depois". Quem paga com cartao e nao
 * encontra a opcao paga de outro jeito; quem encontra a opcao, digita os
 * dezesseis digitos e leva um erro no ultimo toque, fecha a aba.
 *
 * ---------------------------------------------------------------------------
 * O QUE MUDOU NA MIGRACAO PARA O MERCADO PAGO, e por que duas entradas sumiram.
 *
 * A versao anterior lia `PAGSEGURO_CARD_PUBLIC_KEY` e `PAGSEGURO_TOKEN` do
 * AMBIENTE: uma chave publica, um token, uma conta bancaria — para todas as
 * filiais de todos os clientes. O mesmo furo que o Pix ja teve, e no cartao ele
 * custa mais caro, porque ninguem le um QR antes de digitar dezesseis digitos.
 * Agora a chave publica vem da CONTA VINCULADA da filial, e ela e a chave da
 * conta que vai receber o dinheiro daquela venda. Sem conta vinculada, sem
 * cartao — nao ha credencial global para cair dentro.
 *
 * `threeDSecure` e `threeDSecureSession` sairam do contrato, e a remocao e a
 * correcao. Elas descreviam o desenho do PagBank, em que a autenticacao e uma
 * SESSAO pedida ao provedor ANTES de o cliente digitar. No Mercado Pago o 3-D
 * Secure nao existe assim: o desafio volta na RESPOSTA do pagamento, com um
 * endereco para o navegador abrir. Manter os dois campos publicaria uma
 * promessa que esta loja nao tem como cumprir — e, pior, o gate antigo
 * (`required` sem sessao = nao oferece) travaria o cartao para sempre, porque a
 * sessao nunca vai existir neste provedor. Quem trata o desafio agora e o
 * desfecho `CHALLENGE` da porta de cartao.
 * ---------------------------------------------------------------------------
 */

/** O que a vitrine consome. Minusculas de proposito: contrato pequeno e estavel. */
export type PublicOnlineCardPolicy = {
  mode: 'disabled' | 'offered';
  /**
   * QUAL SDK a loja deve carregar. `null` quando nao ha cartao.
   *
   * Existe porque a loja precisa escolher uma biblioteca ANTES de saber
   * qualquer outra coisa, e escolher errado e uma tela que monta, aceita os
   * dados e falha no ultimo toque. Publicar o nome do provedor tambem impede a
   * classe de defeito em que uma API nova conversa com uma loja antiga: a loja
   * que nao reconhece o nome nao oferece cartao, em vez de tentar o SDK que ela
   * conhece contra uma conta que nao e daquele provedor.
   */
  provider: 'mercadopago' | 'pagbank' | null;
  /**
   * A chave PUBLICA DA CONTA QUE RECEBE, usada exclusivamente no navegador.
   *
   * PUBLICAR ESTA CHAVE E SEGURO E E O DESENHO DO PROVEDOR: ela existe para
   * tokenizar o cartao no cliente e aparece no HTML de qualquer loja que use o
   * SDK deles. O que ela permite fazer e criar um token que so credita a conta
   * dela mesma. O que nunca sai daqui e o TOKEN da conta, que so existe dentro
   * do processo da API e nem sequer atravessa esta funcao.
   */
  publicKey: string | null;
  maxInstallments: number;
  minInstallmentCents: number;
  /**
   * Qual ambiente a credencial da FILIAL exerce.
   *
   * Sai do prefixo da propria chave, e nao de uma coluna nem de uma variavel
   * do processo. Uma coluna dizendo `sandbox` com uma chave de producao dentro
   * seria uma loja inteira convencida de estar em teste enquanto move dinheiro
   * real — e o SDK apontado para o ambiente errado produz uma recusa sem
   * mensagem, no ultimo toque do fluxo.
   */
  environment: 'sandbox' | 'production';
};

/** A conta vinculada da filial, como esta funcao precisa dela. */
export type OnlineCardAccount = {
  /** `mercadopago`. Vem da linha, nunca de uma constante daqui. */
  provider: string;
  /**
   * `null` quando a conta foi vinculada antes de esta coluna existir, ou
   * quando o provedor nao devolveu a chave. Nula significa "esta filial nao
   * oferece cartao", e o lojista descobre isso no painel dele
   * (`MercadoPagoAccountStatus.cardReady`), nunca no ultimo toque do cliente.
   */
  publicKey: string | null;
};

export type OnlineCardPolicyInput = {
  /** `release.PUBLIC_CARD_ONLINE` — a parede do AMBIENTE (BLK-CARD-001). */
  releaseEnabled: boolean;
  /** `BranchSettings` — a politica da FILIAL. */
  branch: {
    acceptsOnlineCard: boolean;
    maxInstallments: number;
    minInstallmentCents: number;
  } | null;
  /**
   * A conta de recebimento da filial. `null` = nunca vinculou, ou o vinculo
   * esta revogado. Quem resolve isto e o registry de cartao, e ele nao abre
   * credencial nenhuma para responder — ver `publicKeyFor`.
   */
  account: OnlineCardAccount | null;
};

/**
 * OS PROVEDORES DE CARTAO DESTE SISTEMA: Mercado Pago e PagBank (Connect).
 *
 * Comparar contra uma lista fechada, em vez de aceitar qualquer string, e o
 * que impede uma linha de banco com `provider: 'pagseguro'` — sobra de
 * migracao, dado de teste, a conta GLOBAL antiga — de fazer a loja carregar o
 * SDK errado com a chave certa. O `mode` resultante e `disabled`, que e a
 * resposta segura.
 */
const PROVEDORES_SUPORTADOS = ['mercadopago', 'pagbank'] as const;
type ProvedorSuportado = (typeof PROVEDORES_SUPORTADOS)[number];

function suportado(
  provider: string | undefined,
): provider is ProvedorSuportado {
  return (PROVEDORES_SUPORTADOS as readonly string[]).includes(provider ?? '');
}

/**
 * O AMBIENTE SAI DO PREFIXO DA CHAVE, e nao de configuracao.
 *
 * Mesma doutrina de `ambienteDoToken` no registry, e pelo mesmo motivo: a
 * unica fonte que nao pode divergir do que de fato acontece e a propria
 * credencial. Uma configuracao dizendo o contrario nao muda para onde o
 * dinheiro vai; so muda o que a tela acredita.
 */
function ambienteDaChave(publicKey: string): 'sandbox' | 'production' {
  return publicKey.startsWith('TEST-') ? 'sandbox' : 'production';
}

/**
 * A PERGUNTA BARATA, feita ANTES de ir ao banco.
 *
 * Existe para o controller decidir se vale consultar a conta vinculada. A rota
 * do cardapio e recarregada por todo visitante anonimo, e uma consulta por
 * pageview para descobrir que a filial nem aceita cartao seria trabalho puro:
 * as duas entradas daqui ja moram em memoria quando a rota monta a resposta.
 */
export function podeOferecerCartao(
  releaseEnabled: boolean,
  branch: { acceptsOnlineCard: boolean } | null,
): boolean {
  return releaseEnabled && branch?.acceptsOnlineCard === true;
}

/**
 * `null` significa "esta API nao tem cartao", e e diferente de
 * `{ mode: 'disabled' }`.
 *
 * O primeiro e o estado de hoje: a capability esta fechada, e a loja se comporta
 * exatamente como se esta frente nao existisse. O segundo e uma loja numa
 * instalacao COM cartao que escolheu nao usar, ou que ainda nao vinculou conta —
 * e a diferenca importa para quem for depurar, porque so o segundo prova que a
 * configuracao chegou ate aqui.
 */
export function resolveOnlineCardPolicy(
  input: OnlineCardPolicyInput,
): PublicOnlineCardPolicy | null {
  if (!input.releaseEnabled) return null;

  /*
   * O TETO E O PISO SAO PUBLICADOS MESMO COM O CARTAO DESLIGADO.
   *
   * A tela nao usa nenhum dos dois quando `mode` e `disabled`, e devolve-los
   * assim mesmo custa dois numeros no JSON e evita a classe de defeito em que
   * ligar o cartao no painel exige um segundo carregamento para o teto de
   * parcelas aparecer.
   */
  const maxInstallments = Math.min(
    12,
    Math.max(1, Math.trunc(input.branch?.maxInstallments ?? 1) || 1),
  );
  const minInstallmentCents = Math.max(
    0,
    Math.trunc(input.branch?.minInstallmentCents ?? 0) || 0,
  );

  const chave = (input.account?.publicKey ?? '').trim();
  const offered =
    input.branch?.acceptsOnlineCard === true &&
    suportado(input.account?.provider) &&
    // Sem chave publica nao ha como tokenizar no navegador, e a alternativa
    // seria o numero do cartao passar pelo nosso servidor — que e exatamente o
    // que esta frente existe para impedir.
    chave.length > 0;

  return {
    mode: offered ? 'offered' : 'disabled',
    provider:
      offered && suportado(input.account?.provider)
        ? input.account.provider
        : null,
    // A chave so viaja quando a loja de fato oferece: publicar a credencial de
    // uma instalacao que nao usa cartao seria expor superficie a toa.
    publicKey: offered ? chave : null,
    maxInstallments,
    minInstallmentCents,
    /*
     * Sem chave, `sandbox`. E o lado seguro do unico jeito que essa escolha
     * pode ser insegura: uma loja desligada anunciando `production` nao muda
     * nada hoje, mas convida quem for depurar amanha a concluir que a
     * credencial de producao ja estaria valendo.
     */
    environment: chave ? ambienteDaChave(chave) : 'sandbox',
  };
}
