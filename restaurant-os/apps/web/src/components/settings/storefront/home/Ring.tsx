import { useTranslation } from "react-i18next";
import { RING_RADIUS, ringDash } from "./home-model";

/*
 * O ANEL "x de 8" (Pronta para vender, jornada, celular). O desenho e SVG puro
 * e a cor vem da folha pelo tom (`sfx-ring--ok|warn|brand`): nenhuma cor mora
 * no componente. O numero e lido pelo leitor de tela pelo `aria-label` do
 * proprio anel; o SVG e decorativo.
 */
export function Ring({
  done,
  total,
  tone,
  size = "md",
  showTotal = true,
}: {
  done: number;
  total: number;
  tone: "ok" | "warn" | "brand";
  size?: "sm" | "md" | "lg";
  showTotal?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <span
      className={`sfx-ring sfx-ring--${size} sfx-ring--${tone}`}
      role="img"
      aria-label={t("storefrontV5.home.ring", { done, total })}
    >
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        <circle className="sfx-ring__bg" cx="18" cy="18" r={RING_RADIUS} />
        <circle
          className="sfx-ring__fg"
          cx="18"
          cy="18"
          r={RING_RADIUS}
          style={{ strokeDasharray: ringDash(done, total) }}
        />
      </svg>
      <span className="sfx-ring__t" aria-hidden="true">
        <b>{done}</b>
        {showTotal ? (
          <small>{t("storefrontV5.home.ringOf", { total })}</small>
        ) : null}
      </span>
    </span>
  );
}
