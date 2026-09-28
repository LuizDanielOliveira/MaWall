import { useTranslation } from "react-i18next";
import { Route as RouteIcon, X } from "lucide-react";
import type {
  AddressCandidate,
  CourierPayTotal,
  DeliveryCourier,
  DeliveryQuote,
} from "../../lib/api";
import { emberPointerDown } from "../../ui/press-ember";
import { courierPayReasonKey, courierPayView } from "./courier-pay-view.js";
import { brl, km } from "./geo-sim";

/*
 * O ENSAIO DE ROTA EM CHUNK PROPRIO (Entregas V3 5.4). O painel so existe
 * depois de o operador escolher um endereco para simular; ele saiu do fecho
 * estatico da rota `/app/delivery` e chega por `import()` quando a escolha
 * acontece, para o mapa por corrida caber no teto sem subir o limite.
 */

/**
 * O ENSAIO DE ROTA: "daqui ate onde?" — e nada mais.
 *
 * PEDIDO DO DONO, com as palavras dele: "quero saber como ficaria rotas, para
 * meu restaurante ate algum lugar eu faco essa pesquisa". Ele nao pediu um
 * filtro da lista nem a rota de um pedido que ja existe: pediu uma pergunta
 * hipotetica.
 *
 * ESTE PAINEL NAO ESCREVE NADA. Nao ha `useMutation` aqui dentro, nao ha botao
 * que despache, nao ha entrega criada, nao ha linha gravada em lugar nenhum. O
 * rodape diz isso em portugues, porque uma tela que parece a de despacho
 * precisa desmentir a propria aparencia antes que alguem clique achando que
 * confirmou uma saida.
 *
 * E ELE NAO INVENTA NUMERO. Toda vez que o servidor se recusa a responder —
 * sem ponto da loja, roteirizador degradado, entregador sem regua de pagamento
 * — a tela diz o motivo no lugar do numero. `courierPayView` e a unica porta
 * por onde dinheiro de entregador passa: ela devolve `cents: null` quando nao
 * ha numero, e daqui para baixo nao existe caminho ate o formatador de moeda
 * que nao passe por essa guarda.
 */
export function RouteSimulationPanel({
  query,
  originConfigured,
  picked,
  quote,
  quoting,
  quoteFailed,
  onRetry,
  courier,
  onClose,
}: {
  query: string;
  originConfigured: boolean | null;
  picked: AddressCandidate;
  quote: DeliveryQuote | null;
  quoting: boolean;
  quoteFailed: boolean;
  onRetry: () => void;
  courier: DeliveryCourier | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  /*
   * O SELO DE MEDICAO TEM TRES ESTADOS, nao dois. "Nao medido" (sem ponto da
   * loja) e diferente de "medido em linha reta" (roteirizador fora do ar), e
   * os dois sao diferentes de "medido pelas ruas". Espremer os tres em
   * "estimado / exato" apagaria justamente a distincao que decide se o dono
   * pode prometer um horario ao cliente.
   */
  const medicao = !quote
    ? null
    : !quote.originConfigured
      ? t("delivery.simulation.notMeasured")
      : quote.estimated
        ? t("delivery.simulation.measuredStraight")
        : t("delivery.simulation.measuredByStreet");
  const pay = quote?.courierPay ?? null;
  const view = courierPayView(pay as CourierPayTotal | null);

  return (
    <aside
      className="rd-sim-panel rd-glass"
      aria-label={t("delivery.simulation.title")}
    >
      <header>
        <div>
          <span className="rd-sim-badge">
            <RouteIcon size={13} aria-hidden="true" />{" "}
            {t("delivery.simulation.badge")}
          </span>
          <strong>{t("delivery.simulation.title")}</strong>
          <small>{query}</small>
        </div>
        <button
          type="button"
          className="rd-sim-close"
          aria-label={t("delivery.simulation.closeAria")}
          onPointerDown={emberPointerDown}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      {originConfigured === false && (
        <p className="rd-sim-warn" role="status">
          {t("delivery.address.noOrigin")}
        </p>
      )}

      {
        <div className="rd-sim-body">
          {/*
            A ORIGEM E SEMPRE A LOJA, e a tela diz isso em vez de fingir que
            ela e escolhivel: a cotacao le o ponto da filial do proprio token e
            nao existe campo de origem em lugar nenhum do contrato.
          */}
          <p className="rd-sim-route">
            <span>{t("delivery.simulation.from")}</span>
            <b aria-hidden="true">{"\u2192"}</b>
            <span className="rd-sim-to">
              <em>{t("delivery.simulation.to")}</em> {picked.fullLabel}
            </span>
          </p>

          {quoting && (
            <p className="rd-sim-hint" role="status">
              {t("delivery.simulation.measuring")}
            </p>
          )}
          {!quoting && quoteFailed && (
            <p className="rd-sim-warn" role="alert">
              {t("delivery.simulation.error")}{" "}
              <button
                type="button"
                className="rd-sim-retry"
                onPointerDown={emberPointerDown}
                onClick={onRetry}
              >
                {t("delivery.simulation.again")}
              </button>
            </p>
          )}

          {quote && (
            <>
              <div className="rd-sim-facts">
                <div>
                  <span>{t("delivery.planner.distance")}</span>
                  <strong>
                    {quote.distanceKm == null
                      ? "\u2014"
                      : t("delivery.address.km", {
                          value: km(quote.distanceKm * 1000, i18n.language),
                        })}
                  </strong>
                  <small>{medicao}</small>
                </div>
                <div>
                  <span>{t("delivery.simulation.eta")}</span>
                  <strong>
                    {quote.etaMinutes == null
                      ? "\u2014"
                      : t("delivery.simulation.minutes", {
                          count: quote.etaMinutes,
                        })}
                  </strong>
                  {quote.etaMinutes == null && (
                    <small>{t("delivery.simulation.noEta")}</small>
                  )}
                </div>
                <div>
                  <span>{t("delivery.simulation.fee")}</span>
                  <strong>
                    {quote.feeCents == null ? "\u2014" : brl(quote.feeCents)}
                  </strong>
                  <small>
                    {quote.feeCents == null
                      ? t("delivery.simulation.noFee")
                      : quote.outOfRange
                        ? t("delivery.address.outBadge")
                        : t("delivery.simulation.radius", {
                            max: quote.maxKm,
                          })}
                  </small>
                </div>
              </div>

              {/*
                O REPASSE DO ENTREGADOR, quando ha um escolhido no filtro da
                doca. Sem escolha a tela CONVIDA a escolher em vez de mostrar
                um traco mudo — e nunca mostra R$ 0,00, que seria lido como
                "este entregador trabalha de graca".
              */}
              <div className="rd-sim-pay">
                <span>{t("delivery.simulation.courierPay")}</span>
                {!courier ? (
                  <small>{t("delivery.simulation.courierPick")}</small>
                ) : view == null ? (
                  <small>
                    {t("delivery.couriers.pay.reasons.DISTANCE_NOT_MEASURED")}
                  </small>
                ) : view.cents == null ? (
                  <small className="rd-pay-unknown">
                    {view.motivos
                      .map((motivo) => {
                        /*
                          A frase sai do CATALOGO pelo codigo, e traduz junto
                          com o resto da tela. `motivo.motivo` e o ultimo
                          recurso: um codigo que o servidor ganhou e o catalogo
                          ainda nao — melhor a frase em portugues do que a
                          chave crua no lugar do valor a pagar.
                        */
                        const chave = courierPayReasonKey(motivo.codigo);
                        return chave
                          ? t(chave, { faixa: motivo.faixa })
                          : motivo.motivo;
                      })
                      .join(" \u00b7 ")}
                  </small>
                ) : (
                  <strong className="rd-pay-amount">
                    {brl(view.cents)}
                    <b className="rd-sim-who">{courier.name}</b>
                  </strong>
                )}
              </div>

              {quote.geometry == null && (
                <p className="rd-sim-hint">
                  {t("delivery.simulation.noTrace")}
                </p>
              )}
            </>
          )}
        </div>
      }

      <footer className="rd-sim-foot">
        <small>{t("delivery.simulation.createsNothing")}</small>
      </footer>
    </aside>
  );
}
