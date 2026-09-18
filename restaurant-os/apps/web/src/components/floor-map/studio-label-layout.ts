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
 * QUAL FOLHA GOVERNA. O mesmo `.studio-object-label` e desenhado por duas
 * telas, e elas NAO carregam a mesma folha de estilo:
 *
 *   OPERACAO — a tela da captura do dono. `SalonStudioOperational` importa
 *   `salon-studio-operation.css` e mais nada. A regra de la vem prefixada pela
 *   raiz `.studio-operational-map` (especificidade 0,2,0, que ganha de 0,1,0)
 *   e diz `font:600 0.6875rem` — 11px semibold —, `padding:6px 9px` e borda de
 *   1px. O `<strong>` do nome herda essa fonte (`font:inherit`) e NAO tem
 *   teto; o `<small class="studio-station-signal">` fica em 10px peso 400 com
 *   `margin:0 0 0 2px`. Nessa folha nao existe `display:flex` nem `gap`, entao
 *   o unico respiro entre nome e sinal sao esses 2px de margem — e, sem flex,
 *   `strong` e `small` continuam caixas inline, onde `max-width` nem se
 *   aplica.
 *
 *   EDITOR — `salon-studio.css`, que so entra na pagina junto com o pedaco
 *   preguicoso de `SalonStudio`. E ela que traz o flex de 7px de gap, a letra
 *   maior (12px peso 650 no nome) e os tetos de 170px no nome e 150px no
 *   detalhe, que somados a moldura dao perto de 340px.
 *
 * Um operador que nunca abre o editor nunca recebe a segunda folha. Enquanto
 * as constantes daqui foram calibradas contra ELA, a conta media a moldura de
 * uma tela que ele nao ve: o nome comprido desenhava alem de 340px e a
 * estimativa ficava travada em 340, e a camada voltava a aprovar como "sem
 * conflito" dois rotulos que na tela se cobriam — justo o que ela foi escrita
 * para resolver. As constantes abaixo saem agora da folha de OPERACAO. Na tela
 * do editor a letra e maior, mas la os tetos do CSS entram antes, e a
 * estimativa segue do lado cauteloso.
 *
 * Os dois textos tem metricas diferentes e por isso contam separado: uma media
 * unica inflava o detalhe e encolhia o nome ao mesmo tempo.
 */
/** Nome: `<strong>` de 11px peso 600 na folha de operacao. */
const NAME_GLYPH = 6.3;
/** Sinal: `<small>` de 10px peso 400 na folha de operacao. */
const DETAIL_GLYPH = 5.6;
/** Moldura: padding horizontal (9px x2) mais a borda (1px x2). */
const LABEL_CHROME = 20;
/** So existe quando ha detalhe: a margem esquerda do `<small>`. Sem gap. */
const DETAIL_GAP = 2;
/**
 * Piso deliberado, e nao uma medida de CSS: a folha de operacao nao declara
 * `min-width`. Um rotulo de uma letra ainda disputa area, e um piso so empurra
 * a decisao para o lado cauteloso.
 */
const LABEL_FLOOR = 46;
/**
 * `max` nao tem teto por padrao porque na operacao nada corta o rotulo: o
 * `white-space:nowrap` deixa a caixa crescer e `max-width` nao se aplica a
 * caixa inline nao-substituida. Quem desenhar sob a folha do EDITOR, que corta
 * de verdade, passa o teto dela explicitamente.
 */
export function estimateLabelWidth(name: string, detail = '', max = Number.POSITIVE_INFINITY) {
  const text = name.length * NAME_GLYPH + (detail ? detail.length * DETAIL_GLYPH + DETAIL_GAP : 0);
  return Math.min(max, Math.max(LABEL_FLOOR, Math.round(text) + LABEL_CHROME));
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
