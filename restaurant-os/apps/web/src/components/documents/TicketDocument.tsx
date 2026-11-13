import { useTranslation } from "react-i18next";
import type {
  DocumentEnvelope,
  TicketChannelInfo,
  TicketCharge,
  TicketDocumentData,
} from "../../lib/api";
import {
  formatDateTime,
  formatMoney,
  formatTime,
  paymentMethodLabel as recordedPaymentLabel,
} from "./documents.utils";
import { CourierSlipBlock } from "./CourierSlipBlock";
import { isPartnerDelivery } from "../../lib/channel-origin.js";

/**
 * Comanda da cozinha ou do bar, NA MESMA ORDEM DA TERMICA (06/11/2026):
 * para quem (atendimento, codigo e CLIENTE), quando, de onde veio,
 * observacoes, itens, valores e pagamento, entrega e a hora da impressao.
 * Antes a versao do navegador era uma lista de campos em outra ordem, e o
 * dono, ao reimprimir pelo Windows, recebeu "uma comanda diferente".
 */
export function TicketDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<TicketDocumentData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const tz = envelope.branch.timezone;
  const channel = d.channel ?? null;
  // Mesa (ou documento antigo sem atendimento): o titulo e a mesa. Retirada,
  // balcao e entrega: o titulo e o atendimento e o codigo do pedido, nunca
  // "Mesa #R-58D3B9" (o servidor preenche `table` com o codigo).
  const isTable = !channel && (!d.channelType || d.channelType === "DINE_IN");
  const service = d.channelType ? serviceLabel(t, d.channelType) : null;

  return (
    <div className="doc-body doc-ticket">
      {/* 1. PARA QUEM. Pedido de canal: o rotulo grande e o numero do app
          ("iFood #1234"), nunca "Mesa 1234". */}
      <section className="doc-ticket-who">
        {isTable && service && <p className="doc-ticket-service">{service}</p>}
        <p className="doc-ticket-big">
          {channel
            ? t("documents.ticket.channel.provider", {
                provider: providerLabel(channel.provider),
              })
            : !isTable
              ? service
              : t("documents.ticket.table")}
        </p>
        <p className="doc-ticket-big">
          {channel ? (
            <span className="doc-ticket-channel-code">
              #{channel.displayId ?? d.table}
            </span>
          ) : isTable ? (
            d.table
          ) : (
            d.orderCode
          )}
        </p>
        {channel?.partnerOrderId && (
          <p className="doc-ticket-partner-order">
            {t("documents.ticket.channel.partnerOrderId", {
              id: channel.partnerOrderId,
            })}
          </p>
        )}
      </section>

      {d.customerName && !channel && (
        <section className="doc-ticket-customer">
          <p className="doc-section-title">
            {t("documents.ticket.customerTitle")}
          </p>
          <p className="doc-ticket-big doc-ticket-customer-name">
            {d.customerName}
          </p>
          {d.customerPhone && (
            <p className="doc-strong">
              {t("documents.ticket.customerPhone", { phone: d.customerPhone })}
            </p>
          )}
        </section>
      )}

      {/* ALTERACAO DO PEDIDO: antes do horario, como na termica — acrescimo,
          substituicao ou "nao faca", com as palavras que o servidor monta. */}
      {d.change?.title && (
        <div
          className={`doc-ticket-change doc-ticket-change--${d.change.kind.toLowerCase()}`}
        >
          <strong>{d.change.title}</strong>
          {d.change.hint && <span>{d.change.hint}</span>}
        </div>
      )}

      {/* 2. QUANDO: o agendado e o pedido que NAO e para agora; o prazo e o
          que o cliente recebeu como promessa. */}
      <section className="doc-ticket-when-block">
        {d.scheduledFor && (
          <p className="doc-ticket-when doc-ticket-when--scheduled">
            {t("documents.ticket.scheduled", {
              time: formatDateTime(d.scheduledFor, tz),
            })}
          </p>
        )}
        <div className="doc-ticket-charge-row">
          <span>{t("documents.ticket.orderedAt")}</span>
          <span>{formatDateTime(d.sentAt, tz)}</span>
        </div>
        {d.promisedBy && !d.scheduledFor && (
          <div className="doc-ticket-charge-row doc-strong">
            <span>{t("documents.ticket.promisedByLabel")}</span>
            <span>{formatDateTime(d.promisedBy, tz)}</span>
          </div>
        )}
      </section>

      {/* De onde veio (menor). */}
      <section className="doc-ticket-info">
        <div className="doc-ticket-charge-row">
          <span>{t("documents.ticket.placeLine", { station: d.station })}</span>
          <span>{d.ticketCode}</span>
        </div>
        {isTable && (
          <div className="doc-ticket-charge-row">
            <span>{t("documents.ticket.order")}</span>
            <span>{d.orderCode}</span>
          </div>
        )}
        {d.origin && (
          <p>
            {t("documents.ticket.originLine", {
              origin: t(
                d.origin === "IFOOD"
                  ? "documents.ticket.originIfood"
                  : d.origin === "NINETYNINE_FOOD"
                    ? "documents.ticket.originNinetyNineFood"
                  : d.origin === "PUBLIC_LINK"
                    ? "documents.ticket.originPublicLink"
                    : "documents.ticket.originInternal",
              ),
            })}
          </p>
        )}
        {d.billCode && (
          <p>{t("documents.ticket.billLine", { code: d.billCode })}</p>
        )}
        {d.attendant && (
          <p>
            {t("documents.ticket.attendant")}: {d.attendant}
          </p>
        )}
      </section>

      {d.orderNotes && (
        <section className="doc-ticket-order-notes">
          <p className="doc-section-title">
            {t("documents.ticket.orderNotesTitle")}
          </p>
          <p className="doc-ticket-note doc-strong">{d.orderNotes}</p>
        </section>
      )}

      {/* 3. O QUE. */}
      <p className="doc-section-title">
        {t("documents.ticket.itemsTitle", { count: d.itemCount })}
      </p>
      <ul className="doc-ticket-items">
        {d.items.map((item, index) => (
          <li key={index}>
            <p className="doc-ticket-line">
              <span className="doc-qty">{item.quantity}x</span>
              <span className="doc-name">{item.name}</span>
              {d.charge && typeof item.totalCents === "number" && (
                <span className="doc-ticket-price">
                  {formatMoney(item.totalCents)}
                </span>
              )}
            </p>
            {item.flavors && item.flavors.length > 0 && (
              <div className="doc-ticket-flavors">
                <p className="doc-ticket-flavors-title">
                  {flavorTitle(t, item.flavors.length, item.quantity)}
                </p>
                <ul className="doc-ticket-mods">
                  {item.flavors.map((flavor, flavorIndex) => (
                    <li key={flavorIndex}>
                      {item.flavors!.length > 1
                        ? `${flavor.portion} ${flavor.name}`
                        : flavor.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {item.modifiers.length > 0 && (
              <ul className="doc-ticket-mods">
                {item.modifiers.map((modifier, modIndex) => (
                  <li key={modIndex}>
                    {modifier.group}: {modifier.name}
                    {d.charge && modifier.priceCents ? (
                      <span className="doc-ticket-price">
                        +{formatMoney(modifier.priceCents)}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {item.notes && (
              <p className="doc-ticket-note">
                {t("documents.ticket.notes", { notes: item.notes })}
              </p>
            )}
          </li>
        ))}
      </ul>

      <hr className="doc-rule" />

      {d.charge ? (
        <TicketChargeBlock charge={d.charge} />
      ) : (
        <p className="doc-ticket-total">
          {t("documents.ticket.itemCount", { count: d.itemCount })}
        </p>
      )}

      {channel && <TicketChannelBlock channel={channel} timezone={tz} />}

      <p className="doc-ticket-printed">
        {t("documents.ticket.printedAt", {
          time: formatDateTime(envelope.issuedAt, tz),
        })}
      </p>

      {d.courier && <CourierSlipBlock slip={d.courier} />}
    </div>
  );
}

/**
 * VALORES E PAGAMENTO (balcao, retirada e entrega) — o mesmo bloco da
 * termica: subtotal, taxa, desconto, TOTAL e a decisao de quem entrega a
 * sacola, PAGO ou COBRAR o que falta com a forma e o troco.
 */
function TicketChargeBlock({ charge }: { charge: TicketCharge }) {
  const { t } = useTranslation();
  if (charge.kind === "ELSEWHERE") {
    return (
      <p className="doc-ticket-total">
        {t("documents.ticket.charge.elsewhere", { code: charge.ticketCode })}
      </p>
    );
  }
  const paidHow =
    charge.paidLabel ??
    (charge.paidMethods.length > 0
      ? t("documents.ticket.charge.paidAtStore", {
          methods: charge.paidMethods.map(recordedPaymentLabel).join(" + "),
        })
      : null);
  return (
    <section className="doc-ticket-charge">
      <p className="doc-section-title">{t("documents.ticket.charge.title")}</p>
      <div className="doc-ticket-charge-row">
        <span>
          {t("documents.ticket.charge.subtotal", {
            count: charge.orderItemCount,
          })}
        </span>
        <span>{formatMoney(charge.subtotalCents)}</span>
      </div>
      {charge.otherTicketItems > 0 && (
        <p className="doc-ticket-charge-note">
          {t("documents.ticket.charge.otherTicket", {
            count: charge.otherTicketItems,
          })}
        </p>
      )}
      {charge.extras.map((extra, index) => (
        <div className="doc-ticket-charge-row" key={index}>
          <span>{extra.label}</span>
          <span>{formatMoney(extra.cents)}</span>
        </div>
      ))}
      {charge.discountCents > 0 && (
        <div className="doc-ticket-charge-row">
          <span>
            {charge.discountLabel
              ? t("documents.ticket.charge.discountWith", {
                  label: charge.discountLabel,
                })
              : t("documents.ticket.charge.discount")}
          </span>
          <span>-{formatMoney(charge.discountCents)}</span>
        </div>
      )}
      <div className="doc-ticket-charge-row doc-ticket-charge-total">
        <span>{t("documents.ticket.charge.total")}</span>
        <span>{formatMoney(charge.totalCents)}</span>
      </div>
      {charge.status === "PAID" ? (
        <div className="doc-ticket-charge-pay is-paid">
          <p className="doc-ticket-charge-big">
            {t("documents.ticket.charge.paid")}
          </p>
          <p className="doc-strong">
            {t("documents.ticket.charge.dontCharge")}
          </p>
          {paidHow && <p>{paidHow}</p>}
        </div>
      ) : (
        <div className="doc-ticket-charge-pay">
          {charge.paidCents > 0 && (
            <div className="doc-ticket-charge-row">
              <span>{t("documents.ticket.charge.alreadyPaid")}</span>
              <span>{formatMoney(charge.paidCents)}</span>
            </div>
          )}
          <p className="doc-ticket-charge-big">
            {t("documents.ticket.charge.toCharge", {
              value: formatMoney(charge.dueCents),
            })}
          </p>
          <div className="doc-ticket-charge-row">
            <span>{t("documents.ticket.charge.method")}</span>
            <span>
              {t(
                `documents.ticket.charge.methods.${charge.method ?? "UNKNOWN"}`,
              )}
            </span>
          </div>
          {charge.method === "CASH" &&
            (charge.cashTenderedCents && charge.cashChangeCents ? (
              <>
                <div className="doc-ticket-charge-row">
                  <span>{t("documents.ticket.charge.paysWith")}</span>
                  <span>{formatMoney(charge.cashTenderedCents)}</span>
                </div>
                <div className="doc-ticket-charge-row doc-strong">
                  <span>{t("documents.ticket.charge.change")}</span>
                  <span>{formatMoney(charge.cashChangeCents)}</span>
                </div>
              </>
            ) : (
              <p className="doc-strong">{t("documents.ticket.charge.exact")}</p>
            ))}
        </div>
      )}
    </section>
  );
}

/**
 * A pizza do montador e UMA pizza: o titulo diz isso antes das metades, para
 * "2 sabores" nunca ser lido como "2 pizzas" (o mesmo texto da termica).
 */
function flavorTitle(
  t: (key: string, options?: Record<string, unknown>) => string,
  count: number,
  quantity: number,
) {
  if (count <= 1) return t("documents.ticket.flavorsWhole");
  const each = quantity > 1;
  if (count === 2) {
    return t(
      each
        ? "documents.ticket.flavorsHalfEach"
        : "documents.ticket.flavorsHalfOne",
    );
  }
  return t(
    each
      ? "documents.ticket.flavorsManyEach"
      : "documents.ticket.flavorsManyOne",
    { count },
  );
}

function serviceLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  channelType: NonNullable<TicketDocumentData["channelType"]>,
) {
  return t(
    channelType === "DELIVERY"
      ? "documents.ticket.serviceDelivery"
      : channelType === "TAKEAWAY"
        ? "documents.ticket.serviceTakeaway"
        : channelType === "COUNTER"
          ? "documents.ticket.serviceCounter"
          : "documents.ticket.serviceDineIn",
  );
}

function providerLabel(provider: string) {
  return provider === "IFOOD" ? "iFood" : provider;
}

/**
 * Bloco ENTREGA da comanda de pedido de canal.
 *
 * E o que o analista da homologacao confere NO PAPEL e o que o entregador le
 * sem abrir tela nenhuma: numero do app, cliente, localizador (que ELE digita
 * no 0800 do iFood para falar com o cliente), codigo de coleta, endereco com
 * complemento e referencia, pagamento com bandeira e troco, cupom com
 * patrocinador, CPF/CNPJ, janela do agendado e — em secao propria — as
 * observacoes da entrega.
 */
function TicketChannelBlock({
  channel,
  timezone,
}: {
  channel: TicketChannelInfo;
  timezone: string;
}) {
  const { t } = useTranslation();
  const schedule =
    channel.schedule?.orderTiming === "SCHEDULED" ? channel.schedule : null;

  return (
    <section className="doc-ticket-channel">
      <hr className="doc-rule" />
      <p className="doc-section-title">{t("documents.ticket.channel.title")}</p>
      <dl className="doc-meta">
        {channel.customerName && (
          <div>
            <dt>{t("documents.ticket.channel.customer")}</dt>
            <dd>{channel.customerName}</dd>
          </div>
        )}
        {channel.customerPhone && (
          <div>
            <dt>{t("documents.ticket.channel.phone")}</dt>
            <dd>{channel.customerPhone}</dd>
          </div>
        )}
        {channel.localizer && (
          <div>
            <dt>{t("documents.ticket.channel.localizer")}</dt>
            <dd>
              <span className="doc-ticket-channel-code">
                {channel.localizer}
              </span>
            </dd>
          </div>
        )}
        {channel.pickupCode && (
          <div>
            <dt>{t("documents.ticket.channel.pickupCode")}</dt>
            <dd>
              <span className="doc-ticket-channel-code">
                {channel.pickupCode}
              </span>
            </dd>
          </div>
        )}
        {channel.deliveredBy && (
          <div>
            <dt>{t("documents.ticket.channel.deliveredBy")}</dt>
            <dd>
              {isPartnerDelivery(channel.deliveredBy)
                ? t("documents.ticket.channel.deliveredByPartner")
                : t("documents.ticket.channel.deliveredByMerchant")}
            </dd>
          </div>
        )}
      </dl>
      {channel.localizer && (
        <p className="doc-ticket-channel-hint">
          {t("documents.ticket.channel.localizerHint")}
        </p>
      )}

      {channel.address && (
        <dl className="doc-meta">
          {channel.address.line && (
            <div>
              <dt>{t("documents.ticket.channel.address")}</dt>
              <dd>{channel.address.line}</dd>
            </div>
          )}
          {channel.address.complement && (
            <div>
              <dt>{t("documents.ticket.channel.complement")}</dt>
              <dd>{channel.address.complement}</dd>
            </div>
          )}
          {channel.address.neighborhood && (
            <div>
              <dt>{t("documents.ticket.channel.neighborhood")}</dt>
              <dd>{channel.address.neighborhood}</dd>
            </div>
          )}
          {channel.address.reference && (
            <div>
              <dt>{t("documents.ticket.channel.reference")}</dt>
              <dd>{channel.address.reference}</dd>
            </div>
          )}
        </dl>
      )}

      {schedule && (
        <dl className="doc-meta">
          <div>
            <dt>{t("documents.ticket.channel.scheduled")}</dt>
            <dd>
              {schedule.scheduledTo
                ? schedule.scheduledToEnd
                  ? t("documents.ticket.channel.scheduleWindow", {
                      start: formatDateTime(schedule.scheduledTo, timezone),
                      end: formatTime(schedule.scheduledToEnd, timezone),
                    })
                  : formatDateTime(schedule.scheduledTo, timezone)
                : "-"}
            </dd>
          </div>
          {schedule.preparationStartAt && (
            <div>
              <dt>{t("documents.ticket.channel.prepareAt")}</dt>
              <dd>{formatDateTime(schedule.preparationStartAt, timezone)}</dd>
            </div>
          )}
        </dl>
      )}

      {(channel.payment.length > 0 ||
        channel.benefits.length > 0 ||
        channel.customerDocument) && (
        <dl className="doc-meta">
          {channel.payment.map((method, index) => (
            <div key={`method-${index}`}>
              <dt>
                {[method.brand, paymentMethodLabel(t, method.method)]
                  .filter(Boolean)
                  .join(" · ")}
              </dt>
              <dd>
                {method.prepaid === true
                  ? t("documents.ticket.channel.prepaid")
                  : method.prepaid === false
                    ? t("documents.ticket.channel.payOnDelivery")
                    : ""}
              </dd>
            </div>
          ))}
          {channel.payment.map((method, index) =>
            typeof method.changeForCents === "number" ? (
              <div key={`change-${index}`}>
                <dt className="doc-ticket-channel-change">
                  {t("documents.ticket.channel.changeFor")}
                </dt>
                <dd className="doc-ticket-channel-change">
                  {formatMoney(method.changeForCents)}
                </dd>
              </div>
            ) : null,
          )}
          {channel.benefits.map((benefit, index) => (
            <div key={`benefit-${index}`}>
              <dt>
                {benefit.sponsor === "IFOOD"
                  ? t("documents.ticket.channel.benefitIfood")
                  : benefit.sponsor === "MERCHANT"
                    ? t("documents.ticket.channel.benefitMerchant")
                    : t("documents.ticket.channel.benefitOther", {
                        sponsor: benefit.sponsor ?? "?",
                      })}
                {benefit.description ? ` · ${benefit.description}` : ""}
              </dt>
              <dd>-{formatMoney(benefit.valueCents)}</dd>
            </div>
          ))}
          {channel.customerDocument && (
            <div>
              <dt>{t("documents.ticket.channel.document")}</dt>
              <dd>{channel.customerDocument}</dd>
            </div>
          )}
        </dl>
      )}

      {/* Observacoes da ENTREGA: secao propria com moldura — "portao azul",
          "nao tocar a campainha". Quebra de linha do cliente preservada. */}
      {channel.deliveryObservations && (
        <div className="doc-ticket-delivery-obs">
          <p className="doc-ticket-delivery-obs-title">
            {t("documents.ticket.channel.deliveryObservations")}
          </p>
          <p className="doc-ticket-delivery-obs-text">
            {channel.deliveryObservations}
          </p>
        </div>
      )}

      {/* Observacao do PEDIDO (extraInfo): o que o cliente pediu a LOJA —
          e a cozinha que le esta no papel. Mesma moldura da entrega. */}
      {channel.orderObservations && (
        <div className="doc-ticket-delivery-obs">
          <p className="doc-ticket-delivery-obs-title">
            {t("documents.ticket.channel.orderObservations")}
          </p>
          <p className="doc-ticket-delivery-obs-text">
            {channel.orderObservations}
          </p>
        </div>
      )}
    </section>
  );
}

const channelPaymentKey: Record<string, string> = {
  CREDIT: "documents.ticket.channel.method.credit",
  DEBIT: "documents.ticket.channel.method.debit",
  CASH: "documents.ticket.channel.method.cash",
  PIX: "documents.ticket.channel.method.pix",
  MEAL_VOUCHER: "documents.ticket.channel.method.mealVoucher",
  FOOD_VOUCHER: "documents.ticket.channel.method.foodVoucher",
};

function paymentMethodLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  method: string | null,
) {
  if (!method) return t("documents.ticket.channel.method.unknown");
  const key = channelPaymentKey[method.toUpperCase()];
  return key ? t(key) : method;
}
