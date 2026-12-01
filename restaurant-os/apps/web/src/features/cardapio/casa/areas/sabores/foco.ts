/*
 * O FOCO E A VISTA DA GRADE.
 *
 * O FOCO QUE VOLTA AO CONTROLE quando o painel preso fecha: o painel e preso
 * a uma caixa em volta do controle (o `Button` e a chave da casa nao recebem
 * `ref`), e a caixa nao recebe foco. Depois de fechar, se o foco ficou no
 * <body> ou no painel que sai, ele volta ao controle de dentro da caixa; quem
 * levou o foco a outro lugar (tocou em outro botao) fica onde esta. A volta
 * espera a tarefa seguinte (o painel ja fechou), e nao o proximo quadro: com o
 * painel do navegador escondido o quadro nao vem, e o foco ficaria no <body>.
 *
 * A LINHA A VISTA: a linha do sabor e a linha aberta embaixo dela entram na
 * moldura que rola, descontando a cabeca que gruda (o que o
 * `scrollIntoView` nao sabe). Rola so o necessario e sem animar.
 * Comentario sem acento (catraca de i18n).
 */

const CONTROLE = "button, input, [tabindex]";

export function devolverFoco(caixa: HTMLElement | null): void {
  if (typeof window === "undefined" || !caixa) return;
  window.setTimeout(() => {
    if (!caixa.isConnected) return;
    const documento = caixa.ownerDocument;
    const ativo = documento.activeElement;
    if (ativo && ativo !== documento.body && !ativo.closest(".cdk-pop")) return;
    caixa.querySelector<HTMLElement>(CONTROLE)?.focus({ preventScroll: true });
  }, 0);
}

/** O foco que "Criar como sabor" (Produtos) pede ao chegar: a linha de criacao de Sabores. */
export const FOCO_DO_NOVO = "sabores.novo";

/** O `data-campo` do nome do sabor novo. */
export const CAMPO_DO_NOME_NOVO = "sabores.novoNome";

/** O `data-campo` do preco do sabor novo numa lista (a chegada com o nome ja escrito foca o da lista pedida). */
export function campoDoPrecoNovo(lista: string): string {
  return `sabores.novoPreco:${lista}`;
}

/** Depois que a tela desenhar (a tarefa seguinte), faz `fazer`. */
export function depoisDeDesenhar(fazer: () => void): void {
  if (typeof window === "undefined") return;
  window.setTimeout(fazer, 0);
}

/**
 * Poe a linha do sabor (e a aberta logo abaixo, quando ha) a vista dentro da
 * moldura da grade. Se as duas nao cabem, vale o comeco da linha do sabor.
 */
export function mostrarALinha(linha: HTMLElement | null): void {
  if (!linha) return;
  const quadro = linha.closest<HTMLElement>(".cda-sab-quadro");
  if (!quadro) return;
  /* A linha da recusa e a linha aberta (quando ha) vem logo depois da do sabor. */
  let aberta: HTMLElement | null = null;
  for (let proxima = linha.nextElementSibling; proxima instanceof HTMLElement; proxima = proxima.nextElementSibling) {
    if (!proxima.classList.contains("cda-sab-erro") && !proxima.classList.contains("cda-sab-aberta")) break;
    aberta = proxima;
  }
  const caixa = quadro.getBoundingClientRect();
  const cabeca = quadro.querySelector("thead")?.getBoundingClientRect().height ?? 0;
  /* Na conta da rolagem: `topo` e a rolagem maxima com o comeco da linha logo
     abaixo da cabeca; `fim` e onde acaba a linha aberta (ou a do sabor). */
  const topo = linha.getBoundingClientRect().top - caixa.top - quadro.clientTop + quadro.scrollTop - cabeca;
  const fim = (aberta ?? linha).getBoundingClientRect().bottom - caixa.top - quadro.clientTop + quadro.scrollTop;
  if (quadro.scrollTop > topo) quadro.scrollTop = Math.max(0, topo);
  else if (quadro.scrollTop < fim - quadro.clientHeight) quadro.scrollTop = Math.min(topo, fim - quadro.clientHeight);
}
