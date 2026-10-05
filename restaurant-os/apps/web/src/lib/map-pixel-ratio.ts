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

type PixelRatioWindow = Window & typeof globalThis;
type PixelRatioCap = {
  original: PropertyDescriptor;
  getter: () => number;
  leases: Map<symbol, number>;
  limit: number;
};

// Uma janela nao pode restaurar o descritor ou soltar o teto de outra.
const caps = new WeakMap<object, PixelRatioCap>();
const currentWindow = (): PixelRatioWindow | undefined =>
  typeof window === "undefined" ? undefined : window;
const ownsDescriptor = (target: object, cap: PixelRatioCap): boolean => {
  const descriptor = Object.getOwnPropertyDescriptor(target, "devicePixelRatio");
  return descriptor?.get === cap.getter && descriptor.set === undefined &&
    descriptor.configurable === true &&
    descriptor.enumerable === (cap.original.enumerable ?? true);
};
const readDescriptor = (target: object, descriptor: PropertyDescriptor): number => {
  const value = descriptor.get ? descriptor.get.call(target) : descriptor.value;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
};

/** Resolucao fisica: o teto de outro mapa nao deve habilitar MSAA numa Retina. */
export function readMapDevicePixelRatio(target = currentWindow()): number {
  if (!target) return 1;
  const cap = caps.get(target);
  if (cap && ownsDescriptor(target, cap)) return readDescriptor(target, cap.original);
  const value = target.devicePixelRatio;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
}

/**
 * Segura o teto e devolve quem o solta (idempotente). Sem janela, sem
 * descritor configuravel, nao muda nada. O getter acompanha inclusive uma
 * janela que nasce em 1x e depois vai para uma tela Retina.
 */
export function holdMapPixelRatioCap(
  limit: number = LITE_MAP_PIXEL_RATIO,
  target: PixelRatioWindow | undefined = currentWindow(),
): () => void {
  if (!target || !Number.isFinite(limit) || !(limit > 0)) return () => {};
  let cap = caps.get(target);
  // Um override externo passa a ser dono. Nao o encobrimos com outro teto.
  if (cap && !ownsDescriptor(target, cap)) return () => {};
  if (!cap) {
    const descriptor = Object.getOwnPropertyDescriptor(
      target,
      "devicePixelRatio",
    );
    if (!descriptor || descriptor.configurable === false) return () => {};
    const state: PixelRatioCap = {
      original: descriptor,
      leases: new Map(),
      limit,
      getter: () => Math.min(readDescriptor(target, descriptor), state.limit),
    };
    try {
      Object.defineProperty(target, "devicePixelRatio", {
        configurable: true,
        enumerable: descriptor.enumerable ?? true,
        // Lido a cada acesso: mover a janela para outro monitor (1x) continua
        // valendo, e o teto so corta para baixo.
        get: state.getter,
        // O Window nativo tambem tem setter. Omitir `set` preserva esse
        // setter e impede reconhecer/restaurar a nossa concessao na saida.
        set: undefined,
      });
    } catch {
      return () => {};
    }
    cap = state;
    caps.set(target, cap);
  }
  const token = Symbol();
  cap.leases.set(token, limit);
  cap.limit = Math.min(...cap.leases.values());
  const heldCap = cap;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    heldCap.leases.delete(token);
    if (heldCap.leases.size) {
      heldCap.limit = Math.min(...heldCap.leases.values());
      return;
    }
    try {
      if (ownsDescriptor(target, heldCap)) {
        Object.defineProperty(target, "devicePixelRatio", heldCap.original);
      }
    } catch {
      // Um terceiro pode travar a propriedade durante a vida do mapa.
    } finally {
      caps.delete(target);
    }
  };
}

/** A Activity e a visibilidade soltam a propriedade global sem trabalho por quadro. */
export function createMapPixelRatioController(options: {
  target?: PixelRatioWindow;
  limit?: number;
  onChange?: () => void;
} = {}) {
  let release: (() => void) | null = null;
  let disposed = false;
  const hide = () => {
    if (!release) return;
    const held = release;
    release = null;
    held();
    options.onChange?.();
  };
  return {
    setVisible(visible: boolean) {
      if (disposed) return;
      if (!visible) return hide();
      if (release) return;
      release = holdMapPixelRatioCap(options.limit, options.target);
      options.onChange?.();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hide();
    },
  };
}
