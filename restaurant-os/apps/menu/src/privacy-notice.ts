import type { Store } from './api';
import { t } from './strings.ts';

/**
 * O AVISO DE PRIVACIDADE DA LOJA PUBLICA — 02/09/2026 (achado LGPD-05).
 *
 * O QUE EXISTIA. Um `<details>` fechado no checkout com UMA frase ("Nome,
 * telefone e endereco seguem para o restaurante concluir este pedido"). Sem
 * controlador identificado, sem finalidade escrita, sem prazo de guarda, sem
 * canal para o titular exercer direito, sem versao — e sem registro nenhum de
 * que a pessoa leu. Do outro lado, `Customer.privacyConsentAt` existia, SAIA no
 * relatorio de acesso do titular e nao tinha um unico escritor de aplicacao.
 *
 * QUEM E O CONTROLADOR, E DE ONDE VEM O NOME. E o restaurante, nao esta loja:
 * quem decide a finalidade do tratamento e quem recebe o pedido. O nome sai do
 * PERFIL PUBLICO da filial (`store.name`), com o endereco e o telefone que o
 * mesmo perfil ja publica. NAO HA CAMPO DE RAZAO SOCIAL NEM DE CNPJ no
 * repositorio (nem em `Tenant`, nem em `Branch`, nem em `BranchSettings`) —
 * conferido em 02/09/2026. Enquanto nao houver, o aviso identifica o
 * controlador pelo nome de fantasia e pelo endereco, que e a identificacao
 * possivel e verdadeira; a razao social e o CNPJ ficam como pendencia do dono.
 * O modulo nao inventa nenhum dos dois.
 *
 * BASE LEGAL, dita por extenso no aviso. O nome, o telefone e o endereco sao
 * tratados para EXECUTAR O PEDIDO (LGPD art. 7, V) — nao dependem de
 * consentimento, e dizer o contrario seria pedir uma autorizacao que a pessoa
 * nao pode negar sem perder o servico, que e justamente o consentimento que a
 * lei nao reconhece (art. 8, paragrafos 3 e 4). O que a tela colhe e o ACEITE
 * DO AVISO: um ato afirmativo, com data e versao, provando que o texto estava
 * na frente da pessoa quando ela mandou o pedido. O consentimento de verdade,
 * livre e reversivel, e o outro — "lembrar meus dados neste aparelho" —, que ja
 * era opcional e continua sendo.
 */

/**
 * A VERSAO DO AVISO, no formato `AAAA-MM-DD` do dia em que o texto mudou.
 *
 * E ela que viaja no corpo do pedido e fica gravada no ticket. Um booleano
 * "aceitou" nao prova nada seis meses depois, quando o texto ja mudou duas
 * vezes: provar aceite e provar QUAL TEXTO foi aceito.
 *
 * MUDAR O TEXTO ABAIXO OBRIGA A MUDAR ESTA DATA. Sem isso, dois avisos
 * diferentes viveriam sob a mesma versao e o registro do ticket apontaria para
 * o texto errado — que e a unica forma de este campo ficar pior que ausente.
 * O servidor recusa qualquer formato fora de `AAAA-MM-DD` (mais um sufixo
 * curto opcional).
 */
export const PRIVACY_NOTICE_VERSION = '2026-09-02';

/** O que a tela precisa para escrever o aviso. */
export type ControllerIdentity = {
  /** Nome pelo qual o restaurante se apresenta. Nunca vazio. */
  name: string;
  /** Endereco publicado no perfil, quando ha. */
  address: string | null;
  /** Telefone publicado no perfil, quando ha. E o canal do titular. */
  contactPhone: string | null;
};

/**
 * Extrai do perfil publico quem responde pelo dado.
 *
 * `store` nulo acontece no primeiro quadro (perfil ainda carregando) e num
 * rollback da API. Devolve `null` em vez de um nome inventado: um aviso que
 * identifica o controlador como "a loja" nao identifica ninguem, e e melhor a
 * tela nao ter o que dizer do que dizer algo falso. Quem consome trata a
 * ausencia — o checkout so mostra o aviso com a loja carregada.
 */
export function controllerIdentity(
  store: Store | null,
): ControllerIdentity | null {
  const name = store?.name?.trim();
  if (!name) return null;
  return {
    name,
    address: store?.addressLabel?.trim() || null,
    contactPhone: store?.contactPhone?.trim() || null,
  };
}

/**
 * As linhas do aviso, na ordem em que a lei pede que sejam lidas: quem trata,
 * para que, por quanto tempo, e como falar com quem responde.
 *
 * Devolve LISTA e nao um paragrafo unico porque cada linha e um fato separado
 * — e porque um bloco de prosa dentro de um `<details>` no meio do checkout e
 * exatamente o que ninguem le.
 */
export function privacyNoticeLines(
  controller: ControllerIdentity,
): readonly string[] {
  const copy = t.checkout.privacyNotice;
  return [
    copy.controller(controller.name, controller.address),
    copy.purpose,
    copy.retention,
    copy.rights(controller.contactPhone),
    copy.version(PRIVACY_NOTICE_VERSION),
  ];
}
