import { Check, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PRODUCT_PHOTO_ACCEPT,
  PRODUCT_VIDEO_ACCEPT,
  productUploadErrorKey,
  uploadProductMedia,
  validateProductMediaFile,
  type ProductMediaKind,
  type ProductUploadStage,
} from "../../lib/product-media-upload";
import "./product-media-upload.css";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";

export function ProductMediaUpload({
  kind,
  multiple = false,
  remaining = 1,
  disabled,
  scope,
  onUploaded,
  onBusyChange,
}: {
  kind: ProductMediaKind;
  multiple?: boolean;
  remaining?: number;
  disabled: boolean;
  scope: object | null;
  onUploaded: (url: string) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{
    stage: ProductUploadStage;
    percent: number;
    index: number;
    total: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(0);
  const video = kind === "PRODUCT_VIDEO";
  useEffect(
    () =>
      onAuthenticationTransition(() => {
        if (authenticationTransitionPending()) active.current?.abort();
      }),
    [],
  );

  useEffect(() => {
    setError(null);
    setCompleted(0);
    setProgress(null);
    return () => {
      active.current?.abort();
      active.current = null;
      onBusyChange(false);
    };
  }, [scope, onBusyChange]);

  async function select(files: File[]) {
    if (disabled || active.current || !files.length) return;
    setError(null);
    setCompleted(0);
    if (files.length > remaining) {
      setError(t("menu.productForm.upload.limit", { count: remaining }));
      return;
    }
    try {
      files.forEach((file) => validateProductMediaFile(file, kind));
    } catch (failure) {
      setError(
        t(`menu.productForm.upload.errors.${productUploadErrorKey(failure)}`),
      );
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    onBusyChange(true);
    let done = 0;
    try {
      for (const [index, file] of files.entries()) {
        const url = await uploadProductMedia(file, kind, {
          signal: controller.signal,
          onProgress: (stage, percent) => {
            if (!controller.signal.aborted)
              setProgress({
                stage,
                percent,
                index: index + 1,
                total: files.length,
              });
          },
        });
        if (controller.signal.aborted) break;
        onUploaded(url);
        done++;
        setCompleted(done);
      }
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          t(`menu.productForm.upload.errors.${productUploadErrorKey(failure)}`),
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setProgress(null);
        onBusyChange(false);
      }
    }
  }

  return (
    <div className="product-media-upload" aria-busy={Boolean(progress)}>
      <input
        ref={input}
        id={id}
        type="file"
        hidden
        className="product-media-upload__input"
        accept={video ? PRODUCT_VIDEO_ACCEPT : PRODUCT_PHOTO_ACCEPT}
        multiple={multiple}
        disabled={disabled || remaining <= 0}
        aria-label={t(
          `menu.productForm.upload.${video ? "video" : multiple ? "photos" : "photo"}`,
        )}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void select(files);
        }}
      />
      <div className="product-media-upload__controls">
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={disabled || remaining <= 0}
        >
          <Upload size={17} aria-hidden="true" />
          {t(
            `menu.productForm.upload.${video ? "video" : multiple ? "photos" : "photo"}`,
          )}
        </button>
        {progress && (
          <button
            type="button"
            onClick={() => active.current?.abort()}
            className="product-media-upload__cancel"
          >
            <X size={15} aria-hidden="true" />
            {t("menu.productForm.upload.cancel")}
          </button>
        )}
      </div>
      <p className="product-media-upload__hint">
        {t(`menu.productForm.upload.${video ? "videoHint" : "photoHint"}`)}
      </p>
      {progress && (
        <div className="product-media-upload__progress" role="status">
          <span>
            {t(`menu.productForm.upload.${progress.stage}`, {
              current: progress.index,
              total: progress.total,
              percent: progress.percent,
            })}
          </span>
          <progress
            max={100}
            value={
              progress.stage === "uploading" ? progress.percent : undefined
            }
            aria-label={t("menu.productForm.upload.progress")}
          />
        </div>
      )}
      {!progress && completed > 0 && (
        <p className="product-media-upload__success" role="status">
          <Check size={15} aria-hidden="true" />
          {t("menu.productForm.upload.complete", { count: completed })}
        </p>
      )}
      {error && (
        <p className="product-media-upload__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
