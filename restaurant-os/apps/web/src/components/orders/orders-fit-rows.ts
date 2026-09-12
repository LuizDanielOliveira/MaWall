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
 *  1. CABECALHO NUNCA SOME. No mockup, o grupo que nao cabe inteiro ganha
 *     `hidden` e desaparece — o que e um corte silencioso no nivel do grupo.
 *     Aqui os cabecalhos sao reservados ANTES das linhas: um grupo pode ficar
 *     com zero linhas a vista, mas ele continua na tela dizendo "0 de 9".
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

/**
 * Quantas linhas de cada grupo cabem, na ordem em que os grupos aparecem.
 *
 * `null` significa "nao da para decidir": a tela mostra tudo. Qualquer numero
 * devolvido ja e uma decisao medida.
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

  for (const group of groups) {
    let visible = 0;
    for (const extent of group.rowExtents) {
      if (!Number.isFinite(extent)) break;
      // LINHA INTEIRA OU NENHUMA: meia linha nao e informacao, e uma mentira
      // sobre o que esta ali.
      if (extent > remaining) break;
      remaining -= extent;
      visible += 1;
    }
    result[group.key] = visible;
  }

  return result;
}
