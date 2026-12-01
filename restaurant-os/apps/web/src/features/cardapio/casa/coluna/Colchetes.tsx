import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/*
 * OS COLCHETES DA MARCA (`cdm-pick`; conceito 4.0, 4.9 e 10): os quatro cantos
 * em L do simbolo, em volta do que esta aberto, mostrado no celular. Sao
 * marca do painel, nao da loja: cor `--ros-text`, desenhados na camada do
 * painel, fora da arvore escalada do celular. A posicao e o retangulo do alvo
 * na tela (o `getBoundingClientRect` ja vem com a escala aplicada, a mesma
 * conta que o PhoneFrame faz para o `data-hot`), recortado na parte visivel
 * da tela. Braco de 14, traco de 3; opacidade 1 em cima a esquerda e embaixo
 * a direita, .72 nos outros dois (coluna.css). Um conjunto por vez: o
 * seletor junta os alvos de uma marca so (a pizza meio a meio: o titulo da
 * secao, o trilho de sabores e o "Monte sua pizza" dela).
 * Mede de novo quando a tela rola, quando a caixa muda, quando uma foto
 * carrega, depois da rolagem que segue o palco (360 ms) e quando o conteudo
 * do celular muda: uma gravacao que muda o tamanho ou o lugar do alvo (nome
 * novo que quebra em duas linhas, descricao nova, o "a partir de" que
 * aparece, um produto acima que cresce) nao muda a caixa nem rola a tela,
 * entao um `MutationObserver` na caixa pede a medida (num quadro so, antes
 * da pintura). As mudancas dos proprios colchetes nao contam.
 * Comentario sem acento (catraca de i18n).
 */

type Caixa = { left: number; top: number; width: number; height: number };

/** Os colchetes ficam um pouco fora do alvo, para os cantos nao cobrirem o texto. */
const FOLGA = 4;
/** Menor que isto nao e alvo visivel (cortado quase todo pela borda da tela). */
const MINIMO = 10;
/** Depois da rolagem do celular (360 ms), mede mais uma vez. */
const DEPOIS_DA_ROLAGEM_MS = 420;

function cruzar(a: Caixa, b: Caixa): Caixa | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

function juntar(caixas: readonly Caixa[]): Caixa | null {
  if (!caixas.length) return null;
  const left = Math.min(...caixas.map((caixa) => caixa.left));
  const top = Math.min(...caixas.map((caixa) => caixa.top));
  const right = Math.max(...caixas.map((caixa) => caixa.left + caixa.width));
  const bottom = Math.max(...caixas.map((caixa) => caixa.top + caixa.height));
  return { left, top, width: right - left, height: bottom - top };
}

const igual = (a: Caixa | null, b: Caixa | null) =>
  a === b ||
  Boolean(a && b && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5);

export function Colchetes({ caixa, seletor, chave }: { caixa: RefObject<HTMLElement | null>; seletor: string | null; chave: string }) {
  const [lugar, setLugar] = useState<Caixa | null>(null);
  const medirAgora = useRef<(() => void) | null>(null);
  /* Os colchetes moram dentro da caixa observada: o que muda neles (a posicao
     nova) nao pede outra medida. */
  const proprios = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const raiz = caixa.current;
    if (!raiz || !seletor) {
      medirAgora.current = null;
      setLugar(null);
      return;
    }
    let quadro = 0;
    const medir = () => {
      quadro = 0;
      const tela = raiz.querySelector<HTMLElement>(".sfs");
      if (!tela) {
        setLugar((antes) => (antes === null ? antes : null));
        return;
      }
      const fora = raiz.getBoundingClientRect();
      const visivel = cruzar(fora, tela.getBoundingClientRect());
      let alvos: HTMLElement[] = [];
      try {
        alvos = [...tela.querySelectorAll<HTMLElement>(seletor)];
      } catch {
        alvos = [];
      }
      const uniao = juntar(
        alvos.map((alvo) => alvo.getBoundingClientRect()).filter((retangulo) => retangulo.width > 0 && retangulo.height > 0),
      );
      const comFolga = uniao ? { left: uniao.left - FOLGA, top: uniao.top - FOLGA, width: uniao.width + 2 * FOLGA, height: uniao.height + 2 * FOLGA } : null;
      const recorte = comFolga && visivel ? cruzar(comFolga, visivel) : null;
      const proximo =
        recorte && recorte.width >= MINIMO && recorte.height >= MINIMO
          ? { left: recorte.left - fora.left, top: recorte.top - fora.top, width: recorte.width, height: recorte.height }
          : null;
      setLugar((antes) => (igual(antes, proximo) ? antes : proximo));
    };
    const pedir = () => {
      if (!quadro) quadro = window.requestAnimationFrame(medir);
    };
    medirAgora.current = medir;
    medir();
    raiz.addEventListener("scroll", pedir, true);
    raiz.addEventListener("load", pedir, true);
    window.addEventListener("resize", pedir);
    const observador = typeof ResizeObserver === "function" ? new ResizeObserver(pedir) : null;
    observador?.observe(raiz);
    const dosColchetes = (registro: MutationRecord) => {
      const deles = proprios.current;
      if (deles && deles.contains(registro.target)) return true;
      if (registro.type !== "childList") return false;
      const nos = [...registro.addedNodes, ...registro.removedNodes];
      return nos.length > 0 && nos.every((no) => no instanceof HTMLElement && no.classList.contains("cdm-pick"));
    };
    const conteudo =
      typeof MutationObserver === "function"
        ? new MutationObserver((registros) => {
            if (registros.every(dosColchetes)) return;
            pedir();
          })
        : null;
    conteudo?.observe(raiz, { childList: true, subtree: true, characterData: true, attributes: true });
    const depois = window.setTimeout(pedir, DEPOIS_DA_ROLAGEM_MS);
    return () => {
      medirAgora.current = null;
      if (quadro) window.cancelAnimationFrame(quadro);
      window.clearTimeout(depois);
      raiz.removeEventListener("scroll", pedir, true);
      raiz.removeEventListener("load", pedir, true);
      window.removeEventListener("resize", pedir);
      observador?.disconnect();
      conteudo?.disconnect();
    };
  }, [caixa, seletor, chave]);

  /* Mais uma medida depois dos efeitos do espelho (que vem antes na arvore):
     a rolagem seca que segue o palco (ao abrir o produto, no modo leve)
     acontece num efeito dele, depois da medida de antes da pintura. */
  useEffect(() => {
    medirAgora.current?.();
  }, [caixa, seletor, chave]);

  if (!lugar) return null;
  return (
    <span ref={proprios} className="cdm-pick" aria-hidden="true" style={{ left: lugar.left, top: lugar.top, width: lugar.width, height: lugar.height }}>
      <span className="cdm-pick__canto cdm-pick__canto--no" />
      <span className="cdm-pick__canto cdm-pick__canto--ne" />
      <span className="cdm-pick__canto cdm-pick__canto--so" />
      <span className="cdm-pick__canto cdm-pick__canto--se" />
    </span>
  );
}
