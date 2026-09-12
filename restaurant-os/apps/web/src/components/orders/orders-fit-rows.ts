/**
 * O CORTE HONESTO DA LISTA — medir ANTES de esconder, e nunca cortar pela
 * metade.
 *
 * O mockup aprovado (11/09/2026) nao rola a lista de pedidos: ele CLIPA o que
 * nao cabe e ANUNCIA o resto no cabecalho do grupo ("4 de 9"). A onda entregou
 * `overflow-y: auto` — rolagem que o desenho nao tem, e que esconde sem dizer:
 * numa tela de operacao ninguem rola para conferir se sobrou pedido, e o
 * cabecalho dizia o total como se tudo estivesse a vista.
 *
 * Este modulo e a CONTA, separada da medicao. Quem mede e `OrdersList` (uma
 * passada de layout, com as alturas reais); quem decide e aqui, onde se pode
 * avaliar em teste sem navegador.
 *
 * DUAS DIFERENCAS DELIBERADAS PARA O MOCKUP, as duas a favor da honestidade:
 *
 *  1. CABECALHO NUNCA SOME, E E PORTA. No mockup, o grupo que nao cabe inteiro
 *     ganha `hidden` e desaparece — corte silencioso no nivel do grupo. Aqui os
 *     cabecalhos sao reservados ANTES das linhas, e cada um e um BOTAO que abre
 *     o grupo inteiro (o `openGroup` do mockup: "todos os pedidos deste
 *     estado"). Um grupo pode ficar com zero linhas a vista, mas nunca fica sem
 *     caminho ate os pedidos dele — esconder sem saida seria pior que a
 *     rolagem que esta folha veio tirar.
 *  2. SEM MEDIDA, SEM CORTE. Antes da primeira passada de layout (ou com
 *     altura nao mensuravel) a lista mostra TUDO. Esconder por padrao seria
 *     esconder no pior momento: o primeiro quadro.
 */

/**
 * Um grupo, ja medido pela tela.
 *
 * As medidas sao EXTENSOES, nao alturas: cada numero ja inclui o espaco que
 * aquele pedaco consome de fato, gaps incluidos. Reconstruir a soma a partir
 * de `height` + um `gap` lido do CSS erra por alguns pixels — e alguns pixels
 * sao exatamente a diferenca entre "a ultima linha cabe" e "a ultima linha
 * aparece cortada ao meio", que e o que a lei do mockup proibe.
 */
export type FitGroupInput = {
  key: string;
  /**
   * Do topo deste grupo ate o topo da primeira linha dele: o cabecalho, o
   * espaco acima do grupo e o espaco abaixo do cabecalho, em px.
   */
  headerExtent: number;
  /** Quanto cada linha adianta a lista, em px (o gap antes dela incluido). */
  rowExtents: number[];
};

export type FitRowsInput = {
  /** Altura util da area da lista, em px. */
  available: number;
  groups: FitGroupInput[];
};

/** Quantas linhas cada grupo mostra. Ausente = mostrar todas. */
export type FitRowsResult = Record<string, number>;

/** Uma secao medida pela tela, em POSICOES absolutas (px de viewport). */
export type MeasuredSection = {
  key: string;
  /** Fundo da secao, usado quando ela nao tem nenhuma linha. */
  bottom: number;
  /** Topo e fundo de cada linha, na ordem em que aparecem. */
  rows: { top: number; bottom: number }[];
};

/**
 * DE POSICOES PARA EXTENSOES — a conta que a tela fazia dentro do efeito.
 *
 * Ela vivia no meio do `useLayoutEffect` de `OrdersList`, entre chamadas de
 * `getBoundingClientRect`, e por isso o unico contrato possivel sobre ela era
 * um regex sobre o nome das variaveis locais ("`rowExtents.push(bottom -
 * anterior)`") — prova que quebra quando alguem renomeia e passa quando o
 * defeito volta com outro nome. Aqui ela e uma funcao: entram retangulos,
 * saem extensoes, e o contrato mede o RESULTADO.
 *
 * EXTENSOES, e nao alturas: ha tres gaps em jogo (entre secoes, entre
 * cabecalho e linhas, entre linhas). Reconstruir a soma a partir de `height`
 * mais um gap lido do CSS erra por alguns pixels — exatamente a diferenca
 * entre a ultima linha caber e ela aparecer cortada ao meio.
 */
export function measureGroupExtents(input: {
  /** Onde o conteudo do container comeca (topo + padding de cima). */
  contentTop: number;
  sections: MeasuredSection[];
}): FitGroupInput[] {
  let cursor = input.contentTop;
  return input.sections.map((section) => {
    const topoDasLinhas = section.rows[0]?.top ?? section.bottom;
    const headerExtent = topoDasLinhas - cursor;
    const rowExtents: number[] = [];
    let anterior = topoDasLinhas;
    for (const row of section.rows) {
      rowExtents.push(row.bottom - anterior);
      anterior = row.bottom;
    }
    cursor = anterior;
    return { key: section.key, headerExtent, rowExtents };
  });
}

/**
 * Quantas linhas de cada grupo cabem, na ordem em que os grupos aparecem.
 *
 * `null` significa "nao da para decidir": a tela mostra tudo. Qualquer numero
 * devolvido ja e uma decisao medida.
 *
 * O PISO DE UMA LINHA VEM ANTES DA GANANCIA. A versao anterior enchia o
 * primeiro grupo ate o fim e so entao passava ao seguinte: numa tela apertada
 * "Decidir agora" comia o espaco inteiro e "Pronto para sair" ficava com
 * cabecalho e ZERO linhas — comida pronta esperando saida, invisivel para
 * quem olha a Central. Agora cada grupo com pedido leva a PRIMEIRA linha antes
 * de qualquer grupo levar a segunda; so depois o resto vai para o mais
 * urgente.
 */
export function fitGroupRows(input: FitRowsInput): FitRowsResult | null {
  const { available, groups } = input;
  if (!Number.isFinite(available) || available <= 0) return null;
  if (groups.length === 0) return null;

  // Sem medida em algum cabecalho a conta seria chute: mostra tudo.
  if (groups.some((group) => !Number.isFinite(group.headerExtent))) return null;

  /*
   * OS CABECALHOS PRIMEIRO. Eles carregam o "4 de 9" — sao exatamente a parte
   * que nao pode ser cortada, porque e ela que anuncia o corte. Reserva-los
   * antes garante que o ultimo grupo apareca dizendo quantos pedidos ele tem,
   * mesmo quando nenhuma linha dele couber.
   */
  let remaining = available;
  for (const group of groups) remaining -= group.headerExtent;

  const result: FitRowsResult = {};
  for (const group of groups) result[group.key] = 0;

  /*
   * PRIMEIRA PASSADA — O PISO. Uma linha para cada grupo que tem pedido, na
   * ordem da urgencia. Grupo cuja primeira linha nao cabe e PULADO, e nao
   * interrompe a fila: o grupo seguinte ainda pode caber, e deixa-lo de fora
   * so por causa do vizinho esconderia pedido sem motivo nenhum.
   */
  for (const group of groups) {
    const first = group.rowExtents[0];
    if (first === undefined || !Number.isFinite(first)) continue;
    if (first > remaining) continue;
    remaining -= first;
    result[group.key] = 1;
  }

  /*
   * SEGUNDA PASSADA — O RESTO, na ordem da urgencia. Aqui sim o grupo que
   * decide primeiro leva tudo o que sobrou.
   */
  for (const group of groups) {
    for (let i = result[group.key]; i < group.rowExtents.length; i += 1) {
      const extent = group.rowExtents[i];
      if (!Number.isFinite(extent)) break;
      // LINHA INTEIRA OU NENHUMA: meia linha nao e informacao, e uma mentira
      // sobre o que esta ali.
      if (extent > remaining) break;
      remaining -= extent;
      result[group.key] += 1;
    }
  }

  return result;
}

/**
 * COMO O CABECALHO DO GRUPO SE APRESENTA.
 *
 * `"rows"`    — ha linha a vista abaixo dele: o cabecalho e rotulo e contagem.
 * `"summary"` — o grupo TEM pedido e nenhum esta a vista (nao coube, ou o
 *   grupo esta recolhido). Ai o cabecalho e a UNICA coisa que restou daquele
 *   estado, e ele deixa de ser rotulo para ser a LINHA-RESUMO clicavel do
 *   grupo. Cabecalho sozinho, sem linha e sem porta, e o pior dos mundos: o
 *   pedido existe, a tela o CONTA, e nao ha caminho ate ele.
 */
/**
 * O QUE FAZ A MEDIDA VALER OUTRA VEZ — e so isso.
 *
 * O efeito de medicao rodava SEM lista de dependencias, e a Central
 * re-renderiza a cada segundo (o relogio de cada linha): era um `hidden`
 * ligado e desligado em TODAS as linhas, mais um layout sincrono forcado, uma
 * vez por segundo, na tela que precisa responder ao toque.
 *
 * O que muda a conta e: quais grupos existem, quais pedidos estao neles, o
 * total anunciado, o grupo recolhido, a vista de grupo aberta — e o MINUTO. O
 * minuto entra porque um chip de atraso pode nascer e mudar a ALTURA de uma
 * linha sem mudar nada do resto; uma vez por minuto em vez de sessenta.
 *
 * A altura UTIL nao entra: ela nao depende do conteudo, e quem a observa e o
 * ResizeObserver do container.
 */
export function fitSignature(input: {
  groups: { key: string; total: number; orderIds: string[] }[];
  now: number;
  doneExpanded: boolean;
  openGroup: string | null;
}): string {
  return [
    input.openGroup ?? "",
    input.doneExpanded ? "1" : "0",
    Math.floor(input.now / 60_000),
    ...input.groups.map(
      (group) => `${group.key}:${group.total}:${group.orderIds.join(",")}`,
    ),
  ].join("|");
}

export function groupHeadKind(input: {
  /** Linhas efetivamente a vista. */
  shown: number;
  /** Total REAL do grupo. */
  total: number;
}): "rows" | "summary" {
  if (input.total <= 0) return "rows";
  return input.shown > 0 ? "rows" : "summary";
}
