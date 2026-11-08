import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Banknote,
  CreditCard,
  QrCode,
  TicketCheck,
  type LucideIcon,
} from "lucide-react";
import type { PanelPaymentIntent, PublicOrderPaymentIntent } from "../../lib/api";
import { formatCurrency, parseMoneyInput } from "../../ui/formatters";
import {
  PANEL_PAYMENT_INTENTS,
  changePreview,
  changeSuggestions,
  paymentIssue,
  type PaymentDraft,
} from "./payment-choice";
import "./payment-intent-field.css";

const ICON: Record<PanelPaymentIntent, LucideIcon> = {
  CASH_ON_DELIVERY: Banknote,
  CARD_ON_DELIVERY: CreditCard,
  PIX_ON_DELIVERY: QrCode,
  VOUCHER_ON_DELIVERY: TicketCheck,
};

/**
 * COMO O CLIENTE VAI PAGAR, no pedido feito no painel (07/11/2026).
 *
 * Quatro cartoes grandes (dinheiro, cartao, Pix, vale) e, no dinheiro, o
 * "troco para" com as notas mais provaveis ja prontas para um toque. O que
 * sair daqui vai para a comanda, para a via do entregador e para o detalhe do
 * pedido. Nada entra no caixa: e a intencao do cliente, nao um pagamento.
 *
 * Sob demanda (com o texto em `ordersEdit`): Pedidos mora a poucos KiB do teto
 * de bytes por rota e a entrada do painel esta no limite.
 */
export default function PaymentIntentField({
  value,
  onChange,
  totalCents,
  maxChangeCents,
  acceptsVoucher,
  required,
  context,
  showMissing = false,
}: {
  value: PaymentDraft;
  onChange: (next: PaymentDraft) => void;
  /** Total do pedido (na entrega, ja com a taxa). */
  totalCents: number;
  /** Teto de troco desta tela (`panelChangeLimit`); 0 = sem troco. */
  maxChangeCents: number;
  acceptsVoucher: boolean;
  required: boolean;
  context: "delivery" | "counter";
  /** O operador tentou enviar sem escolher: a falta aparece agora. */
  showMissing?: boolean;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const resultId = useId();
  // O texto do "outro valor" e do campo; o numero valido sobe para o pedido.
  const [otherText, setOtherText] = useState("");
  const intents = PANEL_PAYMENT_INTENTS.filter(
    (intent) => intent !== "VOUCHER_ON_DELIVERY" || acceptsVoucher,
  );
  const cash = value.paymentIntent === "CASH_ON_DELIVERY";
  const suggestions = changeSuggestions(totalCents, maxChangeCents);
  const issue = paymentIssue(value, {
    totalCents,
    maxChangeCents,
    required,
  });
  const change = changePreview(value, totalCents);
  const typedIsSuggestion =
    value.cashTenderedCents !== null &&
    suggestions.includes(value.cashTenderedCents) &&
    otherText === "";

  const pick = (intent: PanelPaymentIntent) => {
    if (value.paymentIntent === intent) {
      // Tocar de novo desmarca so onde a escolha e opcional.
      if (!required) onChange({ paymentIntent: null, cashTenderedCents: null });
      return;
    }
    setOtherText("");
    onChange({ paymentIntent: intent, cashTenderedCents: null });
  };

  const setTendered = (cents: number | null) => {
    setOtherText("");
    onChange({ paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: cents });
  };

  let result: { tone: "ok" | "issue" | "muted"; text: string } | null = null;
  if (cash) {
    if (maxChangeCents <= 0) {
      result = { tone: "muted", text: t("orders.payment.counterChangeOff") };
    } else if (issue?.key === "belowTotal") {
      result = {
        tone: "issue",
        text: t("orders.payment.belowTotal", {
          total: formatCurrency(issue.totalCents),
        }),
      };
    } else if (issue?.key === "aboveMax") {
      result = {
        tone: "issue",
        text: t("orders.payment.aboveMax", {
          max: formatCurrency(issue.maxChangeCents),
        }),
      };
    } else if (change !== null && change > 0) {
      result = {
        tone: "ok",
        text: t(
          context === "delivery"
            ? "orders.payment.changeDelivery"
            : "orders.payment.changeCounter",
          { change: formatCurrency(change) },
        ),
      };
    } else {
      result = { tone: "muted", text: t("orders.payment.exact") };
    }
  }

  return (
    <fieldset
      className="pif"
      aria-labelledby={titleId}
      data-missing={showMissing && issue?.key === "pickOne" ? "true" : undefined}
    >
      <legend className="pif-head" id={titleId}>
        <strong>{t("orders.payment.title")}</strong>
        <em>
          {required ? t("orders.payment.required") : t("orders.payment.optional")}
        </em>
      </legend>
      <div className="pif-options" role="group" aria-label={t("orders.payment.question")}>
        {intents.map((intent) => {
          const Icon = ICON[intent];
          const selected = value.paymentIntent === intent;
          return (
            <button
              key={intent}
              type="button"
              className="pif-option"
              aria-pressed={selected}
              data-selected={selected ? "true" : undefined}
              onClick={() => pick(intent)}
            >
              <Icon size={18} aria-hidden="true" />
              <span>
                <strong>{t(`orders.payment.method.${intent}`)}</strong>
                <small>{t(`orders.payment.methodHint.${intent}`)}</small>
              </span>
            </button>
          );
        })}
      </div>

      {cash && (
        <div className="pif-cash">
          {maxChangeCents > 0 && (
            <>
              <span className="pif-cash-label">
                {t("orders.payment.changeFor")}
              </span>
              <div className="pif-chips">
                <button
                  type="button"
                  className="pif-chip"
                  aria-pressed={value.cashTenderedCents === null}
                  onClick={() => setTendered(null)}
                >
                  {t("orders.payment.noChange")}
                </button>
                {suggestions.map((cents) => (
                  <button
                    key={cents}
                    type="button"
                    className="pif-chip"
                    aria-pressed={typedIsSuggestion && value.cashTenderedCents === cents}
                    onClick={() => setTendered(cents)}
                  >
                    {formatCurrency(cents)}
                  </button>
                ))}
                <label className="pif-other">
                  <span className="sr-only">
                    {t("orders.payment.otherAmountAria")}
                  </span>
                  <input
                    value={otherText}
                    inputMode="decimal"
                    placeholder={t("orders.payment.otherAmount")}
                    aria-describedby={resultId}
                    onChange={(event) => {
                      const text = event.target.value;
                      setOtherText(text);
                      if (!text.trim()) {
                        onChange({
                          paymentIntent: "CASH_ON_DELIVERY",
                          cashTenderedCents: null,
                        });
                        return;
                      }
                      const parsed = parseMoneyInput(text);
                      if (parsed.ok && parsed.cents > 0) {
                        onChange({
                          paymentIntent: "CASH_ON_DELIVERY",
                          cashTenderedCents: parsed.cents,
                        });
                      }
                    }}
                  />
                </label>
              </div>
            </>
          )}
          {result && (
            <p
              id={resultId}
              className="pif-result"
              data-tone={result.tone}
              role={result.tone === "issue" ? "alert" : "status"}
            >
              {result.text}
            </p>
          )}
        </div>
      )}

      {showMissing && issue?.key === "pickOne" && (
        <p className="pif-result" data-tone="issue" role="alert">
          {t("orders.payment.pickOne")}
        </p>
      )}
    </fieldset>
  );
}

/**
 * A forma no detalhe do pedido: "Dinheiro · troco para R$ 100,00". So existe
 * no pedido do painel; o link e o iFood mostram a deles no cartao de canal.
 */
export function PaymentIntentSummary({
  paymentIntent,
  cashTenderedCents,
}: {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null | undefined;
}) {
  const { t } = useTranslation();
  const method = t(`orders.payment.method.${paymentIntent}`);
  if (paymentIntent !== "CASH_ON_DELIVERY") {
    return <>{t("orders.payment.summary", { method })}</>;
  }
  return (
    <>
      {typeof cashTenderedCents === "number"
        ? t("orders.payment.summaryChange", {
            method,
            tendered: formatCurrency(cashTenderedCents),
          })
        : t("orders.payment.summaryExact", { method })}
    </>
  );
}

/** A linha "Pagamento" do cartao de atendimento no detalhe do pedido. */
export function PaymentIntentDetailRow({
  paymentIntent,
  cashTenderedCents,
}: {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <span>{t("orders.payment.title")}</span>
      <strong>
        <PaymentIntentSummary
          paymentIntent={paymentIntent}
          cashTenderedCents={cashTenderedCents}
        />
      </strong>
    </div>
  );
}
