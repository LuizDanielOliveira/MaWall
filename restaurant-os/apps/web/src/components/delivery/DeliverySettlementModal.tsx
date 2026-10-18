import "./substrate.css";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  PackageCheck,
  Sparkles,
  TriangleAlert,
  WalletCards,
  X,
} from "lucide-react";
import type { DeliveryDto, PaymentMethod } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { emberPointerDown } from "../../ui/press-ember";
import { applyPressOrigin } from "../../ui/press-origin";
import {
  MAX_MONEY_INPUT_CENTS,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { brl } from "./geo-sim";

/*
 * O ACERTO NA PORTA, EM CHUNK PROPRIO (Entregas V3 5.4).
 *
 * O modal so existe depois do clique em "Entregue" numa parada de excecao (o
 * caminho normal e o Recolher da corrida). Ele saiu do fecho estatico da rota
 * `/app/delivery` para abrir espaco ao mapa por corrida sem subir o teto: o
 * `RoutesDeliveries` o busca por `import()` no clique, com o mesmo esqueleto
 * de carregamento dos outros dialogos da tela.
 */

/*
 * O TOM DO METODO E O MESMO DA CONTA. `tone` vira `data-method` no botao e
 * `delivery-v2.css` escolhe `--rd-tone` por ele — dinheiro, Pix e cartao com
 * os MESMOS tokens que pintam a lista de pagamentos da Conta
 * (`billing-v2.css`, `.bil-pay-list li[data-method]`). E so a cor da borda de
 * inicio e do icone: o valor enviado ao servidor continua sendo `value`.
 */
type SettlementTone = "cash" | "pix" | "card" | "voucher" | "prepaid";
const SETTLEMENT_METHODS: Array<{
  value: PaymentMethod | "PREPAID";
  tone: SettlementTone;
  labelKey: string;
  icon: typeof Banknote;
}> = [
  {
    value: "CASH",
    tone: "cash",
    labelKey: "delivery.settlement.methodCash",
    icon: Banknote,
  },
  {
    value: "PIX_EXTERNAL",
    tone: "pix",
    labelKey: "delivery.settlement.methodPix",
    icon: CheckCircle2,
  },
  {
    value: "CREDIT_MACHINE",
    tone: "card",
    labelKey: "delivery.settlement.methodCredit",
    icon: CreditCard,
  },
  {
    value: "DEBIT_MACHINE",
    tone: "card",
    labelKey: "delivery.settlement.methodDebit",
    icon: WalletCards,
  },
  {
    value: "VOUCHER",
    tone: "voucher",
    labelKey: "delivery.settlement.methodVoucher",
    icon: PackageCheck,
  },
  {
    value: "PREPAID",
    tone: "prepaid",
    labelKey: "delivery.settlement.methodPrepaid",
    icon: CheckCircle2,
  },
];

export function DeliverySettlementModal({
  delivery,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  delivery: DeliveryDto;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (body: {
    paymentMethod?: PaymentMethod;
    tenderedCents?: number;
    proofNote?: string;
  }) => void;
}) {
  const { t } = useTranslation();
  /*
   * A BAIXA COBRA O QUE FALTA, NAO O TOTAL DO PEDIDO.
   *
   * Ate 17/09/2026 este modal nascia com `delivery.totalCents` — o total BRUTO
   * — e travava o botao de confirmar enquanto o valor digitado fosse menor que
   * ele. Numa conta de R$ 120,00 com R$ 50,00 ja pagos no Pix, o operador
   * mandava o motoboy cobrar R$ 120,00; o servidor, que rele a conta sob trava,
   * registrava R$ 70,00 e devolvia R$ 50,00 de "troco". A gaveta espera
   * `abertura + soma dos pagamentos` e nunca subtrai troco — entao o caixa
   * fechava com R$ 50,00 de sobra inexplicada, e o unico registro que explicava
   * a sobra era um troco que ninguem devolveu. Quem ficou no prejuizo foi o
   * CLIENTE, que pagou 50 + 120 contra uma conta de 120.
   *
   * O `?? delivery.totalCents` cobre a entrega SEM conta vinculada, que e o
   * unico caso em que o total do pedido e a melhor resposta disponivel. Nao e
   * fallback de erro: e a mesma pergunta com uma fonte a menos.
   */
  const dueCents = delivery.bill?.remainingCents ?? delivery.totalCents;
  const alreadyPaidCents = delivery.bill?.paidCents ?? 0;
  const [method, setMethod] = useState<PaymentMethod | "PREPAID">("CASH");
  const [tendered, setTendered] = useState(() => brl(dueCents));
  const [proofNote, setProofNote] = useState("");
  const dialogRef = useRef<HTMLFormElement>(null);
  useDialogLifecycle(dialogRef, onClose);
  // ORIGEM (Movimento Brasa): antes do primeiro quadro, o acerto descobre
  // onde foi o toque em "Entregue" e escala a partir dali (a folha le
  // `--ros-origin-x/y`; sem toque recente, nasce do centro).
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);
  const tenderedResult = parseMoneyInput(tendered, {
    minCents: 0,
    maxCents: MAX_MONEY_INPUT_CENTS,
  });
  const tenderedCents = tenderedResult.ok ? tenderedResult.cents : null;
  const changeCents =
    method === "CASH" && tenderedCents !== null
      ? Math.max(0, tenderedCents - dueCents)
      : null;

  return createPortal(
    <div
      className="rd-modal-backdrop rd-settlement-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      role="presentation"
      onMouseDown={onClose}
    >
      <form
        ref={dialogRef}
        className="rd-settlement"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rd-settlement-title"
        aria-describedby="rd-settlement-description"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (method === "PREPAID") {
            onConfirm({ proofNote });
            return;
          }
          if (method === "CASH") {
            if (!tenderedResult.ok) return;
            onConfirm({
              paymentMethod: method,
              tenderedCents: tenderedResult.cents,
              proofNote,
            });
            return;
          }
          onConfirm({
            paymentMethod: method,
            tenderedCents: dueCents,
            proofNote,
          });
        }}
      >
        <header>
          <div>
            <span>{t("delivery.settlement.kicker")}</span>
            <h2 id="rd-settlement-title">
              {delivery.code} · {delivery.customerName}
            </h2>
            <p id="rd-settlement-description">{delivery.addressLine}</p>
          </div>
          <button
            type="button"
            aria-label={t("delivery.settlement.closeAria")}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="rd-settlement-body">
          {/*
            OS TRES NUMEROS FECHAM ENTRE SI quando ha conta: total da conta,
            quanto ja entrou e quanto cobrar. O numero GRANDE e o que o motoboy
            tem de pedir — era ali que estava o total cheio.
          */}
          <div className="rd-settlement-total">
            <span>{t("delivery.settlement.due")}</span>
            <strong>{brl(dueCents)}</strong>
            {alreadyPaidCents > 0 && delivery.bill ? (
              <small className="rd-settlement-paid">
                {t("delivery.settlement.alreadyPaid", {
                  total: brl(delivery.bill.totalCents),
                  paid: brl(alreadyPaidCents),
                })}
              </small>
            ) : (
              <small>
                {t("delivery.settlement.includesFee", {
                  fee: brl(delivery.deliveryFeeCents ?? 0),
                })}
              </small>
            )}
          </div>

          <fieldset>
            <legend>{t("delivery.settlement.howPaid")}</legend>
            <div className="rd-payment-grid">
              {SETTLEMENT_METHODS.map((option) => {
                const Icon = option.icon;
                const selected = method === option.value;
                return (
                  <button
                    type="button"
                    key={option.value}
                    className={`rd-settlement-method${selected ? " is-selected" : ""}`}
                    data-method={option.tone}
                    aria-pressed={selected}
                    onPointerDown={emberPointerDown}
                    onClick={() => setMethod(option.value)}
                  >
                    <Icon size={17} />
                    <span>{t(option.labelKey)}</span>
                    {method === option.value && <CheckCircle2 size={14} />}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {method === "CASH" && (
            <div className="rd-cash-received">
              <label>
                {t("delivery.settlement.tendered")}
                <input
                  autoFocus
                  data-autofocus
                  inputMode="decimal"
                  value={tendered}
                  aria-invalid={!tenderedResult.ok}
                  onChange={(event) =>
                    setTendered(event.target.value.slice(0, 128))
                  }
                />
                {!tenderedResult.ok && (
                  <small role="alert">
                    {t(moneyInputErrorKey(tenderedResult.code))}
                  </small>
                )}
              </label>
              <div>
                <span>{t("delivery.settlement.change")}</span>
                <strong>{changeCents === null ? "—" : brl(changeCents)}</strong>
              </div>
            </div>
          )}
          <label className="rd-proof-note">
            {t("delivery.settlement.proofNote")}
            <textarea
              rows={2}
              maxLength={300}
              placeholder={t("delivery.settlement.proofPlaceholder")}
              value={proofNote}
              onChange={(event) => setProofNote(event.target.value)}
            />
          </label>
          {error && (
            <div className="rd-settlement-error">
              <TriangleAlert size={15} /> {error}
            </div>
          )}

          <div className="rd-settlement-rule">
            <Sparkles size={15} />
            <p>
              <strong>{t("delivery.settlement.ruleTitle")}</strong>
              <span>{t("delivery.settlement.ruleText")}</span>
            </p>
          </div>
        </div>
        <footer>
          <button
            type="button"
            className="rd-settlement-action"
            onPointerDown={emberPointerDown}
            onClick={onClose}
          >
            {t("delivery.settlement.cancel")}
          </button>
          <button
            className="rd-settlement-action is-primary"
            onPointerDown={emberPointerDown}
            disabled={
              busy ||
              (method === "CASH" &&
                (tenderedCents === null || tenderedCents < dueCents))
            }
            type="submit"
          >
            <PackageCheck size={16} />{" "}
            {busy
              ? t("delivery.settlement.settling")
              : t("delivery.settlement.confirm")}
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}
