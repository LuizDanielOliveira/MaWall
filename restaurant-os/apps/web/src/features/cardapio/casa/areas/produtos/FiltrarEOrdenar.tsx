import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ProductType } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { Toggle } from "../../../../../ui/components/Toggle";
import { sortCategories } from "../../../model/agrupar";
import { CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { ORDENS_DA_CASA } from "../../casa-rota";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import {
  filtroDoEndereco,
  painelComOEndereco,
  SEM_CATEGORIA,
  SEM_FILTROS,
  SEM_PRACA,
  type FaltaDoFiltro,
  type FiltroLigado,
  type FiltrosDoPainel,
  type VendaDoProduto,
} from "./filtros";
import { ROTULO_DA_FALTA, ROTULO_DA_FOTO, ROTULO_DA_ORDEM, ROTULO_DA_VENDA, ROTULO_DAS_ESCOLHAS, ROTULO_DO_TIPO, TITULO_DO_FILTRO } from "./textos";
import type { ListaDeProdutos } from "./use-produtos";

/*
 * "FILTRAR E ORDENAR" (conceito 4.2): o painel preso ao botao, variante
 * cartao de 560, com a altura ate a do palco e rolagem por dentro. Nove grupos
 * e oito ordens; os itens com a seta (Ordem, O que falta, Praca, Categoria e
 * Marca) abrem a lista no proprio painel, com "Filtros" para voltar. No pe,
 * "Limpar tudo" e, no prototipo, o lugar de "Exportar o cardapio" (2a onda).
 * A ordem vai ao endereco (`?ordem=`); o resto e da tela. O filtro que chega
 * pelo endereco (o "nome longo" do cartao de Canais; "Sem ficha tecnica" e
 * "Sem custo" do "Ver os 23" do Inicio) aparece ligado e, desligado ou
 * trocado aqui, sai do endereco tambem.
 * Comentario sem acento (catraca de i18n).
 */

type Vista = "filtros" | "ordem" | "falta" | "praca" | "categoria" | "marca";

const QUALQUER = "qualquer";
type Qualquer = typeof QUALQUER;

const VENDAS: readonly VendaDoProduto[] = ["vendendo", "pausado", "naoVende"];
const FALTAS: readonly FaltaDoFiltro[] = ["naoVende", "confira", "completar", "semCusto", "semFicha", "semCodigo"];
const TIPOS: readonly ProductType[] = ["SIMPLE", "COMBO", "SERVICE"];

export type FiltrarEOrdenarProps = {
  ancora: HTMLElement | null;
  aberto: boolean;
  aoFechar: () => void;
  painel: FiltrosDoPainel;
  aoMudar: (filtros: FiltrosDoPainel) => void;
  lista: ListaDeProdutos;
};

/** A linha que abre uma lista no proprio painel: o titulo e, a direita, o que esta escolhido. */
function LinhaQueAbre({ titulo, valor, aoAbrir }: { titulo: string; valor: string; aoAbrir: () => void }) {
  return (
    <button type="button" className="cda-pro-painel__abre" onClick={aoAbrir}>
      <span className="cda-pro-painel__titulo">{titulo}</span>
      <span className="cda-pro-painel__valor">{valor}</span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

function Grupo({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="cda-pro-painel__grupo">
      <span className="cda-pro-painel__titulo">{titulo}</span>
      {children}
    </div>
  );
}

export function FiltrarEOrdenar({ ancora, aberto, aoFechar, painel, aoMudar, lista }: FiltrarEOrdenarProps) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { data, lugar } = ctx;
  const [vista, setVista] = useState<Vista>("filtros");
  /* Fechou: na proxima vez abre nos filtros. */
  useEffect(() => {
    if (!aberto) setVista("filtros");
  }, [aberto]);

  const filtros = painelComOEndereco(painel, lugar.filtro);
  const mudar = (parcial: Partial<FiltrosDoPainel>) => aoMudar({ ...painel, ...parcial });
  const qualquer = t("cardapio.casa.produtos.painel.qualquer");
  const voltar = () => setVista("filtros");

  const nomeDaPraca = (id: string | null) =>
    id === null ? qualquer : id === SEM_PRACA ? t("cardapio.casa.produtos.praca.sem") : (data.stations.find((praca) => praca.id === id)?.name ?? qualquer);
  const nomeDaCategoria = (id: string | null) =>
    id === null
      ? qualquer
      : id === SEM_CATEGORIA
        ? t("cardapio.casa.produtos.categoria.sem")
        : (data.allCategories.find((categoria) => categoria.id === id)?.name ?? qualquer);
  const nomeDaMarca = (id: string | null) => (id === null ? qualquer : (data.lens.brands.find((marca) => marca.id === id)?.name ?? qualquer));

  /* O filtro que veio pelo endereco (`filtroDoEndereco`): desligado aqui, sai do endereco tambem. */
  const doEndereco = filtroDoEndereco(lugar.filtro);
  const soltarDoEndereco = (chave: FiltroLigado) => {
    if (doEndereco === chave) ctx.ir({ filtro: null }, { modo: "replace" });
  };
  const limparTudo = () => {
    aoMudar(SEM_FILTROS);
    if (doEndereco || lugar.ordem !== "loja") ctx.ir({ filtro: doEndereco ? null : lugar.filtro, ordem: "loja" }, { modo: "replace" });
  };

  let corpo: ReactNode;
  if (vista === "filtros") {
    corpo = (
      <>
        <div className="cda-pro-painel__grupos">
          <LinhaQueAbre titulo={t("cardapio.casa.produtos.painel.ordem")} valor={t(ROTULO_DA_ORDEM[lugar.ordem])} aoAbrir={() => setVista("ordem")} />
          <Grupo titulo={t(TITULO_DO_FILTRO.venda)}>
            <CasaSegmentado<VendaDoProduto | Qualquer>
              rotulo={t(TITULO_DO_FILTRO.venda)}
              opcoes={[{ valor: QUALQUER, rotulo: qualquer }, ...VENDAS.map((venda) => ({ valor: venda, rotulo: t(ROTULO_DA_VENDA[venda]) }))]}
              valor={filtros.venda ?? QUALQUER}
              onEscolher={(valor) => mudar({ venda: valor === QUALQUER ? null : valor })}
            />
          </Grupo>
          <LinhaQueAbre
            titulo={t(TITULO_DO_FILTRO.falta)}
            valor={filtros.falta ? t(ROTULO_DA_FALTA[filtros.falta]) : qualquer}
            aoAbrir={() => setVista("falta")}
          />
          <Grupo titulo={t(TITULO_DO_FILTRO.foto)}>
            <CasaSegmentado<"com" | "sem" | Qualquer>
              rotulo={t(TITULO_DO_FILTRO.foto)}
              opcoes={[
                { valor: QUALQUER, rotulo: qualquer },
                { valor: "com", rotulo: t(ROTULO_DA_FOTO.com) },
                { valor: "sem", rotulo: t(ROTULO_DA_FOTO.sem) },
              ]}
              valor={filtros.foto ?? QUALQUER}
              onEscolher={(valor) => mudar({ foto: valor === QUALQUER ? null : valor })}
            />
          </Grupo>
          <Grupo titulo={t(TITULO_DO_FILTRO.tipo)}>
            <CasaSegmentado<ProductType | Qualquer>
              rotulo={t(TITULO_DO_FILTRO.tipo)}
              opcoes={[{ valor: QUALQUER, rotulo: qualquer }, ...TIPOS.map((tipo) => ({ valor: tipo, rotulo: t(ROTULO_DO_TIPO[tipo]) }))]}
              valor={filtros.tipo ?? QUALQUER}
              onEscolher={(valor) => mudar({ tipo: valor === QUALQUER ? null : valor })}
            />
          </Grupo>
          <LinhaQueAbre titulo={t(TITULO_DO_FILTRO.praca)} valor={nomeDaPraca(filtros.praca)} aoAbrir={() => setVista("praca")} />
          <LinhaQueAbre titulo={t(TITULO_DO_FILTRO.categoria)} valor={nomeDaCategoria(filtros.categoria)} aoAbrir={() => setVista("categoria")} />
          <Grupo titulo={t(TITULO_DO_FILTRO.escolhas)}>
            <CasaSegmentado<"com" | "sem" | Qualquer>
              rotulo={t(TITULO_DO_FILTRO.escolhas)}
              opcoes={[
                { valor: QUALQUER, rotulo: qualquer },
                { valor: "com", rotulo: t(ROTULO_DAS_ESCOLHAS.com) },
                { valor: "sem", rotulo: t(ROTULO_DAS_ESCOLHAS.sem) },
              ]}
              valor={filtros.escolhas ?? QUALQUER}
              onEscolher={(valor) => mudar({ escolhas: valor === QUALQUER ? null : valor })}
            />
          </Grupo>
          <div className="cda-pro-painel__chave">
            <Toggle
              checked={filtros.nomeLongo}
              label={t(TITULO_DO_FILTRO.nomeLongo)}
              onChange={(ligado) => {
                mudar({ nomeLongo: ligado });
                if (!ligado) soltarDoEndereco("nomeLongo");
              }}
            />
          </div>
          {lista.todasAsMarcas ? (
            <LinhaQueAbre titulo={t(TITULO_DO_FILTRO.marca)} valor={nomeDaMarca(filtros.marca)} aoAbrir={() => setVista("marca")} />
          ) : null}
        </div>
        <div className="cda-pro-painel__pe">
          <Button variant="ghost" className="cda-pro-painel__limpar" data-inv="A5" onClick={limparTudo}>
            {t("cardapio.casa.produtos.painel.limparTudo")}
          </Button>
          <SegundaOnda rotulo={t("cardapio.casa.produtos.painel.exportar")} selo={t("cardapio.casa.comum.segundaOnda")} />
        </div>
      </>
    );
  } else {
    const itens: { id: string; rotulo: string; escolhido: boolean; escolher: () => void }[] = [];
    let titulo: string;
    if (vista === "ordem") {
      titulo = t("cardapio.casa.produtos.painel.ordem");
      for (const ordem of ORDENS_DA_CASA) {
        itens.push({
          id: ordem,
          rotulo: t(ROTULO_DA_ORDEM[ordem]),
          escolhido: lugar.ordem === ordem,
          escolher: () => ctx.ir({ ordem }, { modo: "replace" }),
        });
      }
    } else if (vista === "falta") {
      titulo = t(TITULO_DO_FILTRO.falta);
      /* Trocar a falta solta a que veio pelo endereco ("Ver os 23" do Inicio); senao ela venceria a escolha. */
      const escolherFalta = (falta: FaltaDoFiltro | null) => {
        mudar({ falta });
        soltarDoEndereco("falta");
      };
      itens.push({ id: QUALQUER, rotulo: qualquer, escolhido: filtros.falta === null, escolher: () => escolherFalta(null) });
      /* "Sem ficha tecnica" so existe quando a filial tem insumos (a conta da prontidao); a que chegou pelo endereco fica a vista. */
      for (const falta of FALTAS.filter((item) => item !== "semFicha" || ctx.prontidao.temInsumos || filtros.falta === "semFicha")) {
        itens.push({ id: falta, rotulo: t(ROTULO_DA_FALTA[falta]), escolhido: filtros.falta === falta, escolher: () => escolherFalta(falta) });
      }
    } else if (vista === "praca") {
      titulo = t(TITULO_DO_FILTRO.praca);
      itens.push({ id: QUALQUER, rotulo: qualquer, escolhido: filtros.praca === null, escolher: () => mudar({ praca: null }) });
      itens.push({ id: SEM_PRACA, rotulo: nomeDaPraca(SEM_PRACA), escolhido: filtros.praca === SEM_PRACA, escolher: () => mudar({ praca: SEM_PRACA }) });
      for (const praca of [...data.stations].sort((a, b) => a.sortOrder - b.sortOrder)) {
        itens.push({ id: praca.id, rotulo: praca.name, escolhido: filtros.praca === praca.id, escolher: () => mudar({ praca: praca.id }) });
      }
    } else if (vista === "categoria") {
      titulo = t(TITULO_DO_FILTRO.categoria);
      itens.push({ id: QUALQUER, rotulo: qualquer, escolhido: filtros.categoria === null, escolher: () => mudar({ categoria: null }) });
      itens.push({
        id: SEM_CATEGORIA,
        rotulo: nomeDaCategoria(SEM_CATEGORIA),
        escolhido: filtros.categoria === SEM_CATEGORIA,
        escolher: () => mudar({ categoria: SEM_CATEGORIA }),
      });
      for (const categoria of sortCategories(data.categories)) {
        itens.push({
          id: categoria.id,
          rotulo: categoria.name,
          escolhido: filtros.categoria === categoria.id,
          escolher: () => mudar({ categoria: categoria.id }),
        });
      }
    } else {
      titulo = t(TITULO_DO_FILTRO.marca);
      itens.push({ id: QUALQUER, rotulo: qualquer, escolhido: filtros.marca === null, escolher: () => mudar({ marca: null }) });
      for (const marca of data.lens.brands) {
        itens.push({ id: marca.id, rotulo: marca.name, escolhido: filtros.marca === marca.id, escolher: () => mudar({ marca: marca.id }) });
      }
    }
    corpo = (
      <>
        <div className="cda-pro-painel__cabeca">
          <Button variant="ghost" className="cda-pro-painel__voltar" iconLeft={<ChevronLeft size={16} aria-hidden="true" />} onClick={voltar}>
            {t("cardapio.casa.produtos.painel.voltar")}
          </Button>
          <span className="cda-pro-painel__titulo">{titulo}</span>
        </div>
        <div className="cda-pro-painel__lista" role="menu" aria-label={titulo}>
          {itens.map((item) => (
            <ItemDoPainel
              key={item.id}
              escolhido={item.escolhido}
              aoEscolher={() => {
                item.escolher();
                voltar();
              }}
            >
              {item.rotulo}
            </ItemDoPainel>
          ))}
        </div>
      </>
    );
  }

  return (
    <PainelPreso ancora={ancora} aberto={aberto} aoFechar={aoFechar} variante="cartao" rotulo={t("cardapio.casa.produtos.painel.rotulo")}>
      <div className="cda-pro-painel" data-inv="A3 A4 T1.sem-codigo">
        {corpo}
      </div>
    </PainelPreso>
  );
}
