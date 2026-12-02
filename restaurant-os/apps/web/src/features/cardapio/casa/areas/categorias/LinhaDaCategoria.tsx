import { useId, useLayoutEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpToLine } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { joinList } from "../../../model/texto";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { useGuardaDoPolegar } from "../../movimento/guarda-do-polegar";
import { ChaveDeVenda, type TextosDaChave } from "../../pecas/ChaveDeVenda";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { useGravacao, useTextosDoCampo } from "../../use-gravacao";
import { CategoriaAberta } from "./CategoriaAberta";
import { entradaDepoisDe, posicaoEscrita } from "./ordem";
import { FraseComDesfazer, RecusaNoLugar } from "./resultado";
import { useAcoesDeCategorias, type FatoDaCategoria } from "./use-categorias";

/*
 * A LINHA DA CATEGORIA (conceito 4.6): a linha de 52, toda a largura do palco.
 *   - Subir, descer (44 cada) e "Por no topo" (fantasma 44): gravam na hora
 *     (`catalog.patchMany`, um Desfazer por gesto); o botao que acabou de
 *     mudar de lugar so aceita toque 300 ms depois (a guarda do polegar). A
 *     recusa e a da casa ("category:ID:lote"): aparece na linha de cada
 *     categoria recusada (a vizinha da troca inclusive) e volta quando a
 *     linha remonta; "Tentar de novo" reenvia so os itens recusados do
 *     gesto, o mesmo envio da pergunta de saida (recontar a troca sobre a
 *     ordem meio aplicada moveria de novo);
 *   - a posicao que o cliente ve em mono 12 apagado ("01"; "--" fora da loja);
 *   - o nome N 14/700 e a 2a linha M 12/600 suave ("12 produtos - Caserita
 *     e Dom Vitorio"); as pilulas de 26 so quando valem ("Em destaque", "Sem marca",
 *     "Copia da Caserita");
 *   - a chave "Vendendo / Desligada" (136): desligar pergunta no lugar e diz a
 *     verdade do iFood ("No iFood, continuam a venda."); o resultado sai do
 *     que o servidor aceitou, com o Desfazer da entrada deste pedido (o campo
 *     "isActive"; a ordem gravada depois nao toma o lugar dele), e sai quando
 *     outra gravacao da linha comeca; a recusa fica na linha com "Tentar de
 *     novo";
 *   - "Editar" abre a linha no lugar (uma por vez); sem permissao, "Ver".
 * Desligada nao e alerta: o nome riscado, a palavra da chave e nada de ambar.
 * Comentario sem acento (catraca de i18n).
 */

export type LinhaDaCategoriaProps = {
  fato: FatoDaCategoria;
  /** Quantas categorias a lista tem (o "descer" da ultima nao faz nada). */
  total: number;
  aberta: boolean;
  aoAbrir: (aberta: boolean) => void;
  comMarcas: boolean;
  /** A linha tocada (o celular a marca): o anel neutro. */
  atual: boolean;
  /** Avisa a lista quando a linha tem mais que a linha (aberta, pergunta, resultado, recusa). */
  aoExtra?: (id: string, tem: boolean) => void;
};

type Acao = "subir" | "descer" | "topo";
type Desligou = { desde: number; vendendo: number; ligou: boolean };

/* O campo que a chave grava (a entrada do historico do Desfazer casa por ele). */
const CAMPOS_DA_CHAVE = ["isActive"] as const;

export function LinhaDaCategoria({ fato, total, aberta, aoAbrir, comMarcas, atual, aoExtra }: LinhaDaCategoriaProps) {
  const { t, i18n } = useTranslation();
  const { pode, historico } = useCasa();
  const acoes = useAcoesDeCategorias();
  const textos = useTextosDoCampo();
  const { categoria, indice } = fato;
  const idDoNome = useId();
  const editar = pode.editar;
  const venda = useGravacao(acoes.errorOf("category", categoria.id, "active"), `catalogo:category:${categoria.id}:active`);
  const [pergunta, setPergunta] = useState(false);
  const [resultado, setResultado] = useState<Desligou | null>(null);
  const [movendo, setMovendo] = useState(false);
  /* A recusa da ordem e a da casa (sobrevive a remontar); o tentar e o do gesto guardado. */
  const recusaDaOrdem = acoes.errorOf("category", categoria.id, "lote");
  const temTentativa = recusaDaOrdem !== null && acoes.temTentativaDaOrdem(categoria.id);
  /* O botao que mudou de lugar (a linha subiu ou desceu) espera 300 ms para aceitar o toque. */
  const armado = useGuardaDoPolegar(`${categoria.id}:${indice}`);

  const rotulos = useMemo<TextosDaChave>(
    () => ({
      vendendo: t("cardapio.casa.categorias.chave.vendendo"),
      pausado: t("cardapio.casa.categorias.chave.desligada"),
      naoVende: t("cardapio.casa.categorias.chave.desligada"),
      vender: t("cardapio.casa.categorias.chave.vender", { nome: categoria.name }),
    }),
    [t, categoria.name],
  );

  const mover = (acao: Acao) => {
    if (!armado || movendo) return;
    /* Outra gravacao da linha comeca: a frase do desligar (e o Desfazer dela) sai. */
    setResultado(null);
    setMovendo(true);
    const pedido = acao === "topo" ? acoes.porNoTopo(categoria, indice) : acoes.mover(categoria, indice, acao === "subir" ? -1 : 1);
    void pedido.finally(() => setMovendo(false));
  };
  const tentarOrdem = () => {
    if (movendo) return;
    setResultado(null);
    setMovendo(true);
    void acoes.tentarOrdem(categoria.id).finally(() => setMovendo(false));
  };

  const gravando = venda.gravacao?.estado === "gravando";
  const ligarOuDesligar = (ligar: boolean, vendendo: number) => {
    const desde = historico.entries[0]?.id ?? 0;
    void venda.gravar(() => acoes.ligar(categoria, ligar), () => !acoes.isPending(categoria.id)).then((ok) => {
      setPergunta(false);
      if (ok) setResultado({ desde, vendendo, ligou: ligar });
    });
  };
  const trocar = (ligar: boolean) => {
    if (gravando) return;
    setResultado(null);
    if (!ligar) {
      setPergunta(true);
      return;
    }
    ligarOuDesligar(true, 0);
  };

  let consequencia: string;
  if (fato.vendendo === 0) consequencia = t("cardapio.casa.categorias.chave.consequenciaNenhum");
  else consequencia = t("cardapio.casa.categorias.chave.consequencia", { count: fato.vendendo });

  let frase: string | null = null;
  if (resultado?.ligou) frase = t("cardapio.casa.categorias.chave.ligou", { nome: nomeCurto(categoria.name) });
  else if (resultado && resultado.vendendo === 0) frase = t("cardapio.casa.categorias.chave.desligouNenhum", { nome: nomeCurto(categoria.name) });
  else if (resultado) frase = t("cardapio.casa.categorias.chave.desligou", { nome: nomeCurto(categoria.name), count: resultado.vendendo });
  const entrada = resultado ? entradaDepoisDe(historico.entries, resultado.desde, categoria.id, CAMPOS_DA_CHAVE) : null;

  const produtos = fato.produtos.length
    ? t("cardapio.casa.categorias.linha.produtos", { count: fato.produtos.length })
    : t("cardapio.casa.categorias.linha.nenhumProduto");
  const segunda = fato.lojas.length && comMarcas ? t("cardapio.casa.categorias.linha.comLojas", { produtos, lojas: joinList(i18n.language, fato.lojas) }) : produtos;
  const temPilulas = Boolean(categoria.isFeatured || fato.semMarca || fato.copiaDe);
  const erroDaVenda = venda.gravacao?.estado === "erro" ? (venda.gravacao.mensagem ?? textos.naoSalvo) : null;
  const extra = aberta || pergunta || Boolean(frase) || Boolean(erroDaVenda) || Boolean(recusaDaOrdem);
  const idDaCategoria = categoria.id;
  useLayoutEffect(() => {
    if (!aoExtra) return;
    aoExtra(idDaCategoria, extra);
    return () => aoExtra(idDaCategoria, false);
  }, [aoExtra, idDaCategoria, extra]);

  const classes = [
    "cda-cat-item",
    categoria.isActive ? "" : "cda-cat-item--desligada",
    atual ? "cda-cat-item--atual" : "",
    aberta ? "cda-cat-item--aberta" : "",
    editar ? "" : "cda-cat-item--leitura",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li className={classes} data-categoria={categoria.id} data-flip-id={categoria.id} data-simetria={extra ? "propria" : undefined}>
      <div className="cda-cat-linha" aria-busy={movendo || undefined}>
        {editar ? (
          <span className="cda-cat-mover" data-inv="3.ordem G9">
            <Button
              variant="ghost"
              className="cda-cat-seta"
              aria-label={t("cardapio.casa.categorias.linha.subir", { nome: categoria.name })}
              aria-disabled={indice === 0 || !armado ? true : undefined}
              onClick={() => indice > 0 && mover("subir")}
            >
              <ArrowUp size={20} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              className="cda-cat-seta"
              aria-label={t("cardapio.casa.categorias.linha.descer", { nome: categoria.name })}
              aria-disabled={indice >= total - 1 || !armado ? true : undefined}
              onClick={() => indice < total - 1 && mover("descer")}
            >
              <ArrowDown size={20} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              className="cda-cat-pornotopo"
              iconLeft={<ArrowUpToLine size={16} aria-hidden="true" />}
              aria-describedby={idDoNome}
              aria-disabled={indice === 0 || !armado ? true : undefined}
              onClick={() => indice > 0 && mover("topo")}
            >
              {t("cardapio.casa.categorias.linha.topo")}
            </Button>
          </span>
        ) : null}
        <span className="cda-cat-pos">{fato.posicao ? posicaoEscrita(fato.posicao) : t("cardapio.casa.categorias.linha.semPosicao")}</span>
        <span className="cda-cat-texto">
          <span className="cda-cat-nome" id={idDoNome}>
            {categoria.name}
          </span>
          {temPilulas ? (
            <span className="cda-cat-pilulas">
              {categoria.isFeatured ? <span className="cdk-pill">{t("cardapio.casa.categorias.linha.destaque")}</span> : null}
              {fato.semMarca ? (
                <span className="cdk-pill" data-inv="G1.sem-marca">
                  {t("cardapio.casa.categorias.linha.semMarca")}
                </span>
              ) : null}
              {fato.copiaDe ? (
                <span className="cdk-pill" data-inv="G1.copia-da-marca">
                  {t("cardapio.casa.categorias.linha.copiaDe", { loja: fato.copiaDe })}
                </span>
              ) : null}
            </span>
          ) : null}
          <span className="cda-cat-segunda">{segunda}</span>
        </span>
        <span className="cda-cat-chave" data-inv="3.ativa G6.ativa.aviso N.categoria-na-loja">
          {editar ? (
            <ChaveDeVenda nome={categoria.name} ligado={categoria.isActive} modo="lista" gravacao={venda.gravacao} rotulos={rotulos} aoTrocar={trocar} />
          ) : (
            <span className={categoria.isActive ? "cda-cat-estado" : "cda-cat-estado cda-cat-estado--desligada"}>
              {categoria.isActive ? rotulos.vendendo : rotulos.pausado}
            </span>
          )}
        </span>
        <Button
          variant="ghost"
          className="cda-cat-editar"
          aria-expanded={aberta}
          aria-label={aberta ? t("cardapio.casa.categorias.linha.fechar", { nome: categoria.name }) : t("cardapio.casa.categorias.linha.abrir", { nome: categoria.name })}
          onClick={() => aoAbrir(!aberta)}
        >
          {editar ? t("cardapio.casa.categorias.linha.editar") : t("cardapio.casa.categorias.linha.ver")}
        </Button>
      </div>
      {recusaDaOrdem ? <RecusaNoLugar classe="cda-cat-recusa" texto={recusaDaOrdem} tentar={temTentativa ? tentarOrdem : null} /> : null}
      {erroDaVenda ? <RecusaNoLugar classe="cda-cat-recusa" texto={erroDaVenda} tentar={venda.tentar} /> : null}
      {pergunta ? (
        <div className="cda-cat-pergunta">
          <PerguntaNoLugar
            pergunta={t("cardapio.casa.categorias.chave.pergunta", { nome: categoria.name })}
            consequencia={consequencia}
            manter={t("cardapio.casa.categorias.chave.manterLigada")}
            confirmar={t("cardapio.casa.categorias.chave.simDesligar")}
            perigo
            confirmando={gravando}
            aoManter={() => setPergunta(false)}
            aoConfirmar={() => ligarOuDesligar(false, fato.vendendo)}
          />
        </div>
      ) : null}
      {frase && !erroDaVenda ? (
        <p className="cda-cat-resultado">
          <FraseComDesfazer frase={frase} entrada={entrada} />
        </p>
      ) : null}
      {aberta ? <CategoriaAberta fato={fato} comMarcas={comMarcas} aoFechar={() => aoAbrir(false)} /> : null}
    </li>
  );
}
