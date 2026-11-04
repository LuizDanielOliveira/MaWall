import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Download, ExternalLink, ScanQrCode } from "lucide-react";
import { useStorefrontEngine } from "./engine-context";
import { downloadPng, useStoreQr } from "./store-qr";

/*
 * O LINK DA LOJA, SEMPRE A MAO (SPEC §1.1, enxerto do P1): copiar, abrir e o
 * QR ficam no cartao da loja do trilho — inclusive com um painel aberto — e no
 * painel "Situacao da loja", com o QR grande e o arquivo para imprimir.
 *
 * "Copiado" aparece NO botao, e nao num aviso flutuante (regra da casa: nada
 * de pilha de cartoes por cima da tela). Sem area de transferencia (http,
 * permissao negada) nao ha o que reportar: o link esta escrito na tela.
 */

function useCopy(link: string | null) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ver o comentario do topo: o link continua visivel.
    }
  }
  return { copied, copy };
}

/** Os tres gestos compactos do cartao da loja no trilho. */
export function StoreLinkCompact({ onQr }: { onQr: () => void }) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { copied, copy } = useCopy(engine.publicLink);
  const slug = engine.publicSlug;
  if (!slug || !engine.publicLink) return null;
  return (
    <div className="sfx-link">
      <a
        className="sfx-link__url"
        href={engine.publicLink}
        target="_blank"
        rel="noreferrer noopener"
        aria-label={t("storefrontV5.shell.link.openAria", {
          url: engine.publicLink,
        })}
      >
        <span className="sfx-link__pre">/pedir/</span>
        <strong>{slug}</strong>
      </a>
      <button
        type="button"
        className="sfx-btn sfx-btn--icon"
        aria-label={
          copied
            ? t("storefrontV5.shell.link.copied")
            : t("storefrontV5.shell.link.copyAria")
        }
        onClick={() => void copy()}
      >
        {copied ? (
          <Check size={18} aria-hidden="true" />
        ) : (
          <Copy size={18} aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        className="sfx-btn sfx-btn--icon"
        aria-label={t("storefrontV5.shell.link.qrAria")}
        onClick={onQr}
      >
        <ScanQrCode size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Copiar e abrir, em botoes com texto (Inicio e painel Situacao). Com `qr`, o
 * Inicio ganha o terceiro gesto, "Baixar QR", com o MESMO arquivo PNG do
 * painel Situacao (o heroi ja tem o QR desenhado ao lado).
 */
export function StoreLinkButtons({ qr }: { qr?: string | null } = {}) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { copied, copy } = useCopy(engine.publicLink);
  if (!engine.publicLink) return null;
  const slug = engine.publicSlug;
  return (
    <div className="sfx-link-buttons">
      <button
        type="button"
        className="sfx-btn"
        onClick={() => void copy()}
        aria-live="polite"
      >
        {copied ? (
          <Check size={16} aria-hidden="true" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        )}
        {copied
          ? t("storefrontV5.shell.link.copied")
          : t("storefrontV5.shell.link.copy")}
      </button>
      <a
        className="sfx-btn"
        href={engine.publicLink}
        target="_blank"
        rel="noreferrer noopener"
      >
        <ExternalLink size={16} aria-hidden="true" />
        {t("storefrontV5.shell.link.open")}
      </a>
      {qr !== undefined && slug ? (
        <button
          type="button"
          className="sfx-btn sfx-btn--ghost"
          disabled={!qr}
          onClick={() => qr && downloadPng(qr, `qr-${slug}.png`)}
        >
          <Download size={16} aria-hidden="true" />
          {t("storefrontV5.home.downloadQr")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * O QR do heroi do Inicio: o desenho e o endereco embaixo. A caixa e clara
 * nos dois temas (papel), porque leitor de QR nao le modulo escuro em fundo
 * escuro de forma confiavel.
 */
export function StoreQrBox({ qr }: { qr: string | null }) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const slug = engine.publicSlug;
  if (!slug) return null;
  return (
    <figure className="sfx-qrbox">
      <span className="sfx-qrbox__img">
        {qr ? (
          <img src={qr} alt={t("storefrontV5.shell.link.qrAlt")} />
        ) : (
          <ScanQrCode size={40} aria-hidden="true" />
        )}
      </span>
      <figcaption className="sfx-qrbox__caption">
        <span className="sfx-link__pre">/pedir/</span>
        <strong>{slug}</strong>
      </figcaption>
    </figure>
  );
}

/** O QR grande com o arquivo para baixar (painel Situacao). */
export function StoreQr() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const qr = useStoreQr(engine.publicLink);
  const slug = engine.publicSlug;
  if (!slug || !engine.publicLink) return null;
  return (
    <figure className="sfx-qr">
      <div className="sfx-qr__box">
        {qr ? (
          <img src={qr} alt={t("storefrontV5.shell.link.qrAlt")} />
        ) : (
          <ScanQrCode size={48} aria-hidden="true" />
        )}
      </div>
      <figcaption className="sfx-qr__caption">
        <span className="sfx-link__pre">/pedir/</span>
        <strong>{slug}</strong>
      </figcaption>
      <button
        type="button"
        className="sfx-btn"
        disabled={!qr}
        onClick={() => qr && downloadPng(qr, `qr-${slug}.png`)}
      >
        <Download size={16} aria-hidden="true" />
        {t("storefrontV5.shell.link.downloadQr")}
      </button>
    </figure>
  );
}
