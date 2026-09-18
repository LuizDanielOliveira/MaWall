/**
 * QUEM APARECE QUANDO DOIS ROTULOS DISPUTAM O MESMO PEDACO DE TELA.
 *
 * O salao desenha um rotulo por mesa e um por estacao. Em cima de uma camera
 * ortografica afastada, seis mesas e sete estacoes viram treze caixas de texto
 * do mesmo tamanho no mesmo canto — foi exatamente o que o Luiz mandou em
 * 09/09/2026: "Totem de atendimento" por cima de "Totem de atendimento copia",
 * ambos por cima da mesa 05.
 *
 * A regra e a de um mapa de verdade: ninguem se sobrepoe, e quando dois brigam
 * pelo mesmo espaco quem tem mais o que dizer fica. Prioridade decide primeiro
 * (o selecionado ganha de mesa, que ganha de estacao); empate vai para quem
 * esta mais perto da camera, que e quem o operador esta olhando.
 *
 * Funcao pura de proposito: a decisao e testavel sem navegador, sem three e
 * sem React — so retangulos em pixels.
 */

export type LabelBox = {
  id: string;
  /** Centro do rotulo em pixels da tela. */
  x: number;
  y: number;
  /** Tamanho estimado do rotulo em pixels (nao medimos o DOM: custa layout). */
  width: number;
  height: number;
  /** 2 = selecionado, 1 = mesa, 0 = estacao. Maior vence. */
  priority: number;
  /** Profundidade em NDC: menor esta mais perto da camera. */
  depth: number;
  /** Fora do tronco de visao: nunca ocupa espaco nem esconde ninguem. */
  offscreen?: boolean;
};

/** Folga em pixels entre dois rotulos vizinhos, para nao se encostarem. */
const GUTTER = 6;

function overlaps(a: LabelBox, b: LabelBox) {
  return (
    Math.abs(a.x - b.x) * 2 < a.width + b.width + GUTTER * 2 &&
    Math.abs(a.y - b.y) * 2 < a.height + b.height + GUTTER * 2
  );
}

/**
 * Devolve os ids que devem ficar ESCONDIDOS. Esconder e o padrao seguro: um
 * rotulo que o layout nao conseguiu posicionar some, e nao cobre o salao.
 */
export function hiddenLabelIds(boxes: readonly LabelBox[]): Set<string> {
  const hidden = new Set<string>();
  const ordered = [...boxes].sort(
    (a, b) => b.priority - a.priority || a.depth - b.depth || a.id.localeCompare(b.id),
  );
  const kept: LabelBox[] = [];
  for (const box of ordered) {
    if (box.offscreen) {
      // Fora da tela o navegador ja nao desenha; escondendo aqui tambem
      // paramos de pagar o custo de posicionar um elemento invisivel.
      hidden.add(box.id);
      continue;
    }
    if (kept.some((other) => overlaps(box, other))) {
      hidden.add(box.id);
      continue;
    }
    kept.push(box);
  }
  return hidden;
}

/**
 * Largura estimada de um rotulo em pixels. Medir o elemento real custaria um
 * layout sincrono por rotulo a cada recalculo; para decidir sobreposicao a
 * estimativa basta, e erra para MAIS — o que so torna a regra mais cautelosa.
 *
 * O teto acompanha o CSS, e nao o contrario. `.studio-object-label` desenha
 * ate 170px de <strong> + 150px de <small> + a moldura (9px de padding de cada
 * lado, 1px de borda, 7px de gap do flex e 2px de margem do <small>): perto de
 * 340px. Enquanto o teto aqui era 260px a camada aprovava como "sem conflito"
 * dois rotulos compridos que na tela se cobriam — ela reintroduzia em silencio
 * o problema que foi escrita para resolver, justo nos rotulos que mais pesam.
 *
 * Os dois textos tem metricas diferentes e por isso contam separado: o nome
 * sai num <strong> de 12px peso 650, o detalhe num <small> de 10px regular.
 * Uma media unica inflava o detalhe e encolhia o nome ao mesmo tempo.
 */
const NAME_GLYPH = 6.9;
const DETAIL_GLYPH = 5.6;
/** Padding horizontal (9px x2) mais a borda (1px x2). */
const LABEL_CHROME = 20;
/** So existe quando ha detalhe: o gap do flex mais a margem do <small>. */
const DETAIL_GAP = 9;
export function estimateLabelWidth(name: string, detail = '', max = 340) {
  const text = name.length * NAME_GLYPH + (detail ? detail.length * DETAIL_GLYPH + DETAIL_GAP : 0);
  return Math.min(max, Math.max(46, Math.round(text) + LABEL_CHROME));
}

/**
 * ALTURA DO ROTULO ACIMA DO OBJETO, em unidades da cena.
 *
 * Existe uma copia so porque a mesma altura e usada em dois lugares: o <Html>
 * que desenha o rotulo e a ancora que a camada projeta para decidir
 * sobreposicao. Se as duas contas divergirem, a camada decide sobre uma tela
 * que nao e a que o operador ve — e o sintoma seria um rotulo sumindo sem
 * nada por perto. Uma funcao so torna a divergencia impossivel.
 */
export type LabelAnchorAppearance = { kind: string; height: number; variant?: string };

export const tableLabelLift = (appearance: LabelAnchorAppearance) =>
  Math.max(1.12, appearance.height + .48);

/**
 * O rotulo da estacao nasce logo acima do TOPO REAL do movel.
 *
 * Ate 09/2026 um bar ou uma cozinha SEM variante multiplicava a altura por
 * 2.5. A cozinha de pizzaria tem 1,82 m, entao o rotulo dela nascia a 4,55 m
 * do chao; numa projecao isometrica um ponto tao alto atravessa o salao e
 * pousa em cima de outra mesa — foi assim que "Cozinha de pizzaria" foi parar
 * sobre as mesas 02 e 04. Nenhuma camada de anti-colisao conserta isso: quem
 * estava errada era a ORIGEM, nao a disputa por espaco.
 *
 * Uma conta so para toda familia tambem impede que trocar a variante no
 * inspetor mova o rotulo do mesmo movel.
 */
export const stationLabelLift = (appearance: LabelAnchorAppearance) => appearance.height + .3;
