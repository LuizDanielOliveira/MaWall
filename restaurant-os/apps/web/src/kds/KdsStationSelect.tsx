import { useTranslation } from "react-i18next";

/** Keep the current scope visible even when that station has no active ticket.
 * A controlled native select otherwise silently displays its first option. */
export function KdsStationSelect({
  value,
  stations,
  locked,
  missingLabel,
  onChange,
}: {
  value: string;
  stations: { id: string; name: string }[];
  locked: boolean;
  missingLabel?: string | null;
  onChange: (stationId: string) => void;
}) {
  const { t } = useTranslation();
  const missing =
    value !== "ALL" && !stations.some((station) => station.id === value);
  return (
    <select
      className="kds-station-select"
      value={value}
      disabled={locked}
      title={missingLabel ?? undefined}
      aria-label={t("kds.filterbar.stationAria")}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="ALL">{t("kds.filterbar.allStations")}</option>
      {missing && <option value={value}>{missingLabel ?? value}</option>}
      {stations.map((station) => (
        <option key={station.id} value={station.id}>
          {station.name}
        </option>
      ))}
    </select>
  );
}
