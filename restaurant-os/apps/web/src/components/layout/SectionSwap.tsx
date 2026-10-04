import {
  Activity,
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useTransition,
  type ReactNode,
  type Ref,
  type TransitionStartFunction,
} from "react";

/**
 * A MOLDURA DA TROCA DE SECAO (`.app-section-swap`) E A BARRA "CARREGANDO".
 *
 * POR QUE O `useTransition` MORA AQUI, E NAO NO PAINEL (04/10/2026).
 * A troca de secao sempre foi uma transicao: a tela atual fica na frente
 * enquanto a proxima renderiza. Mas o `isPending` vivia no
 * OperationalDashboard, e virar `true` no clique RE-RENDERIZAVA O PAINEL
 * INTEIRO, de forma sincrona, so para pintar a barra fina de "carregando" — e
 * com ele a tela que esta SAINDO (os 24 cartoes de Pedidos, a planta do Salao,
 * as comandas da Cozinha), porque as props dela sao recriadas a cada render.
 * Medido no Mac Intel emulado (CPU 4x, Retina): 120-380 ms entre o toque no
 * trilho e o primeiro quadro, gastos re-renderizando a tela que ia embora
 * (auditoria/desktop-mac-20261004-desempenho/lisura-painel.md).
 *
 * Agora o painel pede a transicao por esta moldura (`handleRef`): o
 * `isPending` acende so aqui, os filhos sao o mesmo elemento de antes e o
 * React nem desce neles. A barra apaga no mesmo commit que traz a tela nova,
 * como sempre. Mesma barra, mesmo momento, mesmo `aria-busy`: so saiu o
 * render que ninguem via.
 *
 * AS TELAS VISITADAS FICAM MONTADAS (rodada 3, 04/10/2026). Cada secao tem a
 * propria moldura, e as ultimas visitadas (regra em lib/section-keep-alive.js)
 * continuam no DOM, ocultas por `<Activity mode="hidden">`. O que isso garante,
 * e por que:
 * - OCULTA NAO RODA NADA. O React desmonta os efeitos da tela escondida:
 *   consultas com intervalo, relogios, tempo real, ouvintes de teclado, o mapa
 *   de Entregas (que libera o contexto WebGL). Na volta ele os remonta, como
 *   numa montagem nova — a tela le o cache e revalida o que estiver velho;
 * - OCULTA NAO RENDERIZA. `CongeladaQuandoOculta` devolve o ultimo render
 *   enquanto a tela esta escondida: o painel re-renderiza a cada consulta que
 *   chega, e sem isso cada tela guardada re-renderizaria junto, em segundo
 *   plano, para ninguem ver. Na volta ela renderiza com as props DE AGORA, na
 *   mesma transicao da troca — nunca aparece um quadro com dado velho;
 * - OCULTA NAO E ALCANCAVEL. A moldura recebe `inert` e `aria-hidden` no
 *   mesmo commit que a Activity fica oculta. A guarda explicita bloqueia
 *   foco, Tab e toque, e tira a tela da arvore de acessibilidade. No
 *   experimento V7, `content-visibility: hidden` cobre a moldura inteira,
 *   sem propagar visibility aos filhos; inert/aria-hidden continuam sendo
 *   a guarda DOM, e a exclusao visual precisa de prova no navegador;
 * - A MOLDURA ATIVA E A DE SEMPRE: mesma classe, mesmo lugar no DOM, mesma
 *   animacao de entrada (a escondida perde a animacao e a recebe de volta ao
 *   reaparecer, como uma montagem nova), mesma barra e mesmo veu.
 *
 * POR QUE `content-visibility: hidden` NO LUGAR DO `display: none`. O React
 * esconde com `display: none !important` no elemento raiz da tela. O Chromium
 * DESCARTA o estilo e o layout de tudo que fica `display: none`: revelar
 * recalcularia o estilo de 1.000-2.000 elementos — e o estilo era o maior
 * pedaco do primeiro quadro (140-200 ms a CPU 4x, lisura-painel.md). Com
 * `content-visibility: hidden` na moldura inteira, o experimento V7 tenta
 * poupar o trabalho de ocultacao/revelacao que visibility herdada impunha
 * aos descendentes. A moldura oculta tem altura zero, fundo nenhum e nenhuma
 * animacao de entrada. Logo depois do commit que esconde, ela tira apenas o
 * `display: none !important` que o React pos na raiz da tela; o estilo proprio
 * nao e tocado. Inert/aria-hidden e a Activity permanecem, e a retencao de
 * geometria, foco e pintura deve passar pelo gate real de esconder/revelar.
 * A barra nao justifica prender content-visibility no filho: hoje a classe
 * `is-pending` so existe na moldura ativa, nunca numa moldura guardada.
 * Navegador sem `content-visibility` (Safari < 18, Firefox < 125) fica com o
 * `display: none` do React.
 */

export type SectionSwapEntry = {
  /** A secao: chave da moldura. */
  key: string;
  /** O render dela. Para as ocultas o valor e ignorado (fica o ultimo). */
  node: ReactNode;
};

/** Detectado uma vez: o suporte nao muda com a pagina aberta. */
const RETAIN_HIDDEN_RENDERING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("content-visibility", "hidden");

/**
 * O ultimo render vale enquanto a tela esta oculta. Visivel, so re-renderiza
 * quando o elemento muda (a barra "carregando" acender nao desce aqui).
 */
const CongeladaQuandoOculta = memo(
  function CongeladaQuandoOculta({
    children,
  }: {
    hidden: boolean;
    children: ReactNode;
  }) {
    return children;
  },
  (previous, next) =>
    next.hidden ||
    (previous.hidden === next.hidden && previous.children === next.children),
);

export function SectionSwap({
  activeKey,
  sections,
  handleRef,
}: {
  /** A secao ativa. */
  activeKey: string;
  /**
   * A ativa e as guardadas, NA ORDEM DO DOM (a de entrada: reordenar moveria
   * os nos e jogaria fora o estilo guardado).
   */
  sections: readonly SectionSwapEntry[];
  /** Recebe o `startTransition` desta moldura. */
  handleRef: Ref<TransitionStartFunction>;
}) {
  const [pending, start] = useTransition();
  useImperativeHandle(handleRef, () => start, [start]);

  // As molduras ficam FORA da `<Activity>`: o ref delas sobrevive a tela
  // oculta (o React solta os refs de dentro de uma tela escondida), e a
  // marca `data-section-kept` muda no mesmo commit da troca.
  const frames = useRef(new Map<string, HTMLDivElement>());
  // Um ref estavel por secao: um ref novo a cada render faria o React soltar
  // e prender a moldura em todo commit.
  const frameRefs = useRef(new Map<string, (element: HTMLDivElement | null) => void>());
  const frameRef = useCallback((key: string) => {
    let ref = frameRefs.current.get(key);
    if (!ref) {
      ref = (element) => {
        if (element) frames.current.set(key, element);
        else {
          frames.current.delete(key);
          frameRefs.current.delete(key);
        }
      };
      frameRefs.current.set(key, ref);
    }
    return ref;
  }, []);

  useLayoutEffect(() => {
    if (!RETAIN_HIDDEN_RENDERING) return;
    for (const [key, frame] of frames.current) {
      if (key === activeKey) continue;
      for (const child of frame.children) {
        if (!(child instanceof HTMLElement)) continue;
        // So o `display: none !important` que o React poe ao esconder: o
        // estilo proprio da tela (sem `important`) nunca e tocado. Ao revelar,
        // o React devolve o `display` da prop, como sempre.
        if (
          child.style.display === "none" &&
          child.style.getPropertyPriority("display") === "important"
        ) {
          child.style.removeProperty("display");
        }
      }
    }
  });

  return sections.map(({ key, node }) => {
    const active = key === activeKey;
    return (
      <div
        key={key}
        ref={frameRef(key)}
        className={`app-section-swap${active && pending ? " is-pending" : ""}`}
        aria-busy={active ? pending : undefined}
        inert={active ? undefined : true}
        aria-hidden={active ? undefined : true}
        data-section-kept={active ? undefined : "hidden"}
      >
        <Activity mode={active ? "visible" : "hidden"}>
          <CongeladaQuandoOculta hidden={!active}>{node}</CongeladaQuandoOculta>
        </Activity>
      </div>
    );
  });
}
