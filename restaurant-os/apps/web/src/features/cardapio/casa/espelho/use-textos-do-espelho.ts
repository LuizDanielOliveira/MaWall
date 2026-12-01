import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { EspelhoTextos } from "./EspelhoLoja";

/*
 * OS TEXTOS DO ESPELHO pela traducao do painel (`cardapio.espelho.*`). A
 * loja escreve as mesmas frases em portugues fixo (apps/menu, `ps` de
 * product-steps.ts e strings-catalog.ts); aqui elas passam pelo catalogo para
 * o painel em ingles nao misturar linguas. `tempo` e a promessa de entrega da
 * loja ("30-50 min"); sem ela o celular nao mostra o relogio.
 * Comentario sem acento (catraca de i18n).
 */
export function useTextosDoEspelho(tempo?: { de: number; ate: number } | null): EspelhoTextos {
  const { t, i18n } = useTranslation();
  const idioma = i18n.language;
  const de = tempo?.de;
  const ate = tempo?.ate;
  return useMemo(() => {
    const k = (chave: string, params?: Record<string, unknown>) => t(`cardapio.espelho.${chave}`, params);
    const minusculo = (texto: string) => texto.toLocaleLowerCase(idioma);
    return {
      rotulo: k("rotulo"),
      aberto: k("aberto"),
      tempo: typeof de === "number" && typeof ate === "number" ? k("tempo", { de, ate }) : "",
      buscar: k("buscar"),
      aPartirDe: k("aPartirDe"),
      esgotado: k("esgotado"),
      economize: (valor) => k("economize", { valor }),
      off: (n) => k("off", { n }),
      maisPedido: k("maisPedido"),
      novo: k("novo"),
      sabores: (count) => k("sabores", { count }),
      ofertas: (count) => k("ofertas", { count }),
      ofertasDica: k("ofertasDica"),
      verTodos: k("verTodos"),
      verTodosMetades: k("verTodosMetades"),
      verTodosUma: k("verTodosUma"),
      monteChip: k("monteChip"),
      monteTitulo: k("monteTitulo"),
      monteDica: k("monteDica"),
      monteDicaBroto: k("monteDicaBroto"),
      monteIr: k("monteIr"),
      tocarFoto: k("tocarFoto"),
      tocarPreco: k("tocarPreco"),
      tocarProduto: k("tocarProduto"),
      tocarGrupo: k("tocarGrupo"),
      tocarOpcao: k("tocarOpcao"),
      voltar: k("voltar"),
      etapas: k("etapas"),
      nomesDasEtapas: {
        pizzaN: (n) => k("etapa.pizzaN", { n }),
        pizzaGrande: k("etapa.pizzaGrande"),
        pizzaBroto: k("etapa.pizzaBroto"),
        pizza: k("etapa.pizza"),
        brotoDoce: k("etapa.brotoDoce"),
        pizzaDoce: k("etapa.pizzaDoce"),
        refrigerante: k("etapa.refrigerante"),
        bebida: k("etapa.bebida"),
        borda: k("etapa.borda"),
      },
      escolher: k("escolher"),
      obrigatorio: k("obrigatorio"),
      opcional: k("opcional"),
      incluso: k("incluso"),
      gratis: k("gratis"),
      esgotadoHoje: k("esgotadoHoje"),
      primeira: k("primeira"),
      segunda: k("segunda"),
      saboresDa: (titulo) => k("saboresDa", { titulo: minusculo(titulo) }),
      metadesDica: (count, inclusos) => (inclusos ? k("metadesDicaInclusos", { count }) : k("metadesDica")),
      escolhaOSabor: k("escolhaOSabor"),
      saborDica: (count, inclusos) => (inclusos ? k("saborDicaInclusos", { count }) : k("saborDica", { count })),
      bebidaTitulo: (refrigerante, obrigatorio) =>
        k(refrigerante ? (obrigatorio ? "bebida.qualRefrigerante" : "bebida.querRefrigerante") : obrigatorio ? "bebida.qualBebida" : "bebida.querBebida"),
      bebidaDica: (inclusa) => k(inclusa ? "bebida.inclusa" : "bebida.tocar"),
      bordaDa: (titulo) => k("bordaDa", { titulo: minusculo(titulo) }),
      bordaDica: (nenhuma) => k("bordaDica", { nenhuma }),
      regra: {
        opcional: k("regra.opcional"),
        ateUm: k("regra.ateUm"),
        ate: (n) => k("regra.ate", { n }),
        um: k("regra.um"),
        exatos: (n) => k("regra.exatos", { n }),
        aoMenos: (n) => k("regra.aoMenos", { n }),
        deA: (min, max) => k("regra.deA", { min, max }),
      },
      pronto: k("pronto"),
      aPartirDeFrase: (valor) => k("aPartirDeFrase", { valor }),
      proximo: (titulo) => k("proximo", { titulo }),
      esperaMetades: k("esperaMetades"),
      esperaBebida: k("esperaBebida"),
      esperaOpcao: k("esperaOpcao"),
      adicionarASacola: k("adicionarASacola"),
      observacao: k("observacao"),
      observacaoDica: k("observacaoDica"),
      observacaoConta: k("observacaoConta"),
      adicionar: k("adicionar"),
      ponto: k("ponto"),
    } satisfies EspelhoTextos;
  }, [t, idioma, de, ate]);
}

/** Os nomes da secao dos produtos sem categoria, como o servidor escreve. */
export function useNomesSemCategoria() {
  const { t } = useTranslation();
  return useMemo(() => ({ outros: t("cardapio.espelho.outros"), unica: t("cardapio.espelho.unica") }), [t]);
}
