import { Check, LoaderCircle } from "lucide-react";
import type {
  ButtonHTMLAttributes,
  MouseEvent,
  PointerEvent,
  ReactNode,
} from "react";
import { emberPointerDown } from "../press-ember";

type Variant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "danger-outline";
type Size = "sm" | "md" | "lg";

/**
 * Estado de ACAO do botao (Movimento Brasa). `idle` e o botao normal;
 * `loading` mostra o anel no lugar do rotulo sem mudar a largura e sem
 * `disabled` (o foco fica onde esta, e `aria-busy` avisa o leitor de tela);
 * `success` pinta o botao de --ros-success e desenha o risco de confirmacao.
 * Quem controla a duracao do `success` e o chamador — normalmente ~1,4 s antes
 * de voltar para `idle`, ou ate a tela trocar.
 */
export type ButtonActionState = "idle" | "loading" | "success";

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
  /** Atalho para `state="loading"`. */
  loading?: boolean;
  state?: ButtonActionState;
};

/**
 * Botao canonico do Design System (variantes + tamanhos tokenizados).
 *
 * Enquanto `loading` ou `success`, o clique e engolido aqui — o chamador nao
 * precisa se lembrar de desabilitar, e um Enter repetido no teclado nao
 * dispara a acao duas vezes. `disabled` continua disponivel para quem quer a
 * semantica de indisponivel, que e outra coisa.
 */
export function Button({
  variant = "secondary",
  size = "md",
  icon,
  iconLeft,
  iconRight,
  block = false,
  loading = false,
  state,
  className,
  children,
  type = "button",
  onClick,
  onPointerDown,
  ...rest
}: ButtonProps) {
  const actionState: ButtonActionState = state ?? (loading ? "loading" : "idle");
  const busy = actionState !== "idle";
  const classes = [
    "ds-btn",
    `ds-btn-${variant}`,
    `ds-btn-${size}`,
    block ? "ds-btn-block" : "",
    actionState === "loading" ? "is-loading" : "",
    actionState === "success" ? "is-success" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!busy && !rest.disabled) emberPointerDown(event);
    onPointerDown?.(event);
  };

  return (
    <button
      type={type}
      className={classes}
      aria-busy={busy || undefined}
      data-state={busy ? actionState : undefined}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      {...rest}
    >
      <span className="ds-btn-content">
        {iconLeft ?? icon}
        {children}
        {iconRight}
      </span>
      {busy ? (
        <span key={actionState} className="ds-btn-state" aria-hidden="true">
          {actionState === "loading" ? (
            <LoaderCircle className="ds-btn-spinner" />
          ) : (
            <Check className="ds-btn-check" />
          )}
        </span>
      ) : null}
    </button>
  );
}
