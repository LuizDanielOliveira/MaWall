import { rosMotion } from "../../../../design-system/v2/motion-config";

/*
 * O CELULAR SEGUE A LISTA (conceito 11, "O celular segue a lista"): a rolagem
 * de 360 ms na curva padrao da casa (`--ros-duration-context` e
 * `--ros-ease-standard`, pelo espelho em JS `rosMotion`), disparada por um
 * evento (o cabecalho que grudou, o produto escolhido), nunca a cada quadro.
 * No movimento reduzido e no modo leve (o Mac Intel do dono) o salto e seco.
 * Ao montar tambem e seco: nada anima ao abrir a tela (Silencio).
 * A pessoa que rola com a roda ou o dedo no meio da rolagem vence: ela para.
 * Comentario sem acento (catraca de i18n).
 */

/** Movimento reduzido pedido ou modo leve ligado: tudo troca seco. */
export function movimentoContido(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return true;
  if (document.documentElement.dataset.rosPower === "lite") return true;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Uma curva cubic-bezier(x1, y1, x2, y2) como funcao do tempo (0 a 1): acha o
 * parametro pelo x com Newton e, se ele nao convergir, pela bissecao.
 */
export function curvaBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const x = (s: number) => ((ax * s + bx) * s + cx) * s;
  const y = (s: number) => ((ay * s + by) * s + cy) * s;
  const dx = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let s = t;
    for (let i = 0; i < 8; i += 1) {
      const erro = x(s) - t;
      if (Math.abs(erro) < 1e-6) return y(s);
      const derivada = dx(s);
      if (Math.abs(derivada) < 1e-6) break;
      s -= erro / derivada;
    }
    let baixo = 0;
    let alto = 1;
    s = t;
    for (let i = 0; i < 30; i += 1) {
      const valor = x(s);
      if (Math.abs(valor - t) < 1e-6) break;
      if (valor < t) baixo = s;
      else alto = s;
      s = (baixo + alto) / 2;
    }
    return y(s);
  };
}

const [X1, Y1, X2, Y2] = rosMotion.ease.standard;
const CURVA_PADRAO = curvaBezier(X1, Y1, X2, Y2);
const DURACAO_MS = Math.round(rosMotion.duration.context * 1000);

/**
 * Rola `rolador` ate `topo`. Seco quando `seco` (a primeira vez, ao montar) ou
 * com o movimento contido; senao em 360 ms na curva padrao. Devolve quem
 * cancela (a troca seguinte cancela a de antes).
 */
export function rolarAte(rolador: HTMLElement, topo: number, seco: boolean): () => void {
  const destino = Math.max(0, Math.min(topo, rolador.scrollHeight - rolador.clientHeight));
  const inicio = rolador.scrollTop;
  if (seco || movimentoContido() || typeof window.requestAnimationFrame !== "function" || Math.abs(destino - inicio) < 2) {
    rolador.scrollTop = destino;
    return () => undefined;
  }
  let quadro = 0;
  let parado = false;
  const comeco = performance.now();
  const parar = () => {
    parado = true;
    if (quadro) window.cancelAnimationFrame(quadro);
    rolador.removeEventListener("wheel", parar);
    rolador.removeEventListener("pointerdown", parar);
    rolador.removeEventListener("touchstart", parar);
  };
  const passo = (agora: number) => {
    if (parado) return;
    const t = Math.min(1, (agora - comeco) / DURACAO_MS);
    rolador.scrollTop = inicio + (destino - inicio) * CURVA_PADRAO(t);
    if (t < 1) quadro = window.requestAnimationFrame(passo);
    else parar();
  };
  rolador.addEventListener("wheel", parar, { passive: true });
  rolador.addEventListener("pointerdown", parar);
  rolador.addEventListener("touchstart", parar, { passive: true });
  quadro = window.requestAnimationFrame(passo);
  return parar;
}

/** O topo de um alvo dentro do rolador (somando os deslocamentos ate ele). */
export function topoDentro(alvo: HTMLElement, rolador: HTMLElement): number {
  let topo = 0;
  for (let no: HTMLElement | null = alvo; no && no !== rolador; no = no.offsetParent as HTMLElement | null) topo += no.offsetTop;
  return topo;
}
