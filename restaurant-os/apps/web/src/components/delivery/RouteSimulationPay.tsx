import { useTranslation } from "react-i18next";
import type { CourierPayTotal, DeliveryCourier } from "../../lib/api";
import { brl } from "./geo-sim";
import { courierPayReasonKey, courierPayView } from "./courier-pay-view.js";

/**
 * O REPASSE DO ENTREGADOR NO ENSAIO DE ROTA ("daqui ate onde?").
 *
 * E a linha de dinheiro do painel do ensaio (`RouteSimulationPanel`), e mora
 * FORA dele de proposito (28/09/2026). O painel chega por import(), sob
 * demanda; esta linha fica no fecho estatico da rota porque `courier-pay-view`
 * e dividido com a equipe e o portal do entregador (`CourierLinkActions`).
 * Importado do chunk do ensaio, ele obrigaria o empacotador a partir o chunk
 * compartilhado em dois — uma resposta a mais na abertura de toda Central, o
 * contrario do que tirar o painel do fecho queria.
 *
 * As regras sao as de sempre, e continuam todas AQUI: `courierPayView` e a
 * unica porta por onde dinheiro de entregador passa; ela devolve `cents: null`
 * quando nao ha numero, e a guarda vem antes do formatador de moeda.
 */
export function RouteSimulationPay({
  pay,
  courier,
}: {
  pay: CourierPayTotal | null;
  courier: DeliveryCourier | null;
}) {
  const { t } = useTranslation();
  const view = courierPayView(pay);

  return (
    <>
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
    </>
  );
}
