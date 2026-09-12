import { ChevronLeft } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { OrderCard } from "./OrderCard";
import {
  fitGroupRows,
  fitSignature,
  groupHeadKind,
  measureGroupExtents,
  type FitRowsResult,
} from "./orders-fit-rows";
import type { OrderGroupKey } from "./orders-next-action";
import { getOrderScheduledStart } from "./orders.utils";

/**
 * A LISTA POR GRUPO — um pedido, um lugar.
 *
 * Antes a lista era uma fila unica ordenada por "mais recente", que misturava
 * o rascunho com prazo de 8 minutos, a comanda pronta esperando despacho e o
 * pedido entregue as 19h52. Agora cada pedido aparece no grupo MAIS URGENTE em
 * que ele se encaixa (a tabela mora em `orders-next-action.ts`), o grupo vazio
 * some, e "Concluidos hoje" nasce recolhido.
 *
 * O CABECALHO CONTA A VERDADE. Quando a pagina trouxe menos linhas do que o
 * grupo tem, ele mostra "4 de 9" — o que nao coube e ANUNCIADO, nunca
 * escondido. O total vem do servidor (`summary`), nao da pagina corrente.
 *
 * A LISTA NAO ROLA: ela MEDE e CLIPA, como o mockup aprovado. A onda entregou
 * `overflow-y: auto`, que e o contrario do desenho e um esconderijo em tela de
 * operacao — ninguem rola uma fila de pedidos para conferir se sobrou alguma
 * coisa, e o cabecalho dizia o total como se tudo estivesse a vista. Agora as
 * alturas reais sao medidas numa passada de layout, a conta mora em
 * `orders-fit-rows.ts` (pura, avaliada em teste) e o cabecalho anuncia o corte
 * que ela decidiu. Antes da primeira medida a lista mostra TUDO: esconder por
 * padrao seria esconder no pior quadro.
 *
 * E CLIPAR SO VALE COM PORTA DE SAIDA. Clipe sem porta e PIOR que a rolagem
 * que ele veio tirar: a rolagem escondia com saida, o clipe escondia sem
 * nenhuma. Entao o cabecalho de cada grupo — rotulo e "4 de 9" juntos — e um
 * BOTAO que abre a VISTA DO GRUPO: todos os pedidos daquele estado, com o
 * caminho de volta em palavra. E o `openGroup` do mockup ("Grupo inteiro:
 * todos os pedidos deste estado"). Ali dentro, e SO ali, a regiao rola: e uma
 * vista que o operador pediu, nao um esconderijo que a tela escolheu por ele.
 */

export type OrdersListGroup = {
  key: OrderGroupKey;
  orders: Order[];
  /**
   * Total REAL do grupo. Pode ser maior que `orders.length`: a lista principal
   * pagina 30 por vez, e contar so a pagina esconderia pedido com prazo.
   */
  total: number;
  /** Prazo mais curto do grupo (ISO), quando ha algum correndo. */
  deadline?: string | null;
};

/**
 * Duas contas de corte sao iguais?
 *
 * Sem esta comparacao o `setFit` de cada medida devolveria um objeto novo, o
 * efeito rodaria de novo e a lista entraria em laco — a cada 5 s de refetch e
 * a cada resize.
 */
function mesmaConta(
  a: FitRowsResult | null,
  b: FitRowsResult | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const chavesA = Object.keys(a);
  if (chavesA.length !== Object.keys(b).length) return false;
  return chavesA.every((key) => a[key] === b[key]);
}

/** Ordem fixa de leitura: o que decide primeiro, o historico por ultimo. */
const GROUP_ORDER: OrderGroupKey[] = [
  "decidir",
  "prontos",
  "producao",
  "rota",
  "agendados",
  "concluidos",
];

export function OrdersList({
  groups,
  selectedOrderId,
  now,
  loading,
  scheduledByOrderId,
  newOrderIds,
  disputeDeadlineByOrderId,
  doneExpanded,
  onToggleDone,
  onSelect,
  openGroup = null,
  onOpenGroup,
}: {
  groups: OrdersListGroup[];
  selectedOrderId: string | null;
  now: number;
  loading: boolean;
  /**
   * Pedidos AGENDADOS na fila de aceite (id -> hora de entrega combinada, ou
   * null quando a hora ainda nao veio). Um agendado nao pode parecer um
   * imediato atrasando — o chip diz por que ele esta "parado".
   *
   * E APENAS a fonte da FILA. O agendamento do proprio pedido
   * (`order.channelLink`) tem prioridade e vale DEPOIS do aceite: a fila so
   * devolve pedidos DRAFT, e sem a segunda fonte o chip sumia exatamente no
   * instante em que o relogio de atraso comecava a contar.
   */
  scheduledByOrderId?: ReadonlyMap<string, string | null>;
  /** Chegaram depois da primeira leitura autoritativa: ganham o selo NOVO. */
  newOrderIds?: ReadonlySet<string>;
  /** Prazo da disputa aberta, por pedido. */
  disputeDeadlineByOrderId?: ReadonlyMap<string, string | null>;
  doneExpanded: boolean;
  onToggleDone: () => void;
  onSelect: (orderId: string) => void;
  /**
   * Grupo aberto INTEIRO, ou `null` para a lista dos seis grupos.
   *
   * E a porta que torna o clipe legitimo: sem ela um pedido que nao coube fica
   * contado no cabecalho e inalcancavel na tela.
   */
  openGroup?: OrderGroupKey | null;
  onOpenGroup?: (key: OrderGroupKey | null) => void;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  /** Linhas visiveis por grupo. `null` = ainda nao medido: mostra tudo. */
  const [fit, setFit] = useState<FitRowsResult | null>(null);

  /** Ordem fixa de leitura, ja sem os grupos vazios. */
  const visible = GROUP_ORDER.map((key) =>
    groups.find((group) => group.key === key),
  ).filter((group): group is OrdersListGroup => Boolean(group));

  /*
   * O QUE FAZ A MEDIDA VALER OUTRA VEZ. A regra e pura e mora em
   * `orders-fit-rows.ts`, avaliada em teste: sem ela o efeito rodava a cada
   * render, e a Central re-renderiza uma vez por segundo (o relogio das
   * linhas).
   */
  const fitKey = fitSignature({
    groups: visible.map((group) => ({
      key: group.key,
      total: group.total,
      orderIds: group.orders.map((order) => order.id),
    })),
    now,
    doneExpanded,
    openGroup,
  });

  /*
   * A MEDIDA, uma passada de layout ANTES da pintura.
   *
   * As linhas escondidas nao tem geometria, entao a medida precisa ve-las: o
   * efeito desconde tudo, le as alturas, restaura o estado anterior e so
   * entao publica a conta. E o mesmo `fitList` do mockup (mostra tudo, mede,
   * corta), em `useLayoutEffect` para que nada disso chegue a pintar.
   *
   * Converge numa passada: esconder linha so DIMINUI o conteudo, e a altura
   * util vem do container (que nao depende do conteudo). O ResizeObserver
   * cobre o que muda a altura util sem mudar a lista — faixa que abre,
   * janela que muda de tamanho.
   */
  const medirRef = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const medir = () => {
      const container = listRef.current;
      if (!container) return;
      const sections = [
        ...container.querySelectorAll<HTMLElement>("[data-fit-group]"),
      ];
      if (sections.length === 0) {
        setFit((current) => (current === null ? current : null));
        return;
      }

      const escondidas = [
        ...container.querySelectorAll<HTMLElement>("[data-fit-row]"),
      ].map((row) => [row, row.hidden] as const);
      for (const [row] of escondidas) row.hidden = false;

      const styles = window.getComputedStyle(container);
      const available =
        container.clientHeight -
        (Number.parseFloat(styles.paddingTop) || 0) -
        (Number.parseFloat(styles.paddingBottom) || 0);

      /*
       * A TELA SO LE RETANGULOS; a conta de extensoes e pura e mora em
       * `measureGroupExtents`. Enquanto ela vivia aqui dentro, o unico
       * contrato possivel sobre ela era um regex sobre o nome das variaveis
       * locais — prova que quebra por renomeacao e passa com o defeito de
       * volta.
       */
      const medidos = measureGroupExtents({
        contentTop:
          container.getBoundingClientRect().top +
          (Number.parseFloat(styles.paddingTop) || 0),
        sections: sections.map((section) => ({
          key: section.dataset.fitGroup as string,
          bottom: section.getBoundingClientRect().bottom,
          rows: [
            ...section.querySelectorAll<HTMLElement>("[data-fit-row]"),
          ].map((row) => {
            const rect = row.getBoundingClientRect();
            return { top: rect.top, bottom: rect.bottom };
          }),
        })),
      });

      for (const [row, antes] of escondidas) row.hidden = antes;

      const proximo = fitGroupRows({ available, groups: medidos });
      setFit((current) => (mesmaConta(current, proximo) ? current : proximo));
    };

    medirRef.current = medir;
    medir();
  }, [fitKey]);

  /*
   * O OBSERVADOR SEGUE O NO, e nasce uma vez por no.
   *
   * Por ref de CALLBACK, e nao por efeito com lista vazia: a lista some e
   * volta (carregando, vazio, primeira leitura), e um efeito de montagem
   * observaria o no que existia no primeiro quadro — nenhum. A Central ainda
   * re-renderiza a cada segundo (o relogio das linhas), entao criar e destruir
   * um ResizeObserver por quadro tambem estava fora de questao.
   *
   * Ele existe para o que muda a altura UTIL sem mudar a lista: uma faixa que
   * abre acima, a janela que muda de tamanho.
   */
  const attachList = useCallback((node: HTMLDivElement | null) => {
    listRef.current = node;
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!node) return;
    const observer = new ResizeObserver(() => medirRef.current());
    observer.observe(node);
    observerRef.current = observer;
  }, []);

  if (loading) {
    return <div className="orders-list-state">{t("orders.list.loading")}</div>;
  }

  const hasAnything = visible.some((group) => group.total > 0);

  if (!hasAnything) {
    return (
      <div className="orders-list-state">
        <strong>{t("orders.list.emptyTitle")}</strong>
        <span>{t("orders.list.emptyBody")}</span>
      </div>
    );
  }

  const cartao = (order: Order) => (
    <OrderCard
      order={order}
      selected={selectedOrderId === order.id}
      now={now}
      scheduled={resolveScheduledChip(order, scheduledByOrderId)}
      isNew={newOrderIds?.has(order.id)}
      disputeDeadlineByOrderId={disputeDeadlineByOrderId}
      onSelect={() => onSelect(order.id)}
    />
  );

  /*
   * A VISTA DE GRUPO — a porta que o cabecalho abre.
   *
   * Aqui o grupo aparece INTEIRO: nada de conta de encaixe, nada de `hidden`.
   * E a unica regiao da Central que rola, e ela rola porque o operador PEDIU
   * para ver tudo daquele estado — com o caminho de volta em palavra, ao lado
   * do titulo. E o contrario do clipe silencioso: aqui nada some sem saida.
   */
  const aberto = openGroup
    ? visible.find((group) => group.key === openGroup)
    : undefined;

  if (aberto) {
    /*
     * O QUE A PROPRIA PORTA PODE ESCONDER.
     *
     * A vista de grupo mostra um estado so. Enquanto o operador a le, pode
     * chegar um pedido com prazo de 8 minutos correndo em "Decidir agora" — e
     * ele nao estaria em lugar nenhum desta tela. A cura e a mesma da lista: o
     * que nao esta a vista e ANUNCIADO, e o anuncio e PORTA. A faixa nasce
     * so quando ha decisao pendente em OUTRO grupo, e leva direto a ela.
     */
    const urgente =
      aberto.key !== "decidir"
        ? visible.find((group) => group.key === "decidir" && group.total > 0)
        : undefined;

    return (
      <div className="orders-group-view" data-group={aberto.key}>
        {urgente && (
          <button
            type="button"
            className="orders-group-urgent"
            data-open-group="decidir"
            onClick={() => onOpenGroup?.("decidir")}
          >
            {t("orders.groups.waitingDecision", { count: urgente.total })}
          </button>
        )}
        <header
          className="orders-group-head"
          data-tone={aberto.key === "decidir" ? "info" : undefined}
        >
          <button
            type="button"
            className="orders-group-back"
            onClick={() => onOpenGroup?.(null)}
          >
            <ChevronLeft size={15} aria-hidden="true" />
            {t("orders.groups.backToAll")}
          </button>
          <span className="orders-group-kicker">
            {t(`orders.groups.${aberto.key}`)}
          </span>
          <span className="orders-group-count">
            {/* Mesmo aqui o numero e honesto: a pagina pode ter trazido menos
                do que o grupo tem, e esconder isso na vista que existe para
                MOSTRAR TUDO seria a pior hora para mentir. */}
            {aberto.orders.length < aberto.total
              ? t("orders.groups.countOf", {
                  visible: aberto.orders.length,
                  total: aberto.total,
                })
              : aberto.total}
          </span>
        </header>
        <div className="orders-group-rows">
          {aberto.orders.map((order) => (
            <div key={order.id} className="orders-row-slot">
              {cartao(order)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="orders-list" ref={attachList}>
      {visible.map((group) => {
        if (group.total === 0) return null;
        const done = group.key === "concluidos";
        const collapsed = done && !doneExpanded;
        const rows = collapsed ? [] : group.orders;
        /*
         * Quantas linhas deste grupo cabem. Sem medida ainda, cabem todas —
         * e quando a conta existe ela e o teto, nunca o total: o cabecalho
         * abaixo passa a dizer "4 de 9" sozinho.
         */
        const fitting = fit?.[group.key];
        const shown = fitting === undefined ? rows.length : fitting;
        return (
          <section
            key={group.key}
            className="orders-group"
            data-group={group.key}
            data-fit-group={group.key}
          >
            <header
              className="orders-group-head"
              data-fit-header=""
              data-tone={group.key === "decidir" ? "info" : undefined}
              /*
               * A APRESENTACAO DO CABECALHO, decidida pela regra pura
               * (`groupHeadKind`): com linha a vista ele e rotulo; sem nenhuma
               * ele E o grupo, e a folha o desenha como LINHA-RESUMO — alta,
               * com borda tracejada, do tamanho de um alvo de toque. Cabecalho
               * sozinho, do tamanho de um rotulo, nao parece porta nenhuma.
               */
              data-head={groupHeadKind({ shown, total: group.total })}
            >
              {/*
                * A PORTA. Rotulo e contagem moram DENTRO do botao: no mockup e
                * o cabecalho inteiro (e o "+N") que abre "todos os pedidos
                * deste estado". O recolher/expandir de "Concluidos hoje" fica
                * FORA dele — botao dentro de botao nao e markup valido, e o
                * teclado perderia um dos dois.
                */}
              <button
                type="button"
                className="orders-group-open"
                data-open-group={group.key}
                aria-label={t("orders.groups.openGroup", {
                  group: t(`orders.groups.${group.key}`),
                  count: group.total,
                })}
                onClick={() => onOpenGroup?.(group.key)}
              >
                <span className="orders-group-kicker">
                  {t(`orders.groups.${group.key}`)}
                </span>
                <span className="orders-group-count">
                  {/* O que nao coube e dito, nao escondido — e o "nao coube"
                      agora inclui as duas causas: a pagina que nao trouxe, e a
                      altura que nao deu. */}
                  {!collapsed && shown < group.total
                    ? t("orders.groups.countOf", {
                        visible: shown,
                        total: group.total,
                      })
                    : group.total}
                </span>
              </button>
              {done ? (
                <button
                  type="button"
                  className="orders-group-toggle"
                  onClick={onToggleDone}
                >
                  {doneExpanded
                    ? t("orders.groups.collapse")
                    : t("orders.groups.show", { count: group.total })}
                </button>
              ) : (
                group.deadline && (
                  <span className="orders-group-deadline">
                    {new Date(group.deadline).toLocaleTimeString(undefined, {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                )
              )}
            </header>

            {rows.length > 0 && (
              <div className="orders-group-rows">
                {rows.map((order, index) => (
                  /*
                   * A linha e MONTADA sempre e escondida por `hidden` quando
                   * nao cabe: a medida precisa da geometria dela, e desmontar
                   * tiraria justamente o que ha para medir. `hidden` some da
                   * tela e da arvore de acessibilidade — o leitor de tela le a
                   * mesma lista que o olho, incluindo o "4 de 9" do cabecalho.
                   */
                  <div
                    key={order.id}
                    className="orders-row-slot"
                    data-fit-row=""
                    hidden={index >= shown}
                  >
                    {cartao(order)}
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/**
 * Valor do chip AGENDADO: `undefined` = imediato (sem chip), `string` = hora
 * combinada, `null` = agendado sem hora conhecida.
 *
 * O vinculo do PROPRIO pedido vem primeiro porque ele sobrevive ao aceite; a
 * fila de aceite fica como reserva para o pedido que ainda nao materializou o
 * agendamento no vinculo.
 */
function resolveScheduledChip(
  order: Order,
  scheduledByOrderId?: ReadonlyMap<string, string | null>,
): string | null | undefined {
  const link = order.channelLink;
  if (link && (link.orderTiming ?? "").toUpperCase() === "SCHEDULED") {
    return link.scheduledTo ?? getOrderScheduledStart(order)?.toISOString() ?? null;
  }
  if (scheduledByOrderId?.has(order.id)) {
    return scheduledByOrderId.get(order.id) ?? null;
  }
  return undefined;
}
