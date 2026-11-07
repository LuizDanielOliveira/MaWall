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

/** Comanda da cozinha ou do bar — sem preco, foco no preparo. */
export function TicketDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<TicketDocumentData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const tz = envelope.branch.timezone;
  const channel = d.channel ?? null;
  // Retirada/entrega sem mesa: o servidor preenche `table` com o proprio
  // codigo do pedido, e a comanda imprimia "Mesa #R-58D3B9" logo acima de
  // "Pedido #R-58D3B9". O "Atendimento" ja diz Retirada/Entrega (o ESC/POS
  // faz o mesmo). "Sem mesa" do recibo de balcao continua aparecendo.
  const showTable =
    Boolean(channel) ||
    !d.channelType ||
    d.channelType === "DINE_IN" ||
    d.table !== d.orderCode;

  return (
    <div className="doc-body doc-ticket">
      <dl className="doc-meta">
        {showTable && (
          <div>
            {/* Pedido de canal: o rotulo grande e o numero do app ("iFood #1234"),
              nunca "Mesa 1234" — e por ele que o entregador e o cliente
              chamam o pedido. */}
            <dt>
              {channel
                ? t("documents.ticket.channel.provider", {
                    provider: providerLabel(channel.provider),
                  })
                : t("documents.ticket.table")}
            </dt>
            <dd>
              {channel ? (
                <span className="doc-ticket-channel-code">
                  #{channel.displayId ?? d.table}
                </span>
              ) : (
                d.table
              )}
            </dd>
          </div>
        )}
        <div>
          <dt>{t("documents.ticket.order")}</dt>
          <dd>{d.orderCode}</dd>
        </div>
        {d.billCode && (
          <div>
            <dt>{t("documents.ticket.bill")}</dt>
            <dd>{d.billCode}</dd>
          </div>
        )}
        {d.origin && (
          <div>
            <dt>{t("documents.ticket.origin")}</dt>
            <dd>
              {t(
                d.origin === "IFOOD"
                  ? "documents.ticket.originIfood"
                  : d.origin === "PUBLIC_LINK"
                    ? "documents.ticket.originPublicLink"
                    : "documents.ticket.originInternal",
              )}
            </dd>
          </div>
        )}
        {d.channelType && (
          <div>
            <dt>{t("documents.ticket.service")}</dt>
            <dd>
              {t(
                d.channelType === "DELIVERY"
                  ? "documents.ticket.serviceDelivery"
                  : d.channelType === "TAKEAWAY"
                    ? "documents.ticket.serviceTakeaway"
                    : d.channelType === "COUNTER"
                      ? "documents.ticket.serviceCounter"
                      : "documents.ticket.serviceDineIn",
              )}
            </dd>
          </div>
        )}
        {d.customerName && !channel?.customerName && (
          <div>
            <dt>{t("documents.ticket.channel.customer")}</dt>
            <dd>{d.customerName}</dd>
          </div>
        )}
        <div>
          <dt>{t("documents.ticket.ticket")}</dt>
          <dd>{d.ticketCode}</dd>
        </div>
        <div>
          <dt>{t("documents.ticket.station")}</dt>
          <dd>{d.station}</dd>
        </div>
        <div>
          <dt>{t("documents.ticket.sentAt")}</dt>
          <dd>{formatDateTime(d.sentAt, tz)}</dd>
        </div>
        {d.attendant && (
          <div>
            <dt>{t("documents.ticket.attendant")}</dt>
            <dd>{d.attendant}</dd>
          </div>
        )}
      </dl>

      {/* ALTERACAO DO PEDIDO: a primeira coisa que a cozinha le — acrescimo,
          substituicao ou "nao faca". O mesmo texto da termica. */}
      {d.change?.title && (
        <div
          className={`doc-ticket-change doc-ticket-change--${d.change.kind.toLowerCase()}`}
        >
          {/* Texto do servidor: as mesmas palavras da termica. */}
          <strong>{d.change.title}</strong>
          {d.change.hint && <span>{d.change.hint}</span>}
        </div>
      )}

      {/* QUANDO: o agendado e o pedido que NAO e para agora; o prazo e o que
          o cliente recebeu como promessa. O mesmo bloco da termica. */}
      {d.scheduledFor ? (
        <p className="doc-ticket-when doc-ticket-when--scheduled">
          {t("documents.ticket.scheduled", {
            time: formatDateTime(d.scheduledFor, tz),
          })}
        </p>
      ) : d.promisedBy ? (
        <p className="doc-ticket-when">
          {t("documents.ticket.promisedBy", {
            time: formatDateTime(d.promisedBy, tz),
          })}
        </p>
      ) : null}

      {d.orderNotes && (
        <p className="doc-ticket-note">
          {t("documents.ticket.orderNotes", { notes: d.orderNotes })}
        </p>
      )}

      <hr className="doc-rule" />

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
              {channel.deliveredBy === "IFOOD"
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
