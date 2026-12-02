import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { useSurfacePresence } from "../../../../ui/use-surface-presence";
import { popBox, popPlacement } from "../../../novo-pedido/ui/pop-place";
import "./pecas.css";

/*
 * O PAINEL PRESO AO BOTAO (conceito 4.0, lacuna 6): escolha curta (categoria,
 * praca, ordem, filtros) num painel ancorado, sem veu.
 *   - "lista": 260 a min(400, 100vw - 16), itens `menuitemradio` de 44 a
 *     14,5/650 (`ItemDoPainel`); setas, Home e End andam pelos itens.
 *   - "cartao": ate 560, respiro de 16 e vao de 12 (filtros, pedido ao
 *     fotografo, video).
 * Raio 16, superficie elevada, sombra lg. Fica a 6 do botao (`popPlacement`,
 * dentro da janela por `popBox`) e vira para cima quando falta espaco; fecha
 * quando a rolagem mexe o botao (a pagina ou um conteiner dele rolou; o
 * celular que segue a lista rola outra caixa e nao fecha nada), ao tocar fora
 * e no Esc.
 * O FOCO VOLTA AO BOTAO quando o painel fecha com o foco dentro dele (Esc,
 * escolher um item, tocar fora sem levar o foco a outro controle). O Tab sai
 * pelo botao: na lista ele fecha e segue a ordem a partir do botao; no
 * cartao, o Tab depois do ultimo controle (e o Shift+Tab antes do primeiro)
 * fecha e volta ao botao.
 * Mora num portal com `data-ui-version="2"` e `data-ui-scope="portal"`, na
 * camada 120. Entra em 220 vindo de -4 px e .97, so depois de medido; sai em
 * 140 (a presenca da casa, `useSurfacePresence`).
 * Comentario sem acento (catraca de i18n).
 */

export type PainelPresoProps = {
  ancora: HTMLElement | null;
  aberto: boolean;
  aoFechar: () => void;
  /** "lista": itens menuitemradio de 44; "cartao": ate 560, com respiro de 16. */
  variante?: "lista" | "cartao";
  /** O papel para o leitor de tela; o padrao e "menu" na lista e "dialog" no cartao. */
  papel?: "menu" | "dialog";
  /** O nome do painel para o leitor de tela (ja traduzido). */
  rotulo: string;
  children: ReactNode;
};

const ITENS = '[role="menuitemradio"], [role="menuitem"], [role="menuitemcheckbox"]';

/** Os controles que o Tab alcanca dentro do cartao. */
const ALCANCAVEIS = 'a[href], button, input, select, textarea, [tabindex]';

type Lugar = { left: number; top: number; cima: boolean };

/** O alvo do evento e um no do documento (a janela, por exemplo, nao e). */
function ehNo(alvo: EventTarget | null): alvo is Node {
  return alvo !== null && typeof (alvo as Partial<Node>).nodeType === "number";
}

/** Os controles do painel na ordem do Tab (sem os desligados e os fora do Tab). */
function alcancaveisDe(painel: HTMLElement): HTMLElement[] {
  return [...painel.querySelectorAll<HTMLElement>(ALCANCAVEIS)].filter(
    (elemento) => elemento.tabIndex >= 0 && !elemento.hasAttribute("disabled") && elemento.getAttribute("aria-hidden") !== "true",
  );
}

export function PainelPreso({ ancora, aberto, aoFechar, variante = "lista", papel, rotulo, children }: PainelPresoProps) {
  const caixa = useRef<HTMLDivElement | null>(null);
  const [lugar, setLugar] = useState<Lugar | null>(null);
  const fechar = useRef(aoFechar);
  fechar.current = aoFechar;
  const presenca = useSurfacePresence(aberto);
  const role = papel ?? (variante === "lista" ? "menu" : "dialog");

  useLayoutEffect(() => {
    if (!aberto || !ancora) {
      if (!presenca.present) setLugar(null);
      return;
    }
    const medir = () => {
      const painel = caixa.current;
      if (!painel) return;
      const tamanho = painel.getBoundingClientRect();
      const janela = { width: window.innerWidth, height: window.innerHeight };
      const gatilho = ancora.getBoundingClientRect();
      const posto = popPlacement(gatilho, { width: tamanho.width, height: tamanho.height }, popBox(null, janela));
      setLugar({ left: posto.left, top: posto.top, cima: posto.top < gatilho.top });
    };
    medir();
    /* Fecha so quando a rolagem mexe o botao: a da pagina, ou a de um
       conteiner que tem o botao dentro. A rolagem do proprio painel e a de
       outra caixa (o celular que segue a linha tocada, o trilho de etapas)
       nao mexem nele. */
    const aoRolar = (evento: Event) => {
      const alvo = evento.target;
      if (ehNo(alvo) && caixa.current?.contains(alvo)) return;
      if (ehNo(alvo) && !alvo.contains(ancora)) return;
      fechar.current();
    };
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape" || evento.defaultPrevented) return;
      evento.preventDefault();
      fechar.current();
      ancora.focus();
    };
    const aoApertarFora = (evento: PointerEvent) => {
      const alvo = evento.target;
      if (ehNo(alvo) && (caixa.current?.contains(alvo) || ancora.contains(alvo))) return;
      fechar.current();
    };
    window.addEventListener("scroll", aoRolar, true);
    window.addEventListener("resize", medir);
    document.addEventListener("keydown", aoTeclar);
    document.addEventListener("pointerdown", aoApertarFora);
    return () => {
      window.removeEventListener("scroll", aoRolar, true);
      window.removeEventListener("resize", medir);
      document.removeEventListener("keydown", aoTeclar);
      document.removeEventListener("pointerdown", aoApertarFora);
    };
  }, [aberto, ancora, presenca.present]);

  /* O painel fechou com o foco dentro dele (ou ja caido no <body>): o foco
     volta ao botao. Quem levou o foco a outro controle (tocou fora num botao)
     fica onde esta. */
  const abertoAntes = useRef(aberto);
  useLayoutEffect(() => {
    const estava = abertoAntes.current;
    abertoAntes.current = aberto;
    if (!estava || aberto || !ancora || !ancora.isConnected) return;
    const documento = ancora.ownerDocument;
    const foco = documento.activeElement;
    if (foco && foco !== documento.body && !caixa.current?.contains(foco)) return;
    ancora.focus({ preventScroll: true });
  }, [aberto, ancora]);

  /* O foco entra no painel quando ele abre: na lista, no item escolhido (ou
     no primeiro); no cartao, no proprio painel (Tab leva aos campos). */
  const medido = lugar !== null;
  useEffect(() => {
    if (!aberto || !medido) return;
    const painel = caixa.current;
    if (!painel || painel.contains(document.activeElement)) return;
    if (role === "menu") {
      const marcado = painel.querySelector<HTMLElement>('[aria-checked="true"]');
      (marcado ?? painel.querySelector<HTMLElement>(ITENS) ?? painel).focus();
    } else {
      painel.focus();
    }
  }, [aberto, medido, role]);

  if (!presenca.present || !ancora || typeof document === "undefined") return null;

  /* O Tab sai pelo botao: o foco vai a ele ainda no keydown, e o navegador
     segue a ordem a partir dali (o proximo controle depois do botao). */
  const botao = ancora;
  const sairPeloBotao = () => {
    fechar.current();
    botao.focus({ preventScroll: true });
  };

  const andar = (evento: ReactKeyboardEvent<HTMLDivElement>) => {
    if (evento.key === "Tab" && role !== "menu") {
      const painel = caixa.current;
      if (!painel) return;
      const controles = alcancaveisDe(painel);
      const ativo = painel.ownerDocument.activeElement;
      if (!evento.shiftKey && (!controles.length || ativo === controles[controles.length - 1])) sairPeloBotao();
      else if (evento.shiftKey && (!controles.length || ativo === controles[0] || ativo === painel)) {
        evento.preventDefault();
        sairPeloBotao();
      }
      return;
    }
    if (role !== "menu") return;
    if (evento.key === "Tab") {
      sairPeloBotao();
      return;
    }
    const itens = [...(caixa.current?.querySelectorAll<HTMLElement>(ITENS) ?? [])];
    if (!itens.length) return;
    const atual = itens.indexOf(document.activeElement as HTMLElement);
    let proximo: number | null = null;
    if (evento.key === "ArrowDown") proximo = atual < 0 ? 0 : (atual + 1) % itens.length;
    else if (evento.key === "ArrowUp") proximo = atual < 0 ? itens.length - 1 : (atual - 1 + itens.length) % itens.length;
    else if (evento.key === "Home") proximo = 0;
    else if (evento.key === "End") proximo = itens.length - 1;
    if (proximo === null) return;
    evento.preventDefault();
    itens[proximo]?.focus();
  };

  const classes = ["cdk-pop", variante === "cartao" ? "cdk-pop--cartao" : "", lugar?.cima ? "cdk-pop--cima" : ""].filter(Boolean).join(" ");
  return createPortal(
    <div
      ref={caixa}
      className={classes}
      role={role}
      aria-label={rotulo}
      tabIndex={-1}
      data-ui-version="2"
      data-ui-scope="portal"
      {...presenca.props}
      onKeyDown={andar}
      style={{ position: "fixed", left: lugar?.left ?? 0, top: lugar?.top ?? 0, zIndex: 120, visibility: lugar ? "visible" : "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}

export type ItemDoPainelProps = {
  /** O item escolhido agora (`aria-checked`, com o visto). */
  escolhido: boolean;
  aoEscolher: () => void;
  children: ReactNode;
  /** A segunda linha do item (13,5 suave), quando ha. */
  detalhe?: ReactNode;
};

/** Um item da lista do painel preso: `menuitemradio` de 44, 14,5/650, o visto quando escolhido. */
export function ItemDoPainel({ escolhido, aoEscolher, children, detalhe }: ItemDoPainelProps) {
  return (
    <button type="button" role="menuitemradio" aria-checked={escolhido} className="cdk-pop__item" onClick={aoEscolher}>
      <span className="cdk-pop__texto">
        <span className="cdk-pop__nome">{children}</span>
        {detalhe ? <span className="cdk-pop__detalhe">{detalhe}</span> : null}
      </span>
      {escolhido ? <Check className="cdk-pop__visto" size={16} aria-hidden="true" /> : null}
    </button>
  );
}
