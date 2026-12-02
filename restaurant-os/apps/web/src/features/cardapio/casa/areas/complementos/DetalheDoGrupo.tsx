import { useId, useRef, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { semMovimento } from "../../movimento/voo";
import { ChaveDeVenda } from "../../pecas/ChaveDeVenda";
import { IrPara } from "../../pecas/IrPara";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacaoDoCampo } from "../../use-gravacao";
import { BlocoCanaisDoGrupo } from "./BlocoCanaisDoGrupo";
import { BlocoOpcoes } from "./BlocoOpcoes";
import { BlocoProdutosDoGrupo } from "./BlocoProdutosDoGrupo";
import { BlocoRegra } from "./BlocoRegra";
import { useAcoesDeComplementos, type AvisoDeTarefa } from "./use-complementos";
import "./complementos.css";

/*
 * O DETALHE DO GRUPO (conceito 4.5): um grupo por vez, numa rolagem so, com
 * as cabecas de bloco que grudam e sem fileira de abas. A cabeca: o nome
 * (Space Grotesk 22/600), a chave "Ligado" (a palavra sozinha, verde forte) e
 * "Mudar aqui muda nos 14 produtos. Ver os 14", que rola ate PRODUTOS. Os
 * blocos: REGRA, OPCOES, PRODUTOS e CANAIS; no fim, o lugar de 2a onda
 * "Excluir grupo ou opcao". Vindo de "Mudar a regra em Complementos" (o
 * produto aberto), a cabeca leva "Voltar a Pizza Tradicional Grande" (o sinal
 * de voltar mora no texto, como em todo voltar da casa: sem icone de seta
 * junto, que faria duas setas).
 * Comentario sem acento (catraca de i18n).
 */

export type DetalheDoGrupoProps = {
  grupo: ModifierGroup;
  produtos: readonly Product[];
  gruposDaLoja: readonly ModifierGroup[];
  /** "Complementos", a 1366 (o detalhe por cima do mestre). */
  voltar?: ReactNode;
  /** Avisa o palco que uma tarefa local do detalhe (o lote de OPCOES, o painel de PRODUTOS) abriu ou fechou. */
  aoTarefa?: AvisoDeTarefa;
};

export function DetalheDoGrupo({ grupo, produtos, gruposDaLoja, voltar, aoTarefa }: DetalheDoGrupoProps) {
  const { t } = useTranslation();
  const { pode, abrirProduto, chegada } = useCasa();
  const acoes = useAcoesDeComplementos();
  const id = useId();
  const blocoDosProdutos = useRef<HTMLDivElement | null>(null);
  const chave = useGravacaoDoCampo(acoes.errorOf("group", grupo.id, "active"), `catalogo:group:${grupo.id}:active`);
  /* Vindo do produto ("Mudar a regra em Complementos"): a volta aparece no grupo que o produto usa. */
  const volta = chegada.doProduto;
  const produtoDaVolta = volta ? (produtos.find((produto) => produto.id === volta) ?? null) : null;
  const erroDaChave = chave.gravacao?.estado === "erro" ? (chave.gravacao.mensagem ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : null;
  /* A chave da casa (conceito 4.5: "Ligado" sozinho em verde forte; 136 x 44, B 14/700). */
  const desligado = t("cardapio.casa.complementos.detalhe.desligado");
  const rotulosDaChave = {
    vendendo: t("cardapio.casa.complementos.detalhe.ligado"),
    pausado: desligado,
    naoVende: desligado,
    vender: t("cardapio.casa.complementos.detalhe.ligar", { nome: grupo.name }),
  };

  const verOsProdutos = () => {
    const alvo = blocoDosProdutos.current;
    if (!alvo) return;
    alvo.scrollIntoView({ block: "start", behavior: semMovimento() ? "auto" : "smooth" });
    alvo.querySelector<HTMLElement>(".cda-com-produto__nome, button")?.focus({ preventScroll: true });
  };

  return (
    <article className="cda-com-detalhe" aria-labelledby={`${id}-nome`} data-grupo={grupo.id}>
      <header className="cda-com-detalhe__cabeca" data-inv="H4 H13 H13.muda-em-todos 4.grupo">
        {voltar || produtoDaVolta ? (
          <div className="cda-com-detalhe__voltas">
            {voltar}
            {produtoDaVolta ? (
              <Button variant="ghost" onClick={() => abrirProduto(produtoDaVolta.id, { bloco: "complementos" })}>
                {t("cardapio.casa.complementos.detalhe.voltarAoProduto", { produto: nomeCurto(produtoDaVolta.name) })}
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="cda-com-detalhe__topo">
          <h3 id={`${id}-nome`} className="cda-com-detalhe__nome">
            {grupo.name}
          </h3>
          {pode.editar ? (
            <span className="cda-com-detalhe__chave">
              <ChaveDeVenda
                nome={grupo.name}
                ligado={grupo.isActive}
                modo="sozinha"
                gravacao={chave.gravacao}
                rotulos={rotulosDaChave}
                aoTrocar={(ligado) => {
                  void chave.gravar(
                    () =>
                      acoes.mudarGrupo(grupo, { isActive: ligado }, "active", {
                        key: ligado ? "cardapio.casa.complementos.historico.grupoLigado" : "cardapio.casa.complementos.historico.grupoDesligado",
                        params: { name: grupo.name },
                      }),
                    () => !acoes.isPending(grupo.id),
                  );
                }}
              />
            </span>
          ) : (
            <span className={grupo.isActive ? "cda-com-detalhe__estado cda-com-detalhe__estado--ligado" : "cda-com-detalhe__estado"}>
              {grupo.isActive ? t("cardapio.casa.complementos.detalhe.ligado") : t("cardapio.casa.complementos.detalhe.desligado")}
            </span>
          )}
        </div>
        <p className="cda-com-detalhe__muda">
          <span>{produtos.length ? t("cardapio.casa.complementos.detalhe.mudaEm", { count: produtos.length }) : t("cardapio.casa.complementos.detalhe.mudaEmNenhum")}</span>
          {produtos.length ? (
            <span className="cda-com-ir">
              <IrPara rotulo={t("cardapio.casa.complementos.detalhe.verOs", { count: produtos.length })} aoIr={verOsProdutos} />
            </span>
          ) : null}
        </p>
        {!grupo.isActive ? <p className="cda-com-nota">{t("cardapio.casa.complementos.mestre.desligado")}</p> : null}
        {erroDaChave ? (
          <p className="cda-com-erro cda-com-erro--tentavel" role="alert">
            <span>{erroDaChave}</span>
            <button type="button" className="cdf-field__retry cda-com-tentar" onClick={chave.tentar}>
              <RefreshCw size={16} aria-hidden="true" />
              {t("cardapio.casa.comum.tentarDeNovo")}
            </button>
          </p>
        ) : null}
      </header>
      {/* Cada bloco tem a altura do que diz e nao se compara com os outros
          ("propria"), mas o que esta dentro dele continua conferido pela regua
          de simetria (as linhas de produto, as frases, a REGRA). */}
      <div className="cda-com-detalhe__bloco" data-simetria="propria">
        <BlocoRegra grupo={grupo} />
      </div>
      <div className="cda-com-detalhe__bloco" data-simetria="propria">
        <BlocoOpcoes grupo={grupo} gruposDaLoja={gruposDaLoja} aoTarefa={aoTarefa} />
      </div>
      <div className="cda-com-detalhe__bloco" data-simetria="propria">
        <BlocoProdutosDoGrupo ref={blocoDosProdutos} grupo={grupo} produtos={produtos} aoTarefa={aoTarefa} />
      </div>
      <div className="cda-com-detalhe__bloco" data-simetria="propria">
        <BlocoCanaisDoGrupo grupo={grupo} produtos={produtos} />
      </div>
      <SegundaOnda rotulo={t("cardapio.casa.complementos.segundaOnda.excluir")} selo={t("cardapio.casa.comum.segundaOnda")} />
    </article>
  );
}
