/**
 * ALVO TOCAVEL de base: 48 px ou mais, retorno `:active` imediato (a entrada
 * do toque nao tem transicao; so a volta anima), `aria-busy` enquanto grava.
 *
 *   <Pressable onPress={abrir}>...</Pressable>             // <button type="button">
 *   <Pressable as="a" href="/dono?aba=agora">...</Pressable>
 *   <Pressable busy={salvando} onPress={salvar}>...</Pressable>
 *
 * `busy` e `disabled` ignoram o toque. `as="div"` vira `role="button"` com
 * Enter e Espaco (so para quando um <button> nao cabe no HTML).
 */
import type { HTMLAttributes, KeyboardEvent, MouseEvent, ReactNode, Ref } from "react";
import { cx, enableActiveStates } from "./layers";

enableActiveStates();

export type PressableProps = Omit<HTMLAttributes<HTMLElement>, "onClick"> & {
  as?: "button" | "a" | "div";
  onPress?: (event: MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  busy?: boolean;
  href?: string;
  type?: "button" | "submit";
  className?: string;
  children?: ReactNode;
  ref?: Ref<HTMLElement>;
};

export function Pressable({
  as = "button",
  onPress,
  disabled = false,
  busy = false,
  href,
  type = "button",
  className,
  children,
  ref,
  onKeyDown,
  ...rest
}: PressableProps) {
  const blocked = disabled || busy;
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (blocked) {
      if (as === "a") event.preventDefault();
      return;
    }
    onPress?.(event);
  };
  const classes = cx("dn-press", className);
  const shared = {
    ...rest,
    className: classes,
    "aria-busy": busy || undefined,
    onClick: handleClick,
  };
  if (as === "a") {
    return (
      <a
        {...shared}
        ref={ref as Ref<HTMLAnchorElement>}
        href={blocked ? undefined : href}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
      >
        {children}
      </a>
    );
  }
  if (as === "div") {
    const handleKey = (event: KeyboardEvent<HTMLElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        (event.currentTarget as HTMLElement).click();
      }
    };
    return (
      <div
        {...shared}
        ref={ref as Ref<HTMLDivElement>}
        role={rest.role ?? "button"}
        tabIndex={rest.tabIndex ?? (disabled ? -1 : 0)}
        aria-disabled={disabled || undefined}
        onKeyDown={handleKey}
      >
        {children}
      </div>
    );
  }
  return (
    <button
      {...shared}
      ref={ref as Ref<HTMLButtonElement>}
      // `type` e sempre explicito: dentro de <form> nada envia sem querer.
      type={type === "submit" ? "submit" : "button"}
      disabled={disabled}
      onKeyDown={onKeyDown}
    >
      {children}
    </button>
  );
}
