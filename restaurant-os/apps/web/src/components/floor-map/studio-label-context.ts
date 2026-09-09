import { createContext, useContext } from 'react';

/**
 * O QUE A CAMADA DE ROTULOS PUBLICA, e o gancho que cada rotulo consome.
 *
 * Mora fora do `StudioLabelLayer.tsx` por uma razao de ferramenta, nao de
 * gosto: aquele arquivo exporta um componente, e o portao de lint proibe um
 * modulo exportar componente e nao-componente juntos (o fast refresh para de
 * funcionar). Contexto e gancho, entao, ficam aqui.
 */

export type StudioLabelAnchor = {
  id: string;
  /** 2 = selecionado, 1 = mesa, 0 = estacao. */
  priority: number;
  world: readonly [number, number, number];
  /** Tamanho estimado em pixels; medir o DOM custaria um layout sincrono. */
  width: number;
  height: number;
};

export type StudioLabelState = { hidden: ReadonlySet<string>; moving: boolean };

export const EMPTY_STUDIO_LABEL_STATE: StudioLabelState = { hidden: new Set<string>(), moving: false };
export const StudioLabelContext = createContext<StudioLabelState>(EMPTY_STUDIO_LABEL_STATE);

/** Um rotulo pergunta so por si: se deve sumir, e se a camera esta em movimento. */
export function useStudioLabelVisibility(id: string) {
  const state = useContext(StudioLabelContext);
  return { suppressed: state.hidden.has(id), moving: state.moving };
}
