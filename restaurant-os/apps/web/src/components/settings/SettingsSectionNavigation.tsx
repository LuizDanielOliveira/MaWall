import { ChevronDown } from "lucide-react";
import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

function sectionText(children: ReactNode): string {
  return Children.toArray(children)
    .map((item) =>
      typeof item === "string" || typeof item === "number"
        ? String(item)
        : isValidElement<{ children?: ReactNode }>(item)
          ? sectionText(item.props.children)
          : "",
    )
    .filter(Boolean)
    .join(" ");
}

/** The full settings directory stays available without preceding every mobile task. */
export function SettingsSectionNavigation({
  title,
  sectionLabel,
  changeLabel,
  children,
  compact = false,
}: {
  title: string;
  sectionLabel: string;
  changeLabel: string;
  children: ReactNode;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setExpanded(false);
  }, [sectionLabel]);
  const close = () => {
    setExpanded(false);
    if (toggle.current?.getClientRects().length) toggle.current.focus();
  };
  if (compact) {
    const sections = Children.toArray(children).filter(
      (child) =>
        isValidElement<{
          children: ReactNode;
          onClick: () => void;
          disabled?: boolean;
          "aria-current"?: string;
        }>(child) && child.type === "button",
    );
    const selected = sections.findIndex(
      (child) =>
        isValidElement<{ "aria-current"?: string }>(child) &&
        child.props["aria-current"] === "page",
    );
    return (
      <nav className="set-nav" aria-label={title}>
        <label className="set-section-picker">
          <span>{title}</span>
          <select
            aria-label={changeLabel}
            value={selected}
            onChange={(event) => {
              const child = sections[Number(event.target.value)];
              if (
                isValidElement<{ onClick: () => void; disabled?: boolean }>(
                  child,
                ) &&
                !child.props.disabled
              )
                child.props.onClick();
            }}
          >
            {sections.map((child, index) => (
              <option
                key={index}
                value={index}
                disabled={
                  isValidElement<{ disabled?: boolean }>(child) &&
                  child.props.disabled
                }
              >
                {isValidElement<{ children: ReactNode }>(child)
                  ? sectionText(child.props.children)
                  : ""}
              </option>
            ))}
          </select>
        </label>
      </nav>
    );
  }
  return (
    <nav className="set-nav" aria-label={title}>
      <button
        type="button"
        className="set-nav-switch"
        ref={toggle}
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((value) => !value)}
      >
        <span>
          <strong>{sectionLabel}</strong>
          <small>{changeLabel}</small>
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      <div
        id={listId}
        className={`set-nav-items${expanded ? " is-expanded" : ""}`}
        onClick={(event) => {
          if (
            expanded &&
            event.target instanceof window.Element &&
            event.target.closest("button:not(:disabled)")
          )
            close();
        }}
        onKeyDown={(event) => {
          if (expanded && event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
      >
        {children}
      </div>
    </nav>
  );
}
