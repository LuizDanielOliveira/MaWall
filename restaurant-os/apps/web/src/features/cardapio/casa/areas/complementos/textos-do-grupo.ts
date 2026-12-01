import { useMemo } from "react";
import { CircleDot, CupSoda, ListPlus, Pizza, Ruler, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup } from "../../../../../lib/api";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { formatMoney } from "../../../model/dinheiro";
import { joinList } from "../../../model/texto";
import { formaDaEscolha, resumoDo, type FormaDaEscolha, type ProblemaDoGrupo, type TipoDoGrupo, type TravaDoMeioAMeio } from "./regras-do-grupo";
import type { SaidaDoReenvio } from "./use-complementos";

/*
 * OS TEXTOS DE UM GRUPO, ditos do mesmo jeito no mestre, no detalhe e no
 * bloco Complementos do produto (conceito 4.5 e 5.2): a regra ("Obrigatorio -
 * escolha 1"), a segunda linha do mestre ("Opcional - ate 3 - 12 opcoes - 2
 * pausadas - em 9 produtos"), o problema que trava a venda e a frase de cada
 * trava do meio a meio. E o icone de 16 na caixa de 32 pelo papel (Tamanho
 * `Ruler`, sabores `Pizza`, borda `CircleDot`, bebida `CupSoda`, outro
 * `ListPlus`).
 * Comentario sem acento (catraca de i18n).
 */

export const ICONE_DO_TIPO: Readonly<Record<TipoDoGrupo, LucideIcon>> = {
  tamanho: Ruler,
  sabores: Pizza,
  borda: CircleDot,
  bebida: CupSoda,
  outro: ListPlus,
};

export type TextosDoGrupo = {
  separador: string;
  /** "Obrigatorio - escolha 1", "Opcional - ate 3". */
  regra: (grupo: ModifierGroup) => string;
  /** A segunda linha do mestre. */
  resumo: (grupo: ModifierGroup, produtos: number) => string;
  /** A faixa ambar do mestre, ou null. */
  problema: (problema: ProblemaDoGrupo) => string | null;
  /** A frase de uma trava do meio a meio. */
  trava: (trava: TravaDoMeioAMeio) => string;
  /**
   * As opcoes pelo nome, no bloco Complementos do produto: "Borda Tradicional
   * (incluso), Catupiry + R$ 15,00 e mais 5"; na lista de sabores, "75 sabores
   * - 73 a venda". `letras` e quanto os nomes a vista podem somar (menos no
   * celular); quando nem o primeiro cabe, vale a contagem ("7 opcoes").
   */
  opcoes: (grupo: ModifierGroup, letras?: number) => string;
};

/* Quantas opcoes o bloco do produto escreve pelo nome antes do "e mais 5". */
const OPCOES_A_VISTA = 2;
/*
 * Quantas letras os nomes a vista podem somar: a segunda linha da linha do
 * grupo cabe em 2 linhas com o "e mais 5" e o "tambem em 13 produtos". O
 * exemplo da conceito ("Borda Tradicional (incluso), Catupiry + R$ 15,00")
 * cabe; nomes longos ("Massa Tradicional + Borda Tradicional (incluso)")
 * ficam com um so a vista.
 */
export const LETRAS_A_VISTA = 48;
/* No celular (a linha do grupo tem uns 200 de texto), so o nome curto cabe. */
export const LETRAS_NO_CELULAR = 24;

/** O tradutor que os textos usam (o `t` do react-i18next, ou o do teste). */
export type Tradutor = (chave: string, params?: Record<string, string | number>) => string;

/**
 * Os textos de um grupo com um tradutor dado (puro: o teste usa o catalogo de
 * verdade). `idioma` junta os nomes ("A e B"); `dinheiro` e o formatador da casa.
 */
export function textosDoGrupo(t: Tradutor, idioma: string, dinheiro: (centavos: number) => string = formatMoney): TextosDoGrupo {
  const separador = ` ${t("cardapio.casa.comum.separador")} `;
  const escolha = (forma: FormaDaEscolha) => {
    if (forma.tipo === "um") return t("cardapio.casa.complementos.mestre.escolhaUm");
    if (forma.tipo === "exatos") return t("cardapio.casa.complementos.mestre.escolhaN", { n: forma.n });
    if (forma.tipo === "ate") return t("cardapio.casa.complementos.mestre.ate", { n: forma.n });
    return t("cardapio.casa.complementos.mestre.deA", { min: forma.minimo, max: forma.maximo });
  };
  const regra = (grupo: ModifierGroup) => {
    const resumo = resumoDo(grupo, 0);
    const obrigacao = resumo.obrigatorio ? t("cardapio.casa.complementos.mestre.obrigatorio") : t("cardapio.casa.complementos.mestre.opcional");
    return [obrigacao, escolha(formaDaEscolha(resumo))].join(separador);
  };
  const resumo = (grupo: ModifierGroup, produtos: number) => {
    const conta = resumoDo(grupo, produtos);
    const partes = [regra(grupo), t("cardapio.casa.complementos.mestre.opcoes", { count: conta.opcoes })];
    if (conta.pausadas) partes.push(t("cardapio.casa.complementos.mestre.pausadas", { count: conta.pausadas }));
    partes.push(conta.produtos ? t("cardapio.casa.complementos.mestre.emProdutos", { count: conta.produtos }) : t("cardapio.casa.complementos.mestre.semProduto"));
    return partes.join(separador);
  };
  const problema = (achado: ProblemaDoGrupo) => {
    if (!achado) return null;
    if (achado.tipo === "semOpcao") return achado.produtos ? t("cardapio.casa.complementos.mestre.semOpcao", { count: achado.produtos }) : null;
    return t("cardapio.casa.complementos.mestre.pedeMais", { minimo: achado.minimo, disponiveis: achado.disponiveis });
  };
  const trava = (achada: TravaDoMeioAMeio) => {
    if (achada.tipo === "faltaLista") return t("cardapio.casa.complementos.bloco.faltaLista");
    if (achada.tipo === "duasListas") return t("cardapio.casa.complementos.bloco.duasListas");
    if (achada.tipo === "doisTamanhos") return t("cardapio.casa.complementos.bloco.doisTamanhos");
    if (achada.tipo === "listaFora") return t("cardapio.casa.complementos.bloco.listaFora");
    if (achada.tipo === "tamanhoFora") return t("cardapio.casa.complementos.bloco.tamanhoFora");
    return t("cardapio.casa.complementos.bloco.obrigatorioSemOpcao", { nome: achada.nome });
  };
  const opcoes = (grupo: ModifierGroup, letrasAVista: number = LETRAS_A_VISTA) => {
    if (isFlavorGroup(grupo)) {
      return [
        t("cardapio.casa.complementos.bloco.saboresTotal", { count: grupo.modifiers.length }),
        t("cardapio.casa.complementos.bloco.saboresAVenda", { count: grupo.modifiers.filter((opcao) => opcao.isActive).length }),
      ].join(separador);
    }
    const ordem = [...grupo.modifiers].sort((a, b) => a.sortOrder - b.sortOrder);
    const nomes: string[] = [];
    let letras = 0;
    for (const opcao of ordem.slice(0, OPCOES_A_VISTA)) {
      const nome =
        opcao.priceCents === 0
          ? t("cardapio.casa.complementos.bloco.opcaoIncluso", { nome: opcao.name })
          : t("cardapio.casa.complementos.bloco.opcaoPreco", { nome: opcao.name, preco: dinheiro(opcao.priceCents) });
      /* Cada nome so entra se cabe com os de antes; nem o primeiro cabendo, vale a contagem. */
      if (letras + nome.length > letrasAVista) break;
      nomes.push(nome);
      letras += nome.length;
    }
    if (!nomes.length) return t("cardapio.casa.complementos.mestre.opcoes", { count: ordem.length });
    const resto = ordem.length - nomes.length;
    if (resto <= 0) return joinList(idioma, nomes);
    /* Com "e mais 5" no fim, as duas a vista vao separadas por virgula. */
    const lista = nomes.length > 1 ? t("cardapio.casa.complementos.bloco.duasOpcoes", { a: nomes[0], b: nomes[1] }) : nomes[0];
    return t("cardapio.casa.complementos.bloco.opcoesEMais", { lista, count: resto });
  };
  return { separador, regra, resumo, problema, trava, opcoes };
}

/** O que CANAIS diz depois de "Reenviar Bordas ao iFood". */
export type ResultadoDoReenvio = {
  /** "ok": algo foi para a fila; "nada": a rota respondeu e nada foi; "erro": a rota falhou. */
  tipo: "ok" | "nada" | "erro";
  frase: string;
  /** As linhas a mais: os envios que o servidor pulou, ou os que ja tinham ido antes da falha. */
  extras: readonly string[];
  /** As conexoes do grupo com erro ("Sabor que Vicia: a conexao esta com erro."). */
  erros: readonly string[];
};

/**
 * A frase do reenvio pela RESPOSTA do servidor, e nao so pelo papel das
 * conexoes (plano R10, so frases honestas; conceito 4.9, "enviado" nunca vira
 * "confirmado"): "Reenviado ao iFood da Caserita e da Dom Vitorio." so com
 * algum comando na fila; nada na fila (o iFood ainda sem o grupo, a gestao do
 * cardapio desligada, a conexao que pulou) diz que nada foi. `lojas.publicam`
 * sao as lojas das conexoes que publicam; `lojas.comErro`, as com erro.
 */
export function resultadoDoReenvio(
  t: Tradutor,
  idioma: string,
  saida: SaidaDoReenvio,
  lojas: { publicam: readonly string[]; comErro: readonly string[] },
): ResultadoDoReenvio {
  if (!saida.ok) {
    return {
      tipo: "erro",
      frase: saida.erro || t("cardapio.casa.complementos.canais.falhou"),
      extras: saida.enviados ? [t("cardapio.casa.complementos.canais.antesDaFalha", { count: saida.enviados })] : [],
      erros: [],
    };
  }
  const erros = lojas.comErro.map((loja) => t("cardapio.casa.complementos.canais.comErro", { loja }));
  if (!saida.enviados) return { tipo: "nada", frase: t("cardapio.casa.complementos.canais.nadaNaFila"), extras: [], erros };
  return {
    tipo: "ok",
    frase: t("cardapio.casa.complementos.canais.reenviado", {
      lojas: joinList(
        idioma,
        lojas.publicam.map((loja) => t("cardapio.casa.complementos.canais.daLoja", { loja })),
      ),
    }),
    extras: saida.pulados ? [t("cardapio.casa.complementos.canais.pulados", { count: saida.pulados })] : [],
    erros,
  };
}

export function useTextosDoGrupo(): TextosDoGrupo {
  const { t, i18n } = useTranslation();
  const idioma = i18n.language;
  return useMemo(() => textosDoGrupo((chave, params) => t(chave, params), idioma), [t, idioma]);
}
