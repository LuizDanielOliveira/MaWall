import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Lock, Wallet } from "lucide-react";
import { formatCurrency } from "../../ui/formatters";
import { CashDialog } from "./CashDialogs";

/**
 * SEM CAIXA ABERTO — a pergunta que substituiu o beco.
 *
 * O que acontecia: o operador clicava em "Registrar pagamento", o servidor
 * respondia "E necessario um caixa aberto. Abra o caixa ou desative a exigencia
 * nas Configuracoes", e a tentativa acabava ali. As duas saidas eram ruins —
 * abrir um caixa fantasma que ninguem ia conferir, ou desligar para o dia
 * inteiro uma protecao que existe por um motivo. O cliente ficava esperando com
 * o cartao na mao enquanto alguem procurava o gerente.
 *
 * O que acontece agora: a recusa vira uma escolha de duas portas, as duas
 * legitimas e as duas rastreaveis.
 *
 *   1. ABRIR O CAIXA e cobrar normalmente — o certo quando o expediente
 *      comecou e alguem so esqueceu de abrir.
 *   2. GUARDAR NA CARTEIRA com um motivo — o certo quando nao deve haver caixa
 *      (evento fora de hora, entrega tardia, pagamento avulso). O dinheiro fica
 *      num lugar com saldo e dono, e e varrido para um caixa quando um abrir.
 *
 * O motivo e obrigatorio de proposito. E ele que, no fim do mes, diferencia
 * "aconteceu por um bom motivo" de "alguem contornou a regra" — e sem ele a
 * carteira seria so o beco anterior com outro nome.
 */
export function NoCashRegisterDialog({
  amountCents,
  busy,
  canOpenRegister,
  onOpenRegister,
  onSendToWallet,
  onClose,
}: {
  amountCents: number;
  busy: boolean;
  canOpenRegister: boolean;
  onOpenRegister: () => void;
  onSendToWallet: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const ready = reason.trim().length >= 3;

  return (
    <CashDialog
      title={t("cash.noRegister.title")}
      subtitle={t("cash.noRegister.subtitle", {
        amount: formatCurrency(amountCents),
      })}
      icon={<Lock size={18} />}
      onClose={onClose}
    >
      <div className="cash-noreg">
        <p className="cash-noreg-lead">{t("cash.noRegister.lead")}</p>

        {canOpenRegister && (
          <button
            type="button"
            className="cash-noreg-primary"
            onClick={onOpenRegister}
            disabled={busy}
          >
            {t("cash.noRegister.openRegister")}
            <small>{t("cash.noRegister.openRegisterHint")}</small>
          </button>
        )}

        <div className="cash-noreg-wallet">
          <strong>
            <Wallet size={15} /> {t("cash.noRegister.walletTitle")}
          </strong>
          <p>{t("cash.noRegister.walletHint")}</p>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t("cash.noRegister.reasonPlaceholder")}
            aria-label={t("cash.noRegister.reasonPlaceholder")}
            data-autofocus
          />
          <button
            type="button"
            className="is-primary"
            disabled={!ready || busy}
            onClick={() => onSendToWallet(reason.trim())}
          >
            {busy ? (
              <Loader2 size={15} className="ndl-spin" />
            ) : (
              <Wallet size={15} />
            )}
            {t("cash.noRegister.sendToWallet")}
          </button>
        </div>
      </div>
    </CashDialog>
  );
}
