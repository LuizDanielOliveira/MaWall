import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { precoNaLoja } from "../../../model/a-partir-de";
import { formatMoney } from "../../../model/dinheiro";
import type { Change } from "../../../model/historico";
import { priceGroupOf } from "../../../model/venda";
import { CasaCampoDinheiro, CasaCampoTexto } from "../../casa-campos";
import { useCasa, useSegundaOnda, type CasaTexto } from "../../casa-contexto";
import { FaltaIsto } from "../../pecas/FaltaIsto";
import { IrPara } from "../../pecas/IrPara";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import { escreverNomeAoVivo } from "./ao-vivo";
import { CampoCategoria } from "./CampoCategoria";
import { Etiquetas } from "./Etiquetas";
import { CampoLido, DesfazerDaEntrada, LinhaDeErro } from "./pecas-do-produto";
import { avisoDaDescricao, avisosDoNome, DESCRICAO_MAX, erroDoNome, NOME_MAX, posicaoNaLoja } from "./regras-do-produto";
import {
  useCanaisDoTexto,
  useEntradaDoCampo,
  useErroDoCampo,
  useErroDoDinheiro,
  useJuntar,
  useLojasDoProduto,
  useMotivosDoProduto,
  useTraduzir,
} from "./use-produto-aberto";
import "./produto.css";

/*
 * O BLOCO NOME E PRECO do produto aberto (conceito 5.2, "O que o cliente le e
 * paga?"). So o corpo: a cabeca que gruda (o olho e a pergunta) e da pagina,
 * que desenha a mesma cabeca para os cinco blocos. Em ordem:
 *   - "Falta: categoria", o botao que nunca morre, quando o produto esta numa
 *     marca sem categoria (ele leva o foco ao campo, que acende o anel ambar);
 *   - Nome (2 a 120, contador; os avisos do iFood e da 99Food so quando
 *     passa) e Descricao (ate 500; o aviso da 99Food acima de 300);
 *   - Preco (a moeda da filial; zero recusado; com o foco, num produto de duas
 *     lojas, "Vale na Caserita e na Dom Vitorio"), ou o "a partir de" em
 *     leitura na pizza cobrada pelo sabor, com "Mudar nos sabores";
 *   - Preco de antes (maior que o de hoje; vazio ou zero limpa), tambem na
 *     pizza montada, onde "o de hoje" e o "a partir de" que a loja mostra;
 *   - Categoria (painel preso ao botao) e a Posicao real na loja, com "Mudar
 *     a ordem";
 *   - Etiquetas; o atalho escrito dos destaques da loja; a 2a onda.
 * Cada campo grava sozinho quando a pessoa sai dele, pela acao de sempre
 * (`useCardapioActions`), com o selo e o Desfazer no lugar. Sem permissao de
 * mudar, os campos viram texto.
 * Comentario sem acento (catraca de i18n).
 */

const CAMPOS_DO_NOME: readonly (keyof Change)[] = ["name"];
const CAMPOS_DA_DESCRICAO: readonly (keyof Change)[] = ["description"];
const CAMPOS_DO_PRECO: readonly (keyof Change)[] = ["priceCents"];
const CAMPOS_DO_PRECO_DE_ANTES: readonly (keyof Change)[] = ["compareAtCents"];

export default function BlocoNomeEPreco({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { pode, data } = useCasa();
  const segundaOnda = useSegundaOnda();
  const motivos = useMotivosDoProduto(produto.id);
  const preco = precoNaLoja(produto, data.groupsById);
  const faltaCategoria = motivos.some((motivo) => motivo.regra === "no-category" && motivo.nivel === "naoVende");
  if (!pode.editar) return <NomeEPrecoLido produto={produto} montado={preco.vemDasEscolhas ? preco.centavos : null} />;
  return (
    <div className="cda-ed-campos" data-inv="E1" data-simetria="livre">
      {faltaCategoria ? (
        <div className="cda-ed-campo cda-ed-campo--largo" data-inv="S3">
          <FaltaIsto rotulo={t("cardapio.casa.produto.campo.faltaCategoria")} campo={`produto.categoria:${produto.id}`} />
        </div>
      ) : null}
      <CampoNome produto={produto} />
      <CampoDescricao produto={produto} />
      {preco.vemDasEscolhas ? <PrecoMontadoLido produto={produto} centavos={preco.centavos} /> : <CampoPreco produto={produto} />}
      <CampoPrecoDeAntes produto={produto} hoje={preco.vemDasEscolhas ? preco.centavos : produto.priceCents} />
      <CampoCategoria produto={produto} />
      <LinhaDaPosicao produto={produto} />
      {produto.tags !== undefined ? <Etiquetas produto={produto} /> : null}
      <p className="cda-ed-nota cda-ed-campo--largo">
        {t("cardapio.casa.produto.campo.destaques")}{" "}
        <LinkParaFora id="pecaTambem" rotulo={t("cardapio.casa.produto.campo.destaquesLink")} inv="12.peca V7.peca-tambem" />
      </p>
      {segundaOnda ? (
        <div className="cda-ed-campo cda-ed-campo--largo">
          <SegundaOnda rotulo={t("cardapio.casa.produto.campo.alergenos")} selo={t("cardapio.casa.comum.segundaOnda")} />
        </div>
      ) : null}
    </div>
  );
}

/* ---------- nome ---------- */

function CampoNome({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const traduzir = useTraduzir();
  const canais = useCanaisDoTexto(produto);
  const textos = useTextosDoCampo();
  const { gravacao, gravar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "name"), `produto:${produto.id}:name`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DO_NOME);
  const [erro, setErro] = useState<CasaTexto | null>(null);
  /* O nome ao vivo da cabeca vale enquanto o campo esta na tela. */
  useEffect(() => () => escreverNomeAoVivo(produto.id, null), [produto.id]);
  const avisos = (rascunho: string) => {
    const lista = avisosDoNome(rascunho, canais).map(traduzir).filter(Boolean);
    return lista.length ? lista.join(" ") : null;
  };
  return (
    <div className="cda-ed-campo cda-ed-campo--largo" data-inv="1.nome E1.nome.minimo C2">
      <CasaCampoTexto
        rotulo={t("cardapio.casa.produto.campo.nome")}
        valor={produto.name}
        max={NOME_MAX}
        textos={textos}
        gravacao={gravacao}
        chave={`produto.nome:${produto.id}`}
        aviso={avisos}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
        aoDigitar={(rascunho) => {
          escreverNomeAoVivo(produto.id, rascunho);
          if (erro) setErro(null);
        }}
        onGravar={(valor) => {
          const problema = erroDoNome(valor);
          setErro(problema);
          if (problema) return;
          const antes = produto.name;
          void gravar(
            () => actions.setField(produto, "name", { name: valor }, { key: "cardapio.casa.produto.historico.nome", params: { from: antes, to: valor, name: valor } }),
            () => !actions.isPending(produto.id),
          );
        }}
      />
      <LinhaDeErro texto={traduzir(erro)} />
    </div>
  );
}

/* ---------- descricao ---------- */

function CampoDescricao({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const traduzir = useTraduzir();
  const canais = useCanaisDoTexto(produto);
  const textos = useTextosDoCampo();
  const { gravacao, gravar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "description"), `produto:${produto.id}:description`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DA_DESCRICAO);
  return (
    <div className="cda-ed-campo cda-ed-campo--largo" data-inv="1.descricao O1">
      <CasaCampoTexto
        rotulo={t("cardapio.casa.produto.campo.descricao")}
        valor={produto.description ?? ""}
        max={DESCRICAO_MAX}
        linhas={3}
        textos={textos}
        gravacao={gravacao}
        chave={`produto.descricao:${produto.id}`}
        aviso={(rascunho) => traduzir(avisoDaDescricao(rascunho, canais))}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
        onGravar={(valor) => {
          void gravar(
            () =>
              valor
                ? actions.setDescription(produto, valor)
                : actions.setField(produto, "description", { description: null }, { key: "cardapio.history.description", params: { name: produto.name } }),
            () => !actions.isPending(produto.id),
          );
        }}
      />
    </div>
  );
}

/* ---------- preco ---------- */

function CampoPreco({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const juntar = useJuntar();
  const erroDe = useErroDoDinheiro();
  const lojas = useLojasDoProduto(produto);
  const textos = useTextosDoCampo();
  const { gravacao, gravar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "price"), `produto:${produto.id}:price`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DO_PRECO);
  const [comFoco, setComFoco] = useState(false);
  /* Com o foco, num produto de duas lojas ou mais, o campo diz onde vale (F7). */
  const ajuda =
    comFoco && lojas.nomes.length >= 2
      ? t("cardapio.casa.produto.campo.precoValeNas", {
          lojas: juntar(lojas.nomes.map((loja) => t("cardapio.casa.produto.cabeca.naLoja", { loja }))),
        })
      : undefined;
  return (
    <div
      className="cda-ed-campo"
      data-inv="F1 E1.preco.formato F7"
      onFocus={() => setComFoco(true)}
      onBlur={(evento) => {
        if (!evento.currentTarget.contains(evento.relatedTarget as Node | null)) setComFoco(false);
      }}
    >
      <CasaCampoDinheiro
        rotulo={t("cardapio.casa.produto.campo.preco")}
        centavos={produto.priceCents}
        zero="recusa"
        textos={textos}
        gravacao={gravacao}
        erroDe={erroDe}
        ajuda={ajuda}
        chave={`produto.preco:${produto.id}`}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
        onGravar={(centavos) => {
          if (centavos === null) return;
          void gravar(() => actions.setPrice(produto, centavos), () => !actions.isPending(produto.id));
        }}
      />
    </div>
  );
}

/**
 * A pizza cobrada pelo sabor: o preco e o "a partir de" da loja, em leitura,
 * e muda nos sabores (Sabores, na lista desta pizza). Nunca "R$ 0,00".
 */
function PrecoMontadoLido({ produto, centavos }: { produto: Product; centavos: number }) {
  const { t } = useTranslation();
  const { data, ir } = useCasa();
  const lista =
    priceGroupOf(produto, data.groupsById)?.id ??
    (produto.modifierGroups ?? [])
      .map((vinculo) => data.groupsById.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId))
      .find((grupo) => grupo && isFlavorGroup(grupo))?.id ??
    null;
  return (
    <div className="cda-ed-campo" data-inv="F1">
      <span className="cdf-field__label">{t("cardapio.casa.produto.campo.preco")}</span>
      <p className="cda-ed-montado">
        <span className="cda-ed-montado__de">{t("cardapio.casa.comum.aPartirDe")}</span>{" "}
        <span className="cda-ed-montado__valor">{formatMoney(centavos)}</span>
      </p>
      <p className="cda-ed-ajuda">
        {t("cardapio.casa.produto.campo.precoMontadoAjuda")}{" "}
        <IrPara
          rotulo={t("cardapio.casa.produto.campo.mudarNosSabores")}
          aoIr={() => ir({ area: "sabores", lista }, { chegada: { doProduto: produto.id } })}
        />
      </p>
    </div>
  );
}

/* ---------- preco de antes ---------- */

/**
 * O preco de antes (o riscado da loja), tambem na pizza cobrada pelo sabor
 * (conceito 4.3, "Preco: a partir de R$ 60,90   Preco de antes"). `hoje` e o
 * preco que a loja mostra no cartao: o do produto, ou o "a partir de" na pizza
 * montada (a loja so risca acima dele, `antesNaLoja`).
 */
function CampoPrecoDeAntes({ produto, hoje }: { produto: Product; hoje: number }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const erroDe = useErroDoDinheiro();
  const textos = useTextosDoCampo();
  const { gravacao, gravar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "before"), `produto:${produto.id}:before`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DO_PRECO_DE_ANTES);
  const [erro, setErro] = useState<string | null>(null);
  const gravarAntes = (centavos: number | null) =>
    void gravar(
      () =>
        actions.setField(produto, "before", { compareAtCents: centavos }, { key: "cardapio.casa.produto.historico.precoAntes", params: { name: produto.name } }),
      () => !actions.isPending(produto.id),
    );
  return (
    <div
      className="cda-ed-campo"
      data-inv="1.preco-antes F2 E1.preco-antes.vazio-limpa E1.preco-antes.maior E1.preco-antes.riscado"
      onFocus={() => setErro(null)}
    >
      <CasaCampoDinheiro
        rotulo={t("cardapio.casa.produto.campo.precoAntes")}
        centavos={produto.compareAtCents ?? null}
        permitirVazio
        zero="aceita"
        textos={textos}
        gravacao={gravacao}
        erroDe={erroDe}
        ajuda={t("cardapio.casa.produto.campo.precoAntesAjuda")}
        chave={`produto.precoAntes:${produto.id}`}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
        onGravar={(centavos) => {
          /* Vazio ou zero limpa o riscado; o de antes precisa ser maior que o de hoje. */
          if (centavos === null || centavos === 0) {
            setErro(null);
            if ((produto.compareAtCents ?? null) !== null) gravarAntes(null);
            return;
          }
          if (centavos <= hoje) {
            setErro(t("cardapio.casa.produto.campo.precoAntesMaior", { preco: formatMoney(hoje) }));
            return;
          }
          setErro(null);
          gravarAntes(centavos);
        }}
      />
      <LinhaDeErro texto={erro} />
    </div>
  );
}

/* ---------- posicao ---------- */

function LinhaDaPosicao({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { data, pode, ir } = useCasa();
  const posicao = posicaoNaLoja(produto, data.allProducts, data.allCategories);
  if (!posicao) return null;
  return (
    <div className="cda-ed-campo cda-ed-posicao" data-inv="7.posicao">
      <p className="cda-ed-ajuda">
        {posicao.tipo === "na-loja"
          ? t("cardapio.casa.produto.campo.posicao", { posicao: posicao.posicao, total: posicao.total, categoria: posicao.categoria })
          : t("cardapio.casa.produto.campo.posicaoFora")}
        {pode.editar && produto.categoryId ? (
          <>
            {" "}
            <span aria-hidden="true">{t("cardapio.casa.comum.separador")}</span>{" "}
            <IrPara
              rotulo={t("cardapio.casa.produto.campo.mudarOrdem")}
              aoIr={() => ir({ pagina: "ordem", produto: null, bloco: null, categoria: produto.categoryId })}
            />
          </>
        ) : null}
      </p>
    </div>
  );
}

/* ---------- so leitura ---------- */

function NomeEPrecoLido({ produto, montado }: { produto: Product; montado: number | null }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const categoria = (produto.categoryId ? data.allCategories.find((item) => item.id === produto.categoryId)?.name : null) ?? null;
  const etiquetas = produto.tags ?? [];
  return (
    <div className="cda-ed-campos" data-inv="E1" data-simetria="livre">
      <div className="cda-ed-campo cda-ed-campo--largo" data-inv="1.nome C2">
        <CampoLido rotulo={t("cardapio.casa.produto.campo.nome")}>{produto.name}</CampoLido>
      </div>
      {produto.description?.trim() ? (
        <div className="cda-ed-campo cda-ed-campo--largo" data-inv="1.descricao O1">
          <CampoLido rotulo={t("cardapio.casa.produto.campo.descricao")}>{produto.description}</CampoLido>
        </div>
      ) : null}
      <div className="cda-ed-campo" data-inv="F1">
        <CampoLido rotulo={t("cardapio.casa.produto.campo.preco")}>
          {montado !== null ? `${t("cardapio.casa.comum.aPartirDe")} ${formatMoney(montado)}` : formatMoney(produto.priceCents)}
        </CampoLido>
      </div>
      {typeof produto.compareAtCents === "number" && produto.compareAtCents > 0 ? (
        <div className="cda-ed-campo" data-inv="1.preco-antes F2">
          <CampoLido rotulo={t("cardapio.casa.produto.campo.precoAntes")}>{formatMoney(produto.compareAtCents)}</CampoLido>
        </div>
      ) : null}
      <div className="cda-ed-campo" data-inv="1.categoria">
        <CampoLido rotulo={t("cardapio.casa.produto.campo.categoria")}>{categoria ?? t("cardapio.casa.produto.campo.categoriaSem")}</CampoLido>
      </div>
      <LinhaDaPosicao produto={produto} />
      {etiquetas.length ? (
        <div className="cda-ed-campo cda-ed-campo--largo" data-inv="1.etiquetas O2">
          <CampoLido rotulo={t("cardapio.casa.produto.campo.etiquetas")}>{etiquetas.join(` ${t("cardapio.casa.comum.separador")} `)}</CampoLido>
        </div>
      ) : null}
    </div>
  );
}
