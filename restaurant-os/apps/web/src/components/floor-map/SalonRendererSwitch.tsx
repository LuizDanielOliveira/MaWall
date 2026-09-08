import { Box, Map } from "lucide-react";
import type { KeyboardEvent } from "react";
import "./salon-renderer-switch.css";

export type SalonSpatialRenderer = "classic" | "studio";

const choices = [
  { value: "classic", label: "Mapa atual", Icon: Map },
  { value: "studio", label: "Salão 3D", Icon: Box },
] as const;

/** Changes presentation only; the restaurant operation remains mounted. */
export function SalonRendererSwitch({ value, onChange }: {
  value: SalonSpatialRenderer;
  onChange: (value: SalonSpatialRenderer) => void;
}) {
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

  return <div className="salon-renderer-switch" role="radiogroup" aria-label="Visualização do mapa" aria-orientation="horizontal">
    {choices.map(({ value: choice, label, Icon }, index) => <button
      type="button"
      key={choice}
      role="radio"
      aria-checked={value === choice}
      tabIndex={value === choice ? 0 : -1}
      onClick={() => onChange(choice)}
      onKeyDown={(event) => keyDown(event, index)}
    ><Icon size={15} aria-hidden="true" /><span>{label}</span></button>)}
  </div>;
}
