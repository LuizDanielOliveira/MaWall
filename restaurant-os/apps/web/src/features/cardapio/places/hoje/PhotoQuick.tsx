import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { authenticationTransitionPending, onAuthenticationTransition } from "../../../../lib/authorization-session";
import {
  PRODUCT_PHOTO_ACCEPT,
  productUploadErrorKey,
  uploadProductMedia,
  validateProductMediaFile,
} from "../../../../lib/product-media-upload";
import { shortKindOfUpload, type ShortErrorKind } from "../../model/erro-curto";

/*
 * O ENVIO DE FOTO da fila "Sem foto" (pedaco proprio, sob demanda): um botao
 * do molde da linha. O andamento aparece no proprio botao e o erro sobe para
 * a linha como TIPO curto (a linha mostra a frase curta no lugar do texto de
 * apoio e nao cresce). Usa o mesmo envio da tela de antes
 * (`lib/product-media-upload`): prepara, pede o bilhete, envia e confirma.
 * Comentario sem acento (catraca de i18n).
 */

export type PhotoQuickProps = {
  label: string;
  /** Nome acessivel do botao ("Enviar foto de X"). */
  ariaLabel: string;
  disabled: boolean;
  onUploaded: (url: string) => void;
  onError: (kind: ShortErrorKind | null) => void;
  onBusyChange: (busy: boolean) => void;
};

export default function PhotoQuick({ label, ariaLabel, disabled, onUploaded, onError, onBusyChange }: PhotoQuickProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [percent, setPercent] = useState<number | null>(null);

  useEffect(
    () =>
      onAuthenticationTransition(() => {
        if (authenticationTransitionPending()) active.current?.abort();
      }),
    [],
  );
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  async function send(file: File | undefined) {
    if (!file || disabled || active.current) return;
    onError(null);
    try {
      validateProductMediaFile(file, "PRODUCT_PHOTO");
    } catch (failure) {
      onError(shortKindOfUpload(productUploadErrorKey(failure)));
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    onBusyChange(true);
    setPercent(0);
    try {
      const url = await uploadProductMedia(file, "PRODUCT_PHOTO", {
        signal: controller.signal,
        onProgress: (_stage, value) => {
          if (!controller.signal.aborted) setPercent(value);
        },
      });
      if (!controller.signal.aborted) onUploaded(url);
    } catch (failure) {
      if (!controller.signal.aborted) onError(shortKindOfUpload(productUploadErrorKey(failure)));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPercent(null);
        onBusyChange(false);
      }
    }
  }

  const busy = percent !== null;
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={PRODUCT_PHOTO_ACCEPT}
        disabled={disabled || busy}
        aria-label={ariaLabel}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void send(file);
        }}
      />
      <button
        type="button"
        className="cdp-btn"
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        aria-label={ariaLabel}
        onClick={() => input.current?.click()}
      >
        {busy ? t("cardapio.hoje.sending", { percent }) : label}
      </button>
    </>
  );
}
