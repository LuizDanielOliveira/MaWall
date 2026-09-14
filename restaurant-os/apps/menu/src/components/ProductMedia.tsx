import { useEffect, useRef, useState } from "react";
import type { MenuItem } from "../api";
import { hueOf, initialsOf } from "../state/menu-view";
import { productVideoSource } from "../state/product-media";
import { Icon } from "./Icon";

/** A video is an explicit customer choice: no source element or request before play. */
export function ProductMedia({ item }: { item: MenuItem }) {
  const source = productVideoSource(item.videoUrl);
  const [playing, setPlaying] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const fallbackRef = useRef<HTMLParagraphElement>(null);
  const returnFocus = useRef(false);
  const poster = !imageFailed ? item.imageUrl : null;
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
    <div className="shop-product-media">
      <div
        className={`shop-conf__hero${poster || playing ? "" : " is-fallback"}`}
        style={{ ["--h" as string]: String(hueOf(item.name)) }}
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
            src={poster}
            alt={item.name}
            loading="eager"
            decoding="async"
            width={900}
            height={600}
            sizes="(max-width: 62rem) 100vw, 45rem"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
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
