import { useTranslation } from "react-i18next";
import {
  Check,
  CreditCard,
  Info,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { formatCurrency } from "../../../../ui/formatters";
import { StorefrontPaymentStatus } from "../../StorefrontPaymentStatus";
import {
  StorefrontMoneyField,
  StorefrontStepperField,
  StorefrontSwitchField,
} from "../../storefront-v5-fields";
import {
  mpLinked,
  useMercadoPagoAccount,
  usePagBankCardReady,
} from "../cards/mp-account";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";

/*
 * Pagamentos › Cartao pelo site ($3-$5). SO INTERFACE: as mesmas chaves e o
 * mesmo PUT; o cartao so aparece na loja com a liberacao da plataforma e a
 * conta de recebimento com o cartao pronto — o selo diz o que a loja publicada
 * faz, e a nota diz o que a conta Mercado Pago informa (so leitura).
 *
 * As faixas sao as do DTO e do CHECK do banco (parcelas de 1 a 12; piso por
 * parcela ate o maior pedido que o link aceita). O exemplo "num pedido de
 * R$ 120,00" e a mesma conta da loja: parcela abaixo do piso nao aparece.
 */
const EXAMPLE_CENTS = 12_000;

export function CartaoPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { view, data } = engine;
  const account = useMercadoPagoAccount();
  const pagbankReady = usePagBankCardReady();
  const plans = Array.from(
    { length: view.cardMaxInstallments },
    (_, index) => index + 1,
  ).filter((count) => EXAMPLE_CENTS / count >= view.cardMinInstallmentCents);
  return (
    <div className="sfx-pbody">
      <PanelTab tab="cartao">
        <div className="sfx-part">
          <StorefrontSwitchField
            {...engine.blockProps}
            field="acceptsOnlineCard"
            icon={<CreditCard size={19} />}
            label={t("storefrontV5.ops.cartao.switch")}
            on={t("settings.storefront.payment.card.on")}
            off={t("settings.storefront.payment.card.off")}
            badge={
              <StorefrontPaymentStatus
                method="onlineCard"
                state={engine.paymentStates.onlineCard}
              />
            }
          />
          {pagbankReady ? (
            <p className="sfx-note sfx-note--ok">
              <Check size={16} aria-hidden="true" />
              <span>{t("storefrontV5.ops.cartao.pagbankReady")}</span>
            </p>
          ) : account.kind === "ready" ? (
            mpLinked(account.status) && account.status.cardReady ? (
              <p className="sfx-note sfx-note--ok">
                <Check size={16} aria-hidden="true" />
                <span>{t("storefrontV5.ops.cartao.accountReady")}</span>
              </p>
            ) : (
              <p className="sfx-note sfx-note--warn">
                <TriangleAlert size={16} aria-hidden="true" />
                <span>
                  {t(
                    mpLinked(account.status)
                      ? "storefrontV5.ops.cartao.cardPending"
                      : "storefrontV5.ops.cartao.accountMissing",
                  )}
                </span>
              </p>
            )
          ) : null}
          <p className="sfx-lockline">
            <ShieldCheck size={15} aria-hidden="true" />
            {t("storefrontV5.ops.pay.kitchenAfter")}
          </p>
        </div>
      </PanelTab>
      <PanelTab tab="parcelas">
        {data.acceptsOnlineCard ? (
          <div className="sfx-part">
            <StorefrontStepperField
              {...engine.blockProps}
              field="cardMaxInstallments"
              label={t("settings.storefront.payment.card.installments")}
              min={1}
              max={12}
              format={(value) =>
                t("storefrontV5.ops.cartao.times", { count: value })
              }
              hint={t("storefrontV5.ops.cartao.installmentsRange")}
            />
            <StorefrontMoneyField
              {...engine.blockProps}
              field="cardMinInstallmentCents"
              label={t("settings.storefront.payment.card.minInstallment")}
              maxCents={data.maxOrderCents}
              hint={t("storefrontV5.ops.cartao.minHint")}
            />
            <div className="sfx-note">
              <CreditCard size={16} aria-hidden="true" />
              <span className="sfx-note__text">
                <span>
                  {t("storefrontV5.ops.cartao.example", {
                    amount: formatCurrency(EXAMPLE_CENTS),
                  })}
                </span>
                <span className="sfx-plans">
                  {plans.map((count) => (
                    <span key={count} className="sfx-mono">
                      {t("storefrontV5.ops.cartao.plan", {
                        count,
                        value: formatCurrency(
                          Math.round(EXAMPLE_CENTS / count),
                        ),
                      })}
                    </span>
                  ))}
                </span>
              </span>
            </div>
            <p className="sfx-field__hint">
              {t("settings.storefront.payment.card.installmentsHint")}
            </p>
          </div>
        ) : (
          <p className="sfx-note">
            <Info size={16} aria-hidden="true" />
            <span>{t("storefrontV5.panels.cartao.installmentsOff")}</span>
          </p>
        )}
      </PanelTab>
    </div>
  );
}
