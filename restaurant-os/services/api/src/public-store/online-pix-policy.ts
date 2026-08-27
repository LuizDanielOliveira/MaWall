import { PublicOrderOnlinePixMode } from '@prisma/client';

/**
 * O PIX DO LINK TAMBEM PRECISA DE UMA CONTA VINCULADA — e ate agora ninguem
 * perguntava.
 *
 * O DEFEITO QUE ESTE MODULO FECHA. O payload publico decidia o Pix online com
 * DUAS entradas: a capability de release e a coluna da filial. O cartao, ao
 * lado, decidia com TRES — as duas mesmas mais a CONTA QUE RECEBE, e devolvia
 * `disabled` sem ela. A assimetria nao aparecia porque a coluna do Pix nascia
 * `DISABLED`: para uma loja anunciar Pix alguem tinha de liga-lo a mao, e quem
 * ligava normalmente acabara de vincular a conta.
 *
 * Com o Pix nascendo `OFFERED`, a assimetria vira defeito imediato: TODA filial
 * do sistema passaria a anunciar "pague por Pix" — inclusive as que nunca
 * autorizaram o Mercado Pago. O cliente escolheria Pix, o servidor aceitaria a
 * intencao, `createTicketPixCharge` recusaria por `PIX_ONLINE_NOT_CONFIGURED`,
 * e o pedido nasceria SEM QR. Numa filial que exige pagar antes ele seria
 * desfeito na hora; nas outras, o cliente ficaria com uma tela de pagamento sem
 * pagamento.
 *
 * `availableFor` JA EXISTIA no registry, com o proprio comentario dizendo
 * "existe para a tela poder esconder o botao" — e nenhuma tela chamava. Era o
 * unico consumidor que faltava, e este modulo e ele.
 *
 * A PERGUNTA E DE TELA, NUNCA DE COBRANCA. Entre esta consulta e o pedido o
 * lojista pode revogar o vinculo no painel do provedor; so a tentativa real
 * descobre isso. Quem cobra continua chamando `for()` e tratando a recusa.
 */

/** O que a vitrine consome. Minusculas: contrato pequeno e estavel. */
export type PublicOnlinePixMode = 'disabled' | 'offered' | 'required';

export type OnlinePixPolicyInput = {
  /** A capability global. Fechada, a loja se comporta como se o Pix nao existisse. */
  releaseEnabled: boolean;
  /** A politica da filial. `null` = filial sem linha de settings. */
  branchMode: PublicOrderOnlinePixMode | null;
  /**
   * A filial tem conta de recebimento capaz de emitir Pix?
   *
   * `null` significa NAO SABEMOS — registry ausente no processo, consulta que
   * falhou. Ele cai no mesmo lado de `false`, e essa e a unica escolha
   * defensavel: anunciar Pix sem saber se ha conta e prometer ao cliente um
   * pagamento que pode nao existir, e ele so descobre depois de fechar a
   * sacola.
   */
  accountReady: boolean | null;
};

/**
 * A PERGUNTA BARATA, feita ANTES de ir ao banco.
 *
 * Gemea de `podeOferecerCartao`, e pelo mesmo motivo: a rota do cardapio e
 * recarregada por todo visitante anonimo, e consultar a conta por pageview para
 * descobrir que a filial desligou o Pix seria trabalho puro. As duas entradas
 * daqui ja moram em memoria quando a rota monta a resposta.
 */
export function podeOferecerPix(
  releaseEnabled: boolean,
  branchMode: PublicOrderOnlinePixMode | null,
): boolean {
  return (
    releaseEnabled &&
    branchMode !== null &&
    branchMode !== PublicOrderOnlinePixMode.DISABLED
  );
}

/**
 * O modo que a vitrine recebe — FALHA FECHADA em todos os caminhos.
 *
 * Faltando qualquer peca a resposta e `disabled`, e nao "oferece e da erro
 * depois". Quem nao encontra o Pix paga de outro jeito; quem encontra, fecha a
 * sacola e descobre no fim que nao ha QR, fecha a aba.
 */
export function resolveOnlinePixMode(
  input: OnlinePixPolicyInput,
): PublicOnlinePixMode {
  if (!podeOferecerPix(input.releaseEnabled, input.branchMode)) {
    return 'disabled';
  }
  // `!== true` e nao `=== false`: "nao sabemos" (null) cai aqui junto com
  // "nao tem". Ver `accountReady`.
  if (input.accountReady !== true) return 'disabled';
  return input.branchMode === PublicOrderOnlinePixMode.REQUIRED
    ? 'required'
    : 'offered';
}
