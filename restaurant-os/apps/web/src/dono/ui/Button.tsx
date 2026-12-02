/**
 * BOTAO e BOTAO DE ICONE.
 *
 *   <Button variant="primary" full busy={pausando} onPress={pausar}>
 *     {frase}                               // "Pausar 2 canais ate 21:14"
 *   </Button>
 *   <Button variant="soft" icon="retry" onPress={tentar}>{t("retry")}</Button>
 *   <IconButton icon="close" label={t("close")} onPress={fechar} />
 *   <IconButton icon="bell" label={nome} badge={3} variant="surface" />
 *
 * - `variant`: primary (cor da marca), danger (vermelho cheio), soft
 *   (superficie com borda), ghost (so o texto na cor da marca).
 * - `size`: md = 48 px, lg = 56 px. O texto quebra em linha, nunca corta.
 * - `busy`: o giro toma o lugar do icone (ou fica sobre o texto, que segue
 *   lido pelo leitor de tela); a largura nao muda; o toque e ignorado.
 */
import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { cx } from "./layers";
import { Pressable, type PressableProps } from "./Pressable";
import { Spinner } from "./Spinner";
import { t } from "./t";

export type ButtonProps = Omit<PressableProps, "as" | "children"> & {
  variant?: "primary" | "danger" | "soft" | "ghost";
  size?: "md" | "lg";
  full?: boolean;
  icon?: IconName;
  children: ReactNode;
};

export function Button({
  variant = "primary",
  size = "md",
  full = false,
  busy = false,
  icon,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <Pressable
      {...rest}
      busy={busy}
      className={cx(
        "dn-btn",
        `dn-btn--${variant}`,
        `dn-btn--${size}`,
        full && "dn-btn--full",
        busy && "dn-btn--busy",
        busy && !icon && "dn-btn--cover",
        className,
      )}
    >
      {icon ? busy ? <Spinner /> : <Icon name={icon} /> : null}
      <span className="dn-btn__label">{children}</span>
      {busy && !icon ? <Spinner className="dn-btn__spin" /> : null}
    </Pressable>
  );
}

export type IconButtonProps = Omit<PressableProps, "as" | "children" | "aria-label"> & {
  icon: IconName;
  /** Nome do controle para o leitor de tela (obrigatorio). */
  label: string;
  variant?: "plain" | "surface";
  /** Contagem no canto (0 ou ausente: sem selo). */
  badge?: number;
};

export function IconButton({
  icon,
  label,
  variant = "plain",
  badge,
  busy = false,
  className,
  ...rest
}: IconButtonProps) {
  const count = badge && badge > 0 ? badge : 0;
  return (
    <Pressable
      {...rest}
      busy={busy}
      aria-label={count > 0 ? `${label}, ${count > 99 ? t("badgeMany") : t("badge", { count })}` : label}
      className={cx("dn-iconbtn", `dn-iconbtn--${variant}`, className)}
    >
      {busy ? <Spinner /> : <Icon name={icon} />}
      {count > 0 ? (
        <span className="dn-badge dn-iconbtn__badge" aria-hidden="true">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Pressable>
  );
}
