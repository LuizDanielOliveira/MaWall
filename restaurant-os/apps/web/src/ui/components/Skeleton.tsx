import type { CSSProperties } from "react";

/** Placeholder de carregamento (evita mostrar "0" enquanto carrega). */
export function Skeleton({
  width,
  height = 14,
  radius = 8,
  className,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
}) {
  const style: CSSProperties = {
    width: width ?? "100%",
    height,
    borderRadius: radius,
  };
  return (
    <span
      className={["ds-skeleton", className].filter(Boolean).join(" ")}
      style={style}
      aria-hidden="true"
    />
  );
}

/** Várias linhas de texto em skeleton. */
export function SkeletonText({
  lines = 3,
  className,
}: {
  lines?: number;
  className?: string;
}) {
  return (
    <span className={["ds-skeleton-text", className].filter(Boolean).join(" ")}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} width={i === lines - 1 ? "60%" : "100%"} />
      ))}
    </span>
  );
}
