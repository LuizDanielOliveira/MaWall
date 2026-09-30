import { useEffect, useState } from "react";
import type { StoreBranchSummary } from "../public-response-schemas";
import { branchDistance, sortBranches, type Coordinates } from "../state/branches";
import { useShopShell } from "../state/shop-shell";
import { initialsOf } from "../state/menu-view";
import { ta } from "../strings-app";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { tu } from "../strings-account";
import type { PreferredBranch } from "../state/preferred-branch";

export function BranchSwitcher({ onLocated, onPreferred, preferredSlug, onClose }: { onLocated?: (location: Coordinates) => void; onPreferred?: (branch: PreferredBranch) => void; preferredSlug?: string; onClose?: () => void }) {
  const { store, closeSheet } = useShopShell();
  const [branches, setBranches] = useState<StoreBranchSummary[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [location, setLocation] = useState<Coordinates | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState(false);
  useEffect(() => {
    if (!store?.capabilities.branches) return;
    const controller = new AbortController();
    setError(false);
    void import("../api-catalog").then(({ apiCatalog }) => apiCatalog.branches(store.slug, { signal: controller.signal }))
      .then((response) => { if (!controller.signal.aborted) setBranches(response.branches); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [store?.slug, store?.capabilities.branches, attempt]);
  if (!store) return null;
  const close = onClose ?? (() => closeSheet("branches"));
  return <Sheet title={onPreferred ? tu.options.branch : ta.branches.title} subtitle={onPreferred ? tu.options.branchBody : ta.branches.subtitle} onClose={close}>
    <div className="shop-branches">
      {branches?.some((branch) => typeof branch.latitude === "number" && typeof branch.longitude === "number") ?
        <button className="shop-branches__location" type="button" disabled={locating} onClick={() => {
          setLocating(true); setGeoError(false);
          if (!navigator.geolocation) { setGeoError(true); setLocating(false); return; }
          navigator.geolocation.getCurrentPosition((position) => {
            const point = { latitude: position.coords.latitude, longitude: position.coords.longitude };
            setLocation(point); onLocated?.(point); setLocating(false);
          }, () => { setGeoError(true); setLocating(false); }, { timeout: 10000, maximumAge: 60000 });
        }}><Icon name="location" />{ta.branches.nearby}</button> : null}
      {geoError ? <p role="status">{ta.branches.geoError}</p> : null}
      {error ? <div role="status"><p>{ta.branches.error}</p><button className="shop-action" type="button" onClick={() => setAttempt((value) => value + 1)}>{ta.branches.retry}</button></div> :
        !branches ? <p role="status">{ta.branches.loading}</p> : sortBranches(branches, store.slug, location).map((branch) => {
          const current = branch.slug === (onPreferred ? preferredSlug : store.slug);
          const distance = branchDistance(branch, location);
          return <button key={branch.slug} className={`shop-branch${current ? " is-current" : ""}`} type="button"
            aria-current={current ? "true" : undefined} onClick={() => {
              if (onPreferred) { onPreferred({ slug: branch.slug, label: branch.label }); close(); return; }
              if (current) { close(); return; }
              // Persist no cart, token, location or account in the navigation handoff.
              try { sessionStorage.setItem("shop:switched-from:v1", JSON.stringify({ from: store.slug, label: store.branchLabel ?? store.name, to: branch.slug, expiresAt: Date.now() + 60000 })); } catch { /* private mode */ }
              window.location.assign(`/pedir/${encodeURIComponent(branch.slug)}`);
            }}>
            <span className="shop-branch__mark" aria-hidden="true">{initialsOf(branch.name)}</span>
            <span className="shop-branch__copy"><strong>{branch.label}</strong>{branch.addressLabel ? <span>{branch.addressLabel}</span> : null}
              <span>{branch.open ? ta.branches.open : ta.branches.closed}{distance !== null ? ` · ${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(distance)} km` : ""}</span>
              {current ? <em>{onPreferred ? tu.options.preferred : ta.branches.current}</em> : null}</span><Icon name={current ? "check" : "chevron-right"} />
          </button>;
        })}
      <p className="shop-branches__notice">{ta.branches.notice}</p>
    </div>
  </Sheet>;
}
