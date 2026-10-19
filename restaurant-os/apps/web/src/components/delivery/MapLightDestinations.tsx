import {
  memo,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import "./map-light-destinations.css";
import type { LightPinsStore } from "./light-pins-store";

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

/** A lista textual, ligada ao armazem: o motor nao re-renderiza por ela. */
export const MapLightDestinationsSlot = memo(function MapLightDestinationsSlot({
  store,
  label,
  onSelect,
}: {
  store: LightPinsStore;
  label: string;
  onSelect: RefObject<(id: string) => void>;
}) {
  const pins = useSyncExternalStore(store.subscribe, store.get, store.get);
  return pins.length > 0 ? (
    <MapLightDestinations pins={pins} label={label} onSelect={onSelect} />
  ) : null;
});
