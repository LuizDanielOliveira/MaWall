import type { ControllerIdentity } from './privacy-notice';

/**
 * O TEXTO DO AVISO DE PRIVACIDADE, VERSAO 2026-10-02 — palavra por palavra.
 *
 * Fonte: `auditoria/loja-app-v5/correcoes-20261002/aviso-privacidade-v2026-10-02.md`,
 * secao "O texto que o cliente le", redigida com o dono em 02/10/2026. O que
 * esta aqui e aquele texto, sem "melhorar de passagem": um aviso de privacidade
 * e um documento com versao, e uma palavra trocada aqui sem trocar a versao em
 * `privacy-notice.ts` faria o registro do aceite apontar para um texto que
 * nunca existiu. `privacy-notice.test.ts` compara o texto inteiro.
 *
 * POR QUE ESTRUTURA E NAO PARAGRAFO. O rascunho tem cinco perguntas com
 * titulo e listas; cada uma vira um bloco com titulo e itens, porque um
 * paragrafo unico dentro de uma folha no meio do checkout e o que ninguem le.
 *
 * O NEGRITO. Nos trechos fixos ele vem marcado com `*...*` (o renderizador
 * parte a frase nos asteriscos). O que vem do cadastro da loja — nome,
 * endereco, telefone — NUNCA passa por essa leitura: entra como par
 * `[texto, negrito]`, entao um asterisco num nome de loja continua sendo um
 * asterisco e nao abre um negrito no meio do aviso.
 *
 * MORA FORA DE `privacy-notice.ts` DE PROPOSITO. Aquele modulo e importado
 * pelo `App` (a versao viaja no pedido da mesa) e por isso entra no pacote
 * que toda Home baixa. Este so e importado pelo componente do aviso, que vive
 * nos pedacos preguicosos de conta, entrada e fechamento.
 */

/**
 * Um trecho: texto fixo (com `*negrito*`) ou valor do cadastro `[texto,
 * negrito, link?]`. O link so existe no telefone da loja em "Seus direitos"
 * (UX da R1, m5): quem le o aviso no celular toca para ligar, como no
 * "Esqueci minha senha". O TEXTO nao muda — a versao do aviso continua a mesma.
 */
export type NoticeSegment = string | readonly [text: string, bold: boolean, href?: string];
/** Uma frase do aviso, em trechos. */
export type NoticeRich = readonly NoticeSegment[];
export type NoticeSection = {
  title: string;
  lead?: NoticeRich;
  items?: readonly NoticeRich[];
  tail?: NoticeRich;
};

/**
 * As cinco perguntas, na ordem do rascunho aprovado. `{nome da loja}`,
 * `{, endereco}` e `{telefone ou WhatsApp da loja}` saem do perfil publico da
 * filial; sem telefone publicado, o canal vira "canal de atendimento da loja"
 * — nunca uma linha vazia nem um "undefined" no meio do aviso.
 */
export function privacyNoticeSections(controller: ControllerIdentity): NoticeSection[] {
  // O mesmo `tel:` do botao de ligar (`StoreContact`): so digitos, com +55.
  const digits = controller.contactPhone?.replace(/\D/g, '') ?? '';
  return [
    {
      title: 'Quem cuida dos seus dados',
      lead: [
        'Quem trata seus dados é ',
        [controller.name, true],
        [controller.address ? `, ${controller.address}` : '', false],
        '. É o restaurante que recebe o seu pedido. O aplicativo da loja é fornecido pela MaWall, que opera o sistema em nome do restaurante.',
      ],
    },
    {
      title: 'Para que usamos',
      items: [
        ['*Pedido:* nome, telefone e endereço são usados para preparar, cobrar e entregar o pedido.'],
        ['*Conta:* telefone e senha servem para você entrar. A conta guarda seus pedidos, endereços e pontos do Clube.'],
        ['*Clube:* os pontos são calculados pelos pedidos que você faz com a conta.'],
        ['*Novidades e promoções:* só se você marcar a opção no cadastro. Você pode desmarcar quando quiser, em Conta → Privacidade.'],
      ],
      tail: ['Não vendemos seus dados.'],
    },
    {
      title: 'Quem mais participa',
      lead: ['Só o necessário para o pedido acontecer:'],
      items: [
        ['*Mercado Pago:* processa o pagamento online. Os dados do cartão são digitados direto no campo seguro do Mercado Pago. Se você salvar um cartão, quem guarda é o Mercado Pago. Nós guardamos só uma referência, nunca o número.'],
        ['*Cloudflare:* faz a verificação anti-robô.'],
        ['*Mapbox:* localiza o endereço de entrega.'],
        ['*Resend:* envia o e-mail de recuperação de senha, quando você cadastrar um e-mail.'],
      ],
    },
    {
      title: 'Por quanto tempo',
      items: [
        ['*Pedidos:* guardados pelo prazo da obrigação fiscal.'],
        ['*Conta e pontos:* apagados depois de 24 meses sem nenhum pedido ou acesso.'],
        ['*Este aparelho:* guarda nome, telefone e endereço por 30 dias, só se você marcar "Lembrar meus dados".'],
      ],
    },
    {
      title: 'Seus direitos',
      lead: ['Você pode ver, corrigir, levar ou apagar seus dados, e desmarcar as novidades:'],
      items: [
        ['pelo ', [controller.contactPhone ?? 'canal de atendimento da loja', true, digits.length >= 8 ? `tel:+${digits.length > 11 ? digits : `55${digits}`}` : undefined], ';'],
        ['em Conta → Privacidade → *Excluir minha conta*.'],
      ],
      tail: ['Excluir a conta apaga os pontos do Clube.'],
    },
  ];
}

/** A frase sem marcacao — para o leitor de teste e para quem copia o aviso. */
export function noticePlainText(rich: NoticeRich): string {
  return rich.map((segment) => (typeof segment === 'string' ? segment.replaceAll('*', '') : segment[0])).join('');
}
