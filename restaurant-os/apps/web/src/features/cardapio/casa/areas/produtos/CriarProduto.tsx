import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Category, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { sortCategories } from "../../../model/agrupar";
import { moneyParts, parseMoneyTyped } from "../../../model/dinheiro";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { FotoMini } from "../../pecas/FotoMini";
import { IrPara } from "../../pecas/IrPara";
import { LinhaDeCriacao } from "../../pecas/LinhaDeCriacao";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useFotoDoProduto } from "../../use-gravacao";
import { FOCO_DA_CRIACAO, listaDaPizzaNaCategoria } from "./filtros";
import { chaveDoErroDoDinheiro } from "./textos";

/*
 * A LINHA DE CRIACAO (conceito 4.2, D1 de antes): abre em "Novo produto", no
 * topo da categoria escolhida no "em"; trocar a categoria leva a linha (e a
 * rolagem) ate la. A casa de foto tracejada ("Por foto"), "Nome do produto"
 * (marcador "Ex.: Batata Rustica"), "Preco" (148), "em [Pizzas Tradicionais]"
 * (painel preso com as categorias), "Criar" (tonal) e "Fechar". Enter cria.
 * O produto nasce na praca padrao (`pagina.createProduct`) e, sem preco,
 * pausado; a linha continua aberta para o proximo, e o novo pousa logo
 * embaixo com o veredito verde. Preco zero e nome curto sao recusados aqui,
 * sem ir ao servidor. A foto escolhida antes sobe no produto novo. O nome
 * leva o `data-campo` da chegada que abre a linha (`FOCO_DA_CRIACAO`): o foco
 * pedido pela casa acha o campo mesmo quando a linha abre depois.
 * Comentario sem acento (catraca de i18n).
 */

type Retorno = { tom: "ok" | "aviso" | "erro"; texto: string } | null;

export type CriarProdutoProps = {
  categoria: Category | null;
  aoTrocarCategoria: (categoria: Category) => void;
  aoFechar: () => void;
  aoCriar: (produto: Product) => void;
  /** A foto escolhida mora em quem abre a linha: trocar a categoria remonta a linha e a foto fica. */
  arquivo: File | null;
  aoArquivo: (arquivo: File | null) => void;
};

/* O texto digitado vive no rascunho da casa: a linha que muda de folha (outra categoria) remonta sem perder nada. */
const RASCUNHO_DO_NOME = "produtos.criar.nome";
const RASCUNHO_DO_PRECO = "produtos.criar.preco";

/** Sobe a foto escolhida na linha de criacao no produto que acabou de nascer (o envio segue sozinho). */
function FotoDoNovo({ produto, arquivo, aoComecar }: { produto: Product; arquivo: File; aoComecar: () => void }) {
  const { actions } = useCasa();
  const rotulo = useMemo(() => ({ key: "cardapio.casa.produtos.historico.foto", params: { name: produto.name } }), [produto.name]);
  const foto = useFotoDoProduto(produto, actions, rotulo);
  const comecou = useRef(false);
  const { enviar } = foto;
  useEffect(() => {
    if (comecou.current) return;
    comecou.current = true;
    void enviar(arquivo);
    aoComecar();
  }, [enviar, arquivo, aoComecar]);
  return null;
}

export function CriarProduto({ categoria, aoTrocarCategoria, aoFechar, aoCriar, arquivo, aoArquivo }: CriarProdutoProps) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { data, pagina, lojaDaLente, campos } = ctx;
  const id = useId();
  const [nome, setNomeCru] = useState(() => campos.lerRascunho(RASCUNHO_DO_NOME) ?? "");
  const [preco, setPrecoCru] = useState(() => campos.lerRascunho(RASCUNHO_DO_PRECO) ?? "");
  const setNome = (valor: string) => {
    setNomeCru(valor);
    campos.guardarRascunho(RASCUNHO_DO_NOME, valor || undefined);
  };
  const setPreco = (valor: string) => {
    setPrecoCru(valor);
    campos.guardarRascunho(RASCUNHO_DO_PRECO, valor || undefined);
  };
  const fechar = () => {
    campos.guardarRascunho(RASCUNHO_DO_NOME, undefined);
    campos.guardarRascunho(RASCUNHO_DO_PRECO, undefined);
    aoArquivo(null);
    aoFechar();
  };
  const [retorno, setRetorno] = useState<Retorno>(null);
  const [gravando, setGravando] = useState(false);
  const [envio, setEnvio] = useState<{ produto: Product; arquivo: File } | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const campoDoNome = useRef<HTMLInputElement | null>(null);

  /* A previa da foto escolhida (o endereco do arquivo morre com a escolha). */
  const previa = useMemo(() => (arquivo && typeof URL !== "undefined" && typeof URL.createObjectURL === "function" ? URL.createObjectURL(arquivo) : null), [arquivo]);
  useEffect(() => () => {
    if (previa) URL.revokeObjectURL(previa);
  }, [previa]);

  useEffect(() => {
    campoDoNome.current?.focus();
  }, []);

  const naMarca = lojaDaLente.id !== null && !lojaDaLente.todas;
  const listaDaPizza = listaDaPizzaNaCategoria(categoria?.id ?? null, data.allProducts, data.groupsById);
  const categorias = sortCategories(data.categories);

  const criar = async () => {
    if (gravando) return;
    const limpo = nome.trim();
    if (limpo.length < 2) {
      setRetorno({ tom: "erro", texto: t("cardapio.casa.produtos.criar.nomeCurto") });
      campoDoNome.current?.focus();
      return;
    }
    let centavos = 0;
    if (preco.trim()) {
      const lido = parseMoneyTyped(preco);
      if (!lido.ok) {
        setRetorno({ tom: "erro", texto: t(chaveDoErroDoDinheiro(lido.code)) });
        return;
      }
      if (lido.cents <= 0) {
        setRetorno({ tom: "erro", texto: t("cardapio.casa.comum.dinheiro.zero") });
        return;
      }
      centavos = lido.cents;
    }
    setGravando(true);
    try {
      const saida = await pagina.createProduct(categoria, limpo, centavos);
      if (!saida.ok) {
        setRetorno({ tom: "erro", texto: saida.error || t("cardapio.casa.produtos.criar.naoCriou") });
        return;
      }
      if (arquivo) setEnvio({ produto: saida.value, arquivo });
      setRetorno(
        centavos > 0
          ? { tom: "ok", texto: t("cardapio.casa.produtos.criar.criou", { nome: nomeCurto(limpo) }) }
          : { tom: "aviso", texto: t("cardapio.casa.produtos.criar.criouPausada", { nome: nomeCurto(limpo) }) },
      );
      setNome("");
      setPreco("");
      aoArquivo(null);
      aoCriar(saida.value);
      campoDoNome.current?.focus();
    } finally {
      setGravando(false);
    }
  };

  const teclar = (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      void criar();
    } else if (evento.key === "Escape") {
      evento.preventDefault();
      fechar();
    }
  };

  const rodape = (
    <>
      {retorno ? <span className={`cda-pro-criar__retorno cda-pro-criar__retorno--${retorno.tom}`}>{retorno.texto}</span> : null}
      {listaDaPizza ? (
        <span className="cda-pro-criar__sabor">
          {t("cardapio.casa.produtos.criar.comoSabor")}{" "}
          <IrPara
            rotulo={t("cardapio.casa.produtos.criar.criarComoSabor")}
            aoIr={() => {
              /* O nome digitado aqui vai junto (a linha de criacao de Sabores abre
                 com ele) e sai daqui: o rascunho, o preco e a foto escolhida nao
                 ficam esperando, ou o proximo "Novo produto" nasceria com o sabor
                 e um Enter criaria um produto repetido. */
              const termo = nome.replace(/\s+/g, " ").trim() || null;
              campos.guardarRascunho(RASCUNHO_DO_NOME, undefined);
              campos.guardarRascunho(RASCUNHO_DO_PRECO, undefined);
              aoArquivo(null);
              ctx.ir({ area: "sabores", lista: listaDaPizza }, { chegada: { veioDe: "produtos", foco: "sabores.novo", termo } });
            }}
          />
        </span>
      ) : null}
      {naMarca ? (
        <span className="cda-pro-criar__loja">
          {categoria ? t("cardapio.casa.produtos.criar.nasceNa", { loja: lojaDaLente.nome }) : t("cardapio.casa.produtos.criar.categoriaNaMarca")}
        </span>
      ) : null}
    </>
  );

  return (
    <div className="cda-pro-criar" data-inv="1.criar D1 D1.categoria-a-vista D1.praca-padrao N.criar-simples N.preco-zero">
      <LinhaDeCriacao aberta rodape={rodape}>
        <span className="cda-pro-criar__foto">
          <FotoMini tamanho={56} url={previa} nome={nome.trim() || "?"} aoArquivo={aoArquivo} rotulo={t("cardapio.casa.comum.foto.por")} />
        </span>
        <span className="cda-pro-criar__nome cdf-ctl">
          <input
            ref={campoDoNome}
            id={`${id}-nome`}
            data-campo={FOCO_DA_CRIACAO}
            type="text"
            autoComplete="off"
            value={nome}
            placeholder={t("cardapio.casa.produtos.criar.exemplo")}
            aria-label={t("cardapio.casa.produtos.criar.nome")}
            aria-invalid={retorno?.tom === "erro" && nome.trim().length < 2 ? true : undefined}
            onChange={(evento) => {
              setNome(evento.target.value);
              if (retorno?.tom === "erro") setRetorno(null);
            }}
            onKeyDown={teclar}
          />
        </span>
        <span className="cda-pro-criar__preco cdf-money cdf-money--compacto">
          <span className="cdf-ctl cdf-ctl--mono cdf-ctl--pre cdf-ctl--compacto">
            <span className="cdf-ctl__pre" aria-hidden="true">
              {moneyParts(0).symbol}
            </span>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={preco}
              aria-label={t("cardapio.casa.produtos.criar.preco")}
              onChange={(evento) => {
                setPreco(evento.target.value);
                if (retorno?.tom === "erro") setRetorno(null);
              }}
              onKeyDown={teclar}
            />
          </span>
        </span>
        <span className="cda-pro-criar__em">
          <Button
            variant="ghost"
            className="cda-pro-criar__categoria"
            aria-haspopup="menu"
            aria-expanded={ancora !== null}
            aria-label={categoria ? t("cardapio.casa.produtos.criar.emRotulo", { categoria: categoria.name }) : t("cardapio.casa.produtos.criar.semCategoria")}
            onClick={(evento) => setAncora(ancora ? null : evento.currentTarget)}
          >
            {categoria ? t("cardapio.casa.produtos.criar.em", { categoria: categoria.name }) : t("cardapio.casa.produtos.criar.semCategoria")}
          </Button>
          <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={() => setAncora(null)} rotulo={t("cardapio.casa.produtos.criar.escolherCategoria")}>
            {categorias.map((item) => (
              <ItemDoPainel
                key={item.id}
                escolhido={item.id === categoria?.id}
                aoEscolher={() => {
                  setAncora(null);
                  aoTrocarCategoria(item);
                }}
              >
                {item.isActive ? item.name : t("cardapio.casa.produtos.lote.desligada", { nome: item.name })}
              </ItemDoPainel>
            ))}
          </PainelPreso>
        </span>
        <span className="cda-pro-criar__acoes">
          <Button variant="secondary" className="cda-pro-criar__criar" state={gravando ? "loading" : "idle"} onClick={() => void criar()}>
            {t("cardapio.casa.produtos.criar.criar")}
          </Button>
          <Button variant="ghost" className="cda-pro-criar__fechar" onClick={fechar}>
            {t("cardapio.casa.comum.fechar")}
          </Button>
        </span>
      </LinhaDeCriacao>
      {envio ? <FotoDoNovo key={envio.produto.id} produto={envio.produto} arquivo={envio.arquivo} aoComecar={() => setEnvio(null)} /> : null}
    </div>
  );
}
