import { useEffect, useRef, useState } from "react";
import { api, ShopError, type JourneyStep, type Store } from "../api";
import { money } from "../format";
import { afterMotion } from "../state/motion";
import { settlesActiveOrder, stepFromTracked } from "../state/journey";
import type { ConfirmedOrderTransaction } from "../state/public-order-transaction";
import { scheduledLabel } from "../state/schedule";
import { Sheet } from "./Sheet";
import { storeTime } from "./StoreContact";
import { t } from "../strings";

/**
 * A FAIXA DE PEDIDO ATIVO (Onda 5).
 *
 * O tombstone confirmado deixou de sequestrar `/pedir/:slug` para a tela done:
 * o cardapio abre liberado, e cada pedido em andamento vira UMA faixa
 * persistente entre a barra compacta e o conteudo — ponto pulsante, o estado
 * real e o convite de acompanhar. Tocar leva a `/p/:token`, que continua sendo
 * o comprovante.
 *
 * TRES REGRAS DE HONESTIDADE, todas visiveis no codigo:
 *
 *   1. O estado vem do TRACKING quando a faixa monta. Ate a resposta chegar, a
 *      frase e neutra ("Pedido em andamento") — que e verdade em qualquer
 *      degrau. Falha de rede mantem a frase neutra: ela continua verdadeira.
 *   2. Pedido que TERMINOU (entregue/retirado/cancelado — `settlesActiveOrder`)
 *      nao ganha faixa: a descoberta da baixa acontece aqui mesmo, e a faixa
 *      sai com fade antes de o tombstone ser removido. Token que o servidor
 *      nao conhece mais (404) segue o mesmo caminho.
 *   3. Tres ou mais pedidos viram UMA faixa agregada que abre a lista na
 *      camada (`Sheet`) — tres faixas empilhadas empurrariam o cardapio para
 *      baixo da dobra, o defeito que a faixa unica do historico ja consertou.
 *
 * EM FLUXO, nunca sticky: e por estar no fluxo que as secoes do cardapio ja a
 * incluem no proprio `offsetTop`, e o scroll-spy (linha de leitura fixa sobre a
 * pilha sticky) nao desalinha com a faixa montada — ver o comentario no ponto
 * de render, em `App.tsx`.
 *
 * SEM `<h1>`: o titulo da pagina e do `StoreHero`, e um segundo h1 daria dois
 * titulos ao leitor de tela (a mesma regra da barra compacta, provada pelo
 * pub03).
 */

/**
 * Espelha `--store-dur-standard`. A saida usa a lei "sair e mais rapido que
 * entrar": fade curto, e so DEPOIS o tombstone sai do storage — remover antes
 * desmontaria a faixa no meio da propria despedida.
 */
const EXIT_MS = 200;

/**
 * O QUE FAZER COM A FALHA DA CONSULTA — e por que ela precisa de uma funcao.
 *
 * A faixa pergunta UMA vez por montagem, marcando o token em `asked`. So o
 * abort de remontagem devolvia a marca; qualquer outra rejeicao que nao fosse
 * 404 — rede oscilando, 500, resposta fora do schema — deixava o token em
 * `asked` PARA SEMPRE. A faixa ficava congelada na frase neutra ("Pedido em
 * andamento") ate o cliente recarregar a pagina: o estado real existia no
 * servidor, a tela tinha desistido de perguntar, e nada na interface dizia
 * isso.
 *
 * Sao dois desfechos, e nao tres: `settle` e a baixa do 404 (o servidor nao
 * conhece mais o token); `ask-again` cobre TODO o resto, inclusive o abort. A
 * marca volta e a proxima montagem — ou a proxima mudanca na lista — pergunta
 * de novo. Nao vira laco: `asked` e uma ref, e mexer nela nao dispara efeito
 * nenhum sozinho.
 */
export type StripFailure = "settle" | "ask-again";

export function stripFailureFor(caught: unknown): StripFailure {
  return caught instanceof ShopError && caught.status === 404
    ? "settle"
    : "ask-again";
}

/** A palavra curta de cada degrau — titulo de faixa, nao frase de tela. */
function labelOf(step: JourneyStep | undefined): string {
  switch (step) {
    case "PENDING_REVIEW":
      return t.track.trailSent;
    case "ACEITO":
      return t.track.acceptedTitle;
    case "EM_PREPARO":
      return t.orders.activePreparing;
    case "PRONTO":
      return t.track.readyTitle;
    case "PRONTO_PARA_RETIRAR":
      return t.track.readyPickupTitle;
    case "SAIU_PARA_ENTREGA":
      return t.track.dispatchedTitle;
    default:
      return t.orders.activeNeutral;
  }
}

export function ActiveOrderStrips({
  slug,
  store,
  orders,
  onOpen,
  onSettled,
}: {
  slug: string;
  store: Store;
  /** Tombstones confirmados, do mais antigo ao mais novo (ordem do storage). */
  orders: ConfirmedOrderTransaction[];
  /** Abre o acompanhamento: `/pedir/:slug/p/:token`. */
  onOpen: (token: string) => void;
  /** Da baixa no tombstone — o pedido terminou ou o token morreu. */
  onSettled: (token: string) => void;
}) {
  const [steps, setSteps] = useState<Record<string, JourneyStep>>({});
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [listOpen, setListOpen] = useState(false);
  /** Tokens ja consultados nesta montagem: a faixa pergunta UMA vez. */
  const asked = useRef(new Set<string>());
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  /**
   * A baixa em dois tempos: fade primeiro, storage depois. No modo agregado
   * nao ha faixa individual para despedir — a contagem so atualiza.
   */
  const retire = (token: string) => {
    if (ordersRef.current.length >= 3) {
      onSettled(token);
      return;
    }
    setLeaving((current) => new Set(current).add(token));
    afterMotion(() => onSettled(token), EXIT_MS);
  };

  const tokens = orders.map((order) => order.outcome.result.trackingToken);
  useEffect(() => {
    let cancelled = false;
    const controllers: AbortController[] = [];
    for (const order of ordersRef.current) {
      const token = order.outcome.result.trackingToken;
      if (asked.current.has(token)) continue;
      asked.current.add(token);
      const controller = new AbortController();
      controllers.push(controller);
      void api
        .track(slug, token, { signal: controller.signal })
        .then((tracked) => {
          if (cancelled) return;
          const step = stepFromTracked(tracked);
          if (!step) return;
          if (settlesActiveOrder(step)) retire(token);
          else setSteps((current) => ({ ...current, [token]: step }));
        })
        .catch((caught: unknown) => {
          if (cancelled) return;
          if (stripFailureFor(caught) === "settle") {
            // O 404 uniforme: o servidor nao conhece mais este token. A faixa
            // nao pode prometer acompanhamento de um pedido que nao reabre.
            retire(token);
            return;
          }
          // Abort da remontagem, rede caida, 500, resposta fora do schema: a
          // frase neutra continua sendo verdade e a faixa fica — mas a marca
          // VOLTA, ou esta rejeicao congelaria a faixa ate o cliente
          // recarregar a pagina.
          asked.current.delete(token);
        });
    }
    return () => {
      cancelled = true;
      for (const controller of controllers) controller.abort();
    };
    // Uma consulta por token, refeita so quando a LISTA muda (baixa/pedido
    // novo); `retire`/`steps` sao consequencia da consulta, nao gatilho dela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, tokens.join(",")]);

  if (orders.length === 0) return null;

  // Mais novo primeiro: e o pedido de agora que a pessoa veio conferir.
  const visible = [...orders].reverse();

  /**
   * PARA QUANDO, quando o pedido foi agendado.
   *
   * A faixa dizia so o degrau, e num pedido para amanha "Pedido enviado" faz a
   * pessoa esperar comida hoje. `null` continua sendo o pedido de sempre, sem
   * linha nenhuma.
   *
   * O DADO VEM DO TOMBSTONE, e continua vindo de la depois de 29/08 — quando o
   * acompanhamento tambem passou a devolver `scheduledFor`. A faixa e uma lista
   * de VARIOS pedidos e nao consulta nenhum deles: ler a hora do servidor aqui
   * custaria um GET por pedido no cardapio, para pintar uma linha que a memoria
   * local ja tem. Quem consulta e a tela de acompanhamento, que abre um pedido
   * so — e e la que o campo novo importa, porque e ela que reabre noutro
   * aparelho.
   */
  const scheduleOf = (order: ConfirmedOrderTransaction): string | null => {
    const at = order.outcome.result.scheduledFor;
    if (!at) return null;
    const quando = scheduledLabel(at, Date.now(), store.locale, store.timezone);
    return quando ? t.schedule.scheduledFor(quando) : null;
  };

  if (orders.length >= 3) {
    return (
      <>
        {/* Um filho SO dentro do wrapper `.shop-layout` do App — o mesmo
            contrato de grade da faixa do historico (`RecentOrderStrip`). */}
        <div className="shop-active-stack">
          <button
            type="button"
            className="shop-active"
            onClick={() => setListOpen(true)}
          >
            <span className="shop-active__dot" aria-hidden="true" />
            <span className="shop-active__text">
              <strong>{t.orders.activeMany(orders.length)}</strong>
              <span className="shop-active__tap">· {t.orders.activeTap}</span>
            </span>
          </button>
        </div>
        {listOpen ? (
          <Sheet
            title={t.orders.activeListTitle}
            onClose={() => setListOpen(false)}
          >
            <ul className="shop-recent__list">
              {visible.map((order) => {
                const token = order.outcome.result.trackingToken;
                const agendado = scheduleOf(order);
                return (
                  <li key={token} className="shop-recent">
                    <div className="shop-recent__facts">
                      <p className="shop-recent__title">
                        {labelOf(steps[token])}
                      </p>
                      <p className="shop-recent__meta">
                        <strong>
                          {money(order.outcome.result.totalCents, store)}
                        </strong>
                        {" · "}
                        {storeTime(order.outcome.at, store)}
                        {/* Na lista de tres ou mais, o agendado e o unico jeito
                            de a pessoa saber QUAL deles e o de hoje. */}
                        {agendado ? (
                          <>
                            {" · "}
                            {agendado}
                          </>
                        ) : null}
                      </p>
                    </div>
                    <div className="shop-recent__actions">
                      <button
                        type="button"
                        className="shop-btn shop-btn--primary"
                        onClick={() => {
                          setListOpen(false);
                          onOpen(token);
                        }}
                      >
                        {t.orders.track}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Sheet>
        ) : null}
      </>
    );
  }

  return (
    <div className="shop-active-stack">
      {visible.map((order) => {
        const token = order.outcome.result.trackingToken;
        const agendado = scheduleOf(order);
        return (
          <button
            key={token}
            type="button"
            className={
              leaving.has(token) ? "shop-active is-leaving" : "shop-active"
            }
            onClick={() => onOpen(token)}
          >
            <span className="shop-active__dot" aria-hidden="true" />
            <span className="shop-active__text">
              <strong>{labelOf(steps[token])}</strong>
              {/* O agendado dito ANTES do convite: e ele que responde "por que
                  ainda nao chegou?" sem a pessoa precisar abrir a tela. */}
              {agendado ? (
                <span className="shop-active__tap">· {agendado}</span>
              ) : null}
              <span className="shop-active__tap">· {t.orders.activeTap}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
