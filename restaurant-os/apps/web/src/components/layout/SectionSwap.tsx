import {
  useImperativeHandle,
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
 */
export function SectionSwap({
  sectionKey,
  handleRef,
  children,
}: {
  /** A secao ativa: trocar a chave remonta a tela, como sempre foi. */
  sectionKey: string;
  /** Recebe o `startTransition` desta moldura. */
  handleRef: Ref<TransitionStartFunction>;
  children: ReactNode;
}) {
  const [pending, start] = useTransition();
  useImperativeHandle(handleRef, () => start, [start]);
  return (
    <div
      key={sectionKey}
      className={`app-section-swap${pending ? " is-pending" : ""}`}
      aria-busy={pending}
    >
      {children}
    </div>
  );
}
