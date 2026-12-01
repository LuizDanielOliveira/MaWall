import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Camera, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { PRODUCT_PHOTO_ACCEPT } from "../../../../../lib/product-media-upload";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { useGuardaDoPolegar } from "../../movimento/guarda-do-polegar";
import { colunasDoLadrilho, iniciosDasFileiras } from "../../movimento/harmonia";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { SemFoto } from "../../pecas/SemFoto";
import { useFotoDoProduto, useTextoDaFase, useTextosDaFoto, useTextosDoCampo } from "../../use-gravacao";
import { RASCUNHO_DO_ABERTO, type FatoDoProduto } from "./filtros";

/*
 * O MODO FOTOS (conceito 4.2, R5 de antes; regua unica 4.5, decisao 3 do
 * dono): os ladrilhos de cada folha, com a foto no recorte da pagina do
 * produto da loja (4:3, raio 12), o nome "Calzone" com a seta (N 14/700, abre
 * o produto) e o pe de 44: "Trocar foto" (largura flexivel) e "Remover" (na
 * largura dele), que pergunta no lugar. Sem foto, a inicial na moldura
 * tracejada e "Por foto" na largura cheia, com a mesma altura de pe.
 *   O LADRILHO TEM TAMANHO FIXO: 4 por fileira com a grade de 860 ou mais, 3
 *   com 560 ou mais, 2 abaixo (`colunasDoLadrilho`), vao de 16; 220 de caixa
 *   na lista de 928 (a 1920). A harmonia so decide onde a fileira quebra
 *   (`iniciosDasFileiras`: nenhuma fileira com 1 ou 2 sobrando quando ha
 *   outro jeito; o 1o item de cada fileira leva `data-inicio` e volta para a
 *   coluna 1) e nunca estica: a fileira curta deixa casas vazias a direita, de
 *   proposito. As fileiras tem a mesma altura na grade inteira.
 *   O pe empilha ("Remover" embaixo de "Trocar foto") pela largura do proprio
 *   ladrilho (o container `cda-lad`, ate 214), igual em todos.
 * Soltar um arquivo no ladrilho, ou Ctrl+V com o foco nele, poe a foto.
 *   - Enviando, "Remover" da lugar a "Cancelar" (armado em 300 ms), como no
 *     campo da foto do produto: remover e gravar a foto nova nunca correm
 *     juntos. Quando a foto ja subiu e o produto grava, nao ha o que cancelar.
 *   - A recusa (arquivo grande, tipo, rede, PATCH recusado) fica embaixo do
 *     pe, com "Tentar de novo" onde mandar de novo pode dar certo.
 * Comentario sem acento (catraca de i18n).
 */

/** 4, 3 ou 2 ladrilhos por fileira pela largura da propria grade (medida no ResizeObserver, nunca a cada quadro). */
function useColunas(grade: RefObject<HTMLDivElement | null>): 2 | 3 | 4 {
  const [colunas, setColunas] = useState<2 | 3 | 4>(4);
  useLayoutEffect(() => {
    const elemento = grade.current;
    if (!elemento) return;
    const medir = () => setColunas(colunasDoLadrilho(elemento.getBoundingClientRect().width));
    medir();
    if (typeof ResizeObserver !== "function") return;
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    return () => observador.disconnect();
  }, [grade]);
  return colunas;
}

export function GradeDeFotos({ fatos }: { fatos: readonly FatoDoProduto[] }) {
  const grade = useRef<HTMLDivElement | null>(null);
  const colunas = useColunas(grade);
  const inicios = useMemo(() => iniciosDasFileiras(fatos.length, colunas), [fatos.length, colunas]);
  return (
    <div ref={grade} className="cda-pro-fotos" data-colunas={colunas} data-inv="2.enviar 2.trocar">
      {fatos.map((fato, indice) => (
        <Ladrilho key={fato.produto.id} produto={fato.produto} inicio={inicios[indice] ?? false} />
      ))}
    </div>
  );
}

function Ladrilho({ produto, inicio }: { produto: Product; inicio: boolean }) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { actions, pode } = ctx;
  const nome = produto.name;
  const rotuloDaRemocao = useMemo(() => ({ key: "cardapio.casa.produtos.historico.foto", params: { name: nome } }), [nome]);
  const foto = useFotoDoProduto(produto, actions, rotuloDaRemocao);
  const fase = useTextoDaFase();
  const textosDoCampo = useTextosDoCampo();
  const [perguntando, setPerguntando] = useState(false);
  const entrada = useRef<HTMLInputElement | null>(null);
  const temFoto = Boolean(produto.imageUrl);
  const textosDaFoto = useTextosDaFoto(nome, temFoto);
  const envio = foto.envio;
  const cancelavel = Boolean(envio && !envio.gravando);
  const podeCancelar = useGuardaDoPolegar(cancelavel ? "enviando" : null);
  const receber = (arquivos: FileList | null | undefined) => {
    const arquivo = arquivos?.[0];
    if (arquivo && !envio && pode.editar) void foto.enviar(arquivo);
  };
  const escolher = () => {
    if (!envio && pode.editar) entrada.current?.click();
  };
  /* A lista guarda quem ela abriu: a volta rola ate este ladrilho. */
  const abrir = () => {
    ctx.campos.guardarRascunho(RASCUNHO_DO_ABERTO, produto.id);
    ctx.abrirProduto(produto.id);
  };
  const rotuloDaFoto = temFoto ? t("cardapio.casa.comum.foto.trocarDe", { nome }) : t("cardapio.casa.comum.foto.porEm", { nome });
  const textoDoBotao = envio ? fase(envio) : temFoto ? t("cardapio.casa.comum.foto.trocar") : t("cardapio.casa.comum.foto.por");
  /* A recusa da foto: o erro curto do envio ou a gravacao que o servidor recusou. */
  let recusa: { texto: string; tentavel: boolean } | null = null;
  if (foto.erroDoEnvio) recusa = { texto: textosDaFoto.erro(foto.erroDoEnvio), tentavel: foto.erroDoEnvio === "rede" || foto.erroDoEnvio === "muitos" };
  else if (foto.gravacao?.estado === "erro") recusa = { texto: foto.gravacao.mensagem ?? textosDoCampo.naoSalvo, tentavel: true };

  return (
    <div
      className="cda-pro-ladrilho"
      data-inicio={inicio ? "" : undefined}
      data-produto={produto.id}
      onDragOver={(evento) => {
        if (pode.editar) evento.preventDefault();
      }}
      onDrop={(evento) => {
        if (!pode.editar) return;
        evento.preventDefault();
        receber(evento.dataTransfer?.files);
      }}
      onPaste={(evento) => {
        const arquivos = evento.clipboardData?.files;
        if (!arquivos?.length || !pode.editar) return;
        evento.preventDefault();
        receber(arquivos);
      }}
    >
      <div className="cda-pro-ladrilho__caixa">
        <button
          type="button"
          className={temFoto ? "cda-pro-ladrilho__foto" : "cda-pro-ladrilho__foto cda-pro-ladrilho__foto--vazia"}
          aria-label={rotuloDaFoto}
          aria-busy={envio ? true : undefined}
          onClick={pode.editar ? escolher : abrir}
        >
          {produto.imageUrl ? <img className="cda-pro-ladrilho__img" src={produto.imageUrl} alt="" loading="lazy" decoding="async" /> : <SemFoto nome={nome} tamanho={168} encher />}
          {pode.editar ? (
            <span className="cda-pro-ladrilho__camera" aria-hidden="true">
              <Camera size={16} />
            </span>
          ) : null}
        </button>
        <button type="button" className="cda-pro-ladrilho__nome" data-inv="A8" onClick={abrir} onFocus={() => ctx.preCarregar("produto")}>
          {t("cardapio.casa.produtos.linha.nomeComSeta", { nome })}
        </button>
        {pode.editar ? (
          <div className={temFoto || cancelavel ? "cda-pro-ladrilho__pe" : "cda-pro-ladrilho__pe cda-pro-ladrilho__pe--cheio"}>
            <Button
              variant="secondary"
              className="cda-pro-ladrilho__trocar"
              data-inv="2.trocar 2.enviar"
              aria-label={rotuloDaFoto}
              aria-busy={envio ? true : undefined}
              onClick={escolher}
            >
              {textoDoBotao}
            </Button>
            {cancelavel ? (
              <Button
                variant="ghost"
                className="cda-pro-ladrilho__cancelar"
                aria-label={t("cardapio.casa.comum.foto.cancelar")}
                aria-disabled={podeCancelar ? undefined : true}
                onClick={() => {
                  if (podeCancelar) foto.cancelar();
                }}
              >
                {t("cardapio.casa.produtos.linha.cancelar")}
              </Button>
            ) : temFoto && !envio ? (
              <Button variant="ghost" className="cda-pro-ladrilho__remover" onClick={() => setPerguntando(true)}>
                {t("cardapio.casa.comum.foto.remover")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {recusa ? (
          <p className="cda-pro-ladrilho__erro" role="alert">
            <span className="cda-pro-ladrilho__frase">{recusa.texto}</span>
            {recusa.tentavel ? (
              <button type="button" className="cdf-field__retry" onClick={foto.tentar}>
                <RefreshCw size={16} aria-hidden="true" />
                {textosDoCampo.tentar}
              </button>
            ) : null}
          </p>
        ) : null}
        {perguntando ? (
          <div className="cda-pro-ladrilho__pergunta">
            <PerguntaNoLugar
              pergunta={t("cardapio.casa.comum.foto.perguntaRemover")}
              consequencia={t("cardapio.casa.comum.foto.consequenciaRemover")}
              manter={t("cardapio.casa.comum.foto.manter")}
              confirmar={t("cardapio.casa.comum.foto.simRemover")}
              perigo
              aoManter={() => setPerguntando(false)}
              aoConfirmar={() => {
                setPerguntando(false);
                foto.remover();
              }}
            />
          </div>
        ) : null}
      </div>
      <input
        ref={entrada}
        className="cda-pro-arquivo"
        type="file"
        accept={PRODUCT_PHOTO_ACCEPT}
        tabIndex={-1}
        hidden
        onChange={(evento) => {
          receber(evento.target.files);
          evento.target.value = "";
        }}
      />
    </div>
  );
}
