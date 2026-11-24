/**
 * FAIXA DE ESTADO, com acao opcional na mesma linha.
 *
 *   <Banner tone="ok">{fraseTudoVendendo}</Banner>
 *   <Banner tone="alert" onPress={abrirLojas}>{fraseDoProblema}</Banner>
 *   <Banner tone="warn" onPress={abrirLojas}
 *     action={{ label: t("reabrir"), onPress: reabrir, busy: reabrindo }}>
 *     {fraseDaPausa}
 *   </Banner>
 *
 * - `tone`: ok (verde), warn (ambar), alert (vermelho), info (azul); o icone
 *   segue o tom (troque com `icon`).
 * - `onPress`: a faixa inteira abre algo (seta a direita). A `action` e um
 *   botao IRMAO (nunca botao dentro de botao).
 * - `live`: anuncia mudancas ao leitor de tela (`role="status"`).
 * - O texto quebra em linha (no maximo 2 linhas a 360 px e regra de quem
 *   escreve a frase).
 */
import type { ReactNode } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { cx } from "./layers";
import { Pressable } from "./Pressable";

export type BannerTone = "ok" | "warn" | "alert" | "info";

const TONE_ICON: Record<BannerTone, IconName> = {
  ok: "check",
  warn: "pause",
  alert: "alert",
  info: "clock",
};

export type BannerProps = {
  tone: BannerTone;
  children: ReactNode;
  icon?: IconName;
  onPress?: () => void;
  action?: { label: string; onPress: () => void; busy?: boolean };
  live?: boolean;
  className?: string;
};

export function Banner({ tone, children, icon, onPress, action, live = false, className }: BannerProps) {
  const body = (
    <>
      <span className="dn-banner__icon" aria-hidden="true">
        <Icon name={icon ?? TONE_ICON[tone]} />
      </span>
      <span className="dn-banner__text" data-dn-message="">
        {children}
      </span>
      {onPress && !action ? <Icon name="forward" className="dn-banner__chev" /> : null}
    </>
  );
  return (
    <div className={cx("dn-banner", `dn-banner--${tone}`, className)} role={live ? "status" : undefined}>
      {onPress ? (
        <Pressable className="dn-banner__main" onPress={() => onPress()}>
          {body}
        </Pressable>
      ) : (
        <div className="dn-banner__main">{body}</div>
      )}
      {action ? (
        <Button
          variant="ghost"
          className="dn-banner__action"
          busy={action.busy}
          onPress={() => action.onPress()}
        >
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
