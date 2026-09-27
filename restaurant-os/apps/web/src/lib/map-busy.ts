/**
 * O MAPA OCUPADO DESLIGA O VIDRO.
 *
 * Todo vidro de Rotas & Entregas (`--ros-glass` + `backdrop-filter`) flutua
 * sobre um canvas WebGL. Um `backdrop-filter` sobre um canvas que repinta
 * obriga o compositor a REBORRAR a area do vidro a cada quadro do mapa: o dock
 * de 380x700 px mais seis vidros menores, num notebook de GPU integrada,
 * engasgam o arraste e o zoom. A folha (`delivery-v2.css`) desliga o blur
 * enquanto a raiz `.rd-page` carrega `data-map-busy`; este modulo e o unico
 * que escreve o atributo, com DUAS razoes independentes:
 *
 *  - `camera`: entre `movestart` e `moveend`/`idle` (arraste, zoom, rotacao,
 *    easeTo) — ligada/desligada pelos eventos do proprio mapa;
 *  - `routes`: enquanto o laco de rotas esta vivo e repintando o mapa (o laco
 *    marca ocupado ao ligar e livre ao parar);
 *  - `quality` (26/09/2026): o modo LEVE do mapa (lib/map-quality.ts) esta
 *    ativo. A tela nao esta ocupada — e o aparelho que nao paga o reborrar
 *    do vidro a cada repaint. A razao fica ligada enquanto o modo durar, e
 *    reaproveita a MESMA lista de vidros que a folha ja mantem para
 *    `[data-map-busy]`: uma superficie nova com blur entra no inventario de
 *    delivery-map-performance.test.mjs uma vez so, e vale para as tres razoes.
 *
 * O valor do atributo e a lista de razoes ativas, ordenada, separada por
 * espaco: a folha usa `[data-map-busy]` (qualquer razao) e pode distinguir
 * `[data-map-busy~="camera"]`. Sem razao, o atributo SAI do DOM — o vidro
 * volta com a transicao curta da folha. Nada aqui agenda quadro nenhum.
 */
export const MAP_BUSY_ATTRIBUTE = "data-map-busy";

export type MapBusyReason = "camera" | "routes" | "quality";

export interface MapBusyFlag {
  /** Liga/desliga UMA razao; so escreve no DOM quando o conjunto muda. */
  set(reason: MapBusyReason, busy: boolean): void;
  /** Solta todas as razoes (desmontagem do motor). */
  clear(): void;
  /** Consulta sem tocar no DOM. */
  has(reason: MapBusyReason): boolean;
}

/**
 * A raiz que a folha observa: `.rd-page`, a pagina inteira de Rotas &
 * Entregas. Sem ela (motor montado fora da pagina, testes) o proprio host
 * recebe o atributo — nenhuma escrita cai no `null`.
 */
export function mapBusyTarget(host: Element | null): Element | null {
  if (!host) return null;
  return host.closest(".rd-page") ?? host;
}

export function createMapBusyFlag(target: Element | null): MapBusyFlag {
  const reasons = new Set<MapBusyReason>();
  const write = () => {
    if (!target) return;
    if (reasons.size === 0) {
      target.removeAttribute(MAP_BUSY_ATTRIBUTE);
      return;
    }
    target.setAttribute(MAP_BUSY_ATTRIBUTE, [...reasons].sort().join(" "));
  };
  return {
    set(reason, busy) {
      if (reasons.has(reason) === busy) return;
      if (busy) reasons.add(reason);
      else reasons.delete(reason);
      write();
    },
    clear() {
      if (reasons.size === 0) return;
      reasons.clear();
      write();
    },
    has(reason) {
      return reasons.has(reason);
    },
  };
}
