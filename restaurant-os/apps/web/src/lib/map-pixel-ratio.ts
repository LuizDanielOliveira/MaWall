/**
 * TETO DE RESOLUCAO DO MAPA NO MODO LEVE (04/10/2026).
 *
 * O QUE CUSTAVA. No MacBook Pro do dono (Intel, tela Retina) o mapa de
 * Entregas ocupa a tela inteira: ~3.000 x 1.900 pixels de canvas WebGL por
 * quadro (2x em cada eixo). A GPU integrada (UHD 630) e quem pinta, e ela foi
 * a 93-95% ao arrastar. A resolucao e o primeiro fator do custo por quadro.
 *
 * POR QUE ASSIM, E NAO POR OPCAO DO MAPA. O Mapbox GL JS carregado (3.9.0,
 * lib/mapbox-gl-loader.ts) NAO tem opcao `pixelRatio`: lido na fonte, o
 * tamanho do canvas, a viewport e o `u_device_pixel_ratio` dos shaders vem
 * todos de um getter que devolve `window.devicePixelRatio` (17 leituras). O
 * unico jeito coerente de baixar a resolucao SO do mapa e baixar esse valor
 * enquanto o mapa leve existe — e devolver o original quando ele sai.
 *
 * QUEM MAIS LE ISSO NA TELA DE ENTREGAS: ninguem do painel (procurado no
 * fonte: so a cena imersiva da plataforma e a tela de contas, que nunca
 * convivem com o mapa). CSS e `srcset` NAO leem a propriedade JS: imagens e
 * texto do painel seguem nitidos. So o canvas do mapa fica a 1,5x, esticado
 * pelo compositor ate 2x — o texto do mapa fica um pouco mais macio, e e por
 * isso que o teto vale SO no modo leve.
 *
 * A propriedade e propria da janela (Window e [Global] no WebIDL) e
 * configuravel; o original e guardado e devolvido intacto. Contagem de
 * referencias: dois mapas leves (o grande e o minimapa do endereco) dividem
 * o mesmo teto, e so o ultimo a sair devolve o valor.
 */
export const LITE_MAP_PIXEL_RATIO = 1.5;

let holders = 0;
let saved: PropertyDescriptor | undefined;
let savedTarget: object | null = null;

/**
 * Segura o teto e devolve quem o solta (idempotente). Sem janela, sem
 * descritor configuravel ou com o valor ja abaixo do teto, nao muda nada e
 * devolve uma funcao vazia.
 */
export function holdMapPixelRatioCap(
  limit: number = LITE_MAP_PIXEL_RATIO,
  target: (Window & typeof globalThis) | undefined = typeof window ===
  "undefined"
    ? undefined
    : window,
): () => void {
  if (!target || !(limit > 0)) return () => {};
  if (holders === 0) {
    const descriptor = Object.getOwnPropertyDescriptor(
      target,
      "devicePixelRatio",
    );
    if (!descriptor || descriptor.configurable === false) return () => {};
    const read = (): number => {
      const value = descriptor.get
        ? (descriptor.get.call(target) as unknown)
        : descriptor.value;
      return typeof value === "number" && value > 0 ? value : 1;
    };
    // Ja abaixo do teto (tela comum): nada a fazer, e nada a desfazer.
    if (read() <= limit) return () => {};
    try {
      Object.defineProperty(target, "devicePixelRatio", {
        configurable: true,
        enumerable: descriptor.enumerable ?? true,
        // Lido a cada acesso: mover a janela para outro monitor (1x) continua
        // valendo, e o teto so corta para baixo.
        get: () => Math.min(read(), limit),
      });
    } catch {
      return () => {};
    }
    saved = descriptor;
    savedTarget = target;
  }
  holders += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    if (holders > 0 || !saved || !savedTarget) return;
    try {
      Object.defineProperty(savedTarget, "devicePixelRatio", saved);
    } finally {
      saved = undefined;
      savedTarget = null;
    }
  };
}
