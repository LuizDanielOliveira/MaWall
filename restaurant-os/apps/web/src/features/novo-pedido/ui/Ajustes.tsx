import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Banknote, Check, ChevronDown, ChevronLeft, ChevronUp, Lock, Loader2, Trash2, User } from "lucide-react";
import { useNp, type Np } from "../np-context";
import {
  asciiUpper,
  DISCOUNT_APPROVAL_CENTS,
  discountNeedsApproval,
  discountProblem,
  limitCents,
  PAPER,
  paperReason,
  parsePct,
  pctLabel,
  pctOf,
  REASON_CODES,
  type Approval,
  type EditProblem,
  type Reason,
  type ReasonCode,
} from "../model/adjust";
import { APPROVAL_ACTION } from "../model/adjust-payload";
import { itemsTotal } from "../model/rules";
import type { Approver } from "../api/novo-pedido-client";
import { parseMoneyInput } from "../../../ui/formatters";

/*
 * OS AJUSTES DO PEDIDO (aprovados pelo dono em 10/11/2026), na coluna de
 * trabalho, como a montagem: a lista de secoes, o editor da aberta e, ao
 * lado, como sai na comanda. Pedaco preguicoso (so chega quando abre).
 * Esta onda: o desconto, com a confirmacao do gerente no aparelho do caixa.
 *
 * Comentario sem acento (catraca de i18n).
 */

const REASON_KEY: Record<ReasonCode, string> = {
  courtesy: "novoPedido.adjust.reasonCourtesy",
  houseError: "novoPedido.adjust.reasonHouseError",
  frequent: "novoPedido.adjust.reasonFrequent",
  other: "novoPedido.adjust.reasonOther",
};

/** O motivo como a tela o escreve ("cortesia", ou o texto do "Outro"). */
export function reasonText(np: Pick<Np, "t">, reason: Reason): string {
  if (!reason.code) return "";
  if (reason.code === "other") return reason.other.trim();
  return np.t(REASON_KEY[reason.code]).toLocaleLowerCase();
}

function moneyOf(raw: string): number | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const parsed = parseMoneyInput(text);
  return parsed.ok ? parsed.cents : null;
}

/** O valor do campo como foi gravado (para reabrir o editor). */
function rawOf(mode: "brl" | "pct", value: number): string {
  if (mode === "pct") return pctLabel(value).replace("%", "");
  return (value / 100).toFixed(2).replace(".", ",");
}

type Editor = {
  mode: "brl" | "pct";
  raw: string;
  reason: Reason;
  tried: boolean;
  /** Pedido de confirmacao ao gerente em curso (o desconto espera). */
  asking: boolean;
};

export default function Ajustes() {
  const np = useNp();
  const { t } = np;
  const [open, setOpen] = useState<"discount" | null>(null);
  const [feedback, setFeedback] = useState<{ sec: "discount"; text: string } | null>(null);
  const discountOn = np.adjust.features.discount && np.adjust.allowDiscounts;
  const total = np.total;

  const toggle = (sec: "discount") => {
    setFeedback(null);
    setOpen((current) => (current === sec ? null : sec));
    if (open !== sec) np.act.focus(["#aj-ed [data-first]", "#aj-disc-in"]);
  };

  return (
    <div className="np-build aj" role="region" aria-label={t("novoPedido.adjust.region")} data-open={open ? "" : undefined}>
      <div className="np-build-head">
        <button type="button" className="np-link np-back" id="aj-back" onClick={np.act.closeAdjust}>
          <ChevronLeft size={18} aria-hidden="true" />
          {t("novoPedido.adjust.back")}
        </button>
        <h3>{t("novoPedido.adjust.title")}</h3>
        <small className="aj-total">{t("novoPedido.adjust.total", { amount: np.money(total) })}</small>
      </div>
      <div className="aj-body">
        <div className="aj-list">
          {discountOn ? (
            <DiscountSection
              open={open === "discount"}
              onToggle={() => toggle("discount")}
              feedback={feedback?.sec === "discount" ? feedback.text : null}
              onDone={(text) => {
                setOpen(null);
                setFeedback({ sec: "discount", text });
                np.act.focus("#aj-row-disc");
              }}
            />
          ) : null}
        </div>
        <Comanda />
      </div>
    </div>
  );
}

/* ------------------------------- desconto ------------------------------- */

function DiscountSection({
  open,
  onToggle,
  feedback,
  onDone,
}: {
  open: boolean;
  onToggle: () => void;
  feedback: string | null;
  onDone: (text: string) => void;
}) {
  const np = useNp();
  const { t } = np;
  const state = np.adjust.discount;
  const current = np.draft.adjust?.discount ?? null;
  const perms = np.adjust.perms;
  const alone = perms.discount || perms.discountHigh;
  let value = alone ? t("novoPedido.adjust.none") : t("novoPedido.adjust.onlyManager");
  let tone: "ok" | "danger" | "muted" | undefined = alone ? undefined : "muted";
  let bad = "";
  if (state && current) {
    value = t("novoPedido.adjust.summary", { amount: np.money(-state.cents), why: reasonText(np, current.reason) });
    tone = state.ok ? "ok" : "danger";
    bad = state.over
      ? t("novoPedido.adjust.badOver", { amount: np.money(state.baseCents) })
      : state.overLimit
        ? t("novoPedido.adjust.badLimit", { amount: np.money(limitCents(state.baseCents, np.adjust.limitPct ?? 0)) })
        : state.reauth
          ? t("novoPedido.adjust.badReauth", { amount: np.money(current.approval?.upToCents ?? 0) })
          : "";
  }
  return (
    <div className="aj-sec" data-open={open ? "" : undefined} data-tone={tone}>
      <button type="button" className="aj-row" id="aj-row-disc" aria-expanded={open} aria-controls={open ? "aj-ed" : undefined} onClick={onToggle}>
        <Banknote size={18} aria-hidden="true" />
        <b>{t("novoPedido.adjust.discount")}</b>
        <span className="v">{value}</span>
        {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
      </button>
      {feedback && !open ? (
        <p className="np-msg aj-fb" data-tone="ok" role="status" key={feedback}>
          <Check size={16} aria-hidden="true" />
          <span>{feedback}</span>
        </p>
      ) : bad && !open ? (
        <p className="np-msg aj-fb" data-tone="danger" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{bad}</span>
        </p>
      ) : null}
      {open ? (
        <div className="aj-ed" id="aj-ed">
          <DiscountEditor onDone={onDone} />
        </div>
      ) : null}
    </div>
  );
}

function DiscountEditor({ onDone }: { onDone: (text: string) => void }) {
  const np = useNp();
  const { t, draft } = np;
  const saved = draft.adjust?.discount ?? null;
  const [ed, setEd] = useState<Editor>(() => ({
    mode: saved?.mode ?? "brl",
    raw: saved ? rawOf(saved.mode, saved.value) : "",
    reason: saved?.reason ?? { code: null, other: "" },
    tried: false,
    asking: false,
  }));
  const [denyAsked, setDenyAsked] = useState(false);
  const perms = np.adjust.perms;
  const base = itemsTotal(draft.lines);
  const cents = ed.mode === "pct" ? pctOf(base, parsePct(ed.raw)) : moneyOf(ed.raw) ?? 0;
  const problem = discountProblem({ mode: ed.mode, cents, raw: ed.raw, baseCents: base, reason: ed.reason, limitPct: np.adjust.limitPct });
  const needs = discountNeedsApproval(cents, perms);
  const canAsk = np.adjust.features.approval;
  const after = np.total + np.adjust.totals.discountCents - cents;
  const patch = (next: Partial<Editor>) => setEd((current) => ({ ...current, ...next }));

  const apply = (approval: Approval | null) => {
    if (problem) {
      patch({ tried: true });
      return;
    }
    if (needs && !approval) {
      if (canAsk) patch({ asking: true });
      else patch({ tried: true });
      return;
    }
    const value = ed.mode === "pct" ? parsePct(ed.raw) : cents;
    np.act.setAdjust({ discount: { mode: ed.mode, value, reason: { code: ed.reason.code, other: ed.reason.other.trim() }, approval } });
    const why = reasonText(np, ed.reason);
    onDone(
      approval
        ? t("novoPedido.adjust.appliedBy", { amount: np.money(-cents), why, name: approval.byName })
        : t("novoPedido.adjust.applied", { amount: np.money(-cents), why }),
    );
  };

  if (ed.asking) {
    return (
      <ManagerBox
        action={APPROVAL_ACTION.discount}
        amountCents={cents}
        why={perms.discount ? t("novoPedido.adjust.mgr.whyDiscount", { amount: np.money(cents) }) : t("novoPedido.adjust.mgr.whyDeny", { amount: np.money(cents) })}
        onCancel={() => {
          patch({ asking: false });
          np.act.focus("#aj-apply");
        }}
        onApproved={(approval) => apply(approval)}
      />
    );
  }

  // Sem a permissao de desconto: so com o gerente (e so se o servidor anuncia
  // a confirmacao no aparelho do caixa).
  if (!perms.discount && !perms.discountHigh && !denyAsked) {
    return (
      <div className="np-box aj-deny" data-tone="warn">
        <p className="np-msg">
          <Lock size={16} aria-hidden="true" />
          <span>
            <b>{t("novoPedido.adjust.denyTitle")}</b> {canAsk ? t("novoPedido.adjust.denyAsk") : t("novoPedido.adjust.denyNoApproval")}
          </span>
        </p>
        {canAsk ? (
          <div className="aj-acts">
            <button
              type="button"
              className="np-btn"
              data-v="primary"
              data-first=""
              id="aj-ask-mgr"
              onClick={() => {
                setDenyAsked(true);
                np.act.focus("#aj-disc-in");
              }}
            >
              {t("novoPedido.adjust.denyButton")}
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  const chips = ed.mode === "pct" ? [50, 100, 150] : [500, 1000, 2000];
  const showProblem = problem && (!problem.soft || ed.tried) ? problem : null;
  const blockedHigh = !problem && needs && !canAsk && ed.tried;
  const limitPct = np.adjust.limitPct;
  return (
    <>
      <div className="aj-fld">
        <div className="aj-amt">
          <div className="np-split aj-seg" role="radiogroup" aria-label={t("novoPedido.adjust.modeAria")}>
            <button
              type="button"
              role="radio"
              data-first=""
              aria-checked={ed.mode === "brl"}
              onClick={() => {
                if (ed.mode !== "brl") patch({ mode: "brl", raw: "" });
                np.act.focus("#aj-disc-in");
              }}
            >
              {t("novoPedido.adjust.inReais")}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={ed.mode === "pct"}
              onClick={() => {
                if (ed.mode !== "pct") patch({ mode: "pct", raw: "" });
                np.act.focus("#aj-disc-in");
              }}
            >
              {t("novoPedido.adjust.inPct")}
            </button>
          </div>
          <input
            id="aj-disc-in"
            className="np-input aj-in"
            inputMode="decimal"
            autoComplete="off"
            placeholder={ed.mode === "pct" ? "%" : np.money(0)}
            aria-label={ed.mode === "pct" ? t("novoPedido.adjust.pctAria") : t("novoPedido.adjust.reaisAria")}
            aria-invalid={showProblem && !showProblem.soft ? "true" : undefined}
            value={ed.raw}
            onChange={(event) => patch({ raw: event.target.value.slice(0, 9) })}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                apply(null);
              }
            }}
          />
          {chips.map((value) => (
            <button
              key={value}
              type="button"
              className="np-chip"
              onClick={() => patch({ raw: ed.mode === "pct" ? String(value / 10) : `${value / 100},00` })}
            >
              {ed.mode === "pct" ? pctLabel(value) : np.money(value)}
            </button>
          ))}
        </div>
        <p className="aj-calc" aria-live="polite">
          {cents > 0 && (!problem || problem.soft)
            ? ed.mode === "pct"
              ? t("novoPedido.adjust.calcPct", {
                  amount: np.money(-cents),
                  pct: pctLabel(parsePct(ed.raw)),
                  items: np.money(base),
                  after: np.money(after),
                })
              : t("novoPedido.adjust.calcReais", { amount: np.money(-cents), items: np.money(base), after: np.money(after) })
            : limitPct !== null
              ? t("novoPedido.adjust.limitNote", { pct: limitPct, amount: np.money(limitCents(base, limitPct)) })
              : t("novoPedido.adjust.calcIdle", { items: np.money(base) })}
        </p>
      </div>
      <Reasons
        reason={ed.reason}
        onChange={(reason) => {
          patch({ reason });
          if (reason.code === "other") np.act.focus("#aj-other");
        }}
      />
      <Problem problem={showProblem} blockedHigh={blockedHigh ? cents : null} />
      <div className="aj-acts">
        {saved ? (
          <button
            type="button"
            className="np-btn"
            data-v="ghost"
            onClick={() => {
              np.act.setAdjust({ discount: null });
              onDone(t("novoPedido.adjust.dropped"));
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
            {t("novoPedido.adjust.drop")}
          </button>
        ) : null}
        <button
          type="button"
          className="np-btn"
          data-v="primary"
          id="aj-apply"
          aria-disabled={problem || (needs && !canAsk) ? "true" : undefined}
          onClick={() => apply(null)}
        >
          {!problem && needs && canAsk ? <Lock size={16} aria-hidden="true" /> : null}
          {!problem && needs && canAsk
            ? t("novoPedido.adjust.askManager", { amount: np.money(-cents) })
            : !problem && cents > 0
              ? t("novoPedido.adjust.applyAmount", { amount: np.money(-cents) })
              : t("novoPedido.adjust.apply")}
        </button>
      </div>
    </>
  );
}

function Problem({ problem, blockedHigh }: { problem: EditProblem | null; blockedHigh: number | null }) {
  const np = useNp();
  const { t } = np;
  if (!problem && blockedHigh === null) return <p className="np-msg aj-msg" aria-live="polite" />;
  const text = problem
    ? t(`novoPedido.adjust.problem.${problem.key}`, {
        amount: problem.cents != null ? np.money(problem.cents) : "",
        pct: problem.pct ?? "",
      })
    : t("novoPedido.adjust.managerNoRoute", { amount: np.money(blockedHigh ?? DISCOUNT_APPROVAL_CENTS) });
  return (
    <p className="np-msg aj-msg" data-tone="danger" role="status">
      <AlertTriangle size={16} aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

function Reasons({ reason, onChange }: { reason: Reason; onChange: (reason: Reason) => void }) {
  const np = useNp();
  const { t } = np;
  return (
    <div className="aj-fld">
      <span className="np-lbl">{t("novoPedido.adjust.reasonTitle")}</span>
      <div className="aj-chips" role="radiogroup" aria-label={t("novoPedido.adjust.reasonAria")}>
        {REASON_CODES.map((code) => (
          <button
            key={code}
            type="button"
            className="np-chip"
            role="radio"
            aria-checked={reason.code === code}
            onClick={() => onChange({ code, other: reason.other })}
          >
            {t(REASON_KEY[code])}
          </button>
        ))}
      </div>
      {reason.code === "other" ? (
        <input
          id="aj-other"
          className="np-input"
          autoComplete="off"
          maxLength={60}
          placeholder={t("novoPedido.adjust.reasonOtherPlaceholder")}
          aria-label={t("novoPedido.adjust.reasonOtherAria")}
          value={reason.other}
          onChange={(event) => onChange({ code: "other", other: event.target.value })}
        />
      ) : null}
    </div>
  );
}

/* ----------------------- confirmacao do gerente ------------------------ */

type MgrError = { key: string; name?: string } | null;

function approvalError(error: unknown, name: string): MgrError {
  const value = (error ?? {}) as { status?: unknown; payload?: unknown };
  const payload = value.payload && typeof value.payload === "object" ? (value.payload as { code?: unknown }) : null;
  const code = typeof payload?.code === "string" ? payload.code : "";
  const status = typeof value.status === "number" ? value.status : 0;
  if (code === "MFA_CODE_INVALID") return { key: "errCode" };
  if (code === "ACCOUNT_TEMPORARILY_LOCKED" || status === 429) return { key: "errLocked" };
  if (code === "APPROVER_LACKS_PERMISSION") return { key: "errLacks", name };
  if (code === "APPROVER_MFA_REQUIRED") return { key: "errNoMfa", name };
  if (code === "APPROVER_NOT_FOUND") return { key: "errGone" };
  return { key: "errNetwork" };
}

function ManagerBox({
  action,
  amountCents,
  why,
  onCancel,
  onApproved,
}: {
  action: string;
  amountCents: number;
  why: string;
  onCancel: () => void;
  onApproved: (approval: Approval) => void;
}) {
  const np = useNp();
  const { t } = np;
  const [list, setList] = useState<Approver[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [who, setWho] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<MgrError>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const load = () => {
    setFailed(false);
    setList(null);
    np.adjust
      .approvers(action)
      .then((found) => {
        if (!alive.current) return;
        setList(found);
        setWho((current) => current ?? found[0]?.id ?? null);
        np.act.focus("#aj-mgr-code");
      })
      .catch(() => {
        if (alive.current) setFailed(true);
      });
  };
  useEffect(load, [action]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = list?.find((person) => person.id === who) ?? null;
  const confirm = () => {
    if (busy || !chosen) return;
    if (!/^\d{6}$/.test(code)) {
      setError({ key: "errDigits" });
      np.act.focus("#aj-mgr-code");
      return;
    }
    setBusy(true);
    setError(null);
    np.adjust
      .approve({ approverId: chosen.id, code, action, amountCents })
      .then((approval) => {
        if (!alive.current) return;
        setBusy(false);
        onApproved(approval);
      })
      .catch((reason: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        setCode("");
        setError(approvalError(reason, chosen.name));
        np.act.focus("#aj-mgr-code");
      });
  };

  return (
    <div className="np-box aj-mgr" data-tone="warn" role="group" aria-label={t("novoPedido.adjust.mgr.region")}>
      <p className="np-msg">
        <Lock size={16} aria-hidden="true" />
        <span>
          <b>{why}</b> {t("novoPedido.adjust.mgr.hint")}
        </span>
      </p>
      {failed ? (
        <div className="aj-acts aj-left">
          <p className="np-msg" data-tone="danger" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{t("novoPedido.adjust.mgr.errNetwork")}</span>
          </p>
          <button type="button" className="np-btn" data-v="tonal" onClick={load}>
            {t("novoPedido.adjust.mgr.retry")}
          </button>
        </div>
      ) : list === null ? (
        <p className="np-msg" role="status">
          <Loader2 size={16} className="ndl-spin" aria-hidden="true" />
          <span>{t("novoPedido.adjust.mgr.loading")}</span>
        </p>
      ) : list.length === 0 ? (
        <p className="np-msg" data-tone="danger" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.adjust.mgr.noneFound")}</span>
        </p>
      ) : (
        <div className="aj-mgr-row">
          <div className="aj-chips" role="radiogroup" aria-label={t("novoPedido.adjust.mgr.who")}>
            {list.map((person) => (
              <button
                key={person.id}
                type="button"
                className="np-chip"
                role="radio"
                aria-checked={who === person.id}
                onClick={() => {
                  setWho(person.id);
                  setError(null);
                  np.act.focus("#aj-mgr-code");
                }}
              >
                <User size={16} aria-hidden="true" />
                {person.name}
                {person.role ? <small className="aj-role">{person.role}</small> : null}
              </button>
            ))}
          </div>
          <input
            id="aj-mgr-code"
            className="np-input aj-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder={t("novoPedido.adjust.mgr.codePlaceholder")}
            aria-label={t("novoPedido.adjust.mgr.codeAria", { name: chosen?.name ?? "" })}
            aria-invalid={error ? "true" : undefined}
            value={code}
            onChange={(event) => {
              setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                confirm();
              }
            }}
          />
        </div>
      )}
      {error ? (
        <p className="np-msg" data-tone="danger" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t(`novoPedido.adjust.mgr.${error.key}`, { name: error.name ?? "" })}</span>
        </p>
      ) : null}
      <div className="aj-acts">
        <button type="button" className="np-btn" data-v="ghost" onClick={onCancel}>
          {t("novoPedido.adjust.mgr.cancel")}
        </button>
        <button
          type="button"
          className="np-btn"
          data-v="primary"
          id="aj-mgr-ok"
          aria-disabled={busy || !chosen ? "true" : undefined}
          onClick={confirm}
        >
          {busy ? <Loader2 size={18} className="ndl-spin" aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}
          {t("novoPedido.adjust.mgr.confirm")}
        </button>
      </div>
    </div>
  );
}

/* -------------------------------- comanda ------------------------------- */

/** As linhas da comanda (ASCII, como a termica): a mesma fonte da sacola. */
export function comandaRows(np: Pick<Np, "t" | "draft" | "adjust" | "total" | "money">): Array<{ label: string; value: string; big?: boolean }> {
  const money = (cents: number) => (cents < 0 ? "-" : "") + np.money(Math.abs(cents)).replace(/^\D+\s?/, "");
  const rows: Array<{ label: string; value: string; big?: boolean }> = [];
  const items = itemsTotal(np.draft.lines);
  rows.push({ label: PAPER.items, value: money(items) });
  const discount = np.adjust.discount;
  const saved = np.draft.adjust?.discount;
  if (discount && saved && !discount.over) {
    rows.push({ label: `${PAPER.discount} (${paperReason(saved.reason)})`, value: money(-discount.cents) });
  }
  rows.push({ label: PAPER.total, value: np.money(np.total), big: true });
  return rows;
}

function Comanda() {
  const np = useNp();
  const { t } = np;
  const rows = comandaRows(np);
  const approvedBy = np.draft.adjust?.discount?.approval?.byName ?? null;
  return (
    <section className="aj-comanda" aria-label={t("novoPedido.adjust.paperAria")}>
      <h4 className="np-cf-h">
        {t("novoPedido.adjust.paper")}
        <small>{t("novoPedido.adjust.paperSub")}</small>
      </h4>
      <div className="aj-paper">
        {rows.map((row) => (
          <div className={row.big ? "aj-pl big" : "aj-pl"} key={row.label}>
            <span>{row.label}</span>
            <b>{row.value}</b>
          </div>
        ))}
        {approvedBy ? (
          <div className="aj-pl sm">
            <span>{`${PAPER.approved} ${asciiUpper(approvedBy)}`}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
