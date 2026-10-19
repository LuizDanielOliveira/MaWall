import { Box, Map } from "lucide-react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import "./salon-renderer-switch.css";

export type SalonSpatialRenderer = "classic" | "studio";

const choices = [
  { value: "classic", labelKey: "floor.studio.classic", Icon: Map },
  { value: "studio", labelKey: "floor.studio.threeD", Icon: Box },
] as const;

/** Changes presentation only; the restaurant operation remains mounted.
 * `onIntent` fires when the pointer or focus reaches an unselected choice, so
 * its code can start downloading before the click instead of after it. */
export function SalonRendererSwitch({ value, onChange, onIntent }: {
  value: SalonSpatialRenderer;
  onChange: (value: SalonSpatialRenderer) => void;
  onIntent?: (value: SalonSpatialRenderer) => void;
}) {
  const { t } = useTranslation();
  function keyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % choices.length;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index + choices.length - 1) % choices.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = choices.length - 1;
    else return;
    event.preventDefault();
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    onChange(choices[next].value);
    buttons?.[next]?.focus({ preventScroll: true });
  }

  return <div className="salon-renderer-switch" role="radiogroup" aria-label={t("floor.studio.switchLabel")} aria-orientation="horizontal">
    {choices.map(({ value: choice, labelKey, Icon }, index) => <button
      type="button"
      key={choice}
      role="radio"
      aria-checked={value === choice}
      tabIndex={value === choice ? 0 : -1}
      onClick={() => onChange(choice)}
      onPointerEnter={value === choice ? undefined : () => onIntent?.(choice)}
      onFocus={value === choice ? undefined : () => onIntent?.(choice)}
      onKeyDown={(event) => keyDown(event, index)}
    ><Icon size={15} aria-hidden="true" /><span>{t(labelKey)}</span></button>)}
  </div>;
}
