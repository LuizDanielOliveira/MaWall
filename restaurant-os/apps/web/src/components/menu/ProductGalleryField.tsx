import {
  ArrowDown,
  ArrowUp,
  ImageOff,
  ImagePlus,
  Star,
  Trash2,
} from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  canonicalGalleryImageUrl,
  MAX_PRODUCT_GALLERY_IMAGES,
  moveGalleryImage,
  promoteGalleryImage,
  validateProductGallery,
} from "../../lib/product-gallery";
import "./product-gallery.css";

type PhotoAction = "cover" | "remove" | "up" | "down";

export function ProductGalleryField({
  images,
  cover,
  draft,
  disabled,
  upload,
  error,
  onErrorChange: setError,
  onDraftChange,
  onChange,
  onCoverChange,
}: {
  images: string[];
  cover: string;
  draft: string;
  disabled: boolean;
  upload?: ReactNode;
  error: string | null;
  onErrorChange: (value: string | null) => void;
  onDraftChange: (value: string) => void;
  onChange: (value: string[]) => void;
  onCoverChange: (cover: string, images: string[]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const pendingFocus = useRef<
    { url: string; action: PhotoAction } | "input" | null
  >(null);
  const [announcement, setAnnouncement] = useState("");
  const atLimit = images.length >= MAX_PRODUCT_GALLERY_IMAGES;

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target === "input") {
      inputRef.current?.focus();
      return;
    }
    const row = Array.from(listRef.current?.children ?? []).find(
      (element) => (element as HTMLElement).dataset.url === target.url,
    );
    const preferred = row?.querySelector<HTMLButtonElement>(
      `button[data-action="${target.action}"]`,
    );
    const fallback = row?.querySelector<HTMLButtonElement>(
      'button[data-action="cover"]',
    );
    (preferred && !preferred.disabled ? preferred : fallback)?.focus();
  }, [images]);

  function add() {
    if (disabled) return;
    const checked = validateProductGallery([...images, draft], cover);
    if (!checked.ok) {
      setError(t(`menu.productForm.gallery.errors.${checked.error}`));
      return;
    }
    onChange(checked.images);
    onDraftChange("");
    setError(null);
    setAnnouncement(
      t("menu.productForm.gallery.added", { count: checked.images.length }),
    );
    pendingFocus.current = "input";
  }

  function move(index: number, direction: -1 | 1) {
    pendingFocus.current = {
      url: images[index],
      action: direction === -1 ? "up" : "down",
    };
    onChange(moveGalleryImage(images, index, direction));
    setAnnouncement(
      t("menu.productForm.gallery.moved", { position: index + direction + 1 }),
    );
    setError(null);
  }

  function remove(index: number) {
    const next = images.filter((_, current) => current !== index);
    pendingFocus.current = next.length
      ? { url: next[Math.min(index, next.length - 1)], action: "remove" }
      : "input";
    onChange(next);
    setAnnouncement(t("menu.productForm.gallery.removed"));
    setError(null);
  }

  function makeCover(index: number) {
    const next = promoteGalleryImage(cover, images, index);
    if (!next.ok) {
      setError(t(`menu.productForm.gallery.errors.${next.error}`));
      return;
    }
    pendingFocus.current = next.images.length
      ? {
          url: next.images[Math.min(index, next.images.length - 1)],
          action: "cover",
        }
      : "input";
    onCoverChange(next.cover, next.images);
    setAnnouncement(t("menu.productForm.gallery.coverChanged"));
    setError(null);
  }

  return (
    <fieldset
      className="product-gallery is-wide"
      aria-describedby={`${id}-hint`}
    >
      <legend>{t("menu.productForm.gallery.title")}</legend>
      <p id={`${id}-hint`} className="product-gallery__hint">
        {t("menu.productForm.gallery.hint")}
      </p>
      {upload}
      <fieldset className="product-gallery__fields" disabled={disabled}>
        <div className="product-gallery__add">
          <label htmlFor={`${id}-url`}>
            {t("menu.productForm.gallery.urlLabel")}
            <input
              ref={inputRef}
              id={`${id}-url`}
              value={draft}
              onChange={(event) => {
                onDraftChange(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!event.repeat && draft.trim()) add();
                }
              }}
              type="url"
              inputMode="url"
              maxLength={2048}
              autoCapitalize="off"
              spellCheck={false}
              placeholder="https://..."
              aria-invalid={Boolean(error)}
              aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
            />
          </label>
          <button
            type="button"
            onClick={add}
            disabled={disabled || atLimit || !draft.trim()}
          >
            <ImagePlus size={16} aria-hidden="true" />
            {t("menu.productForm.gallery.add")}
          </button>
        </div>
        <div className="product-gallery__count">
          {t("menu.productForm.gallery.count", {
            count: images.length,
            max: MAX_PRODUCT_GALLERY_IMAGES,
          })}
        </div>
        {error && (
          <p id={`${id}-error`} className="product-gallery__error" role="alert">
            {error}
          </p>
        )}
        <ol
          className="product-gallery__list"
          ref={listRef}
          aria-label={t("menu.productForm.gallery.listLabel")}
        >
          {images.map((url, index) => (
            <li key={url} data-url={url}>
              <GalleryPreview url={url} position={index + 1} />
              <div className="product-gallery__identity">
                <strong>
                  {t("menu.productForm.gallery.photo", { position: index + 1 })}
                </strong>
                <span title={url}>{url}</span>
              </div>
              <div className="product-gallery__actions">
                <button
                  type="button"
                  data-action="cover"
                  onClick={() => makeCover(index)}
                  aria-label={t("menu.productForm.gallery.makeCoverLabel", {
                    position: index + 1,
                  })}
                >
                  <Star size={15} aria-hidden="true" />
                  {t("menu.productForm.gallery.makeCover")}
                </button>
                <button
                  type="button"
                  data-action="up"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  aria-label={t("menu.productForm.gallery.moveUp", {
                    position: index + 1,
                  })}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-action="down"
                  onClick={() => move(index, 1)}
                  disabled={index === images.length - 1}
                  aria-label={t("menu.productForm.gallery.moveDown", {
                    position: index + 1,
                  })}
                >
                  <ArrowDown size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-action="remove"
                  onClick={() => remove(index)}
                  aria-label={t("menu.productForm.gallery.remove", {
                    position: index + 1,
                  })}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ol>
      </fieldset>
      <span
        className="product-gallery__announcement"
        role="status"
        aria-live="polite"
      >
        {announcement}
      </span>
    </fieldset>
  );
}

function GalleryPreview({ url, position }: { url: string; position: number }) {
  const { t } = useTranslation();
  const [broken, setBroken] = useState(false);
  return broken || !canonicalGalleryImageUrl(url) ? (
    <span
      className="product-gallery__preview is-broken"
      role="img"
      aria-label={t("menu.productForm.gallery.previewUnavailable", {
        position,
      })}
    >
      <ImageOff size={22} aria-hidden="true" />
    </span>
  ) : (
    <img
      className="product-gallery__preview"
      src={url}
      alt={t("menu.productForm.gallery.photo", { position })}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
    />
  );
}
