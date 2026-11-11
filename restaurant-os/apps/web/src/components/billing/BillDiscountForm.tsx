import { AlertTriangle, Check, Lock, Tags } from "lucide-react";
import { Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import type { Bill } from "../../lib/api";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { formatNumber, moneyInputErrorKey, parseMoneyInput } from "../../ui/formatters";
import { RadioGroup } from "../manager-approval/RadioGroup";
import {
  adjustRefusalOf,
  APPROVAL_ACTION,
  approvalVerdict,
  codeOf,
  type ApprovalReason,
  type Approver,
} from "../manager-approval/approval-codes";
import type { ApprovalReply } from "../manager-approval/approval-api";
import type { ManagerApprovalBoxProps } from "../manager-approval/ManagerApprovalBox";
import { ensureManagerApprovalLocale } from "../manager-approval/manager-approval-locale";
import {
  aloneUpTo,
  BILL_REASONS,
  billItemsBase,
  discountRoute,
  managerWhy,
  noteProblem,
  UNKNOWN_RULES,
  type BillReason,
  type DiscountRules,
  type ManagerWhy,
} from "./bill-discount";
import { formatMoney, getBillErrorMessage } from "./billing.utils";

/*
 * O DESCONTO DA CONTA com o gerente (11/11/2026). Antes: valor + motivo livre,
 * e o servidor decidia; desde o #527 o desconto de R$ 50 ou mais (ou acima do
 * limite da filial) responde `APPROVAL_REQUIRED`, e esta tela nao tinha como
 * pedir o gerente (beco sem saida). Agora: motivo obrigatorio (os mesmos
 * quatro dos Ajustes), o teto do caixa a vista ("Sozinho ate ..."), "Pedir ao
 * gerente" com a MESMA caixa dos Ajustes (sob demanda, com o texto dela) e as
 * recusas no proprio lugar, pelo mesmo mapa de codigos. Quem tem
 * `bill.discount.high` continua confirmando com o proprio codigo (step-up).
 * Comentario sem acento (catraca de i18n).
 */

const ManagerApprovalBox = retryableLazyComponent<ManagerApprovalBoxProps<ApprovalReply>>(() =>
  Promise.all([import("../manager-approval/ManagerApprovalBox"), ensureManagerApprovalLocale()]).then(([module]) => ({
    default: module.ManagerApprovalBox as ComponentType<ManagerApprovalBoxProps<ApprovalReply>>,
  })),
);

export type BillDiscountInput = {
  discountCents: number;
  reason?: BillReason;
  note?: string;
  approvalToken?: string;
};

/** `true` = aplicado; senao, o erro do servidor (a tela diz no lugar, sem toast). */
export type BillDiscountResult = true | { error: unknown };

export type ApprovalCalls = {
  loadApprovers: (action: string) => Promise<Approver[]>;
  approve: (input: { approverId: string; code: string; action: string; amountCents: number }) => Promise<ApprovalReply>;
};

const REASON_KEY: Record<BillReason, string> = {
  CORTESIA: "courtesy",
  ERRO_DA_CASA: "houseError",
  CLIENTE_FREQUENTE: "regular",
  OUTRO: "other",
};

const WHY_OF_REASON: Record<ApprovalReason, ManagerWhy> = {
  OVER_BRANCH_LIMIT: "limit",
  HIGH_AMOUNT: "high",
  NO_DISCOUNT_PERMISSION: "deny",
};

function newKey(): string {
  const impl = globalThis.crypto;
  return impl && typeof impl.randomUUID === "function" ? impl.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type Msg = { tone: "ok" | "danger"; text: string } | null;

export function BillDiscountForm({
  bill,
  canDiscount,
  canDiscountHigh = false,
  busy,
  rules = UNKNOWN_RULES,
  approvalCalls,
  onDiscount,
}: {
  bill: Bill;
  canDiscount: boolean;
  /** `bill.discount.high`: o gerente logado confirma com o proprio codigo. */
  canDiscountHigh?: boolean;
  busy: boolean;
  rules?: DiscountRules;
  approvalCalls?: ApprovalCalls;
  onDiscount: (input: BillDiscountInput, idempotencyKey: string) => Promise<BillDiscountResult>;
}) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState("");
  const [reason, setReason] = useState<BillReason | null>(null);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [asking, setAsking] = useState<ManagerWhy | null>(null);
  const [sending, setSending] = useState(false);
  // A chave do comando acompanha a intencao (conta, valor, motivo, nota):
  // "Tentar de novo" e a volta do gerente repetem a MESMA chave (o servidor
  // tira o comprovante da impressao digital); outra intencao, outra chave.
  const keyRef = useRef<{ intent: string; key: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const parsed = raw.trim() ? parseMoneyInput(raw) : null;
  const cents = parsed?.ok ? parsed.cents : 0;
  const base = billItemsBase(bill);
  const off = !rules.allowDiscounts;
  const locked = !canDiscount || busy || sending || off;
  const why = managerWhy(cents, base, rules, canDiscount);
  const route = discountRoute(why, { ...rules, approval: rules.approval && Boolean(approvalCalls) }, canDiscountHigh);
  const upTo = aloneUpTo(base, rules);
  const reasonText = (code: BillReason | null) =>
    code === "OUTRO" ? note.trim() : code ? t(`billing.discountFlow.reasons.${REASON_KEY[code]}`).toLocaleLowerCase() : "";

  // Esc em camadas: com a caixa do gerente aberta, o Esc fecha so ela.
  useEffect(() => {
    if (!asking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const cancel = document.querySelector<HTMLButtonElement>("#bil-mgr-cancel");
      if (!cancel) return;
      event.preventDefault();
      event.stopPropagation();
      cancel.click();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [asking]);

  async function submit(approval?: ApprovalReply) {
    if (locked && !approval) return;
    if (parsed && !parsed.ok) {
      setMsg({ tone: "danger", text: t(moneyInputErrorKey(parsed.code)) });
      return;
    }
    if (!parsed) {
      setMsg({ tone: "danger", text: t("billing.discountFlow.amountRequired") });
      return;
    }
    const problem = cents > 0 ? noteProblem(reason, note) : null;
    if (problem) {
      setMsg({ tone: "danger", text: t(`billing.discountFlow.problem.${problem}`) });
      return;
    }
    if (route === "ask" && !approval) {
      setMsg(null);
      setAsking(why);
      return;
    }
    const trimmed = note.trim();
    const intent = JSON.stringify([bill.id, cents, reason, trimmed]);
    if (keyRef.current?.intent !== intent) keyRef.current = { intent, key: newKey() };
    const input: BillDiscountInput = {
      discountCents: cents,
      ...(cents > 0 && reason ? { reason } : {}),
      ...(trimmed ? { note: trimmed } : {}),
      ...(approval ? { approvalToken: approval.approvalToken } : {}),
    };
    setSending(true);
    setMsg(null);
    const result = await onDiscount(input, keyRef.current.key);
    if (!alive.current) return;
    setSending(false);
    if (result === true) {
      keyRef.current = null;
      setAsking(null);
      const amount = formatMoney(cents);
      const what = reasonText(reason);
      setMsg({
        tone: "ok",
        text:
          cents === 0
            ? t("billing.discountFlow.removed")
            : approval
              ? t("billing.discountFlow.appliedBy", { amount, why: what, name: approval.approver.name })
              : t("billing.discountFlow.applied", { amount, why: what }),
      });
      setRaw("");
      setReason(null);
      setNote("");
      return;
    }
    const error = result.error;
    const verdict = approvalVerdict(error);
    if (verdict?.reason === "NO_DISCOUNT_PERMISSION") {
      // Quem pede o gerente precisa de `bill.discount.apply` (contrato 1): o
      // teclado do gerente nao e caminho; a frase diz quem da o desconto.
      setAsking(null);
      setMsg({ tone: "danger", text: t("billing.discountFlow.noPerm") });
      return;
    }
    if (verdict && codeOf(error) !== "MFA_STEP_UP_REQUIRED") {
      // O servidor pediu o gerente (ou a aprovacao venceu): a caixa abre no lugar.
      if (approvalCalls) {
        setAsking(verdict.reason ? WHY_OF_REASON[verdict.reason] : (why ?? "force"));
        if (verdict.why === "invalid") setMsg({ tone: "danger", text: t("billing.discountFlow.approvalExpired") });
        return;
      }
      setMsg({ tone: "danger", text: t("billing.discountFlow.managerOnly") });
      return;
    }
    if (codeOf(error) === "MFA_STEP_UP_REQUIRED") {
      setMsg({ tone: "danger", text: t("billing.discountFlow.stepUp") });
      return;
    }
    const refusal = adjustRefusalOf(codeOf(error));
    setAsking(null);
    setMsg({
      tone: "danger",
      text: refusal ? t(`billing.discountFlow.refused.${refusal[1]}`) : getBillErrorMessage(t, error),
    });
  }

  if (bill.status === "CLOSED" || bill.status === "CANCELLED") return null;

  const amount = formatMoney(cents);
  const help = off
    ? t("billing.discountFlow.off")
    : canDiscountHigh || upTo.cents === null
      ? null
      : upTo.pct !== null
        ? t("billing.discountFlow.alonePct", { amount: formatMoney(upTo.cents), pct: formatNumber(upTo.pct, { maximumFractionDigits: 2 }) })
        : t("billing.discountFlow.alone", { amount: formatMoney(upTo.cents) });
  const whyText = (key: ManagerWhy) =>
    key === "limit"
      ? t("billing.discountFlow.why.limit", { pct: formatNumber(rules.limitPct ?? 0, { maximumFractionDigits: 2 }) })
      : key === "high"
        ? t("billing.discountFlow.why.high", { cap: formatMoney(rules.approvalCents ?? 0) })
        : t(`billing.discountFlow.why.${key}`);

  return (
    <div className="bill-discount" role="group" aria-label={t("billing.adjustments.discount")}>
      <div className="bill-discount-row">
        <Tags size={15} aria-hidden="true" />
        <strong>{t("billing.adjustments.discount")}</strong>
        <input
          id="bil-disc-in"
          className="bill-discount-amount"
          inputMode="decimal"
          autoComplete="off"
          value={raw}
          disabled={locked || Boolean(asking)}
          placeholder={t("billing.adjustments.amount")}
          aria-label={t("billing.adjustments.discountAmountAria")}
          aria-invalid={Boolean(parsed && !parsed.ok) || undefined}
          onChange={(event) => {
            setRaw(event.target.value);
            setMsg(null);
          }}
        />
      </div>
      <RadioGroup className="bill-discount-reasons" label={t("billing.adjustments.discountReasonAria")}>
        {BILL_REASONS.map((code) => (
          <button
            key={code}
            type="button"
            role="radio"
            className="bill-discount-chip"
            aria-checked={reason === code}
            disabled={locked || Boolean(asking)}
            onClick={() => {
              setReason(code);
              setMsg(null);
            }}
          >
            {t(`billing.discountFlow.reasons.${REASON_KEY[code]}`)}
          </button>
        ))}
      </RadioGroup>
      <input
        id="bil-disc-note"
        className="bill-discount-note"
        value={note}
        maxLength={60}
        disabled={locked || Boolean(asking)}
        placeholder={t(reason === "OUTRO" ? "billing.discountFlow.noteRequired" : "billing.discountFlow.noteOptional")}
        aria-label={t("billing.discountFlow.noteAria")}
        onChange={(event) => {
          setNote(event.target.value);
          setMsg(null);
        }}
      />
      {help ? <p className="bill-discount-help">{help}</p> : null}
      {asking && approvalCalls ? (
        <Suspense fallback={<p className="bill-discount-help" role="status">{t("billing.discountFlow.loadingManager")}</p>}>
          <ManagerApprovalBox
            action={APPROVAL_ACTION.discount}
            amountCents={cents}
            what={t("billing.discountFlow.what", { amount, why: reasonText(reason) })}
            why={whyText(asking)}
            idPrefix="bil-mgr"
            loadApprovers={approvalCalls.loadApprovers}
            approve={approvalCalls.approve}
            onCancel={() => {
              setAsking(null);
              requestAnimationFrame(() => document.querySelector<HTMLElement>("#bil-disc-go")?.focus());
            }}
            onApproved={(approval) => void submit(approval)}
          />
        </Suspense>
      ) : (
        <div className="bill-discount-acts">
          <button
            type="button"
            id="bil-disc-go"
            className="bill-discount-go"
            disabled={locked}
            aria-busy={sending || undefined}
            onClick={() => void submit()}
          >
            {route === "ask" && cents > 0 ? <Lock size={15} aria-hidden="true" /> : null}
            {route === "ask" && cents > 0 ? t("billing.discountFlow.askManager", { amount }) : t("billing.adjustments.apply")}
          </button>
        </div>
      )}
      {msg ? (
        <p className="bill-discount-msg" data-tone={msg.tone} role={msg.tone === "danger" ? "alert" : "status"}>
          {msg.tone === "danger" ? <AlertTriangle size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
          <span>{msg.text}</span>
        </p>
      ) : null}
    </div>
  );
}
