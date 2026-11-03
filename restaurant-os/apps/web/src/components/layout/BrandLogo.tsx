import { useEffect, useState, type CSSProperties } from "react";
import {
  onBrandAccessible,
  parseHex,
} from "../../design-system/v2/accent-runtime";
import type { StorefrontBrand } from "../../lib/api";
import "./brand-logo.css";

const NAME_CONNECTORS = new Set(["da", "de", "do", "das", "dos", "e"]);

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter((word) => word && !NAME_CONNECTORS.has(word.toLowerCase()))
    .slice(0, 2)
    .map((word) => word[0]?.toLocaleUpperCase() ?? "")
    .join("");
}

/** Logo da marca; sem imagem, ou com imagem quebrada, as iniciais na cor dela. */
export function BrandLogo({
  brand,
  size,
  ringed = false,
}: {
  brand: Pick<StorefrontBrand, "name" | "logoUrl" | "accentColor">;
  size: number;
  ringed?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [brand.logoUrl]);
  const color = brand.accentColor ? parseHex(brand.accentColor) : null;
  const style: CSSProperties = {
    width: size,
    height: size,
    borderRadius: Math.round(size * 0.3),
    fontSize: Math.max(10, Math.round(size * 0.36)),
    ...(brand.accentColor ? { backgroundColor: brand.accentColor } : {}),
    ...(color ? { color: onBrandAccessible(color) } : {}),
  };
  return (
    <span
      className={`ros-brand-logo${ringed ? " is-ringed" : ""}`}
      style={style}
      aria-hidden="true"
    >
      {brand.logoUrl && !broken ? (
        <img
          src={brand.logoUrl}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : (
        initialsOf(brand.name)
      )}
    </span>
  );
}
