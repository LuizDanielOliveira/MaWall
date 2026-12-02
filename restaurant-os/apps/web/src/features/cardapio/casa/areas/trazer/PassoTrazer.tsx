import { useId, useRef, useState, type DragEvent } from "react";
import { FileSpreadsheet, ImagePlus, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IMPORT_LIMITS } from "../../../../../lib/marketing-import.js";
import { Button } from "../../../../../ui/components/Button";
import type { Leitura, SessaoDeImportacao } from "./use-importacao";

/*
 * PASSO 1, TRAZER (conceito 4.2): a foto do cardapio (lida neste aparelho,
 * com o andamento e "Cancelar leitura"), a planilha (CSV ou TXT) ou o texto
 * colado. Foto e planilha moram em caixas tracejadas (falta, e da para por
 * aqui agora): tocar escolhe o arquivo, soltar o arquivo nelas tambem vale.
 * A foto lida fica ao lado do texto, para comparar antes de conferir.
 * Comentario sem acento (catraca de i18n).
 */

const FOTOS = "image/png,image/jpeg,image/webp";
const PLANILHAS = ".csv,.txt,text/csv,text/plain";

function useTextoDaLeitura(): (leitura: Leitura) => string {
  const { t } = useTranslation();
  return (leitura) => {
    if (leitura.tipo === "lendo") return t("cardapio.casa.trazer.trazer.lendo", { porcento: leitura.porcento });
    if (leitura.tipo === "abrindo") return t("cardapio.casa.trazer.trazer.abrindo");
    if (leitura.tipo === "planilha") return t("cardapio.casa.trazer.trazer.lendoPlanilha");
    return t("cardapio.casa.trazer.trazer.preparando");
  };
}

export function PassoTrazer({ sessao }: { sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const id = useId();
  const textoDaLeitura = useTextoDaLeitura();
  const foto = useRef<HTMLInputElement | null>(null);
  const planilha = useRef<HTMLInputElement | null>(null);
  const [soltando, setSoltando] = useState<"foto" | "planilha" | null>(null);
  const { leitura, ocupado } = sessao;
  const soltar = (qual: "foto" | "planilha") => (evento: DragEvent<HTMLDivElement>) => {
    evento.preventDefault();
    setSoltando(null);
    if (!ocupado) void sessao.lerArquivo(evento.dataTransfer?.files?.[0], qual === "foto");
  };
  const arrastar = (qual: "foto" | "planilha") => (evento: DragEvent<HTMLDivElement>) => {
    evento.preventDefault();
    if (soltando !== qual) setSoltando(qual);
  };
  return (
    <div className="cda-tra-trazer" data-inv="12.importar P1 V7.importar">
      <div className="cda-tra-fontes">
        <div
          className={soltando === "foto" ? "cda-tra-fonte cda-tra-fonte--soltando" : "cda-tra-fonte"}
          onDragOver={arrastar("foto")}
          onDragLeave={() => setSoltando(null)}
          onDrop={soltar("foto")}
        >
          <Button
            variant="secondary"
            iconLeft={leitura && leitura.tipo !== "planilha" ? <LoaderCircle className="ds-btn-spinner" size={16} aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}
            aria-busy={leitura && leitura.tipo !== "planilha" ? true : undefined}
            aria-describedby={`${id}-foto`}
            onClick={() => {
              if (!ocupado) foto.current?.click();
            }}
          >
            {t("cardapio.casa.trazer.trazer.foto")}
          </Button>
          <p className="cda-tra-ajuda" id={`${id}-foto`}>
            {t("cardapio.casa.trazer.trazer.fotoAjuda")}
          </p>
          <input
            ref={foto}
            type="file"
            hidden
            tabIndex={-1}
            accept={FOTOS}
            onChange={(evento) => {
              const arquivo = evento.currentTarget.files?.[0];
              evento.currentTarget.value = "";
              void sessao.lerArquivo(arquivo, true);
            }}
          />
        </div>
        <div
          className={soltando === "planilha" ? "cda-tra-fonte cda-tra-fonte--soltando" : "cda-tra-fonte"}
          onDragOver={arrastar("planilha")}
          onDragLeave={() => setSoltando(null)}
          onDrop={soltar("planilha")}
        >
          <Button
            variant="secondary"
            iconLeft={leitura?.tipo === "planilha" ? <LoaderCircle className="ds-btn-spinner" size={16} aria-hidden="true" /> : <FileSpreadsheet size={16} aria-hidden="true" />}
            aria-busy={leitura?.tipo === "planilha" ? true : undefined}
            aria-describedby={`${id}-planilha`}
            onClick={() => {
              if (!ocupado) planilha.current?.click();
            }}
          >
            {t("cardapio.casa.trazer.trazer.planilha")}
          </Button>
          <p className="cda-tra-ajuda" id={`${id}-planilha`}>
            {t("cardapio.casa.trazer.trazer.planilhaAjuda")}
          </p>
          <input
            ref={planilha}
            type="file"
            hidden
            tabIndex={-1}
            accept={PLANILHAS}
            onChange={(evento) => {
              const arquivo = evento.currentTarget.files?.[0];
              evento.currentTarget.value = "";
              void sessao.lerArquivo(arquivo, false);
            }}
          />
        </div>
      </div>
      {leitura ? (
        <div className="cda-tra-lendo">
          <p className="cda-tra-nota" role="status">
            {textoDaLeitura(leitura)}
          </p>
          {leitura.tipo === "planilha" ? null : (
            <Button variant="ghost" onClick={sessao.cancelarLeitura}>
              {t("cardapio.casa.trazer.trazer.cancelarLeitura")}
            </Button>
          )}
        </div>
      ) : null}
      <div className={sessao.previa ? "cda-tra-texto cda-tra-texto--com-foto" : "cda-tra-texto"}>
        <div className="cdf-field cda-tra-campo">
          <div className="cdf-field__top">
            <label className="cdf-field__label" htmlFor={`${id}-texto`}>
              {t("cardapio.casa.trazer.trazer.texto")}
            </label>
          </div>
          <span className="cdf-ctl">
            <textarea
              id={`${id}-texto`}
              className="cda-tra-fonte-texto"
              value={sessao.fonte}
              rows={8}
              maxLength={IMPORT_LIMITS.textBytes}
              placeholder={t("cardapio.casa.trazer.trazer.textoMarcador")}
              aria-describedby={`${id}-texto-ajuda`}
              aria-busy={leitura ? true : undefined}
              onChange={(evento) => sessao.mudarFonte(evento.target.value)}
            />
          </span>
          <p className="cdf-field__hint" id={`${id}-texto-ajuda`}>
            {t("cardapio.casa.trazer.trazer.textoAjuda")}
          </p>
        </div>
        {sessao.previa ? (
          <figure className="cda-tra-previa">
            <img src={sessao.previa} alt={t("cardapio.casa.trazer.trazer.fotoOriginal")} />
          </figure>
        ) : null}
      </div>
    </div>
  );
}
