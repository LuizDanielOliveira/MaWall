import { useMemo, useState } from "react";
import { ChevronRight, SquareCheck, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../../lib/api";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { Button } from "../../../../../ui/components/Button";
import { CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { BuscaDoDestino } from "../../pecas/BuscaDoDestino";
import { IrPara } from "../../pecas/IrPara";
import { LoteDeOpcoes } from "./LoteDeOpcoes";
import { nomeDobrado, problemaDo, tipoDe, type OpcaoNoGrupo } from "./regras-do-grupo";
import { ICONE_DO_TIPO, useTextosDoGrupo } from "./textos-do-grupo";
import { useAvisoDeTarefa, type AvisoDeTarefa } from "./use-complementos";
import "./complementos.css";

/*
 * O MESTRE DE GRUPOS (conceito 4.5): "Ligados | Desligados", a busca de 44
 * ("Buscar grupo ou opcao"), a contagem ("36 grupos - 504 opcoes") e as
 * linhas, com a mesma altura no mesmo estado (regua 4.2, piso de 72: o nome
 * e a segunda linha em ate 2, sem cortar; a fileira e automatica, nao puxa
 * a lista pela mais alta): o icone de 16 na caixa de 32 pelo papel, o nome e
 * a segunda linha ("Opcional - ate 3 - 12 opcoes - 2 pausadas - em 9
 * produtos"). O escolhido leva o anel neutro; o problema que trava a venda
 * ganha a faixa ambar e a caixa de aviso como 3a linha (o resumo fica), e
 * so esse item cresce; o desligado fica suave e em 72. A regra vale igual
 * nos grupos comuns e nas listas de sabores. Depois dos grupos, "LISTAS DE
 * SABORES" e o pe "Os precos dos sabores ficam em Sabores". Na busca, a opcao
 * que esta em varios grupos ganha "Selecionar os 3 Catupiry" (o lote entre
 * grupos; com ele aberto, o "Aplicar" do lote e o dourado e o lider recua,
 * `aoTarefa`). A releitura de 30 s mora no palco e no celular
 * (`useReleituraDosGrupos`). Comentario sem acento (catraca de i18n).
 */

type Filtro = "ligados" | "desligados";

type LoteEntreGrupos = { chave: string; itens: readonly { grupo: string; opcao: string }[] };

export type MestreDeGruposProps = {
  grupos: readonly ModifierGroup[];
  produtosDe: (grupoId: string) => readonly Product[];
  escolhido: string | null;
  aoEscolher: (grupoId: string) => void;
  /** Avisa o palco que o lote entre grupos abriu ou fechou. */
  aoTarefa?: AvisoDeTarefa;
};

/** As opcoes da busca que estao em dois grupos ou mais (fora as listas de sabores), por nome. */
function repetidasNaBusca(grupos: readonly ModifierGroup[], termo: string): OpcaoNoGrupo[][] {
  if (!termo) return [];
  const porNome = new Map<string, OpcaoNoGrupo[]>();
  for (const grupo of grupos) {
    if (isFlavorGroup(grupo)) continue;
    for (const opcao of grupo.modifiers) {
      const chave = nomeDobrado(opcao.name);
      if (!chave.includes(termo)) continue;
      const lista = porNome.get(chave) ?? [];
      if (!lista.some((item) => item.grupo.id === grupo.id)) lista.push({ grupo, opcao });
      porNome.set(chave, lista);
    }
  }
  return [...porNome.values()].filter((lista) => lista.length > 1).slice(0, 3);
}

export function MestreDeGrupos({ grupos, produtosDe, escolhido, aoEscolher, aoTarefa }: MestreDeGruposProps) {
  const { t } = useTranslation();
  const { ir, pode } = useCasa();
  const textos = useTextosDoGrupo();
  const [filtro, setFiltro] = useState<Filtro>("ligados");
  const [busca, setBusca] = useState("");
  const [lote, setLote] = useState<LoteEntreGrupos | null>(null);
  const termo = nomeDobrado(busca);

  const doFiltro = useMemo(() => grupos.filter((grupo) => (filtro === "ligados" ? grupo.isActive : !grupo.isActive)), [grupos, filtro]);
  const achados = useMemo(
    () => (termo ? doFiltro.filter((grupo) => nomeDobrado(grupo.name).includes(termo) || grupo.modifiers.some((opcao) => nomeDobrado(opcao.name).includes(termo))) : doFiltro),
    [doFiltro, termo],
  );
  const comuns = achados.filter((grupo) => !isFlavorGroup(grupo));
  const listas = achados.filter((grupo) => isFlavorGroup(grupo));
  const repetidas = useMemo(() => (pode.editar ? repetidasNaBusca(grupos, termo) : []), [grupos, termo, pode.editar]);
  const opcoes = achados.reduce((soma, grupo) => soma + grupo.modifiers.length, 0);
  const porId = useMemo(() => new Map(grupos.map((grupo) => [grupo.id, grupo])), [grupos]);
  /* O lote le as opcoes de agora (a chave de venda e o preco mudam depois de cada acao). */
  const marcadas: OpcaoNoGrupo[] = lote
    ? lote.itens.flatMap((item) => {
        const grupo = porId.get(item.grupo);
        const opcao = grupo?.modifiers.find((candidata) => candidata.id === item.opcao);
        return grupo && opcao ? [{ grupo, opcao }] : [];
      })
    : [];
  useAvisoDeTarefa(aoTarefa, marcadas.length > 0);

  const linha = (grupo: ModifierGroup) => {
    const produtos = produtosDe(grupo.id);
    const Icone = ICONE_DO_TIPO[tipoDe(grupo)];
    const problema = textos.problema(problemaDo(grupo, produtos));
    const classes = ["cda-com-mestre__item", grupo.isActive ? "" : "cda-com-mestre__item--desligado", problema ? "cda-com-mestre__item--problema" : ""].filter(Boolean).join(" ");
    return (
      <li key={grupo.id}>
        <button type="button" className={classes} aria-current={escolhido === grupo.id ? "true" : undefined} data-grupo={grupo.id} onClick={() => aoEscolher(grupo.id)}>
          <span className="cda-com-mestre__icone" aria-hidden="true">
            <Icone size={16} />
          </span>
          <span className="cda-com-mestre__texto">
            <span className="cda-com-mestre__nome">{grupo.name}</span>
            <span className="cda-com-mestre__resumo">{grupo.isActive ? textos.resumo(grupo, produtos.length) : t("cardapio.casa.complementos.mestre.desligado")}</span>
            {/* O problema que trava a venda e a 3a linha, sem tirar o resumo; so este item passa dos 72. */}
            {problema ? (
              <span className="cda-com-mestre__problema">
                <TriangleAlert size={16} aria-hidden="true" />
                <span>{problema}</span>
              </span>
            ) : null}
          </span>
          <ChevronRight className="cda-com-mestre__seta" size={16} aria-hidden="true" />
        </button>
      </li>
    );
  };

  return (
    <div className="cda-com-mestre" role="region" aria-label={t("cardapio.casa.complementos.mestre.rotulo")}>
      <div className="cda-com-mestre__barra" data-inv="H1">
        <CasaSegmentado<Filtro>
          rotulo={t("cardapio.casa.complementos.mestre.filtro")}
          valor={filtro}
          opcoes={[
            { valor: "ligados", rotulo: t("cardapio.casa.complementos.mestre.ligados") },
            { valor: "desligados", rotulo: t("cardapio.casa.complementos.mestre.desligados") },
          ]}
          onEscolher={setFiltro}
        />
        <BuscaDoDestino
          valor={busca}
          aoMudar={setBusca}
          marcador={t("cardapio.casa.complementos.mestre.buscar")}
          rotulo={t("cardapio.casa.complementos.mestre.buscar")}
          atalho="/"
          aoConfirmar={() => {
            const primeiro = comuns[0] ?? listas[0];
            if (primeiro) aoEscolher(primeiro.id);
          }}
        />
      </div>
      <p className="cda-com-mestre__conta" data-inv="H2">
        {[t("cardapio.casa.complementos.mestre.grupos", { count: achados.length }), t("cardapio.casa.complementos.mestre.opcoes", { count: opcoes })].join(textos.separador)}
      </p>
      {repetidas.length ? (
        <div className="cda-com-mestre__repetidas" data-inv="H12 K5">
          {repetidas.map((lista) => {
            const chave = nomeDobrado(lista[0].opcao.name);
            return (
              <Button
                key={chave}
                variant="ghost"
                aria-expanded={lote?.chave === chave}
                iconLeft={<SquareCheck size={16} aria-hidden="true" />}
                onClick={() => setLote(lote?.chave === chave ? null : { chave, itens: lista.map((item) => ({ grupo: item.grupo.id, opcao: item.opcao.id })) })}
              >
                {t("cardapio.casa.complementos.mestre.selecionarOs", { count: lista.length, opcao: lista[0].opcao.name })}
              </Button>
            );
          })}
        </div>
      ) : null}
      {lote && marcadas.length ? <LoteDeOpcoes marcadas={marcadas} aoLimpar={() => setLote(null)} /> : null}
      {comuns.length ? (
        <ul className="cda-com-mestre__lista" data-inv="H3 H4" data-simetria="livre">
          {comuns.map(linha)}
        </ul>
      ) : null}
      {listas.length ? (
        <>
          <p className="cda-com-mestre__olho">{t("cardapio.casa.complementos.mestre.listasDeSabores")}</p>
          <ul className="cda-com-mestre__lista" data-simetria="livre">
            {listas.map(linha)}
          </ul>
        </>
      ) : null}
      {!achados.length ? (
        <p className="cda-com-nota" role="status">
          {termo
            ? t("cardapio.casa.complementos.mestre.nadaAchado", { termo: busca.trim() })
            : filtro === "desligados"
              ? t("cardapio.casa.complementos.mestre.nenhumDesligado")
              : t("cardapio.casa.complementos.estado.vazioTitulo")}
        </p>
      ) : null}
      <div className="cda-com-mestre__pe">
        <IrPara rotulo={t("cardapio.casa.complementos.mestre.precosEmSabores")} aoIr={() => ir({ area: "sabores" })} />
      </div>
    </div>
  );
}
