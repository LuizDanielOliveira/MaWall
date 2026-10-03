import { useRef, type KeyboardEvent, type ReactNode } from "react";

/*
 * AS ABAS DA GAVETA, COM A PELE DO DESIGN SYSTEM (`ds-tabs`/`ds-tab`).
 *
 * Por que nao o `Tabs` de `ui/components`: quando um segundo chunk preguicoso
 * passa a importar aquele modulo, o Rolldown (com `strictExecutionOrder`) o
 * leva para o corpo compartilhado `web-*`, que toda rota baixa — e a rota de
 * Entregas estava a 20 bytes do teto de 400 KiB (`check-web-bundle-budget`).
 * Estas abas moram no chunk da aba Loja publica e custam zero byte as outras
 * telas. O contrato de teclado e o mesmo do `Tabs` (indice movel, setas,
 * Home/End), mais as setas verticais, porque no celular a faixa empilha, e
 * um nome para o grupo, que o leitor de tela anuncia ao entrar.
 */
export type PanelTabItem = {
  id: string;
  tabId: string;
  controls: string;
  label: ReactNode;
};

const NEXT = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS = new Set(["ArrowLeft", "ArrowUp"]);

export function PanelTabs({
  tabs,
  active,
  label,
  onChange,
}: {
  tabs: PanelTabItem[];
  active: string;
  /** Nome do grupo de abas ("Partes de Marca e capa"). */
  label: string;
  onChange: (id: string) => void;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : NEXT.has(event.key)
            ? (index + 1) % tabs.length
            : PREVIOUS.has(event.key)
              ? (index - 1 + tabs.length) % tabs.length
              : null;
    if (next === null) return;
    event.preventDefault();
    const tab = tabs[next];
    if (!tab) return;
    onChange(tab.id);
    refs.current[next]?.focus();
  }
  return (
    <div className="ds-tabs sfx-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          ref={(element) => {
            refs.current[index] = element;
          }}
          type="button"
          role="tab"
          id={tab.tabId}
          aria-controls={tab.controls}
          aria-selected={tab.id === active}
          tabIndex={tab.id === active ? 0 : -1}
          className={tab.id === active ? "ds-tab is-active" : "ds-tab"}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          <span>{tab.label}</span>
        </button>
      ))}
    </div>
  );
}
