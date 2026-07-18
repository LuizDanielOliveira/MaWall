import { RefreshCcw } from "lucide-react";

export function LoadingPanel({ label }: { label: string }) {
  return (
    <section className="panel loading-panel">
      <RefreshCcw size={22} />
      <strong>{label}</strong>
    </section>
  );
}
