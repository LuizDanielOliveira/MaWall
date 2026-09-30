import { useEffect, useState } from "react";
/** Published artwork is decorative; a failed photo returns to the configured preset. */
export function CampaignArt({ className, imageUrl, gradientKey, glyph, width, height, eager = false, focalX = 50, focalY = 50 }: {
  className: string; imageUrl?: string | null; gradientKey?: string | null; glyph?: string | null;
  width: number; height: number; eager?: boolean; focalX?: number | null; focalY?: number | null;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [imageUrl]);
  const photo = Boolean(imageUrl && /^https:\/\//i.test(imageUrl) && !failed);
  return <span className={`shop-campaign-art ${className}`} data-gradient={gradientKey ?? undefined} data-glyph={!photo ? glyph ?? "" : ""} aria-hidden="true">
    {photo ? <img src={imageUrl!} alt="" width={width} height={height} loading={eager ? "eager" : "lazy"} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} style={{ objectPosition: `${focalX ?? 50}% ${focalY ?? 50}%` }} /> : null}
  </span>;
}
