import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { setBrandSwitchGuard } from "../../lib/brand-switch-guard";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useWorkspaceNavigationGuard } from "../../ui/use-workspace-navigation-guard";

import { MenuNavigationContext as Context } from "./menu-navigation";

/** One discard decision covers every mounted editor, including hidden tabs. */
export function MenuNavigationGuard({ children }: { children: ReactNode }) {
  const existing = useContext(Context);
  return existing ? children : <NavigationProvider>{children}</NavigationProvider>;
}

function NavigationProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const guards = useRef(new Set<() => { dirty: boolean; busy: boolean }>());
  const [pending, setPending] = useState<{ action: () => void } | null>(null);
  const register = useCallback((read: () => { dirty: boolean; busy: boolean }) => {
    guards.current.add(read);
    return () => { guards.current.delete(read); };
  }, []);
  const request = useCallback((action: () => void) => {
    const states = [...guards.current].map(read => read());
    if (states.some(state => state.busy)) return;
    if (states.some(state => state.dirty)) setPending({ action });
    else action();
  }, []);
  useWorkspaceNavigationGuard(
    () => [...guards.current].some(read => read().dirty || read().busy),
    request,
  );
  // Trocar de marca (inclusive para "Todas") e sair do editor: a mesma pergunta,
  // e com editor salvando a troca nem acontece. O registro some com o provedor.
  useEffect(() => setBrandSwitchGuard(request), [request]);
  return <Context.Provider value={{ request, register, hasOtherChanges: read => [...guards.current].some(candidate => candidate !== read && (candidate().dirty || candidate().busy)) }}>
    {children}
    {pending && <DiscardDialog
      title={t("menu.editor.discardTitle")}
      description={t("menu.editor.discardDescription")}
      keep={t("menu.editor.keepEditing")}
      discard={t("menu.editor.discard")}
      onKeep={() => setPending(null)}
      onDiscard={() => {
        if ([...guards.current].some(read => read().busy)) return;
        setPending(null);
        pending.action();
      }}
    />}
  </Context.Provider>;
}

function DiscardDialog({ title, description, keep, discard, onKeep, onDiscard }: {
  title: string; description: string; keep: string; discard: string;
  onKeep: () => void; onDiscard: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogLifecycle(ref, onKeep);
  return createPortal(<div className="mw-discard-backdrop" data-ui-version="2" data-ui-scope="portal">
    <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="menu-discard-title" aria-describedby="menu-discard-description" tabIndex={-1} className="mw-discard">
      <h3 id="menu-discard-title">{title}</h3>
      <p id="menu-discard-description">{description}</p>
      <footer>
        <button type="button" className="mw-btn is-primary" onClick={onKeep} autoFocus>{keep}</button>
        <button type="button" className="mw-btn is-danger" onClick={onDiscard}>{discard}</button>
      </footer>
    </div>
  </div>, document.body);
}
