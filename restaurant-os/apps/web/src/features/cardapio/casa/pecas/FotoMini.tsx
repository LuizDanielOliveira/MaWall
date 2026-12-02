import { useRef } from "react";
import { Camera } from "lucide-react";
import { PRODUCT_PHOTO_ACCEPT } from "../../../../lib/product-media-upload";
import { SemFoto } from "./SemFoto";
import "./pecas.css";

/*
 * A FOTO PEQUENA (conceito 4.0 e 4.2; regua unica 4.5): duas medidas so, as
 * duas quadradas com raio 12. A foto de lista (56: Produtos, Criar produto,
 * linha aberta do sabor, Inicio) e a miniatura (44: opcoes e produtos do
 * grupo, Sabores, amostra do canal, Producao, Ordem). O tipo so aceita as
 * duas (onda 3). Nenhuma foto do painel e redonda (o redondo e da loja, so
 * no celular). Mostra o recorte do cartao da lista da loja (quadrado,
 * `object-fit: cover`).
 * E um botao: tocar abre o arquivo; aceita arquivo solto e colar (Ctrl+V)
 * com o foco. Na foto de 56 a camera de 16 fica a vista num selo redondo de
 * 24, no canto de baixo; na miniatura de 44 nao ha selo: vazia, a camera de
 * 16 fica no meio (o "Por foto" mora ao lado, na linha, menos na grade de
 * Sabores do computador, onde a miniatura e o botao: decisao 2 do dono).
 * Enviando, o botao
 * fica ocupado (`aria-busy`, nunca desligado; tocar nele nao faz nada) e a
 * barra de baixo mostra quanto subiu, com a fase ("Enviando 42%") para o
 * leitor de tela. Sem quem receba o arquivo (so leitura) e so a foto, sem
 * controle. Sem foto: `SemFoto`.
 * Comentario sem acento (catraca de i18n).
 */

export type FotoMiniProps = {
  tamanho: 56 | 44;
  url: string | null;
  nome: string;
  /** O envio em andamento: a frase da fase ja traduzida ("Enviando 42%") e quanto subiu. */
  envio?: { fase: string; porcento: number } | null;
  aoArquivo?: (arquivo: File) => void;
  /** O nome acessivel do botao ("Trocar a foto de Kuat 2 litros", "Por foto em Calzone"). */
  rotulo: string;
};

export function FotoMini({ tamanho, url, nome, envio = null, aoArquivo, rotulo }: FotoMiniProps) {
  const entrada = useRef<HTMLInputElement | null>(null);
  const classes = ["cdk-ph", `cdk-ph--${tamanho}`, url ? "" : "cdk-ph--vazio", envio ? "is-enviando" : ""]
    .filter(Boolean)
    .join(" ");
  const imagem = url ? <img className="cdk-ph__img" src={url} alt="" loading="lazy" decoding="async" /> : <SemFoto nome={nome} tamanho={tamanho} encher />;
  if (!aoArquivo) {
    return (
      <span className={classes} role="img" aria-label={rotulo}>
        {imagem}
      </span>
    );
  }
  const receber = (arquivos: FileList | null | undefined) => {
    const arquivo = arquivos?.[0];
    if (arquivo && !envio) aoArquivo(arquivo);
  };
  const porcento = envio ? Math.max(0, Math.min(100, Math.round(envio.porcento))) : 0;
  return (
    <span className={classes}>
      <button
        type="button"
        className="cdk-ph__botao"
        aria-label={rotulo}
        aria-busy={envio ? true : undefined}
        onClick={() => {
          if (!envio) entrada.current?.click();
        }}
        onDragOver={(evento) => evento.preventDefault()}
        onDrop={(evento) => {
          evento.preventDefault();
          receber(evento.dataTransfer?.files);
        }}
        onPaste={(evento) => {
          const arquivos = evento.clipboardData?.files;
          if (!arquivos?.length) return;
          evento.preventDefault();
          receber(arquivos);
        }}
      >
        {imagem}
        <span className="cdk-ph__camera" aria-hidden="true">
          <Camera size={16} />
        </span>
        {envio ? (
          <>
            <span className="cdk-ph__barra" aria-hidden="true">
              <span className="cdk-ph__subiu" style={{ inlineSize: `${porcento}%` }} />
            </span>
            <span className="ros-sr-only" role="status">
              {envio.fase}
            </span>
          </>
        ) : null}
      </button>
      <input
        ref={entrada}
        className="cdk-ph__arquivo"
        type="file"
        accept={PRODUCT_PHOTO_ACCEPT}
        tabIndex={-1}
        hidden
        onChange={(evento) => {
          receber(evento.target.files);
          evento.target.value = "";
        }}
      />
    </span>
  );
}
