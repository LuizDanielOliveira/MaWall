import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImagePlus, X, Upload, Trash2 } from "lucide-react";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";
import {
  STORE_MEDIA_ACCEPT,
  uploadStoreMedia,
  validateStoreMedia,
  storeUploadErrorKey,
  type StoreMediaKind,
  type StoreUploadStage,
} from "../../lib/store-media-upload";

type Props = {
  kind: StoreMediaKind;
  value: string | null;
  onChange: (value: string | null) => Promise<boolean>;
  onDraft?: (value: string | null) => void;
  onPreview?: (url: string | null) => void;
  aspect?: number;
  hint?: string;
  label: string;
  disabled?: boolean;
  storageConfigured: boolean;
  draftOnly?: boolean;
  onBusyChange?: (busy: boolean) => void;
};
export function StoreMediaField({
  kind,
  value,
  onChange,
  onDraft,
  onPreview,
  aspect = kind === "STORE_LOGO" ? 1 : 16 / 9,
  hint,
  label,
  disabled = false,
  storageConfigured,
  draftOnly = false,
  onBusyChange,
}: Props) {
  const { t } = useTranslation();
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const urlDirty = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [stage, setStage] = useState<
    StoreUploadStage | "saving" | "saved" | null
  >(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const [urlDraft, setUrlDraft] = useState(value ?? "");
  const [x, setX] = useState(0.5);
  const [y, setY] = useState(0.5);
  const busy =
    stage === "preparing" ||
    stage === "uploading" ||
    stage === "confirming" ||
    stage === "saving";
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  useEffect(() => setUrlDraft(value ?? ""), [value]);
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    setPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  useEffect(() => {
    onPreview?.(preview);
  }, [onPreview, preview]);
  useEffect(() => {
    const unsubscribe = onAuthenticationTransition(() => {
      if (authenticationTransitionPending()) {
        controller.current?.abort();
        setFile(null);
        setStage(null);
      }
    });
    return () => {
      unsubscribe();
      controller.current?.abort();
    };
  }, []);
  function choose(candidate?: File) {
    if (!candidate || disabled || !storageConfigured || busy) return;
    try {
      validateStoreMedia(candidate, kind);
      setFile(candidate);
      setX(0.5);
      setY(0.5);
      setError(null);
      setStage(null);
    } catch (failure) {
      setError(t(`storefrontV5.media.errors.${storeUploadErrorKey(failure)}`));
    }
  }
  async function send() {
    if (!file || disabled || !storageConfigured || busy) return;
    const active = new AbortController();
    controller.current = active;
    setError(null);
    try {
      const publicUrl = await uploadStoreMedia(file, kind, {
        signal: active.signal,
        crop: { x, y, aspect },
        onProgress: (next, percent) => {
          setStage(next);
          setProgress(percent);
        },
      });
      active.signal.throwIfAborted();
      setStage("saving");
      const saved = await onChange(publicUrl);
      if (active.signal.aborted) return;
      if (!saved) {
        setError(t("storefrontV5.media.saveFailed"));
        setStage(null);
        return;
      }
      setFile(null);
      setStage("saved");
    } catch (failure) {
      if (!active.signal.aborted)
        setError(
          t(`storefrontV5.media.errors.${storeUploadErrorKey(failure)}`),
        );
      setStage(null);
    } finally {
      if (controller.current === active) controller.current = null;
    }
  }
  async function remove() {
    if (disabled || busy) return;
    setError(null);
    setStage("saving");
    try {
      const saved = await onChange(null);
      setStage(saved ? "saved" : null);
      if (!saved) setError(t("storefrontV5.media.saveFailed"));
      else {
        setFile(null);
        setRemoveConfirm(false);
      }
    } catch {
      setStage(null);
      setError(t("storefrontV5.media.saveFailed"));
    }
  }
  async function saveUrl() {
    const next = urlDraft.trim() || null;
    if (
      disabled ||
      busy ||
      !storageConfigured ||
      (!urlDirty.current && next === value)
    )
      return;
    setError(null);
    setStage("saving");
    try {
      const saved = await onChange(next);
      urlDirty.current = !saved;
      setStage(saved ? "saved" : null);
      if (!saved) setError(t("storefrontV5.media.saveFailed"));
    } catch {
      setStage(null);
      setError(t("storefrontV5.media.saveFailed"));
    }
  }
  return (
    <div className="sfv__media" aria-labelledby={`${id}-label`}>
      <strong id={`${id}-label`}>{label}</strong>
      <div className="sfv__media-preview" style={{ aspectRatio: aspect }}>
        {preview || value ? (
          <img
            src={preview ?? value ?? ""}
            alt={label}
            referrerPolicy="no-referrer"
            style={{ objectPosition: `${x * 100}% ${y * 100}%` }}
            onError={() => setError(t("storefrontV5.media.broken"))}
          />
        ) : (
          <ImagePlus aria-hidden="true" />
        )}
      </div>
      <button
        type="button"
        className="sfv__drop"
        disabled={disabled || busy || !storageConfigured}
        onClick={() => fileInput.current?.click()}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          choose(event.dataTransfer.files[0]);
        }}
      >
        <ImagePlus size={18} />
        {t("storefrontV5.media.choose")}
      </button>
      <input
        ref={fileInput}
        type="file"
        accept={STORE_MEDIA_ACCEPT}
        hidden
        onChange={(event) => {
          choose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <p className="sfv__hint">
        {t("storefrontV5.media.limits", {
          pixels: kind === "STORE_LOGO" ? 512 : 1600,
          megabytes: kind === "STORE_LOGO" ? 2 : 6,
        })}
      </p>
      {!storageConfigured ? (
        <p className="sfv__notice" role="status">
          {t("storefrontV5.media.unavailable")}
        </p>
      ) : (
        <p className="sfv__hint">{t("storefrontV5.media.configured")}</p>
      )}
      {file ? (
        <>
          <p className="sfv__hint">{file.name}</p>
          <label>
            {t("storefrontV5.media.cropX")}
            <input
              type="range"
              min="0"
              max="1"
              step=".01"
              value={x}
              disabled={busy}
              onChange={(event) => setX(Number(event.target.value))}
            />
          </label>
          <label>
            {t("storefrontV5.media.cropY")}
            <input
              type="range"
              min="0"
              max="1"
              step=".01"
              value={y}
              disabled={busy}
              onChange={(event) => setY(Number(event.target.value))}
            />
          </label>
          <p className="sfv__hint">{t("storefrontV5.media.cropHint")}</p>
          <div className="sfv__actions">
            <button
              type="button"
              disabled={disabled || busy || !storageConfigured}
              onClick={() => void send()}
            >
              <Upload size={16} />
              {t("storefrontV5.media.send")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setFile(null);
                setError(null);
              }}
            >
              <X size={16} />
              {t("common.cancel")}
            </button>
          </div>
        </>
      ) : null}
      {busy ? (
        <div role="status">
          <p>
            {t(
              draftOnly && stage === "saving"
                ? "storefrontV5.media.savingDraft"
                : `storefrontV5.media.stages.${stage}`,
            )}
            {stage === "uploading" ? ` ${progress}%` : ""}
          </p>
          {stage !== "saving" ? (
            <button type="button" onClick={() => controller.current?.abort()}>
              {t("common.cancel")}
            </button>
          ) : null}
        </div>
      ) : null}
      {stage === "saved" ? (
        <p className="sfv__saved" role="status">
          {t(
            draftOnly ? "storefrontV5.media.draftReady" : "storefrontV5.saved",
          )}
        </p>
      ) : null}
      {error ? (
        <p className="sfv__error" role="alert">
          {error}
        </p>
      ) : null}
      <label className="sfv__field">
        <span>{t("storefrontV5.media.libraryUrl")}</span>
        <input
          type="url"
          value={urlDraft}
          maxLength={500}
          disabled={disabled || busy || !storageConfigured}
          onChange={(event) => {
            setUrlDraft(event.target.value);
            setStage(null);
            urlDirty.current = true;
            onDraft?.(event.target.value || null);
          }}
          onBlur={() => void saveUrl()}
        />
      </label>
      {value && !busy ? (
        removeConfirm ? (
          <div className="sfv__notice">
            <p>
              {t(
                draftOnly
                  ? "storefrontV5.media.removeDraftQuestion"
                  : "storefrontV5.media.removeQuestion",
              )}
            </p>
            <div className="sfv__actions">
              <button
                type="button"
                disabled={disabled}
                onClick={() => void remove()}
              >
                {t(
                  draftOnly
                    ? "storefrontV5.media.removeDraftConfirm"
                    : "storefrontV5.media.removeConfirm",
                )}
              </button>
              <button type="button" onClick={() => setRemoveConfirm(false)}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setRemoveConfirm(true)}
          >
            <Trash2 size={16} />
            {t("storefrontV5.media.remove")}
          </button>
        )
      ) : null}
      {hint ? <p className="sfv__hint">{hint}</p> : null}
    </div>
  );
}
