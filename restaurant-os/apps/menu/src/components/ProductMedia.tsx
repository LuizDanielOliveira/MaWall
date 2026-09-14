import { useEffect, useRef, useState } from "react";
import type { MenuItem } from "../api";
import { hueOf, initialsOf } from "../state/menu-view";
import { productImageUrls, productVideoSource } from "../state/product-media";
import { Icon } from "./Icon";

/** A video is an explicit customer choice: no source element or request before play. */
export function ProductMedia({ item }: { item: MenuItem }) {
  const images = productImageUrls(item);
  return (
    <ProductGallery
      key={JSON.stringify([item.id, images, item.videoUrl])}
      item={item}
      images={images}
    />
  );
}

function ProductGallery({
  item,
  images,
}: {
  item: MenuItem;
  images: string[];
}) {
  const source = productVideoSource(item.videoUrl);
  const [selected, setSelected] = useState(0);
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const [playing, setPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const fallbackRef = useRef<HTMLParagraphElement>(null);
  const photosRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const photo = images[selected];
  const poster = photo && !failed.has(photo) ? photo : null;
  const multiple = images.length > 1;
  const choose = (index: number) => {
    if (!images.length) return;
    returnFocus.current = false;
    setPlaying(false);
    setSelected((index + images.length) % images.length);
  };
  const photoLoaded = (url: string) =>
    setLoaded((current) => new Set(current).add(url));
  const photoFailed = (url: string) =>
    setFailed((current) => new Set(current).add(url));
  useEffect(() => {
    const strip = photosRef.current;
    const active = strip?.children[selected];
    if (!strip || !active) return;
    const bounds = strip.getBoundingClientRect();
    const photoBounds = active.getBoundingClientRect();
    // Only the horizontal strip moves. Global scrollIntoView would also move
    // the sheet and could hide the product description or its close control.
    if (photoBounds.left < bounds.left)
      strip.scrollLeft += photoBounds.left - bounds.left;
    else if (photoBounds.right > bounds.right)
      strip.scrollLeft += photoBounds.right - bounds.right;
  }, [selected]);
  useEffect(() => {
    if (!playing) {
      if (returnFocus.current) {
        if (videoFailed) fallbackRef.current?.focus();
        else playRef.current?.focus();
        returnFocus.current = false;
      }
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    video.focus();
    const onHidden = () => {
      if (document.hidden) video.pause();
    };
    document.addEventListener("visibilitychange", onHidden);
    void video.play().catch(() => {
      /* Native controls remain available if autoplay policy intervenes. */
    });
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      video.pause();
    };
  }, [playing, videoFailed]);

  return (
    <div
      className="shop-product-media"
      role={multiple ? "region" : undefined}
      aria-label={multiple ? `Fotos de ${item.name}` : undefined}
      aria-roledescription={multiple ? "galeria" : undefined}
      onKeyDown={(event) => {
        if (!multiple || !(event.target as Element).closest(".shop-gallery"))
          return;
        const index =
          event.key === "ArrowRight"
            ? selected + 1
            : event.key === "ArrowLeft"
              ? selected - 1
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? images.length - 1
                  : null;
        if (index === null) return;
        event.preventDefault();
        choose(index);
        if ((event.target as Element).closest(".shop-gallery__photos button")) {
          const destination = (index + images.length) % images.length;
          photosRef.current
            ?.querySelectorAll<HTMLButtonElement>("button")
            [destination]?.focus({ preventScroll: true });
        }
      }}
    >
      <div
        className={`shop-conf__hero${poster || playing ? "" : " is-fallback"}${multiple && !playing ? " is-swipeable" : ""}`}
        style={{ ["--h" as string]: String(hueOf(item.name)) }}
        onPointerDown={(event) => {
          if (
            !multiple ||
            playing ||
            event.pointerType === "mouse" ||
            (event.target as Element).closest("button, video")
          )
            return;
          swipe.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onPointerUp={(event) => {
          const start = swipe.current;
          swipe.current = null;
          if (!start || playing) return;
          const dx = event.clientX - start.x,
            dy = event.clientY - start.y;
          if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.25)
            choose(selected + (dx < 0 ? 1 : -1));
        }}
      >
        {playing && source && !videoFailed ? (
          <video
            ref={videoRef}
            controls
            playsInline
            preload="none"
            poster={poster ?? undefined}
            tabIndex={0}
            aria-label={`Vídeo de ${item.name}`}
            onError={() => {
              returnFocus.current = document.activeElement === videoRef.current;
              setVideoFailed(true);
              setPlaying(false);
            }}
          >
            <source src={source.src} type={source.type} />
            Seu navegador não reproduz este vídeo. A descrição do produto está
            disponível abaixo.
          </video>
        ) : poster ? (
          <img
            key={poster}
            src={poster}
            alt={
              multiple
                ? `${item.name} — foto ${selected + 1} de ${images.length}`
                : item.name
            }
            loading="eager"
            decoding="async"
            width={900}
            height={600}
            sizes="(max-width: 62rem) 100vw, 45rem"
            referrerPolicy="no-referrer"
            onLoad={() => photoLoaded(poster)}
            onError={() => photoFailed(poster)}
          />
        ) : (
          <span aria-hidden="true">{initialsOf(item.name)}</span>
        )}
        {source && !playing && !videoFailed ? (
          <button
            ref={playRef}
            type="button"
            className="shop-product-media__play"
            onClick={() => setPlaying(true)}
          >
            <Icon name="play" /> Ver o produto em vídeo
          </button>
        ) : null}
      </div>
      {multiple ? (
        <div className="shop-gallery">
          <div className="shop-gallery__controls">
            <button
              type="button"
              aria-label="Foto anterior"
              onClick={() => choose(selected - 1)}
            >
              <Icon name="chevron-left" />
            </button>
            <p role="status" aria-live="polite" aria-atomic="true">
              <strong>
                Foto {selected + 1} de {images.length}
              </strong>
              {failed.has(photo) ? (
                <span>Imagem indisponível. Escolha outra foto.</span>
              ) : null}
            </p>
            <button
              type="button"
              aria-label="Próxima foto"
              onClick={() => choose(selected + 1)}
            >
              <Icon name="chevron-right" />
            </button>
          </div>
          <div
            ref={photosRef}
            className="shop-gallery__photos"
            role="group"
            aria-label="Escolher foto"
          >
            {images.map((url, index) => {
              // Original URLs are not thumbnails. Reuse viewed photos and prepare
              // only the next photo after the active one has loaded successfully.
              const preview =
                !failed.has(url) &&
                (loaded.has(url) ||
                  (poster &&
                    loaded.has(poster) &&
                    index === (selected + 1) % images.length));
              return (
                <button
                  key={url}
                  type="button"
                  aria-label={`Ver foto ${index + 1} de ${images.length}`}
                  aria-pressed={index === selected}
                  onClick={() => choose(index)}
                >
                  {preview ? (
                    <img
                      src={url}
                      alt=""
                      width={96}
                      height={72}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onLoad={() => photoLoaded(url)}
                      onError={() => photoFailed(url)}
                    />
                  ) : (
                    <Icon name="photo" />
                  )}
                  <span>Foto {index + 1}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {playing ? (
        <button
          type="button"
          className="shop-product-media__back"
          onClick={() => {
            returnFocus.current = true;
            setPlaying(false);
          }}
        >
          Voltar à foto
        </button>
      ) : null}
      {videoFailed ? (
        <p
          ref={fallbackRef}
          tabIndex={-1}
          className="shop-field__hint"
          role="status"
        >
          Não foi possível reproduzir o vídeo. Você pode continuar escolhendo
          pela foto e descrição.
        </p>
      ) : null}
    </div>
  );
}
