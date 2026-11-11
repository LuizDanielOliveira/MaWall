import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** A disclosure, not a command menu: its controls keep their native keyboard behavior. */
export function OrdersDisclosure({
  label,
  icon,
  className,
  children,
}: {
  label: ReactNode;
  /**
   * Gatilho so de icone (o "..." das Ferramentas): o rotulo continua no
   * gatilho, para o leitor de tela, e sai so da vista.
   */
  icon?: ReactNode;
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const details = ref.current;
      if (
        details?.open &&
        event.target instanceof Node &&
        !details.contains(event.target)
      )
        details.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      const details = ref.current;
      if (event.key !== "Escape" || !details?.open) return;
      details.open = false;
      details.querySelector("summary")?.focus();
    };
    const closeOnFocusLeave = (event: FocusEvent) => {
      const details = ref.current;
      if (
        details?.open &&
        event.target instanceof Node &&
        !details.contains(event.target)
      )
        details.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", escape);
    document.addEventListener("focusin", closeOnFocusLeave);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("focusin", closeOnFocusLeave);
    };
  }, []);
  return (
    <details
      ref={ref}
      className={className}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary aria-controls={id} aria-expanded={open}>
        {icon ? (
          <>
            {icon}
            <span className="sr-only">{label}</span>
          </>
        ) : (
          label
        )}
      </summary>
      <div id={id} className={`${className}-popover`} data-operation-reveal>
        {children}
      </div>
    </details>
  );
}
