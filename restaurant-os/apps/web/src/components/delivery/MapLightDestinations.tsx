import { memo, useState, type RefObject } from "react";
import "./map-light-destinations.css";

/** Canvas/GL destinations retain a textual path without hidden Tab stops. */
export const MapLightDestinations = memo(function MapLightDestinations({
  pins,
  label,
  onSelect,
}: {
  pins: readonly { id: string; label: string }[];
  label: string;
  onSelect: RefObject<(id: string) => void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="rd-map-destinations"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {label} ({pins.length})
      </summary>
      {open ? (
        <ul className="rd-map-light-list" aria-label={label}>
          {pins.map((pin) => (
            <li key={pin.id}>
              <button type="button" onClick={() => onSelect.current(pin.id)}>
                {pin.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
});
