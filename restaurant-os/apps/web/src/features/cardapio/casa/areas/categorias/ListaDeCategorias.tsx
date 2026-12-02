import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useListFlip } from "../../../hooks/use-list-flip";
import { useCasa } from "../../casa-contexto";
import { semMovimento } from "../../movimento/voo";
import { LinhaDaCategoria } from "./LinhaDaCategoria";
import type { ListaDeCategorias } from "./use-categorias";

/*
 * A LISTA DAS CATEGORIAS (conceito 4.6): as linhas de 52 na ordem da loja,
 * uma aberta por vez (a do endereco, `?categoria=`: "Editar categoria" de
 * Produtos chega com ela aberta e rolada ate a vista). Trocar a ordem desliza
 * a linha do lugar antigo para o novo (o FLIP da casa, so com evento real).
 * A linha tocada vira a atual e o celular rola ate a secao dela.
 *
 * As linhas fechadas tem uma altura so (a da mais alta: o nome quebra e nunca
 * corta): a grade da lista da a cada uma a mesma faixa. A que esta aberta,
 * perguntando, com resultado ou com recusa tem a altura dela ("propria") e
 * avisa a lista, que tira a faixa dela da conta.
 * Comentario sem acento (catraca de i18n).
 */

function seletorDa(id: string): string {
  const escapado = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/["\\]/g, "");
  return `[data-categoria="${escapado}"]`;
}

export function ListaDasCategorias({ lista }: { lista: ListaDeCategorias }) {
  const { t } = useTranslation();
  const { lugar, ir, coluna } = useCasa();
  const raiz = useRef<HTMLOListElement | null>(null);
  const aberta = lugar.categoria;
  const [extras, setExtras] = useState<ReadonlySet<string>>(() => new Set());
  const ordem = lista.fatos.map((fato) => fato.categoria.id).join("|");
  useListFlip(raiz, ordem);

  const avisar = useCallback((id: string, tem: boolean) => {
    setExtras((antes) => {
      if (antes.has(id) === tem) return antes;
      const proximo = new Set(antes);
      if (tem) proximo.add(id);
      else proximo.delete(id);
      return proximo;
    });
  }, []);

  /* A linha aberta (pelo endereco ou pelo "Editar") vem ate a vista. */
  useEffect(() => {
    if (!aberta) return;
    const linha = raiz.current?.querySelector<HTMLElement>(seletorDa(aberta));
    if (linha && typeof linha.scrollIntoView === "function") linha.scrollIntoView({ block: "nearest", behavior: semMovimento() ? "auto" : "smooth" });
  }, [aberta]);

  const { marcar, marca } = coluna;
  const tocou = useCallback(
    (alvo: EventTarget | null) => {
      const no = alvo as Partial<Element> | null;
      if (!no || typeof no.closest !== "function") return;
      const id = no.closest<HTMLElement>("[data-categoria]")?.dataset.categoria;
      if (!id || (marca?.tipo === "categoria" && marca.categoria === id)) return;
      marcar({ tipo: "categoria", categoria: id });
    },
    [marca, marcar],
  );

  const atual = marca?.tipo === "categoria" ? marca.categoria : null;
  /* A faixa de cada linha: as fechadas dividem a mesma (a da mais alta); a que tem mais coisa e "auto". */
  const faixas = lista.fatos.map((fato) => (fato.categoria.id === aberta || extras.has(fato.categoria.id) ? "auto" : "minmax(var(--cdk-alvo-lg, 3.25rem), 1fr)")).join(" ");

  return (
    <ol
      ref={raiz}
      className="cda-cat-lista"
      aria-label={t("cardapio.casa.categorias.lista.rotulo")}
      style={{ gridTemplateRows: faixas }}
      onPointerDownCapture={(evento) => tocou(evento.target)}
      onFocusCapture={(evento) => tocou(evento.target)}
    >
      {lista.fatos.map((fato) => (
        <LinhaDaCategoria
          key={fato.categoria.id}
          fato={fato}
          total={lista.fatos.length}
          aberta={fato.categoria.id === aberta}
          aoAbrir={(abrir) => ir({ categoria: abrir ? fato.categoria.id : null })}
          comMarcas={lista.comMarcas}
          atual={atual === fato.categoria.id}
          aoExtra={avisar}
        />
      ))}
    </ol>
  );
}
