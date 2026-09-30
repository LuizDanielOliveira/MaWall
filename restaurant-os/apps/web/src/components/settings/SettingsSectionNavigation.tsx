import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** The full settings directory stays available without preceding every mobile task. */
export function SettingsSectionNavigation({
  title, sectionLabel, changeLabel, children,
}: { title: string; sectionLabel: string; changeLabel: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => { setExpanded(false); }, [sectionLabel]);
  const close = () => {
    setExpanded(false);
    if (toggle.current?.getClientRects().length) toggle.current.focus();
  };
  return <nav className="set-nav" aria-label={title}>
    <button type="button" className="set-nav-switch" ref={toggle}
      aria-expanded={expanded} aria-controls={listId}
      onClick={() => setExpanded(value => !value)}>
      <span><strong>{sectionLabel}</strong><small>{changeLabel}</small></span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    <div id={listId} className={`set-nav-items${expanded ? " is-expanded" : ""}`}
      onClick={event => { if (expanded && event.target instanceof window.Element && event.target.closest("button:not(:disabled)")) close(); }}
      onKeyDown={event => { if (expanded && event.key === "Escape") { event.preventDefault(); close(); } }}>
      {children}
    </div>
  </nav>;
}
