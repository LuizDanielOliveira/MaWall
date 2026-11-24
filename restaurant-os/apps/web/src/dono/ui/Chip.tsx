/**
 * FICHAS DE ESCOLHA, unica ou multipla.
 *
 *   <ChipGroup label={t("canais")} mode="multiple" value={canais} onChange={setCanais}
 *     options={[{ value: "online", label: t("lojaOnline") },
 *               { value: "ifood", label: t("ifood"), detail: marca.name }]} />
 *   <ChipGroup label={t("prazo")} mode="single" value={prazo}
 *     onChange={setPrazo} options={prazos} />
 *   <Chip selected={on} onPress={alternar}>{t("hoje")}</Chip>   // ficha solta
 *
 * - `single`: `role="radiogroup"` + `role="radio"` (setas trocam); `multiple`:
 *   grupo de botoes com `aria-pressed`.
 * - O visto ocupa o lugar dele sempre (a ficha nao muda de largura); so a
 *   cor e o visto (escala/opacidade) mudam. As fichas quebram em linhas.
 */
import type { KeyboardEvent, ReactNode } from "react";
import { Icon } from "./Icon";
import { cx } from "./layers";
import { Pressable } from "./Pressable";

export type ChipProps = {
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
  detail?: ReactNode;
  disabled?: boolean;
  role?: "radio";
  tabIndex?: number;
  className?: string;
};

export function Chip({ selected, onPress, children, detail, disabled, role, tabIndex, className }: ChipProps) {
  return (
    <Pressable
      className={cx("dn-chip", selected && "dn-chip--on", className)}
      onPress={() => onPress()}
      disabled={disabled}
      role={role}
      tabIndex={tabIndex}
      aria-checked={role === "radio" ? selected : undefined}
      aria-pressed={role === "radio" ? undefined : selected}
    >
      <span className="dn-chip__tick" aria-hidden="true">
        <Icon name="check" size="sm" />
      </span>
      <span className="dn-chip__text">
        <span className="dn-chip__label">{children}</span>
        {detail ? <span className="dn-chip__detail">{detail}</span> : null}
      </span>
    </Pressable>
  );
}

export type ChipOption = { value: string; label: ReactNode; detail?: ReactNode; disabled?: boolean };

type Common = {
  /** Nome do grupo para o leitor de tela. */
  label: string;
  options: ChipOption[];
  className?: string;
};

export type ChipGroupProps =
  | (Common & { mode: "single"; value: string | null; onChange: (value: string) => void })
  | (Common & { mode: "multiple"; value: string[]; onChange: (value: string[]) => void });

export function ChipGroup(props: ChipGroupProps) {
  const { label, options, className } = props;
  if (props.mode === "multiple") {
    const chosen = new Set(props.value);
    return (
      <div className={cx("dn-chips", className)} role="group" aria-label={label}>
        {options.map((option) => (
          <Chip
            key={option.value}
            selected={chosen.has(option.value)}
            disabled={option.disabled}
            detail={option.detail}
            onPress={() => {
              const next = chosen.has(option.value)
                ? props.value.filter((value) => value !== option.value)
                : [...props.value, option.value];
              props.onChange(next);
            }}
          >
            {option.label}
          </Chip>
        ))}
      </div>
    );
  }
  const enabled = options.filter((option) => !option.disabled);
  const focusValue = enabled.some((option) => option.value === props.value)
    ? props.value
    : (enabled[0]?.value ?? null);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(event.key) || enabled.length === 0) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const current = enabled.findIndex((option) => option.value === focusValue);
    const next = enabled[(current + step + enabled.length) % enabled.length];
    props.onChange(next.value);
    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[role='radio']"));
    radios[options.indexOf(next)]?.focus();
  };
  return (
    <div className={cx("dn-chips", className)} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => (
        <Chip
          key={option.value}
          role="radio"
          selected={option.value === props.value}
          tabIndex={option.value === focusValue ? 0 : -1}
          disabled={option.disabled}
          detail={option.detail}
          onPress={() => props.onChange(option.value)}
        >
          {option.label}
        </Chip>
      ))}
    </div>
  );
}
