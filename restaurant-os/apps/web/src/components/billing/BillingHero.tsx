import { Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BillStatus, BillsOutstanding } from "../../lib/api";
import { RollingNumber } from "../../ui/components/RollingNumber";
import { emberPointerDown } from "../../ui/press-ember";
import { formatMoney } from "./billing.utils";

/**
 * O TOM DO CHIP E O TOM DA LINHA QUE ELE FILTRA.
 *
 * Ate 17/09/2026 os tres chips acendiam no mesmo roxo quando pressionados, e
 * o operador nao tinha como ligar "Abertas" a linha ambar nem "Parciais" a
 * linha dourada. O `data-tone` e o mesmo vocabulario de `data-reason` em
 * `BillCard`, entao a folha pinta o chip e a linha com o MESMO token.
 */
const STATUS_TONE: Partial<
  Record<BillStatus, "open" | "requested" | "partial">
> = {
  OPEN: "open",
  PAYMENT_REQUESTED: "requested",
  PARTIALLY_PAID: "partial",
};

/**
 * O NUMERO QUE RESPONDE A PERGUNTA DA TELA.
 *
 * "Quanto falta entrar" tem UMA resposta, e ela vem inteira do servidor
 * (`GET /bills/outstanding`): toda conta aberta, solicitada ou parcial da
 * filial, sem recorte de periodo e sem pagina. Somar a lista foi o defeito
 * corrigido em 03/09/2026 — a lista e do periodo, e a conta aberta anteontem
 * ficava de fora do saldo.
 *
 * O painel antigo tinha seis caixas do mesmo tamanho: cinco contavam a LISTA
 * do periodo e a sexta era este saldo. Convivia "Abertas: 3" com um saldo da
 * filial inteira, e nao havia como saber qual dos dois responder ao dono. Aqui
 * as contagens saem da MESMA fonte do dinheiro, entao os numeros fecham entre
 * si — e cada uma delas FILTRA a fila, em vez de so informar.
 */
export function BillingHero({
  outstanding,
  status,
  onPickStatus,
}: {
  outstanding: BillsOutstanding | null | undefined;
  status: "ALL" | BillStatus;
  onPickStatus: (status: "ALL" | BillStatus) => void;
}) {
  const { t } = useTranslation();
  const counts = outstanding?.counts;
  const owedBills = counts
    ? counts.open + counts.paymentRequested + counts.partiallyPaid
    : 0;

  const chips: Array<{ key: BillStatus; label: string; value: number }> = counts
    ? [
        {
          key: "OPEN",
          label: t("billing.hero.open"),
          value: counts.open,
        },
        {
          key: "PAYMENT_REQUESTED",
          label: t("billing.hero.requested"),
          value: counts.paymentRequested,
        },
        {
          key: "PARTIALLY_PAID",
          label: t("billing.hero.partial"),
          value: counts.partiallyPaid,
        },
      ]
    : [];

  return (
    <section className="bil-hero" aria-label={t("billing.hero.title")}>
      <div className="bil-hero-money">
        <span>{t("billing.hero.title")}</span>
        {outstanding ? (
          <>
            {/*
             * O numero rola digito a digito quando o saldo muda (um pagamento
             * entrou, uma conta abriu) em vez de trocar seco; a primeira
             * montagem chega pronta e rolling-number.css zera a transicao no
             * movimento reduzido.
             */}
            <strong>
              <RollingNumber value={formatMoney(outstanding.owedCents)} />
            </strong>
            <small>{t("billing.hero.scopeNote", { count: owedBills })}</small>
            {outstanding.overpaidCents > 0 && (
              <span className="bil-hero-refund">
                <Undo2 size={14} aria-hidden="true" />
                {t("billing.hero.refund", {
                  amount: formatMoney(outstanding.overpaidCents),
                })}
              </span>
            )}
          </>
        ) : (
          /*
           * Saldo ausente DIZ que esta ausente. A tentacao aqui e mostrar a
           * soma da pagina "so para nao ficar vazio" — foi exatamente isso que
           * afirmava menos do que se devia.
           */
          <strong className="bil-hero-unknown">
            {t("billing.hero.unavailable")}
          </strong>
        )}
      </div>

      <div className="bil-hero-chips">
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            className="bil-chip"
            data-tone={STATUS_TONE[chip.key]}
            aria-pressed={status === chip.key}
            onPointerDown={emberPointerDown}
            onClick={() => onPickStatus(status === chip.key ? "ALL" : chip.key)}
          >
            {chip.label}
            <b>{chip.value}</b>
          </button>
        ))}
      </div>
    </section>
  );
}
