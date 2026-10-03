import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { ImagePlus, X, Upload, Trash2, CircleAlert, Check } from "lucide-react";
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

/*
 * O CAMPO DE IMAGEM DA LOJA (logo, capa, banner, story, recompensa) — R2,
 * SPEC §6.2 e §1.2 itens 16 e 18.
 *
 * Regras do desenho final que este campo cumpre:
 *  - a foto ocupa a area inteira, e os botoes (Trocar, Remover) ficam ABAIXO
 *    dela, nunca por cima;
 *  - no logo, uma guia circular tracejada mostra o recorte que a loja faz;
 *  - o ALVO arrastavel mostra o que mais importa na foto. Ele so existe onde
 *    o servidor guarda o ponto: no banner (`focalX/Y`) e, desde o contrato c3,
 *    na capa (`coverFocal`). No logo nao ha alvo — inventar um ponto que
 *    ninguem grava seria mentir sobre a loja;
 *  - escolhida uma foto NOVA, o mesmo alvo decide o recorte dos pixels
 *    enviados (`crop`), e o envio e explicito ("Preparar e enviar");
 *  - hospedagem desligada: a imagem atual fica, so "Remover" aparece, e a
 *    frase diz por que (ou o painel diz uma vez, com `quietOff`);
 *  - "Usar um link de imagem" fica recolhido: e caminho de quem ja tem a URL
 *    na biblioteca da conta, nao o caminho comum;
 *  - remover pergunta no proprio campo, nunca num modal.
 *
 * Ganchos dos contratos: `.sfv__drop` e o botao que abre o arquivo (sempre
 * presente, desabilitado sem hospedagem), o `input[type="url"]` do link e os
 * textos `storefrontV5.media.*`.
 */

type Shape = "logo" | "cover" | "banner" | "square";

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
  /** O formato da area (sem ele: logo quadrado, o resto pela proporcao). */
  shape?: Shape;
  /**
   * O ponto focal GRAVADO (0-1 em cada eixo). Com `onFocal`, a foto atual
   * ganha o alvo arrastavel; sem eles, nenhum alvo e desenhado.
   */
  focal?: { x: number; y: number } | null;
  onFocal?: (x: number, y: number) => void;
  /** O painel ja disse uma vez que a hospedagem esta desligada. */
  quietOff?: boolean;
  /** Selo ao lado do rotulo (estado de gravacao do campo). */
  labelAside?: ReactNode;
  /** Texto do botao de escolher quando nao ha imagem. */
  cta?: string;
  /**
   * "Usar um link de imagem" (padrao: sim). O logo do painel Marca nao leva:
   * o desenho aprovado so o mostra na capa, e a gaveta nao pode rolar.
   */
  linkInput?: boolean;
  /**
   * A imagem que a LOJA mostra quando nao ha imagem propria (a arte 3D do
   * banner do Clube). Aparece no lugar da area vazia, com "Trocar", e nunca
   * com "Remover": nao ha o que remover (desenho 47).
   */
  placeholder?: string;
  /** Texto do botao de trocar ("Trocar arte"); sem ele, "Trocar". */
  changeLabel?: string;
  /**
   * `row`: a miniatura a esquerda e o resto (nome, botoes, dica) a direita,
   * como o desenho 47 — a area de soltar empilhada somava ~190 px e o corpo
   * da gaveta rolava a 1280x800 (M1 da revisao de fidelidade).
   */
  layout?: "stack" | "row";
  /**
   * Sem a area da imagem: quem usa o campo ja mostra a imagem (o cartao da
   * recompensa e a miniatura). Ficam o nome, "Escolher imagem"/"Trocar",
   * "Remover" e o envio — a area de 120 px repetia o cartao e empurrava o
   * corpo da gaveta para fora (M1 da revisao de fidelidade).
   */
  bare?: boolean;
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));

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
  shape,
  focal,
  onFocal,
  quietOff = false,
  labelAside,
  cta,
  linkInput = true,
  placeholder,
  changeLabel,
  layout = "stack",
  bare = false,
}: Props) {
  const { t } = useTranslation();
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const focalTimer = useRef<number | null>(null);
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
  // O alvo do recorte (arquivo novo) e o alvo do ponto focal (foto atual)
  // dividem a mesma mao: um so ponto, 0-1 em cada eixo.
  const [x, setX] = useState(focal?.x ?? 0.5);
  const [y, setY] = useState(focal?.y ?? 0.5);
  const busy =
    stage === "preparing" ||
    stage === "uploading" ||
    stage === "confirming" ||
    stage === "saving";
  const resolvedShape: Shape =
    shape ??
    (kind === "STORE_LOGO" && aspect === 1
      ? "logo"
      : aspect >= 2.2
        ? "banner"
        : aspect === 1
          ? "square"
          : "cover");
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  useEffect(() => setUrlDraft(value ?? ""), [value]);
  useEffect(() => {
    if (file) return;
    setX(focal?.x ?? 0.5);
    setY(focal?.y ?? 0.5);
  }, [file, focal?.x, focal?.y]);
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
      if (focalTimer.current) window.clearTimeout(focalTimer.current);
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
      setRemoveConfirm(false);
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

  const shown = preview ?? value ?? placeholder ?? null;
  // Alvo na foto NOVA (recorte do envio) ou na foto ATUAL quando o ponto e
  // gravado pelo servidor (`onFocal`). Nunca no logo.
  const targetOn =
    resolvedShape !== "logo" &&
    Boolean(shown) &&
    (Boolean(file) || Boolean(onFocal));
  const focalLocked = disabled || busy;

  /** Grava o ponto focal da foto ATUAL um instante depois do ultimo gesto. */
  function settleFocal(nextX: number, nextY: number) {
    if (file || !onFocal) return;
    if (focalTimer.current) window.clearTimeout(focalTimer.current);
    focalTimer.current = window.setTimeout(() => {
      focalTimer.current = null;
      onFocal(nextX, nextY);
    }, 450);
  }
  function pointAt(event: PointerEvent<HTMLElement>) {
    const box = area.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return null;
    return {
      x: clamp((event.clientX - box.left) / box.width),
      y: clamp((event.clientY - box.top) / box.height),
    };
  }
  function onPointer(event: PointerEvent<HTMLDivElement>) {
    if (!targetOn || focalLocked) return;
    if (event.type === "pointerdown") {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } else if (event.buttons !== 1) return;
    const point = pointAt(event);
    if (!point) return;
    setX(point.x);
    setY(point.y);
    if (event.type === "pointerdown") settleFocal(point.x, point.y);
  }
  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (!targetOn || focalLocked) return;
    const point = pointAt(event);
    if (point) settleFocal(point.x, point.y);
  }
  function onTargetKey(event: KeyboardEvent<HTMLSpanElement>) {
    const step = event.shiftKey ? 0.1 : 0.05;
    const delta =
      event.key === "ArrowLeft"
        ? [-step, 0]
        : event.key === "ArrowRight"
          ? [step, 0]
          : event.key === "ArrowUp"
            ? [0, -step]
            : event.key === "ArrowDown"
              ? [0, step]
              : null;
    if (!delta || focalLocked) return;
    event.preventDefault();
    const nextX = clamp(x + delta[0]);
    const nextY = clamp(y + delta[1]);
    setX(nextX);
    setY(nextY);
    settleFocal(nextX, nextY);
  }

  const percentX = Math.round(x * 100);
  const percentY = Math.round(y * 100);
  const offline = !storageConfigured;
  // "Usar um link de imagem": com foto, mora na barra de Trocar/Remover (a
  // direita, como no desenho) e aberto ocupa a linha de baixo; sem foto, fica
  // no fim. Uma linha a menos na gaveta, que nao rola (SPEC §2).
  const linkBlock =
    offline || !linkInput ? null : (
      <details className="sfx-media__link">
        <summary>{t("storefrontV5.ops.media.useLink")}</summary>
        <label className="sfx-field">
          <span className="sfx-field__label">
            {t("storefrontV5.ops.media.linkLabel")}
          </span>
          <span className="sfx-inp">
            <input
              type="url"
              value={urlDraft}
              maxLength={500}
              placeholder={t("storefrontV5.ops.media.linkPlaceholder")}
              disabled={disabled || busy || offline}
              onChange={(event) => {
                setUrlDraft(event.target.value);
                setStage(null);
                urlDirty.current = true;
                onDraft?.(event.target.value || null);
              }}
              onBlur={() => void saveUrl()}
            />
          </span>
        </label>
        <p className="sfx-media__hint">
          {t("storefrontV5.media.limits", {
            pixels: kind === "STORE_LOGO" ? 512 : 1600,
            megabytes: kind === "STORE_LOGO" ? 2 : 6,
          })}
        </p>
      </details>
    );
  const linkInBar =
    (bare || Boolean(shown)) && !file && !(removeConfirm && value && !busy);

  // Tudo o que vem depois da area da imagem. No layout `row` vira a coluna da
  // direita (`.sfx-media__rest`); no empilhado continua filho direto do campo,
  // como as folhas que leem `.sfx-media > *` esperam.
  const rest = (
    <>
      {file ? (
        <div className="sfx-media__pending" role="group" aria-label={file.name}>
          <p className="sfx-media__hint">
            {t(
              bare
                ? "storefrontV5.ops.media.pendingBare"
                : resolvedShape === "logo"
                  ? "storefrontV5.ops.media.pendingLogo"
                  : "storefrontV5.ops.media.pendingCrop",
              { name: file.name },
            )}
          </p>
          <div className="sfx-media__bar">
            <button
              type="button"
              className="sfx-btn sfx-btn--primary"
              disabled={disabled || busy || offline}
              onClick={() => void send()}
            >
              <Upload size={16} aria-hidden="true" />
              {t("storefrontV5.media.send")}
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              disabled={busy}
              onClick={() => {
                setFile(null);
                setError(null);
              }}
            >
              <X size={16} aria-hidden="true" />
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : removeConfirm && value && !busy ? (
        <div className="sfx-confirm" role="group" aria-label={label}>
          <p className="sfx-confirm__question">
            {t(
              draftOnly
                ? "storefrontV5.media.removeDraftQuestion"
                : "storefrontV5.media.removeQuestion",
            )}
          </p>
          <div className="sfx-confirm__actions">
            <button
              type="button"
              className="sfx-btn sfx-btn--danger"
              disabled={disabled}
              onClick={() => void remove()}
            >
              {t(
                draftOnly
                  ? "storefrontV5.media.removeDraftConfirm"
                  : "storefrontV5.media.removeConfirm",
              )}
            </button>
            <button
              type="button"
              className="sfx-btn"
              onClick={() => setRemoveConfirm(false)}
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : shown || bare ? (
        <div className="sfx-media__bar">
          <button
            type="button"
            className="sfx-btn sfv__drop"
            hidden={offline}
            disabled={disabled || busy || offline}
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={16} aria-hidden="true" />
            {shown
              ? (changeLabel ?? t("storefrontV5.ops.media.change"))
              : (cta ?? t("storefrontV5.ops.media.choose"))}
          </button>
          {value && !busy ? (
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              disabled={disabled}
              onClick={() => setRemoveConfirm(true)}
            >
              <Trash2 size={16} aria-hidden="true" />
              {t("storefrontV5.media.remove")}
            </button>
          ) : null}
          {linkBlock}
        </div>
      ) : null}

      {targetOn && !file && onFocal ? (
        <p className="sfx-media__hint">
          {t("storefrontV5.ops.media.focalHint")}
        </p>
      ) : null}
      {busy ? (
        <div className="sfx-media__busy" role="status">
          <span>
            {t(
              draftOnly && stage === "saving"
                ? "storefrontV5.media.savingDraft"
                : `storefrontV5.media.stages.${stage}`,
            )}
            {stage === "uploading" ? ` ${progress}%` : ""}
          </span>
          {stage !== "saving" ? (
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              onClick={() => controller.current?.abort()}
            >
              {t("common.cancel")}
            </button>
          ) : null}
        </div>
      ) : null}
      {stage === "saved" ? (
        <p className="sfx-media__saved" role="status">
          <Check size={14} aria-hidden="true" />
          {t(
            draftOnly ? "storefrontV5.media.draftReady" : "storefrontV5.saved",
          )}
        </p>
      ) : null}
      {error ? (
        <p className="sfx-media__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          {error}
        </p>
      ) : null}
      {offline && !quietOff ? (
        <p className="sfx-media__off" role="status">
          {t("storefrontV5.media.unavailable")}
        </p>
      ) : null}
      {hint ? <p className="sfx-media__hint">{hint}</p> : null}
      {linkInBar ? null : linkBlock}
    </>
  );

  return (
    <div
      className={`sfx-media sfx-media--${resolvedShape}${layout === "row" ? " sfx-media--row" : ""}`}
      aria-labelledby={`${id}-label`}
      role="group"
    >
      <div className="sfx-media__head">
        <strong id={`${id}-label`}>{label}</strong>
        {labelAside}
      </div>
      {bare ? null : (
        <div
          ref={area}
          className={[
            "sfx-drop",
            `sfx-drop--${resolvedShape}`,
            shown ? "has-img" : "",
            targetOn ? "is-focal" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          style={resolvedShape === "logo" ? undefined : { aspectRatio: aspect }}
          onPointerDown={onPointer}
          onPointerMove={onPointer}
          onPointerUp={onPointerEnd}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            choose(event.dataTransfer.files[0]);
          }}
        >
          {shown ? (
            <img
              src={shown}
              alt={label}
              referrerPolicy="no-referrer"
              draggable={false}
              style={{ objectPosition: `${percentX}% ${percentY}%` }}
              onError={() => setError(t("storefrontV5.media.broken"))}
            />
          ) : (
            <span className="sfx-drop__cta">
              <ImagePlus size={24} aria-hidden="true" />
              {offline
                ? t("storefrontV5.ops.media.empty")
                : (cta ?? t("storefrontV5.ops.media.drop"))}
            </span>
          )}
          {targetOn ? (
            <span
              className="sfx-focal"
              role="slider"
              tabIndex={focalLocked ? -1 : 0}
              aria-label={t("storefrontV5.ops.media.focal")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percentX}
              aria-valuetext={t("storefrontV5.ops.media.focalValue", {
                x: percentX,
                y: percentY,
              })}
              style={{ left: `${percentX}%`, top: `${percentY}%` }}
              onKeyDown={onTargetKey}
            />
          ) : null}
          {!shown ? (
            <button
              type="button"
              className="sfx-drop__hit sfv__drop"
              disabled={disabled || busy || offline}
              aria-label={t("storefrontV5.ops.media.chooseFor", { label })}
              onClick={() => fileInput.current?.click()}
            />
          ) : null}
        </div>
      )}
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

      {layout === "row" ? (
        <div className="sfx-media__rest">{rest}</div>
      ) : (
        rest
      )}
    </div>
  );
}
