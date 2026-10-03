import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Banknote,
  CreditCard,
  Info,
  TriangleAlert,
  Wallet,
  Zap,
} from "lucide-react";
import type { StorefrontConfigInput } from "../../../../lib/api";
import type { StorefrontPaymentMethod } from "../../../../lib/storefront-payment-status";
import { formatCurrency } from "../../../../ui/formatters";
import { StorefrontPaymentStatus } from "../../StorefrontPaymentStatus";
import { StorefrontSwitchField } from "../../storefront-v5-fields";
import { useStorefrontEngine } from "../engine-context";

/*
 * Pagamentos › Pagamento na entrega ($7-$12). SO INTERFACE: as mesmas chaves
 * e o mesmo PUT.
 *
 * O que se paga NA PORTA e outro assunto do que se paga no site. Cada forma
 * diz, LIGADA, onde o cliente a ve e, DESLIGADA, o que custa nao ter; o selo
 * diz o que a loja publicada oferece de fato. O debito e so informativo (sem
 * selo). O servidor recusa desligar TODAS as formas — o erro volta no proprio
 * interruptor, com "Tentar de novo".
 *
 * "Exigir conta" vale para TODO pedido, inclusive dinheiro (decisao D3): a
 * nota diz isso aqui, e diz tambem quando a exigencia esta gravada mas NAO
 * vale agora (contrato c6, `requireAccountBlockedReason`).
 */
type Door = {
  field: keyof Pick<
    StorefrontConfigInput,
    | "acceptsCashOnDelivery"
    | "acceptsCardOnDelivery"
    | "acceptsDebitOnDelivery"
    | "acceptsPixOnDelivery"
    | "acceptsVoucher"
  >;
  method: StorefrontPaymentMethod | null;
  key: string;
  icon: ReactNode;
};
const DOOR: readonly Door[] = [
  {
    field: "acceptsCashOnDelivery",
    method: "cashOnDelivery",
    key: "cash",
    icon: <Banknote size={19} />,
  },
  {
    field: "acceptsCardOnDelivery",
    method: "cardOnDelivery",
    key: "card",
    icon: <CreditCard size={19} />,
  },
  {
    field: "acceptsDebitOnDelivery",
    method: null,
    key: "debit",
    icon: <CreditCard size={19} />,
  },
  {
    field: "acceptsPixOnDelivery",
    method: "pixOnDelivery",
    key: "pix",
    icon: <Zap size={19} />,
  },
  {
    field: "acceptsVoucher",
    method: "voucher",
    key: "voucher",
    icon: <Wallet size={19} />,
  },
];

export function EntregaPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { data } = engine;
  const required = data.requireCustomerAccountBeforePayment === true;
  const blocked = data.requireAccountBlockedReason ?? null;
  return (
    <div className="sfx-pbody">
      {/* Sem frase de abertura: o titulo ja pergunta, e cada selo diz o que a
          loja publicada oferece. A lista inteira cabe na gaveta (SPEC §2). */}
      <div className="sfx-swlist">
        {DOOR.map((door) => {
          // Pendente, o selo ja traz o porque (o que falta para a loja mostrar);
          // a frase do "ligado" sairia repetindo o que ainda nao e verdade.
          const pending =
            door.method !== null &&
            engine.paymentStates[door.method] === "pending";
          return (
            <StorefrontSwitchField
              key={door.field}
              {...engine.blockProps}
              field={door.field}
              icon={door.icon}
              label={t(`storefrontV5.ops.entrega.${door.key}.label`)}
              on={
                pending
                  ? undefined
                  : t(`storefrontV5.ops.entrega.${door.key}.on`, {
                      amount: formatCurrency(data.maxChangeCents),
                    })
              }
              off={t(`storefrontV5.ops.entrega.${door.key}.off`)}
              badge={
                door.method ? (
                  <StorefrontPaymentStatus
                    method={door.method}
                    state={engine.paymentStates[door.method]}
                  />
                ) : (
                  <span className="sfx-pill sfx-pill--info">
                    {t("storefrontV5.ops.entrega.infoOnly")}
                  </span>
                )
              }
            />
          );
        })}
      </div>
      {/* Exigencia que NAO vale agora e alerta (caixa); a que vale e so o
          lembrete de D3, numa linha, para a lista caber sem rolar. */}
      {required && blocked ? (
        <p className="sfx-note sfx-note--bad" role="note">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{t(`storefrontV5.ops.account.blocked.${blocked}`)}</span>
        </p>
      ) : required ? (
        <p className="sfx-phint sfx-phint--ic" role="note">
          <Info size={14} aria-hidden="true" />
          {t("storefrontV5.ops.entrega.accountAll")}
        </p>
      ) : null}
    </div>
  );
}
