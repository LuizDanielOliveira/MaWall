import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "danger-outline";
type Size = "sm" | "md" | "lg";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  /** Icone antes do rotulo. Alias retrocompativel de `iconLeft`. */
  icon?: ReactNode;
  /** Icone antes do rotulo (API canonica do Design System). */
  iconLeft?: ReactNode;
  /** Icone depois do rotulo. */
  iconRight?: ReactNode;
  block?: boolean;
};

/** Botao canonico do Design System (variantes + tamanhos tokenizados). */
export function Button({
  variant = "secondary",
  size = "md",
  icon,
  iconLeft,
  iconRight,
  block = false,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  const classes = [
    "ds-btn",
    `ds-btn-${variant}`,
    `ds-btn-${size}`,
    block ? "ds-btn-block" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button type={type} className={classes} {...rest}>
      {iconLeft ?? icon}
      {children}
      {iconRight}
    </button>
  );
}
