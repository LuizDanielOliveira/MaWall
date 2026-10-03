import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePanelChrome, usePanelTab, type PanelChrome, type PanelFooter } from "./panel-chrome";

/*
 * O RODAPE DE UM EDITOR FILHO, LEVADO ATE A GAVETA.
 *
 * A gaveta aceita UMA chamada de `usePanelChrome` por painel. O Clube tem
 * quatro abas e quatro objetos compostos diferentes (programa, niveis,
 * recompensa, banner), cada um com o proprio "Salvar ‹objeto›" — e quem sabe
 * se ha rascunho e o editor de cada aba, nao o painel. Entao o editor
 * RELATA o rodape dele (`useChromeRelay`) e o painel publica o da aba aberta
 * (`useRelayedChrome`).
 *
 * As funcoes (Salvar, Descartar, o botao extra) sao lidas no clique pela
 * referencia mais recente: o relato so se repete quando algo VISIVEL muda
 * (rotulo, sujo, salvando, erro), e um "Salvar" de um quadro antigo nunca
 * grava um rascunho velho.
 */
export type ChromePart = {
  footer?: PanelFooter | null;
  extra?: PanelChrome["extra"];
};
export type ChromeReport = (part: ChromePart | null) => void;

function signatureOf(part: ChromePart | null): string {
  if (!part) return "null";
  const footer = part.footer;
  return JSON.stringify({
    footer: footer
      ? footer.mode === "draft"
        ? {
            mode: footer.mode,
            label: footer.label,
            dirty: footer.dirty,
            saving: Boolean(footer.saving),
            error: footer.error ?? null,
            savedAt: footer.savedAt ?? null,
            canSave: footer.canSave ?? true,
          }
        : footer
      : null,
    extra: part.extra
      ? { label: part.extra.label, disabled: Boolean(part.extra.disabled) }
      : null,
  });
}

/** O editor diz o rodape dele; sem `report` (bloco montado sozinho), nada. */
export function useChromeRelay(
  report: ChromeReport | undefined,
  part: ChromePart | null,
): void {
  const latest = useRef(part);
  latest.current = part;
  const signature = signatureOf(part);
  useEffect(() => {
    if (!report) return;
    const current = latest.current;
    if (!current) {
      report(null);
      return;
    }
    const footer = current.footer;
    report({
      footer:
        footer && footer.mode === "draft"
          ? {
              ...footer,
              onSave: () => {
                const now = latest.current?.footer;
                if (now?.mode === "draft") now.onSave();
              },
              onDiscard: () => {
                const now = latest.current?.footer;
                if (now?.mode === "draft") now.onDiscard();
              },
            }
          : footer,
      extra: current.extra
        ? {
            ...current.extra,
            onClick: () => latest.current?.extra?.onClick(),
          }
        : current.extra,
    });
  }, [report, signature]);
  useEffect(() => () => report?.(null), [report]);
}

/**
 * O painel recebe os relatos por aba e publica o da aba aberta. Devolve um
 * relator por aba (estavel) para entregar a cada editor.
 */
export function useRelayedChrome<T extends string>(
  tabs: readonly T[],
  fallback?: Partial<Record<T, ChromePart>>,
): Record<T, ChromeReport> {
  const { tab } = usePanelTab();
  const [parts, setParts] = useState<Partial<Record<T, ChromePart>>>({});
  const make = useCallback(
    (id: T): ChromeReport =>
      (part) =>
        setParts((current) => {
          if (!part && !(id in current)) return current;
          const next = { ...current };
          if (part) next[id] = part;
          else delete next[id];
          return next;
        }),
    [],
  );
  // `tabs` e uma constante do modulo de cada painel: o relator de cada aba
  // nunca muda, e o editor nao relata de novo a cada quadro.
  const reporters = useMemo(() => {
    const out = {} as Record<T, ChromeReport>;
    for (const id of tabs) out[id] = make(id);
    return out;
  }, [make, tabs]);
  const open = (tab && (tabs as readonly string[]).includes(tab)
    ? tab
    : tabs[0]) as T;
  const part = parts[open] ?? fallback?.[open];
  usePanelChrome({ footer: part?.footer ?? undefined, extra: part?.extra ?? null });
  return reporters;
}
