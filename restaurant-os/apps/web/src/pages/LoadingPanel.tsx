import { RefreshCcw } from "lucide-react";

export function LoadingPanel({ label }: { label: string }) {
  return (
    <section
      className="route-loading"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="route-loading-indicator" aria-hidden="true">
        <RefreshCcw size={20} />
      </span>
      <strong>{label}</strong>
      <span className="route-loading-track" aria-hidden="true">
        <span />
      </span>
    </section>
  );
}
