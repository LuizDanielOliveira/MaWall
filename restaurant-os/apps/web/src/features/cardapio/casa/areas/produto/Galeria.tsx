import { useRef, useState, type ReactNode } from "react";
import { Plus, RefreshCw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { MAX_PRODUCT_GALLERY_IMAGES, moveGalleryImage, promoteGalleryImage } from "../../../../../lib/product-gallery";
import { PRODUCT_PHOTO_ACCEPT } from "../../../../../lib/product-media-upload";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { cancelarEnvio, type CodigoDoErroDaFoto } from "../../envios-de-foto";
import { useGuardaDoPolegar } from "../../movimento/guarda-do-polegar";
import { PainelPreso } from "../../pecas/PainelPreso";
import { chaveDaGaleria, enviarMidias, esquecerEnvio, gravarNaVez, useEnvioDeMidia } from "./envio-de-midia";
import { LinhaDaRecusa, LinhaDeErro } from "./pecas-do-produto";
import { useProdutoDoCache, useRecusaDaMidia } from "./use-produto-aberto";

/*
 * A GALERIA (conceito 4.3 e 5.2): "MAIS FOTOS - 2 DE 7" e as 7 casas numa
 * fileira (grade de 7 colunas iguais, cerca de 44,6 x 44, raio 10, vao 8).
 *   - A casa cheia leva a miniatura; tocar abre o painel preso com "Usar como
 *     capa", "Subir", "Descer" e "Remover". A capa fora do padrao impede o
 *     "Usar como capa" ("A capa de hoje nao segue o padrao: troque a capa
 *     antes.", `promoteGalleryImage`).
 *   - A casa vazia e tracejada, com "+": tocar abre o arquivo (varias de uma
 *     vez, ate completar 7) e soltar arquivo tambem vale; a primeira casa
 *     vazia mostra quanto subiu, com "Enviando 2 de 3 - 42%" embaixo e o
 *     "Cancelar envio".
 * As fotos sobem uma de cada vez e cada uma grava quando sobe (o envio da
 * casa, `enviarMidias`): o que subiu nao se perde. A gravacao que nao passa
 * (o servidor recusou, o produto seguiu ocupado, ou a foto subiu e nao foi
 * gravada) fica dita embaixo das casas, "Nao foi salvo - Tentar de novo"
 * (conceito 4.11), e o "Tentar de novo" grava de novo a foto que subiu ou
 * refaz o ultimo pedido (`useRecusaDaMidia`). A ordem e a da loja.
 * Comentario sem acento (catraca de i18n).
 */

const ERRO_DA_FOTO: Readonly<Record<CodigoDoErroDaFoto, string>> = {
  grande: "cardapio.casa.comum.foto.erro.grande",
  tipo: "cardapio.casa.comum.foto.erro.tipo",
  ler: "cardapio.casa.comum.foto.erro.ler",
  megapixels: "cardapio.casa.comum.foto.erro.megapixels",
  rede: "cardapio.casa.comum.foto.erro.rede",
  permissao: "cardapio.casa.comum.foto.erro.permissao",
  muitos: "cardapio.casa.comum.foto.erro.muitos",
  desligado: "cardapio.casa.comum.foto.erro.desligado",
};

type Acao = "capa" | "subir" | "descer" | "remover";

export function Galeria({ produto, editavel, cabeca, rotuloVisivel = true }: { produto: Product; editavel: boolean; cabeca?: ReactNode; rotuloVisivel?: boolean }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const doCache = useProdutoDoCache();
  const entrada = useRef<HTMLInputElement | null>(null);
  const [aberta, setAberta] = useState<{ indice: number; ancora: HTMLButtonElement } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const chave = chaveDaGaleria(produto.id);
  const registro = useEnvioDeMidia(chave);
  const envio = registro.envio;
  const podeCancelar = useGuardaDoPolegar(envio ? "enviando" : null);
  const fotos = produto.galleryImageUrls ?? [];
  const livres = Math.max(0, MAX_PRODUCT_GALLERY_IMAGES - fotos.length);
  const rotulo = { key: "cardapio.casa.produto.historico.galeria", params: { name: produto.name } };

  const gravarGaleria = (mudanca: { imageUrl?: string; galleryImageUrls: string[] }, sinal?: AbortSignal) => {
    const atual = doCache(produto.id) ?? produto;
    return gravarNaVez(
      () => !actions.isPending(produto.id),
      () => actions.setField(atual, "gallery", mudanca, mudanca.imageUrl === undefined ? rotulo : { key: "cardapio.casa.produto.historico.capa", params: { name: produto.name } }),
      sinal,
    );
  };

  /* A foto que subiu e nao foi gravada entra de novo no fim da galeria (ja la, nada a fazer). */
  const regravar = (url: string) => {
    const atual = doCache(produto.id) ?? produto;
    const lista = atual.galleryImageUrls ?? [];
    if (lista.includes(url)) return Promise.resolve(true);
    if (lista.length >= MAX_PRODUCT_GALLERY_IMAGES) {
      setErro(t("cardapio.casa.produto.foto.limite"));
      return Promise.resolve(false);
    }
    return gravarGaleria({ galleryImageUrls: [...lista, url] });
  };
  const recusa = useRecusaDaMidia(
    produto.id,
    "gallery",
    [produto.imageUrl ?? "", ...fotos].join("\n"),
    { chave, semGravar: registro.semGravar, subindo: envio !== null },
    regravar,
  );

  const receber = (lista: ArrayLike<File> | null | undefined) => {
    const arquivos = Array.from(lista ?? []);
    if (!arquivos.length || envio) return;
    setErro(arquivos.length > livres ? t("cardapio.casa.produto.foto.limite") : null);
    const escolhidos = arquivos.slice(0, livres);
    if (!escolhidos.length) return;
    esquecerEnvio(chave);
    void enviarMidias(chave, escolhidos, "PRODUCT_PHOTO", (url, sinal) => {
      const atual = doCache(produto.id) ?? produto;
      return gravarGaleria({ galleryImageUrls: [...(atual.galleryImageUrls ?? []), url] }, sinal);
    });
  };

  const agir = (acao: Acao, indice: number) => {
    setAberta(null);
    setErro(null);
    const atual = doCache(produto.id) ?? produto;
    const lista = atual.galleryImageUrls ?? [];
    if (acao === "capa") {
      const promovida = promoteGalleryImage(atual.imageUrl ?? "", lista, indice);
      if (!promovida.ok) {
        setErro(t(promovida.error === "legacyCover" ? "cardapio.casa.produto.foto.capaForaDoPadrao" : "cardapio.casa.produto.foto.link.invalido"));
        return;
      }
      const mudanca = { imageUrl: promovida.cover, galleryImageUrls: promovida.images };
      void recusa.gravar(() => gravarGaleria(mudanca));
      return;
    }
    const proxima = acao === "remover" ? lista.filter((_foto, posicao) => posicao !== indice) : moveGalleryImage(lista, indice, acao === "subir" ? -1 : 1);
    void recusa.gravar(() => gravarGaleria({ galleryImageUrls: proxima }));
  };

  const erroDoEnvio = registro.erro ? t(ERRO_DA_FOTO[registro.erro]) : null;
  const tentavel = (registro.erro === "rede" || registro.erro === "muitos") && registro.arquivo;
  const casas = Array.from({ length: MAX_PRODUCT_GALLERY_IMAGES }, (_vazio, indice) => indice);
  const primeiraLivre = fotos.length;
  const porcento = envio ? Math.max(0, Math.min(100, Math.round(envio.porcento))) : 0;
  return (
    <div className="cda-ed-galeria" data-inv="2.galeria E2.galeria.limite E2.galeria.repetida E2.galeria.capa-fora-do-padrao">
      <div className={rotuloVisivel ? "cda-ed-galeria__cabeca" : "cda-ed-galeria__cabeca ros-sr-only"}>
        <span className="cda-ed-olho">{t("cardapio.casa.produto.foto.galeria", { quantas: fotos.length, max: MAX_PRODUCT_GALLERY_IMAGES })}</span>
        {cabeca}
      </div>
      <ul className="cda-ed-casas">
        {casas.map((indice) => {
          const url = fotos[indice];
          if (url) {
            return (
              <li key={`foto-${indice}`} className="cda-ed-casas__item">
                <button
                  type="button"
                  className="cda-ed-casa cda-ed-casa--cheia"
                  aria-label={t("cardapio.casa.produto.foto.casaCheia", { n: indice + 1, nome: produto.name })}
                  aria-haspopup={editavel ? "menu" : undefined}
                  aria-expanded={editavel ? aberta?.indice === indice : undefined}
                  onClick={(evento) => {
                    if (!editavel) return;
                    const alvo = evento.currentTarget;
                    setAberta((antes) => (antes?.indice === indice ? null : { indice, ancora: alvo }));
                  }}
                >
                  <img className="cda-ed-casa__img" src={url} alt="" loading="lazy" decoding="async" />
                </button>
              </li>
            );
          }
          if (!editavel) return <li key={`vazia-${indice}`} className="cda-ed-casas__item cda-ed-casas__item--lida" aria-hidden="true" />;
          const subindo = envio !== null && indice === primeiraLivre;
          return (
            <li key={`vazia-${indice}`} className="cda-ed-casas__item">
              <button
                type="button"
                className={subindo ? "cda-ed-casa cda-ed-casa--vazia is-enviando" : "cda-ed-casa cda-ed-casa--vazia"}
                aria-label={t("cardapio.casa.produto.foto.casaVazia", { nome: produto.name })}
                aria-busy={subindo || undefined}
                onClick={() => {
                  if (!envio) entrada.current?.click();
                }}
                onDragOver={(evento) => evento.preventDefault()}
                onDrop={(evento) => {
                  evento.preventDefault();
                  receber(evento.dataTransfer?.files);
                }}
              >
                <Plus size={16} aria-hidden="true" />
                {subindo ? (
                  <span className="cda-ed-casa__barra" aria-hidden="true">
                    <span className="cda-ed-casa__subiu" style={{ inlineSize: `${porcento}%` }} />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <input
        ref={entrada}
        type="file"
        hidden
        multiple
        tabIndex={-1}
        accept={PRODUCT_PHOTO_ACCEPT}
        onChange={(evento) => {
          const lista = evento.currentTarget.files;
          receber(lista);
          evento.currentTarget.value = "";
        }}
      />
      {envio ? (
        <p className="cda-ed-galeria__envio" role="status">
          <span>
            {t("cardapio.casa.produto.foto.enviandoNaGaleria", {
              atual: registro.fila?.atual ?? 1,
              total: registro.fila?.total ?? 1,
              porcento,
            })}
          </span>
          {!envio.gravando ? (
            <Button
              variant="ghost"
              iconLeft={<X size={16} aria-hidden="true" />}
              aria-disabled={podeCancelar ? undefined : true}
              onClick={() => {
                if (podeCancelar) cancelarEnvio(chave);
              }}
            >
              {t("cardapio.casa.comum.foto.cancelar")}
            </Button>
          ) : null}
        </p>
      ) : registro.cancelado ? (
        <p className="cda-ed-ajuda" role="status">
          {t("cardapio.casa.comum.foto.cancelado")}
        </p>
      ) : null}
      {erroDoEnvio ? (
        <p className="cdf-field__error cda-ed-erro" role="alert">
          <span>{erroDoEnvio}</span>
          {tentavel ? (
            <button
              type="button"
              className="cdf-field__retry"
              onClick={() => {
                if (registro.arquivo) receber(listaDe(registro.arquivo));
              }}
            >
              <RefreshCw size={16} aria-hidden="true" />
              {t("cardapio.casa.comum.tentarDeNovo")}
            </button>
          ) : null}
        </p>
      ) : null}
      {editavel ? <LinhaDaRecusa texto={recusa.texto} tentar={t("cardapio.casa.comum.tentarDeNovo")} aoTentar={recusa.tentar} /> : null}
      <LinhaDeErro texto={erro} />
      {editavel ? (
        <PainelPreso ancora={aberta?.ancora ?? null} aberto={aberta !== null} aoFechar={() => setAberta(null)} rotulo={t("cardapio.casa.produto.foto.casaCheia", { n: (aberta?.indice ?? 0) + 1, nome: produto.name })}>
          {aberta ? (
            <>
              <button type="button" role="menuitem" className="cdk-pop__item" onClick={() => agir("capa", aberta.indice)}>
                {t("cardapio.casa.produto.foto.usarCapa")}
              </button>
              {aberta.indice > 0 ? (
                <button type="button" role="menuitem" className="cdk-pop__item" onClick={() => agir("subir", aberta.indice)}>
                  {t("cardapio.casa.produto.foto.subir")}
                </button>
              ) : null}
              {aberta.indice < fotos.length - 1 ? (
                <button type="button" role="menuitem" className="cdk-pop__item" onClick={() => agir("descer", aberta.indice)}>
                  {t("cardapio.casa.produto.foto.descer")}
                </button>
              ) : null}
              <button type="button" role="menuitem" className="cdk-pop__item" onClick={() => agir("remover", aberta.indice)}>
                {t("cardapio.casa.produto.foto.remover")}
              </button>
            </>
          ) : null}
        </PainelPreso>
      ) : null}
    </div>
  );
}

/** Um arquivo como lista (o "Tentar de novo" manda de novo o arquivo que falhou). */
function listaDe(arquivo: File): File[] {
  return [arquivo];
}
