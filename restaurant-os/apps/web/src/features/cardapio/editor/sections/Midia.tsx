import { Star, X } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { ProductMediaUpload } from "../../../../components/menu/ProductMediaUpload";
import type { ProductEditor } from "../../hooks/use-product-editor";
import { makeCover, MAX_PHOTOS, photosOf, removePhoto } from "../../model/product-payload";

/*
 * FOTOS E VIDEO: a primeira foto e a capa (ate 8 no total: a capa e mais 7
 * na galeria), "usar como capa", tirar, enviar mais, e o video (enviar ou
 * colar o link). O envio e o da tela de antes (`ProductMediaUpload`).
 * Comentario sem acento (catraca de i18n).
 */
export function Midia({
  id,
  editor,
  disabled,
  onBusyChange,
}: {
  id: string;
  editor: ProductEditor;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { draft, patch, set, source } = editor;
  const photos = photosOf(draft);
  const cover = draft.imageUrl.trim();

  return (
    <section className="cdp-card cdp-sec" id={id} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>{t("cardapio.editor.sec.foto")}</h3>
      <p className="cdp-sec-lead">{t("cardapio.editor.foto.lead", { count: MAX_PHOTOS })}</p>
      <div className="cdp-photos" data-field="gallery">
        {photos.map((url) => {
          const isCover = url === cover;
          return (
            <div key={url} className="cdp-photo">
              <span className={`cdp-photo-im${isCover ? " is-cover" : ""}`}>
                <img src={url} alt="" loading="lazy" decoding="async" />
              </span>
              {isCover && <span className="cdp-photo-cap">{t("cardapio.editor.foto.cover")}</span>}
              <div className="cdp-photo-act">
                {!isCover && (
                  <button
                    type="button"
                    className="cdp-btn is-icon"
                    aria-label={t("cardapio.editor.foto.makeCover")}
                    title={t("cardapio.editor.foto.makeCover")}
                    disabled={disabled}
                    onClick={() => patch(makeCover(draft, url))}
                  >
                    <Star aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="cdp-btn is-icon"
                  aria-label={t("cardapio.editor.foto.remove")}
                  title={t("cardapio.editor.foto.remove")}
                  disabled={disabled}
                  onClick={() => patch(removePhoto(draft, url))}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
        {photos.length < MAX_PHOTOS && (
          <div className="cdp-addp">
            <ProductMediaUpload
              kind="PRODUCT_PHOTO"
              multiple
              scope={source}
              remaining={MAX_PHOTOS - photos.length}
              disabled={disabled}
              onBusyChange={onBusyChange}
              onUploaded={(url) =>
                editor.update((current) =>
                  current.imageUrl.trim() ? { gallery: [...current.gallery, url] } : { imageUrl: url },
                )
              }
            />
          </div>
        )}
      </div>
      <div className="cdp-fld">
        <label htmlFor={`${base}-video`}>{t("cardapio.editor.foto.video")}</label>
        <input
          id={`${base}-video`}
          data-field="videoUrl"
          value={draft.videoUrl}
          inputMode="url"
          disabled={disabled}
          placeholder={t("cardapio.editor.foto.videoPlaceholder")}
          onChange={(event) => set("videoUrl", event.target.value)}
        />
        <div className="cdp-upl-video">
          <ProductMediaUpload
            kind="PRODUCT_VIDEO"
            scope={source}
            disabled={disabled}
            onBusyChange={onBusyChange}
            onUploaded={(url) => set("videoUrl", url)}
          />
        </div>
      </div>
    </section>
  );
}
