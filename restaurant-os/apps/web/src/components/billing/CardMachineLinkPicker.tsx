import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CreditCard, Loader2, RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Bill,
  type CardMachineCandidate,
  type CardMachineReceiptView,
} from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { formatCurrency, formatTime } from "../../ui/formatters";
import "./card-machine-link-picker.css";

/*
 * O CARTAO DA POINT MINI NFC 2 (decisao do dono de 15/10/2026).
 *
 * A Mini e um leitor Bluetooth ligado ao celular: nenhum sistema manda o valor
 * para ela. O caixa cobra na Mini pelo app do Mercado Pago e, aqui, escolhe o
 * pagamento que a conta da filial mostra com o mesmo valor. Um toque registra
 * o cartao JA com o comprovante (bandeira, final, autorizacao). Sem o
 * pagamento na lista, o botao de registrar de sempre continua valendo: esta
 * busca nunca impede o caixa de receber.
 *
 * O aviso mora no proprio bloco (role=alert), nunca num toast: e tela de
 * operacao. Comentario sem acento de proposito (catraca de i18n).
 */

const AVAILABILITY_KEY = ["card-machine", "availability"] as const;

/** A filial tem conta do Mercado Pago ativa? Sem ela, a busca nem aparece. */
export function useCardMachineAvailability(
  token: string | null | undefined,
): boolean {
  const query = useQuery({
    queryKey: AVAILABILITY_KEY,
    queryFn: () => api.payments.cardMachineAvailability(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return query.data?.available === true;
}

/** "debmaster" e "master" sao a mesma bandeira para quem esta no balcao. */
export function cardBrandLabel(brand: string | null): string {
  if (!brand) return "";
  const plain = brand.replace(/^deb/i, "");
  if (/^master$/i.test(plain)) return "Mastercard";
  if (/^amex$/i.test(plain)) return "Amex";
  return plain.charAt(0).toUpperCase() + plain.slice(1).toLowerCase();
}

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** A linha do historico: "Elo •••• 1234 · aut. 123456". */
export function cardMachineReceiptLabel(
  receipt: CardMachineReceiptView,
  t: Translate,
): string | null {
  if (!receipt.cardLast4) return null;
  const brand = cardBrandLabel(receipt.cardBrand) || t(`cardMachine.type.${receipt.cardType}`);
  return receipt.authorizationCode
    ? t("cardMachine.receipt", {
        brand,
        last4: receipt.cardLast4,
        auth: receipt.authorizationCode,
      })
    : t("cardMachine.receiptNoAuth", { brand, last4: receipt.cardLast4 });
}

function candidateLabel(candidate: CardMachineCandidate, t: Translate) {
  const brand = cardBrandLabel(candidate.cardBrand);
  const type = t(`cardMachine.type.${candidate.cardType}`);
  return candidate.cardLast4
    ? t("cardMachine.candidate", { brand, type, last4: candidate.cardLast4 })
    : t("cardMachine.candidateNoLast4", { brand, type });
}

export function CardMachineLinkPicker({
  token,
  billId,
  amountCents,
  billSplitId,
  disabled,
  onLinked,
}: {
  token: string | null;
  billId: string;
  /** O valor a registrar; a busca procura exatamente este valor. */
  amountCents: number | null;
  billSplitId?: string;
  disabled?: boolean;
  /** A conta devolvida pelo registro com comprovante. */
  onLinked: (bill: Bill) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Dois toques no mesmo tick leem o estado velho; o ref fecha na hora.
  const inFlightRef = useRef(false);
  const validAmount = amountCents !== null && amountCents > 0;
  const candidates = useQuery({
    queryKey: ["card-machine", "candidates", billId, amountCents],
    queryFn: () =>
      api.payments.cardMachineCandidates(
        token as string,
        billId,
        amountCents as number,
      ),
    enabled: Boolean(token) && validAmount,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  async function use(candidate: CardMachineCandidate) {
    if (!token || amountCents === null || disabled || inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setLinkingId(candidate.providerPaymentId);
    setFailure(null);
    try {
      const bill = await api.payments.registerCardMachinePayment(
        token,
        billId,
        {
          providerPaymentId: candidate.providerPaymentId,
          amountCents,
          ...(billSplitId ? { billSplitId } : {}),
        },
      );
      await Promise.resolve(onLinked(bill));
    } catch (error) {
      setFailure(operatorErrorMessage(error, t, t("cardMachine.failed")));
    } finally {
      inFlightRef.current = false;
      setLinkingId(null);
    }
  }

  if (!validAmount) return null;
  const list = candidates.data?.candidates ?? [];
  const searchError = candidates.error
    ? operatorErrorMessage(candidates.error, t, t("cardMachine.failed"))
    : null;

  return (
    <div className="card-machine-picker">
      <div className="card-machine-picker-head">
        <CreditCard size={15} aria-hidden="true" />
        <strong>{t("cardMachine.title")}</strong>
        <button
          type="button"
          className="card-machine-picker-retry"
          onClick={() => void candidates.refetch()}
          disabled={candidates.isFetching || Boolean(linkingId)}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {t("cardMachine.retry")}
        </button>
      </div>
      {candidates.isFetching && list.length === 0 ? (
        <p className="card-machine-picker-note" role="status">
          <Loader2 size={14} className="card-machine-picker-spin" />
          {t("cardMachine.searching")}
        </p>
      ) : searchError ? (
        <p className="card-machine-picker-note is-error" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          {searchError}
        </p>
      ) : list.length === 0 ? (
        <p className="card-machine-picker-note">
          {t("cardMachine.none", { amount: formatCurrency(amountCents) })}
        </p>
      ) : (
        <>
          <p className="card-machine-picker-hint">{t("cardMachine.hint")}</p>
          <ul className="card-machine-picker-list">
            {list.map((candidate) => (
              <li key={candidate.providerPaymentId}>
                <button
                  type="button"
                  className="card-machine-picker-candidate"
                  disabled={Boolean(disabled) || Boolean(linkingId)}
                  onClick={() => void use(candidate)}
                >
                  <span className="card-machine-picker-candidate-main">
                    <b>{candidateLabel(candidate, t)}</b>
                    <small>
                      {formatTime(candidate.approvedAt)}
                      {candidate.installments && candidate.installments > 1
                        ? ` · ${t("cardMachine.installments", { count: candidate.installments })}`
                        : ""}
                    </small>
                  </span>
                  <span className="card-machine-picker-candidate-cta">
                    {linkingId === candidate.providerPaymentId ? (
                      <>
                        <Loader2 size={14} className="card-machine-picker-spin" />
                        {t("cardMachine.linking")}
                      </>
                    ) : (
                      t("cardMachine.use")
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {failure && (
        <p className="card-machine-picker-note is-error" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          {failure}
        </p>
      )}
    </div>
  );
}
