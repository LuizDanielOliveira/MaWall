import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, GripVertical, Store } from "lucide-react";
import { ApiError, api, type Category, type Product } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";
import {
  isUntouchedSection,
  moveInList,
  orderChanged,
  showcaseSections,
  showcaseVisibility,
} from "./menu.showcase";
import { getMenuErrorMessage } from "./menu.utils";

/**
 * VITRINE — a ordem que o cliente ve, e o lugar onde ela se muda.
 *
 * Ate aqui a curadoria do restaurante parava na categoria: dava para dizer que
 * "Combos" vem antes de "Bebidas", nunca que o carro-chefe vem antes do
 * refrigerante dentro de Combos. Pior, o dono nao tinha COMO SABER qual era a
 * ordem: nenhuma tela mostrava a vitrine, e a lista do Catalogo e ordenada por
 * pendencia, que e outra coisa.
 *
 * Tres decisoes que sustentam a tela:
 *
 * 1. ELA MOSTRA A VITRINE, NAO UMA LISTA ARRASTAVEL. Os numeros a esquerda sao
 *    a posicao QUE O CLIENTE VE — e por isso um item que nao aparece no link
 *    nao recebe numero nenhum. Numerar 1,2,3 uma lista onde o 2 esta invisivel
 *    ensinaria o dono uma ordem que nao existe.
 *
 * 2. SALVAR E EXPLICITO. A rota do servidor grava a secao inteira numa
 *    transacao, entao salvar a cada arrasto seria seguro — mas nao seria util:
 *    o valor desta tela e ver a vitrine montada antes de publica-la, e dez
 *    arrastos viram uma requisicao so.
 *
 * 3. O CONTRATO DO SERVIDOR ATRAVESSA A TELA INTEIRA. A lista enviada tem de
 *    ser a secao COMPLETA, inclusive os inativos — por isso a tela nao filtra
 *    nada e mostra tambem o que o cliente nao ve, marcado. Quando o servidor
 *    responde 409, alguem mexeu no cardapio noutro lugar; isso nao e "erro ao
 *    salvar", e a lista precisa voltar a ser a do servidor.
 */
export function MenuShowcase({
  token,
  products,
  categories,
  canManage,
  onRefresh,
}: {
  token: string | null;
  products: Product[];
  categories: Category[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useTranslation();

  const sections = useMemo(
    () => showcaseSections(categories, products),
    [categories, products],
  );

  /**
   * `undefined` e "ainda nao escolhi", e NAO pode ser `null`.
   *
   * `null` e o id legitimo da secao sem categoria. Guardar "nenhuma escolha"
   * como `null` fazia a tela abrir direto em "Sem categoria" toda vez que a
   * loja tivesse produtos soltos — os produtos chegam depois da montagem, entao
   * na primeira renderizacao a lista de secoes esta vazia e a busca por `null`
   * casava com a secao errada assim que os dados chegavam.
   */
  const [sectionId, setSectionId] = useState<string | null | undefined>(
    undefined,
  );
  const [draft, setDraft] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const focusRef = useRef<{ id: string; direction: "up" | "down" } | null>(
    null,
  );
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const section =
    (sectionId === undefined
      ? sections[0]
      : sections.find((item) => item.id === sectionId)) ??
    sections[0] ??
    null;

  const byId = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

  const ordered = useMemo(() => {
    if (!section) return [];
    if (!draft) return section.items;
    const resolved = draft
      .map((id) => byId.get(id))
      .filter((product): product is Product => Boolean(product));
    // A lista do servidor venceu enquanto havia rascunho (produto criado ou
    // apagado noutra aba): o rascunho deixa de descrever a secao e e melhor
    // mostrar a verdade do que uma ordem sobre itens que sumiram.
    return resolved.length === section.items.length ? resolved : section.items;
  }, [section, draft, byId]);

  useEffect(() => {
    const pending = focusRef.current;
    if (!pending) return;
    focusRef.current = null;
    buttons.current.get(`${pending.id}:${pending.direction}`)?.focus();
  }, [ordered]);

  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [note]);

  if (!section) {
    return (
      <div className="mw-empty">
        <strong>{t("menu.workspace.showcase.empty.title")}</strong>
        <span>{t("menu.workspace.showcase.empty.body")}</span>
      </div>
    );
  }

  const ids = ordered.map((product) => product.id);
  const visibilities = ordered.map((product) =>
    showcaseVisibility(product, section.active),
  );
  /**
   * Sujo se derivar de `ids`, e nao de `draft`.
   *
   * O rascunho pode ter deixado de descrever a secao (produto criado ou apagado
   * noutra aba), e nesse caso `ordered` ja voltou a ser a lista do servidor.
   * Perguntar ao `draft` mostraria o rodape "salvar" sobre uma lista que nao
   * mudou — e salvar gravaria a ordem do proprio servidor de volta.
   */
  const dirty = orderChanged(
    section.items.map((item) => item.id),
    ids,
  );
  // Trocar de secao com alteracao pendente descartaria o trabalho em silencio,
  // entao o seletor de secao trava enquanto houver o que salvar.
  const untouched = !dirty && isUntouchedSection(section.items);

  function move(from: number, to: number, direction: "up" | "down") {
    if (!canManage) return;
    const next = moveInList(ids, from, to);
    if (next === ids) return;
    const moved = ordered[from];
    focusRef.current = { id: moved.id, direction };
    setDraft(next);
    setAnnouncement(
      t("menu.workspace.showcase.moved", {
        name: moved.name,
        position: next.indexOf(moved.id) + 1,
        total: next.length,
      }),
    );
  }

  async function save() {
    if (!token || !canManage || !dirty) return;
    setSaving(true);
    setNote(null);
    try {
      await api.reorderProducts(token, {
        categoryId: section.id,
        productIds: ids,
      });
      await onRefresh();
      setDraft(null);
      setNote(t("menu.workspace.showcase.saved"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // 409 aqui NAO e falha de rede nem entrada invalida: e "o cardapio
        // mudou embaixo da tela". Descartar o rascunho e recarregar e a unica
        // resposta honesta — insistir gravaria uma ordem sobre um conjunto que
        // ja nao existe.
        await onRefresh();
        setDraft(null);
        setNote(t("menu.workspace.showcase.conflict"));
      } else {
        setNote(getMenuErrorMessage(error));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="mw-showcase"
      aria-label={t("menu.workspace.showcase.aria")}
    >
      <header className="mw-showcase__intro">
        <Store size={16} aria-hidden="true" />
        <div>
          <strong>{t("menu.workspace.showcase.intro")}</strong>
          {/* Onde a ordem VALE e onde NAO vale. A publicacao no marketplace
              ordena por nome de proposito, para nao gerar uma republicacao
              inteira a cada arrasto — sugerir que arrastar aqui muda o iFood
              seria a tela prometendo o que o sistema nao faz. */}
          <span>{t("menu.workspace.showcase.scope")}</span>
        </div>
      </header>

      {/* Botoes com `aria-pressed`, e nao `role="tab"`.
          Uma aba pede um `tabpanel`, e o painel aqui e a `<ol>` logo abaixo:
          marca-la como `tabpanel` apagaria a semantica de LISTA, que e o que
          faz o leitor de tela anunciar "lista com N itens" — justamente a
          informacao que esta tela existe para dar. */}
      <div
        className="mw-showcase__sections"
        role="group"
        aria-label={t("menu.workspace.showcase.sectionsAria")}
      >
        {sections.map((item) => {
          const key = item.id ?? "__loose";
          const label = item.name ?? t("menu.workspace.categories.none");
          return (
            <button
              key={key}
              type="button"
              aria-pressed={item.id === section.id}
              className={item.id === section.id ? "is-active" : ""}
              disabled={dirty && item.id !== section.id}
              title={
                dirty && item.id !== section.id
                  ? t("menu.workspace.showcase.lockedTitle")
                  : undefined
              }
              onClick={() => {
                setSectionId(item.id);
                setDraft(null);
              }}
            >
              {label}
              <em>{item.items.length}</em>
            </button>
          );
        })}
      </div>

      {!section.active && (
        <p className="mw-showcase__warn" role="note">
          {t("menu.workspace.showcase.sectionOff")}
        </p>
      )}

      {untouched && section.items.length > 1 && (
        <p className="mw-showcase__hint" role="note">
          {t("menu.workspace.showcase.untouched")}
        </p>
      )}

      <ol className="mw-showcase__list">
        {ordered.map((product, index) => {
          const visibility = visibilities[index];
          const shown = visibility === "VISIBLE" || visibility === "SOLD_OUT";
          // Posicao do CLIENTE: conta apenas o que ele enxerga. Um item oculto
          // no meio da lista nao empurra o numero do proximo — numerar 1,2,3
          // uma lista onde o 2 e invisivel ensinaria uma vitrine que nao existe.
          const position = visibilities
            .slice(0, index + 1)
            .filter((item) => item === "VISIBLE" || item === "SOLD_OUT").length;

          return (
            <li
              key={product.id}
              className={`mw-showcase__item is-${visibility.toLowerCase().replace("_", "-")} ${
                dragFrom === index ? "is-dragging" : ""
              }`}
              draggable={canManage}
              onDragStart={() => setDragFrom(index)}
              onDragEnd={() => setDragFrom(null)}
              onDragOver={(event) => {
                if (dragFrom === null) return;
                event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragFrom === null) return;
                move(dragFrom, index, "down");
                setDragFrom(null);
              }}
            >
              <span className="mw-showcase__pos" aria-hidden={!shown}>
                {shown ? position : "—"}
              </span>

              <span className="mw-showcase__what">
                <strong>{product.name}</strong>
                <small>
                  {formatCurrency(product.priceCents)}
                  {visibility !== "VISIBLE" && (
                    <b className="mw-showcase__flag">
                      {t(
                        `menu.workspace.showcase.flag.${
                          visibility === "SOLD_OUT"
                            ? "soldOut"
                            : visibility === "SECTION_OFF"
                              ? "sectionOff"
                              : "hidden"
                        }`,
                      )}
                    </b>
                  )}
                </small>
              </span>

              {canManage && (
                <span className="mw-showcase__grab">
                  <GripVertical size={16} aria-hidden="true" />
                  {/* Dois botoes, e nao so o arrasto. Arrastar com HTML5 nao
                      existe no toque e nao existe no teclado — num sistema que
                      roda em tablet no balcao, deixar a reordenacao so no mouse
                      seria entregar a funcionalidade para metade dos operadores.
                      O arrasto continua ligado como atalho de quem usa mouse. */}
                  <button
                    type="button"
                    className="mw-icon-btn"
                    disabled={index === 0}
                    ref={(node) => {
                      if (node) buttons.current.set(`${product.id}:up`, node);
                      else buttons.current.delete(`${product.id}:up`);
                    }}
                    aria-label={t("menu.workspace.showcase.moveUp", {
                      name: product.name,
                    })}
                    onClick={() => move(index, index - 1, "up")}
                  >
                    <ChevronUp size={16} />
                  </button>
                  <button
                    type="button"
                    className="mw-icon-btn"
                    disabled={index === ordered.length - 1}
                    ref={(node) => {
                      if (node) buttons.current.set(`${product.id}:down`, node);
                      else buttons.current.delete(`${product.id}:down`);
                    }}
                    aria-label={t("menu.workspace.showcase.moveDown", {
                      name: product.name,
                    })}
                    onClick={() => move(index, index + 1, "down")}
                  >
                    <ChevronDown size={16} />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {/* A mudanca de posicao e visual; sem isto o leitor de tela ficaria sem
          nenhum sinal de que o botao fez alguma coisa. */}
      <p className="ros-sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {canManage && dirty && (
        <div className="mw-showcase__save" role="group">
          <span>{t("menu.workspace.showcase.dirty")}</span>
          <button
            type="button"
            className="mw-btn"
            disabled={saving}
            onClick={() => {
              setDraft(null);
              setAnnouncement(t("menu.workspace.showcase.discarded"));
            }}
          >
            {t("menu.workspace.showcase.discard")}
          </button>
          <button
            type="button"
            className="mw-btn is-primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving
              ? t("menu.workspace.showcase.saving")
              : t("menu.workspace.showcase.save")}
          </button>
        </div>
      )}

      {note && (
        <p className="mw-showcase__note" role="status">
          {note}
        </p>
      )}
    </section>
  );
}
