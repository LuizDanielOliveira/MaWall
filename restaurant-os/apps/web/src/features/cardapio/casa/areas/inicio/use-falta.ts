import { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import type { CatalogEntity, CatalogItem } from "../../../model/historico";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import type { CasaGravacao } from "../../casa-campos";
import { useGravacao } from "../../use-gravacao";

/*
 * OS CONSERTOS DE "O QUE FALTA", SEM PRESSA (licao c da revisao D): o gesto
 * que tira a linha da lista nunca e otimista. A linha de "O que falta" E a
 * pendencia: um preco gravado por `setPrice` (otimista) a desmontaria antes
 * da resposta, e a recusa sumiria com ela. Por isso:
 *   - preco, tempo e categoria de um produto vao pelo lote da casa com esse
 *     produto so (`bulk.runMany`: nada muda na tela antes do servidor
 *     aceitar); a recusa fica nas recusas do lote ("acao:ID"), que a casa ja
 *     registra no selo e na pergunta de saida ("lote:acao:ID"), e sobrevive a
 *     linha que remonta;
 *   - ligar a categoria ou a praca e o preco do sabor numa lista vao pelo lote
 *     de catalogo de um item (`catalog.patchMany`, tambem nao otimista), com a
 *     recusa em "entidade:ID:lote" (a casa registra "catalogo:entidade:ID:lote").
 *     O "Ligar" de Produtos (`useLigarNoLugar`) e otimista: la a linha fica (so
 *     muda de estado); aqui a linha sai, e a praca ligada otimista a tiraria
 *     da lista antes da resposta.
 * Esta area nao registra as chaves que a casa ja registra (a pergunta de saida
 * tenta pela casa); o "Tentar de novo" daqui refaz o ultimo envio desta linha.
 * Comentario sem acento (catraca de i18n).
 */

/** O que um conserto devolve a linha: gravar, o selo, a recusa no lugar e como tentar de novo. */
export type ConsertoNoLugar<T extends unknown[]> = {
  gravar: (...args: T) => Promise<boolean>;
  gravacao: CasaGravacao | null;
  /** A recusa a vista (a frase do servidor ou "Nao foi salvo"), ou null. */
  recusa: string | null;
  /** O ultimo envio desta montagem pode ir de novo (a recusa que chegou com a linha remontada nao tem o que repetir). */
  podeTentar: boolean;
  tentar: () => void;
};

/**
 * O lote de um produto so (preco, tempo ou categoria), pelo produto de agora:
 * `gravar(valor, alvo)` manda o lote e diz se o servidor aceitou.
 */
export function useLoteDeUm(acao: "price" | "prep" | "category", produto: Product | null): ConsertoNoLugar<[valor: number | string, alvo?: string]> {
  const { t } = useTranslation();
  const ctx = useCasa();
  const agora = useRef({ ctx, produto });
  agora.current = { ctx, produto };
  const id = produto?.id ?? "";
  const doLote = id && ctx.bulk.errorKeys.includes(`${acao}:${id}`) ? ctx.bulk.errorOf(id) : null;
  const campo = useGravacao(doLote);
  const { gravar: gravarNoCampo, tentar: tentarNoCampo } = campo;
  const gravar = useCallback(
    (valor: number | string, alvo?: string) => {
      const doMomento = agora.current.produto;
      if (!doMomento) return Promise.resolve(false);
      return gravarNoCampo(
        async () => {
          const saida = await agora.current.ctx.bulk.runMany(acao, [doMomento], () => valor, alvo);
          return Boolean(saida && !saida.keepIds.includes(doMomento.id));
        },
        () => agora.current.ctx.bulk.busy === null && !agora.current.ctx.actions.isPending(doMomento.id),
      );
    },
    [acao, gravarNoCampo],
  );
  const tentar = useCallback(() => {
    void tentarNoCampo();
  }, [tentarNoCampo]);
  const local = campo.gravacao?.estado === "erro";
  const recusa = local ? (campo.gravacao?.mensagem ?? doLote ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : doLote;
  return useMemo(
    () => ({ gravar, gravacao: campo.gravacao, recusa, podeTentar: local, tentar }),
    [gravar, campo.gravacao, recusa, local, tentar],
  );
}

/**
 * O lote de catalogo de um item so (ligar a categoria ou a praca, o preco do
 * sabor numa lista): `gravar(item, rotulo)` manda e diz se o servidor aceitou.
 */
export function useCatalogoDeUm(entidade: CatalogEntity, id: string): ConsertoNoLugar<[item: CatalogItem, rotulo: CasaTexto]> {
  const { t } = useTranslation();
  const ctx = useCasa();
  const agora = useRef(ctx);
  agora.current = ctx;
  const doLote = ctx.catalog.errorOf(entidade, id, "lote");
  const campo = useGravacao(doLote);
  const { gravar: gravarNoCampo, tentar: tentarNoCampo } = campo;
  const gravar = useCallback(
    (item: CatalogItem, rotulo: CasaTexto) =>
      gravarNoCampo(
        async () => {
          const saida = await agora.current.catalog.patchMany([item], { key: rotulo.key, params: rotulo.params ?? {} });
          return Boolean(saida && !saida.failed.length);
        },
        () => !agora.current.catalog.isPending(item.id),
      ),
    [gravarNoCampo],
  );
  const tentar = useCallback(() => {
    void tentarNoCampo();
  }, [tentarNoCampo]);
  const local = campo.gravacao?.estado === "erro";
  const recusa = local ? (campo.gravacao?.mensagem ?? doLote ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : doLote;
  return useMemo(
    () => ({ gravar, gravacao: campo.gravacao, recusa, podeTentar: local, tentar }),
    [gravar, campo.gravacao, recusa, local, tentar],
  );
}

/** Quem marca a pendencia que esta sendo consertada aqui (a linha que sai faz a saida da casa, cena 7). */
export type Consertos = {
  marcar: (pendencia: string) => void;
  tem: (pendencia: string) => boolean;
};

/** As pendencias consertadas nesta montagem (o heroi e a bandeja marcam; a bandeja le quem saiu por conserto). */
export function useConsertos(): Consertos {
  const marcadas = useRef(new Set<string>());
  return useMemo(
    () => ({
      marcar: (pendencia: string) => {
        marcadas.current.add(pendencia);
      },
      tem: (pendencia: string) => marcadas.current.has(pendencia),
    }),
    [],
  );
}
