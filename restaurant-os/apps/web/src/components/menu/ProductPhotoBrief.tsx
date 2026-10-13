import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../ui/components/Button";
import { canonicalGalleryImageUrl } from "../../lib/product-gallery";
import { useSurfacePresence } from "../../ui/use-surface-presence";
import "./product-photo-brief.css";

/** A local photography brief and crop preview. No provider call, product
 * mutation, generated ingredient, stored draft or automatic publication. */
export function ProductPhotoBrief({
  name,
  imageUrl,
  scope,
  disabled,
}: {
  name: string;
  imageUrl: string;
  scope: object | null;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const presence = useSurfacePresence(open);
  const summary = useRef<HTMLElement>(null);
  const [mobile, setMobile] = useState(false);
  const [brand, setBrand] = useState("");
  const [coverAlt, setCoverAlt] = useState("");
  const [detailAlt, setDetailAlt] = useState("");
  const [copyResult, setCopyResult] = useState<{
    brief: string;
    status: "copied" | "copyFailed";
  } | null>(null);
  const copyLifetime = useRef({ generation: 0 });
  useEffect(() => {
    const lifetime = copyLifetime.current;
    lifetime.generation++;
    setOpen(false);
    setMobile(false);
    setBrand("");
    setCoverAlt("");
    setDetailAlt("");
    setCopyResult(null);
    return () => {
      lifetime.generation++;
    };
  }, [scope]);
  const key = "menu.productForm.photoBrief.";
  const brief = [
    `${t(key + "subject")}: ${name.trim() || t(key + "unnamed")}`,
    t(key + "fidelity"),
    t(key + "camera"),
    t(key + "light"),
    t(key + "avoid"),
    `${t(key + "brand")}: ${brand.trim() || t(key + "pending")}`,
    `${t(key + "coverAlt")}: ${coverAlt.trim() || t(key + "pending")}`,
    `${t(key + "detailAlt")}: ${detailAlt.trim() || t(key + "pending")}`,
    t(key + "video"),
    t(key + "review"),
  ].join("\n\n");
  const image = canonicalGalleryImageUrl(imageUrl);
  async function copy() {
    if (disabled) return;
    const lifetime = copyLifetime.current;
    const generation = ++lifetime.generation;
    setCopyResult(null);
    try {
      await navigator.clipboard.writeText(brief);
      if (generation === lifetime.generation)
        setCopyResult({ brief, status: "copied" });
    } catch {
      if (generation === lifetime.generation)
        setCopyResult({ brief, status: "copyFailed" });
    }
  }
  return (
    <details className="product-photo-brief is-wide" open={presence.present}>
      <summary
        ref={summary}
        aria-expanded={open}
        aria-controls={id + "-body"}
        onClick={(event) => {
          event.preventDefault();
          setOpen((value) => !value);
        }}
      >
        {t(key + "title")}
      </summary>
      {presence.present && (
        <div
          className="product-photo-brief__body"
          id={id + "-body"}
          {...presence.props}
          onKeyDown={(event) => {
            // These fields prepare a local brief inside the product form.
            // Enter must not implicitly activate that form's Save button.
            if (
              event.key === "Enter" &&
              (event.target as HTMLElement).tagName === "INPUT"
            ) {
              event.preventDefault();
              event.stopPropagation();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              summary.current?.focus();
            }
          }}
        >
          <p>{t(key + "intro")}</p>
          {image && (
            <>
              <div
                className="product-photo-brief__controls"
                aria-label={t(key + "cropLabel")}
              >
                <Button
                  size="sm"
                  aria-pressed={!mobile}
                  onClick={() => setMobile(false)}
                >
                  {t(key + "landscape")}
                </Button>
                <Button
                  size="sm"
                  aria-pressed={mobile}
                  onClick={() => setMobile(true)}
                >
                  {t(key + "square")}
                </Button>
              </div>
              <figure
                className={`product-photo-brief__preview${mobile ? " is-square" : ""}`}
              >
                <img
                  src={image}
                  alt={coverAlt.trim() || name.trim() || t(key + "subject")}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              </figure>
              <p>{t(key + "cropHint")}</p>
            </>
          )}
          <label htmlFor={id + "-brand"}>{t(key + "brand")}</label>
          <input
            id={id + "-brand"}
            maxLength={200}
            value={brand}
            disabled={disabled}
            onChange={(event) => {
              setBrand(event.target.value);
              setCopyResult(null);
            }}
          />
          <label htmlFor={id + "-cover"}>{t(key + "coverAlt")}</label>
          <input
            id={id + "-cover"}
            maxLength={200}
            value={coverAlt}
            disabled={disabled}
            onChange={(event) => {
              setCoverAlt(event.target.value);
              setCopyResult(null);
            }}
          />
          <label htmlFor={id + "-detail"}>{t(key + "detailAlt")}</label>
          <input
            id={id + "-detail"}
            maxLength={200}
            value={detailAlt}
            disabled={disabled}
            onChange={(event) => {
              setDetailAlt(event.target.value);
              setCopyResult(null);
            }}
          />
          <p>{t(key + "draftOnly")}</p>
          <label htmlFor={id + "-brief"}>{t(key + "preview")}</label>
          <textarea id={id + "-brief"} readOnly rows={10} value={brief} />
          <div className="product-photo-brief__controls">
            <Button onClick={() => void copy()} disabled={disabled}>
              {t(key + "copy")}
            </Button>
            <span role="status">
              {copyResult?.brief === brief ? t(key + copyResult.status) : ""}
            </span>
          </div>
        </div>
      )}
    </details>
  );
}
