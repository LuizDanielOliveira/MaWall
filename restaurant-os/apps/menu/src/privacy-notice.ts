import type { Store } from './api';

/**
 * O AVISO DE PRIVACIDADE DA LOJA PUBLICA — 02/09/2026 (achado LGPD-05),
 * reescrito em 02/10/2026 (achado X12 da analise de 01/10).
 *
 * O QUE EXISTIA. Um `<details>` fechado no checkout com UMA frase ("Nome,
 * telefone e endereco seguem para o restaurante concluir este pedido"). Sem
 * controlador identificado, sem finalidade escrita, sem prazo de guarda, sem
 * canal para o titular exercer direito, sem versao — e sem registro nenhum de
 * que a pessoa leu. Do outro lado, `Customer.privacyConsentAt` existia, SAIA no
 * relatorio de acesso do titular e nao tinha um unico escritor de aplicacao.
 *
 * POR QUE A VERSAO 2026-09-02 MORREU. Ela dizia que os dados "nao sao usados
 * para propaganda" — e isso deixou de ser verdade quando a conta, o Clube e a
 * caixa de novidades entraram. Um aviso que contradiz a caixa marcada ao lado
 * dele nao e aviso. O texto novo (2026-10-02) foi redigido com o dono e mora
 * em `privacy-notice-text.ts`, palavra por palavra; ESTE modulo ficou so com o
 * que o caminho do pedido precisa (a versao e o controlador), para que o texto
 * longo viaje no pedaco preguicoso das telas que o mostram e nao na entrada.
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
 * BASE LEGAL (a mesma desde 02/09). Pedido: execucao de contrato (LGPD art. 7,
 * V). Conta e Clube: execucao do contrato de fidelidade (art. 7, V). Novidades:
 * consentimento (art. 7, I), livre e revogavel — a UNICA linha que depende da
 * caixa marcada. O que a tela colhe no pedido continua sendo o ACEITE DO
 * AVISO: um ato afirmativo, com data e versao, provando que o texto estava na
 * frente da pessoa quando ela mandou o pedido.
 */

/**
 * A VERSAO DO AVISO, no formato `AAAA-MM-DD` do dia em que o texto mudou.
 *
 * E ela que viaja no corpo do pedido e do cadastro e fica gravada no registro.
 * Um booleano "aceitou" nao prova nada seis meses depois, quando o texto ja
 * mudou duas vezes: provar aceite e provar QUAL TEXTO foi aceito.
 *
 * MUDAR O TEXTO DE `privacy-notice-text.ts` OBRIGA A MUDAR ESTA DATA. Sem
 * isso, dois avisos diferentes viveriam sob a mesma versao e o registro
 * apontaria para o texto errado — que e a unica forma de este campo ficar pior
 * que ausente. O servidor recusa qualquer formato fora de `AAAA-MM-DD` (mais
 * um sufixo curto opcional).
 */
export const PRIVACY_NOTICE_VERSION = '2026-10-02';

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
