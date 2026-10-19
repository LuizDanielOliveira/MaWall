export type LightPin = { id: string; label: string };

/**
 * A LISTA DOS PINOS LEVES FORA DO ESTADO DO MOTOR (18/10/2026).
 *
 * O QUE CUSTAVA. A lista morava num `useState` do `MapboxDeliveryMap` (3.800
 * linhas, dezenas de effects). Selecionar uma entrega troca quem e pino rico
 * (o selecionado sempre e), a lista leve muda junto, e o motor INTEIRO
 * renderizava de novo so para atualizar o `<details>` da lista — dois renders do
 * motor por clique em vez de um (medido no build de producao:
 * `scripts/bench-delivery-mapbox-load.mjs`, 10 renders em 5 selecoes).
 *
 * O QUE FAZ. Um armazem minimo que o motor escreve no reconcile e so a lista
 * textual assina (`MapLightDestinationsSlot`, por `useSyncExternalStore`). `update` recebe a lista vigente
 * e devolve a nova; devolver a MESMA referencia nao avisa ninguem.
 */
export interface LightPinsStore {
  get(): readonly LightPin[];
  update(next: (current: readonly LightPin[]) => readonly LightPin[]): void;
  subscribe(listener: () => void): () => void;
}

const NO_PINS: readonly LightPin[] = [];

export function createLightPinsStore(): LightPinsStore {
  let pins = NO_PINS;
  const listeners = new Set<() => void>();
  return {
    get: () => pins,
    update(next) {
      const value = next(pins);
      if (value === pins) return;
      pins = value;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
