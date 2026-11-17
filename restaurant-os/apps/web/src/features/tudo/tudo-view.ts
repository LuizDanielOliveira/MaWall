import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { formatCurrency, formatTime } from "../../ui/formatters";

/*
 * PEQUENOS AJUDANTES DE DESENHO da Tela de Tudo (07/11/2026): dinheiro e hora
 * pelo formatador da casa (fuso e moeda da filial), a altura que sobra para a
 * tela caber sem rolagem e a contagem do que nao coube numa coluna.
 */

export function money(cents: number | null | undefined): string {
  return formatCurrency(Math.max(0, Math.round(cents ?? 0)));
}

export function clock(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  return formatTime(value);
}

export function firstName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "";
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

export function initialOf(name: string): string {
  const first = firstName(name);
  return first ? first.charAt(0).toUpperCase() : "?";
}

/**
 * A TELA CABE INTEIRA (regra da casa: tela de operacao sem rolagem). Mede onde
 * a secao comeca e escreve `--tudo-top`; a folha de estilo faz a altura ser o
 * resto da janela. Funciona em qualquer casca (menu lateral, barra de topo,
 * aviso de conexao), porque mede em vez de supor.
 */
export function useFitViewport(rootRef: RefObject<HTMLElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !active) return undefined;
    // Sincrono de proposito: `requestAnimationFrame` nao roda com a aba em
    // segundo plano, e a tela abriria com a altura errada ate alguem olhar.
    const measure = () => {
      {
        const top = Math.max(0, Math.round(root.getBoundingClientRect().top + window.scrollY));
        // O que fica ABAIXO da secao: margem dela e recuo/borda de cada
        // ancestral ate o <body>. Medido, nunca suposto -- 4 px a mais ja
        // viram rolagem na janela de 768.
        let below = parseFloat(getComputedStyle(root).marginBottom) || 0;
        for (let node = root.parentElement; node && node !== document.documentElement; node = node.parentElement) {
          const style = getComputedStyle(node);
          below +=
            (parseFloat(style.paddingBottom) || 0) +
            (parseFloat(style.borderBottomWidth) || 0) +
            (parseFloat(style.marginBottom) || 0);
        }
        root.style.setProperty("--tudo-top", `${top}px`);
        root.style.setProperty("--tudo-below", `${Math.ceil(below)}px`);
      }
    };
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(document.documentElement);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active, rootRef]);
}

/**
 * QUANTOS CARTOES NAO COUBERAM. Em vez de rolar, a coluna esconde os que
 * passariam do fundo (atributo `hidden`, fora da ordem de tabulacao) e o
 * rodape diz "+ N pedidos · ver todos", que abre a lista inteira na folha.
 * `revision` muda quando a lista muda; o ResizeObserver cobre a janela.
 *
 * Esconde sempre o FIM da lista (16/11/2026, T-1): mede com todos a vista e
 * corta no primeiro que passa do fundo, levando todos os de baixo. Esconder um
 * por um fazia o seguinte, mais baixo, subir para o buraco e "caber": um
 * cartao do fogo aparecia no lugar de um "deve estar pronto" escondido, e o
 * "Confirmar N" e o "+ N" (que contam um sufixo) erravam quem estava a vista.
 * O separador (`data-tudo-sep`, o divisor "no fogo") entra na medida a vista e
 * some junto com o cartao de baixo dele.
 */
export function useOverflowCount(
  listRef: RefObject<HTMLElement | null>,
  revision: string,
): number {
  const [hidden, setHidden] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const measure = () => {
      const cards = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-tudo-card]"));
      const seps = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-tudo-sep]"));
      for (const card of cards) card.hidden = false;
      for (const sep of seps) sep.hidden = false;
      const limit = list.clientHeight;
      let cut = cards.length;
      if (cards.length > 0) {
        const last = cards[cards.length - 1];
        if (last.offsetTop + last.offsetHeight > limit + 1) {
          // Reserva a linha do "+ N" (48 px) quando algo vai sumir.
          const room = limit - 48;
          cut = cards.findIndex((card) => card.offsetTop + card.offsetHeight > room + 1);
          if (cut < 0) cut = cards.length - 1;
          // Nunca esconder TUDO: o primeiro cartao fica, mesmo apertado.
          cut = Math.max(1, cut);
          for (const card of cards.slice(cut)) card.hidden = true;
        }
      }
      for (const sep of seps) {
        let next = sep.nextElementSibling;
        while (next && !next.hasAttribute("data-tudo-card")) next = next.nextElementSibling;
        sep.hidden = next instanceof HTMLElement && next.hidden;
      }
      const off = cards.length - cut;
      setHidden((current) => (current === off ? current : off));
    };
    measure();
    // A lista E cada cartao: o cartao cresce depois (fonte chegando, linha de
    // retorno aparecendo) sem a lista mudar de tamanho. A remedicao vai para o
    // proximo quadro, para nunca mexer no layout dentro do proprio aviso.
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
    observer?.observe(list);
    for (const card of list.querySelectorAll<HTMLElement>(":scope > [data-tudo-card]")) {
      observer?.observe(card);
    }
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) measure();
    });
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [listRef, revision]);
  return hidden;
}

/**
 * FLIP DA TELA DE TUDO: o cartao que muda de coluna (aceito, pronto, saiu)
 * desliza do lugar antigo para o novo em vez de sumir e aparecer.
 *
 * Proprio e pequeno, e nao `ui/use-flip`: importar aquele modulo daqui
 * separava-o do `exit-presence` (que Pedidos e o KDS usam junto) em dois
 * pedacos -- uma resposta a mais nessas rotas e um caminho a mais na lista de
 * carregadores de todas. Regras: so anima quando `eventKey` muda (dado novo),
 * nunca em redimensionamento; no maximo `FLIP_LIMIT` elementos; movimento
 * reduzido desliga; elemento escondido (`hidden`) nao anima.
 *
 * PRONTO PELO TEMPO (15/11/2026): a aba oculta nao anima (o que mudou com ela
 * escondida aparece no lugar; a tela poe a volta da aba em `layoutKey`), e
 * `onMoved` diz quem mudou de lugar e quanto dura o deslize -- com ou sem
 * animacao --, para o botao que acabou de chegar sob o dedo so aceitar toque
 * depois do pouso.
 */
const FLIP_LIMIT = 16;
const FLIP_MS = 380;

export function useTudoFlip(
  rootRef: RefObject<HTMLElement | null>,
  eventKey: string,
  layoutKey: string,
  onMoved?: (ids: string[], slideMs: number) => void,
) {
  const previous = useRef<Map<string, DOMRect> | null>(null);
  const keys = useRef<{ event: string; layout: string } | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const next = new Map<string, DOMRect>();
    for (const element of root.querySelectorAll<HTMLElement>("[data-tudo-flip]")) {
      if (element.closest("[hidden]")) continue;
      const id = element.dataset.tudoFlip;
      if (id) next.set(id, element.getBoundingClientRect());
    }
    const before = previous.current;
    const last = keys.current;
    previous.current = next;
    keys.current = { event: eventKey, layout: layoutKey };
    if (!before || !last || last.event === eventKey || last.layout !== layoutKey) return;
    const animate =
      !prefersReducedMotion() && typeof Element.prototype.animate === "function" && !document.hidden;
    const moved: string[] = [];
    let played = 0;
    for (const [id, rect] of next) {
      const old = before.get(id);
      if (!old) continue;
      const dx = old.left - rect.left;
      const dy = old.top - rect.top;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
      moved.push(id);
      if (!animate || played >= FLIP_LIMIT) continue;
      const element = root.querySelector<HTMLElement>(`[data-tudo-flip="${CSS.escape(id)}"]`);
      if (!element) continue;
      played += 1;
      element.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: FLIP_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
    if (moved.length > 0) onMoved?.(moved, animate ? FLIP_MS : 0);
  });
}

/** O usuario pediu menos movimento? (lido na hora, nunca guardado). */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
