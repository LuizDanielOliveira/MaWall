import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { AlertTriangle, Banknote, Bike, Check, ChevronDown, ChevronLeft, ChevronUp, Lock, Loader2, Plus, Trash2, Undo2, User, Users } from "lucide-react";
import { useNp, type Np } from "../np-context";
import {
  aloneMaxCents,
  approvalLive,
  asciiUpper,
  DISCOUNT_APPROVAL_CENTS,
  discountNeedsApproval,
  discountProblem,
  overBranchLimit,
  feeProblem,
  halfFee,
  limitCents,
  PAPER,
  paperReason,
  parsePct,
  pctLabel,
  pctOf,
  REASON_CODES,
  serviceNeedsApproval,
  serviceProblem,
  SURCHARGE_LABEL_MAX,
  SURCHARGE_NAMES,
  surchargeProblem,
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
 * O desconto, a taxa de entrega (so o gerente), o servico da mesa e o
 * acrescimo, com a confirmacao do gerente no aparelho do caixa. Esc fecha a
 * secao aberta antes de tudo (nunca o pedido).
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
function reasonText(np: Pick<Np, "t">, reason: Reason): string {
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

type Sec = "discount" | "fee" | "service" | "surcharge";
type Tone = "ok" | "danger" | "muted" | undefined;
type SectionProps = { open: boolean; onToggle: () => void; feedback: string | null; onDone: (text: string) => void };

const ROW_ID: Record<Sec, string> = { discount: "#aj-row-disc", fee: "#aj-row-fee", service: "#aj-row-svc", surcharge: "#aj-row-extra" };
const FIRST: Record<Sec, string[]> = {
  discount: ["#aj-ed [data-first]", "#aj-disc-in"],
  fee: ["#aj-ed [data-first]", "#aj-fee-in"],
  service: ["#aj-ed [data-first]", "#aj-svc-in"],
  surcharge: ["#aj-ed [data-first]", "#aj-x-in"],
};

export default function Ajustes() {
  const np = useNp();
  const { t } = np;
  const [open, setOpen] = useState<Sec | null>(null);
  const [feedback, setFeedback] = useState<{ sec: Sec; text: string } | null>(null);
  const channel = np.draft.channel;
  const features = np.adjust.features;
  const mesa = channel === "mesa";
  const kept = np.draft.adjust;
  const discountOn = features.discount && np.adjust.allowDiscounts && (!mesa || np.adjust.perms.discount);
  const feeOn = features.fee && channel === "entrega";
  const serviceOn = features.service && mesa && np.adjust.perms.discount;
  const surchargeOn = features.surcharge && !mesa;
  // Guardado com o recurso desligado (ou a filial sem desconto): a linha so
  // com "Tirar", para o "Falta: tirar o ajuste" ter onde levar.
  const off: Record<Sec, boolean> = {
    discount: !discountOn && Boolean(kept?.discount),
    fee: !feeOn && channel === "entrega" && Boolean(kept?.fee),
    service: !serviceOn && mesa && Boolean(kept?.service),
    surcharge: !surchargeOn && !mesa && Boolean(kept?.surcharge),
  };
  const shown: Record<Sec, boolean> = { discount: discountOn, fee: feeOn, service: serviceOn, surcharge: surchargeOn };
  const openNow = open && shown[open] ? open : null;
  const total = mesa ? np.mesa.projection?.totalCents ?? null : np.total;
  const rowOf = openNow ? ROW_ID[openNow] : null;
  const focusRow = np.act.focus;

  // Esc em camadas: com uma secao aberta (o editor ou o gerente), o Esc so a
  // fecha, antes do Esc do modal (que fecharia os Ajustes). Captura no
  // documento: corre antes do ouvinte do dialogo e o para ali.
  useEffect(() => {
    if (!rowOf) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      // A caixa do gerente aberta: o Esc fecha so ela (o editor fica como estava).
      const cancel = document.querySelector<HTMLButtonElement>("#aj-mgr-cancel");
      if (cancel) {
        cancel.click();
        return;
      }
      setOpen(null);
      focusRow(rowOf);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [rowOf, focusRow]);

  const props = (sec: Sec): SectionProps => ({
    open: openNow === sec,
    onToggle: () => {
      setFeedback(null);
      setOpen((current) => (current === sec ? null : sec));
      if (open !== sec) np.act.focus(FIRST[sec]);
    },
    feedback: feedback?.sec === sec ? feedback.text : null,
    onDone: (text) => {
      setOpen(null);
      setFeedback({ sec, text });
      np.act.focus(ROW_ID[sec]);
    },
  });

  return (
    <div className="np-build aj" role="region" aria-label={t("novoPedido.adjust.region")} data-open={openNow ? "" : undefined}>
      <div className="np-build-head">
        <button type="button" className="np-link np-back" id="aj-back" onClick={np.act.closeAdjust}>
          <ChevronLeft size={18} aria-hidden="true" />
          {t("novoPedido.adjust.back")}
        </button>
        <h3>{t("novoPedido.adjust.title")}</h3>
        {total === null ? null : (
          <small className="aj-total">{t(mesa ? "novoPedido.adjust.service.total" : "novoPedido.adjust.total", { amount: np.money(total) })}</small>
        )}
      </div>
      <div className="aj-body">
        <div className="aj-list">
          {discountOn ? <DiscountSection {...props("discount")} /> : null}
          {feeOn ? <FeeSection {...props("fee")} /> : null}
          {serviceOn ? <ServiceSection {...props("service")} /> : null}
          {surchargeOn ? <SurchargeSection {...props("surcharge")} /> : null}
          {(Object.keys(off) as Sec[]).filter((sec) => off[sec]).map((sec) => (
            <OffSection key={sec} sec={sec} feedback={feedback?.sec === sec ? feedback.text : null} onDone={(text) => setFeedback({ sec, text })} />
          ))}
          {mesa && !openNow ? <p className="np-help aj-absent">{t("novoPedido.adjust.service.absent")}</p> : null}
          {!mesa && features.fee && channel !== "entrega" && !openNow ? <p className="np-help aj-absent">{t("novoPedido.adjust.fee.absent")}</p> : null}
        </div>
        <Comanda />
      </div>
    </div>
  );
}

/**
 * Um ajuste guardado que este servidor (ou a filial) nao aceita agora: a
 * linha diz e oferece so "Tirar" (o envio espera com "Falta: tirar o ajuste").
 */
function OffSection({ sec, feedback, onDone }: { sec: Sec; feedback: string | null; onDone: (text: string) => void }) {
  const np = useNp();
  const { t } = np;
  const title = { discount: "novoPedido.adjust.discount", fee: "novoPedido.adjust.fee.title", service: "novoPedido.adjust.service.title", surcharge: "novoPedido.adjust.extra.title" }[sec];
  const Icon = { discount: Banknote, fee: Bike, service: Users, surcharge: Plus }[sec];
  if (feedback) {
    return (
      <p className="np-msg aj-fb" data-tone="ok" role="status">
        <Check size={16} aria-hidden="true" />
        <span>{feedback}</span>
      </p>
    );
  }
  return (
    <div className="aj-sec" data-tone="danger" data-off="">
      <div className="aj-row aj-row-off" id={ROW_ID[sec].slice(1)}>
        <Icon size={18} aria-hidden="true" />
        <b>{t(title)}</b>
        <span className="v">{t("novoPedido.adjust.offValue")}</span>
      </div>
      <div className="aj-acts aj-left">
        <p className="np-msg aj-fb" data-tone="danger">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.adjust.offWhy")}</span>
        </p>
        <button
          type="button"
          className="np-btn"
          data-v="tonal"
          id={`aj-off-${sec}`}
          onClick={() => {
            np.act.setAdjust({ [sec]: null });
            onDone(t("novoPedido.adjust.offDropped", { what: t(title) }));
          }}
        >
          <Trash2 size={16} aria-hidden="true" />
          {t("novoPedido.adjust.offDrop")}
        </button>
      </div>
    </div>
  );
}

/**
 * Um grupo de opcoes (radio): uma parada de Tab (a marcada, ou a primeira) e
 * as setas andam e escolhem dentro dele.
 */
function RadioGroup({ className, label, children }: { className: string; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const radios = [...(ref.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
    const on = radios.findIndex((radio) => radio.getAttribute("aria-checked") === "true");
    radios.forEach((radio, index) => {
      radio.tabIndex = index === (on < 0 ? 0 : on) ? 0 : -1;
    });
  });
  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
    if (!step) return;
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = radios.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const next = radios[(at + step + radios.length) % radios.length];
    next.focus();
    next.click();
  };
  return (
    <div ref={ref} className={className} role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {children}
    </div>
  );
}

/** A secao: a linha (titulo e resumo), o aviso e o editor aberto. */
function Section({
  id,
  icon,
  title,
  value,
  tone,
  bad,
  feedback,
  open,
  onToggle,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  value: string;
  tone: Tone;
  bad: string;
  feedback: string | null;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="aj-sec" data-open={open ? "" : undefined} data-tone={tone}>
      <button type="button" className="aj-row" id={id} aria-expanded={open} aria-controls={open ? "aj-ed" : undefined} onClick={onToggle}>
        {icon}
        <b>{title}</b>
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
          {children}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------- desconto ------------------------------- */

function DiscountSection({ open, onToggle, feedback, onDone }: SectionProps) {
  const np = useNp();
  const { t } = np;
  const state = np.adjust.discount;
  const current = np.draft.adjust?.discount ?? null;
  const perms = np.adjust.perms;
  const alone = perms.discount;
  // O teto do caixa sozinho a vista antes de errar ("sozinho ate R$ 14,36").
  let value = alone
    ? t("novoPedido.adjust.aloneShort", { amount: np.money(aloneMaxCents(np.adjust.discountBase, np.adjust.policy)) })
    : t("novoPedido.adjust.onlyManager");
  let tone: Tone = alone ? undefined : "muted";
  let bad = "";
  if (state && current) {
    value = t("novoPedido.adjust.summary", { amount: np.money(-state.cents), why: reasonText(np, current.reason) });
    tone = state.ok ? "ok" : "danger";
    bad = state.over
      ? t("novoPedido.adjust.badOver", { amount: np.money(state.baseCents) })
      : state.reauth
        ? current.force
          ? t("novoPedido.adjust.badForce")
          : current.approval && current.approval.upToCents >= state.cents
            ? t("novoPedido.adjust.badExpired")
            : current.approval
              ? t("novoPedido.adjust.badReauth", { amount: np.money(current.approval.upToCents) })
              : t("novoPedido.adjust.badManager")
        : "";
  }
  return (
    <Section
      id="aj-row-disc"
      icon={<Banknote size={18} aria-hidden="true" />}
      title={t("novoPedido.adjust.discount")}
      value={value}
      tone={tone}
      bad={bad}
      feedback={feedback}
      open={open}
      onToggle={onToggle}
    >
      <DiscountEditor onDone={onDone} />
    </Section>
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
  const policy = np.adjust.policy;
  const base = np.adjust.discountBase;
  const cents = ed.mode === "pct" ? pctOf(base, parsePct(ed.raw)) : moneyOf(ed.raw) ?? 0;
  const problem = discountProblem({ mode: ed.mode, cents, raw: ed.raw, baseCents: base, reason: ed.reason });
  // A regra unica (`discountNeedsApproval`), mais o "o servidor pediu o gerente".
  const needs = Boolean(saved?.force) || discountNeedsApproval(cents, base, perms, policy);
  // O aprovado e TETO: reabrir e baixar o valor (ou trocar o motivo) reaproveita.
  const kept = saved?.approval && !saved.force && saved.approval.upToCents >= cents && approvalLive(saved.approval, Date.now()) ? saved.approval : null;
  const canAsk = np.adjust.features.approval;
  const after = np.adjust.discountAfter(cents) ?? np.total;
  const patch = (next: Partial<Editor>) => setEd((current) => ({ ...current, ...next }));
  const overLimit = policy.limitPct !== null && overBranchLimit(cents, base, policy.limitPct);

  const apply = (fresh: Approval | null) => {
    if (problem) {
      patch({ tried: true });
      return;
    }
    const approval = fresh ?? (needs ? kept : null);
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
    const why = !perms.discount
      ? t("novoPedido.adjust.mgr.whyDeny", { amount: np.money(cents) })
      : saved?.force
        ? t("novoPedido.adjust.mgr.whyForce", { amount: np.money(cents) })
        : cents >= policy.approvalCents
          ? t("novoPedido.adjust.mgr.whyDiscount", { amount: np.money(cents), cap: np.money(policy.approvalCents) })
          : t("novoPedido.adjust.mgr.whyLimit", { amount: np.money(cents), pct: policy.limitPct ?? 0 });
    return (
      <ManagerBox
        action={APPROVAL_ACTION.discount}
        amountCents={cents}
        why={why}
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
  if (!perms.discount && !denyAsked) {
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
  const blockedHigh = !problem && needs && !kept && !canAsk && ed.tried;
  const asks = !problem && needs && !kept && canAsk;
  const aloneText =
    policy.limitPct !== null
      ? t("novoPedido.adjust.aloneNote", { pct: policy.limitPct, amount: np.money(limitCents(base, policy.limitPct)), cap: np.money(policy.approvalCents) })
      : t("novoPedido.adjust.aloneNoteMoney", { cap: np.money(policy.approvalCents) });
  return (
    <>
      <div className="aj-fld">
        <div className="aj-amt">
          <RadioGroup className="np-split aj-seg" label={t("novoPedido.adjust.modeAria")}>
            {(["brl", "pct"] as const).map((mode, index) => (
              <button
                key={mode}
                type="button"
                role="radio"
                data-first={index === 0 ? "" : undefined}
                aria-checked={ed.mode === mode}
                tabIndex={ed.mode === mode ? 0 : -1}
                onClick={() => {
                  if (ed.mode !== mode) patch({ mode, raw: "" });
                  np.act.focus("#aj-disc-in");
                }}
              >
                {t(mode === "brl" ? "novoPedido.adjust.inReais" : "novoPedido.adjust.inPct")}
              </button>
            ))}
          </RadioGroup>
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
          {cents > 0 && (!problem || problem.soft) ? (
            <>
              <b>{np.money(-cents)}</b>{" "}
              {ed.mode === "pct"
                ? t("novoPedido.adjust.calcPct", { pct: pctLabel(parsePct(ed.raw)), items: np.money(base), after: np.money(after) })
                : t("novoPedido.adjust.calcReais", { items: np.money(base), after: np.money(after) })}
              {asks && overLimit ? ` · ${t("novoPedido.adjust.calcOverLimit", { pct: policy.limitPct ?? 0 })}` : null}
            </>
          ) : perms.discount ? (
            aloneText
          ) : (
            t("novoPedido.adjust.calcIdle", { items: np.money(base) })
          )}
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
          aria-disabled={problem || (needs && !kept && !canAsk) ? "true" : undefined}
          onClick={() => apply(null)}
        >
          {asks ? <Lock size={16} aria-hidden="true" /> : null}
          {asks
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
      <RadioGroup className="aj-chips" label={t("novoPedido.adjust.reasonAria")}>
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
      </RadioGroup>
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

/* --------------------------- taxa de entrega --------------------------- */

function FeeSection({ open, onToggle, feedback, onDone }: SectionProps) {
  const np = useNp();
  const { t } = np;
  const quoted = np.adjust.quotedFeeCents;
  const saved = np.draft.adjust?.fee ?? null;
  const state = np.adjust.fee;
  let value = quoted === null ? t("novoPedido.adjust.fee.fromAddress") : t("novoPedido.adjust.fee.quoted", { amount: np.money(quoted) });
  let tone: Tone = quoted === null ? "muted" : undefined;
  let bad = "";
  if (saved && quoted !== null) {
    value = t("novoPedido.adjust.fee.summary", { amount: np.money(saved.feeCents), was: np.money(quoted) });
    tone = state && !state.ok ? "danger" : "ok";
    if (state?.reauth) bad = t("novoPedido.adjust.fee.badReauth", { amount: np.money(saved.feeCents) });
  }
  return (
    <Section id="aj-row-fee" icon={<Bike size={18} aria-hidden="true" />} title={t("novoPedido.adjust.fee.title")} value={value} tone={tone} bad={bad} feedback={feedback} open={open} onToggle={onToggle}>
      <FeeEditor onDone={onDone} />
    </Section>
  );
}

type FeeEd = { raw: string; reason: Reason; tried: boolean; asking: boolean };

function FeeEditor({ onDone }: { onDone: (text: string) => void }) {
  const np = useNp();
  const { t, draft } = np;
  const quoted = np.adjust.quotedFeeCents;
  const saved = draft.adjust?.fee ?? null;
  const perms = np.adjust.perms;
  const canAsk = np.adjust.features.approval;
  const [ed, setEd] = useState<FeeEd>(() => ({
    raw: saved ? (saved.feeCents / 100).toFixed(2).replace(".", ",") : "",
    reason: saved?.reason ?? { code: null, other: "" },
    tried: false,
    asking: false,
  }));
  const patch = (next: Partial<FeeEd>) => setEd((current) => ({ ...current, ...next }));
  if (quoted === null) {
    return <p className="aj-calc">{t("novoPedido.adjust.fee.needQuote")}</p>;
  }
  const cents = moneyOf(ed.raw);
  const problem = feeProblem({ raw: ed.raw, feeCents: cents, quotedCents: quoted, reason: ed.reason });
  const needs = !perms.fee;
  const head = <p className="aj-calc">{t("novoPedido.adjust.fee.head", { amount: np.money(quoted) })}</p>;

  const apply = (approval: Approval | null) => {
    if (problem || cents === null) {
      patch({ tried: true });
      return;
    }
    if (needs && !approval) {
      if (canAsk) patch({ asking: true });
      else patch({ tried: true });
      return;
    }
    np.act.setAdjust({ fee: { feeCents: cents, reason: { code: ed.reason.code, other: ed.reason.other.trim() }, approval, quotedCents: quoted } });
    const why = reasonText(np, ed.reason);
    onDone(
      approval
        ? t("novoPedido.adjust.fee.appliedBy", { amount: np.money(cents), was: np.money(quoted), why, name: approval.byName })
        : t("novoPedido.adjust.fee.applied", { amount: np.money(cents), was: np.money(quoted), why }),
    );
  };

  if (ed.asking && cents !== null) {
    return (
      <ManagerBox
        action={APPROVAL_ACTION.fee}
        amountCents={cents}
        lacksKey="errLacksFee"
        why={t("novoPedido.adjust.mgr.whyFee", { amount: np.money(cents), was: np.money(quoted) })}
        onCancel={() => {
          patch({ asking: false });
          np.act.focus("#aj-apply");
        }}
        onApproved={(approval) => apply(approval)}
      />
    );
  }

  // Sem a permissao e sem a confirmacao no aparelho do caixa: so o gerente, no dele.
  if (needs && !canAsk) {
    return (
      <>
        {head}
        <div className="np-box aj-deny" data-tone="warn">
          <p className="np-msg">
            <Lock size={16} aria-hidden="true" />
            <span>{t("novoPedido.adjust.fee.onlyManager")}</span>
          </p>
        </div>
      </>
    );
  }

  const showProblem = problem && (!problem.soft || ed.tried) ? problem : null;
  return (
    <>
      {head}
      <div className="aj-fld">
        <div className="aj-amt">
          <input
            id="aj-fee-in"
            data-first=""
            className="np-input aj-in"
            inputMode="decimal"
            autoComplete="off"
            placeholder={np.money(0)}
            aria-label={t("novoPedido.adjust.fee.inputAria")}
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
          <button type="button" className="np-chip" onClick={() => patch({ raw: "0,00" })}>
            {t("novoPedido.adjust.fee.free")}
          </button>
          <button type="button" className="np-chip" onClick={() => patch({ raw: (halfFee(quoted) / 100).toFixed(2).replace(".", ",") })}>
            {t("novoPedido.adjust.fee.half")}
          </button>
        </div>
      </div>
      <Reasons
        reason={ed.reason}
        onChange={(reason) => {
          patch({ reason });
          if (reason.code === "other") np.act.focus("#aj-other");
        }}
      />
      <Problem problem={showProblem} blockedHigh={null} />
      <div className="aj-acts">
        {saved ? (
          <button
            type="button"
            className="np-btn"
            data-v="ghost"
            onClick={() => {
              np.act.setAdjust({ fee: null });
              onDone(t("novoPedido.adjust.fee.dropped", { amount: np.money(quoted) }));
            }}
          >
            <Undo2 size={16} aria-hidden="true" />
            {t("novoPedido.adjust.fee.drop")}
          </button>
        ) : null}
        <button type="button" className="np-btn" data-v="primary" id="aj-apply" aria-disabled={problem ? "true" : undefined} onClick={() => apply(null)}>
          {!problem && needs ? <Lock size={16} aria-hidden="true" /> : null}
          {!problem && cents !== null
            ? needs
              ? t("novoPedido.adjust.fee.askManager", { amount: np.money(cents) })
              : t("novoPedido.adjust.applyAmount", { amount: np.money(cents) })
            : t("novoPedido.adjust.apply")}
        </button>
      </div>
    </>
  );
}

/* ---------------------------- servico da mesa ---------------------------- */

type ServiceMode = "house" | "none" | "custom";
type ServiceEd = { mode: ServiceMode; raw: string; reason: Reason; tried: boolean; asking: boolean };

function ServiceSection({ open, onToggle, feedback, onDone }: SectionProps) {
  const np = useNp();
  const { t } = np;
  const saved = np.draft.adjust?.service ?? null;
  const state = np.adjust.service;
  const house = np.adjust.housePct;
  const after = np.mesa.projection;
  const cents = after ? ` · ${np.money(after.serviceCents)}` : "";
  // Sem ajuste neste rascunho: o que a conta ja tem (outro lancamento ajustou) ou o da casa.
  const kept = np.mesa.bill?.serviceFeeOverridePercent ?? house;
  let value = kept === null ? t("novoPedido.adjust.service.houseUnknown") : kept === 0 ? t("novoPedido.adjust.service.noneShort") : `${kept}%${cents}`;
  let tone: Tone = undefined;
  let bad = "";
  if (saved && state) {
    value = state.pct === 0 ? t("novoPedido.adjust.service.noneShort") : `${state.pct}%${cents}`;
    tone = state.ok ? "ok" : "danger";
    if (state.reauth) bad = t("novoPedido.adjust.service.badReauth", { pct: state.pct });
  }
  return (
    <Section id="aj-row-svc" icon={<Users size={18} aria-hidden="true" />} title={t("novoPedido.adjust.service.title")} value={value} tone={tone} bad={bad} feedback={feedback} open={open} onToggle={onToggle}>
      <ServiceEditor onDone={onDone} />
    </Section>
  );
}

function ServiceEditor({ onDone }: { onDone: (text: string) => void }) {
  const np = useNp();
  const { t, draft } = np;
  const saved = draft.adjust?.service ?? null;
  const perms = np.adjust.perms;
  const canAsk = np.adjust.features.approval;
  const house = np.adjust.housePct;
  // O que a conta ja tem (outro lancamento ajustou): o editor comeca nele.
  const billPct = np.mesa.bill?.serviceFeeOverridePercent ?? null;
  const [ed, setEd] = useState<ServiceEd>(() => ({
    mode: saved ? saved.mode : billPct === null ? "house" : billPct === 0 ? "none" : "custom",
    raw: saved?.mode === "custom" ? String(saved.pct) : !saved && billPct ? String(billPct) : "",
    reason: saved?.reason ?? { code: null, other: "" },
    tried: false,
    asking: false,
  }));
  const patch = (next: Partial<ServiceEd>) => setEd((current) => ({ ...current, ...next }));
  const typed = ed.raw.trim();
  const pct = ed.mode === "house" ? null : ed.mode === "none" ? 0 : /^\d+$/.test(typed) ? Number(typed) : null;
  const problem = serviceProblem({ mode: ed.mode, raw: ed.raw, reason: ed.reason, housePct: house });
  const needs = serviceNeedsApproval(ed.mode, perms);
  const houseAfter = np.adjust.serviceAfter(null);
  const then = np.adjust.serviceAfter(pct);

  const apply = (approval: Approval | null) => {
    if (ed.mode === "house") {
      // A conta ja tem servico ajustado: voltar ao da casa e um ajuste (`null`).
      const adjusted = typeof np.mesa.bill?.serviceFeeOverridePercent === "number";
      np.act.setAdjust({ service: adjusted ? { mode: "house", pct: house ?? 0, reason: { code: null, other: "" }, approval: null } : null });
      onDone(house === null ? t("novoPedido.adjust.service.backHouseUnknown") : t("novoPedido.adjust.service.backHouse", { pct: house }));
      return;
    }
    if (problem || pct === null) {
      patch({ tried: true });
      return;
    }
    if (needs && !approval) {
      if (canAsk) patch({ asking: true });
      else patch({ tried: true });
      return;
    }
    const reason = { code: ed.reason.code, other: ed.reason.other.trim() };
    np.act.setAdjust({ service: { mode: ed.mode, pct, reason, approval } });
    const why = reasonText(np, ed.reason);
    const what = pct === 0 ? t("novoPedido.adjust.service.noneLong") : t("novoPedido.adjust.service.pctLong", { pct });
    onDone(approval ? t("novoPedido.adjust.service.appliedBy", { what, why, name: approval.byName }) : t("novoPedido.adjust.service.applied", { what, why }));
  };

  if (ed.asking && pct !== null) {
    return (
      <ManagerBox
        action={APPROVAL_ACTION.service}
        amountCents={pct}
        lacksKey="errLacksService"
        why={t("novoPedido.adjust.mgr.whyService", { pct })}
        onCancel={() => {
          patch({ asking: false });
          np.act.focus("#aj-apply");
        }}
        onApproved={(approval) => apply(approval)}
      />
    );
  }

  const modes: Array<{ mode: ServiceMode; label: string }> = [
    { mode: "house", label: house === null ? t("novoPedido.adjust.service.houseUnknownChip") : t("novoPedido.adjust.service.house", { pct: house }) },
    { mode: "none", label: t("novoPedido.adjust.service.none") },
    { mode: "custom", label: t("novoPedido.adjust.service.custom") },
  ];
  const showProblem = problem && (!problem.soft || ed.tried) ? problem : null;
  const blocked = !problem && needs && !canAsk;
  const changing = ed.mode !== "house";
  return (
    <>
      <div className="aj-fld">
        <RadioGroup className="aj-chips" label={t("novoPedido.adjust.service.title")}>
          {modes.map((item, index) => (
            <button
              key={item.mode}
              type="button"
              className="np-chip"
              role="radio"
              data-first={index === 0 ? "" : undefined}
              aria-checked={ed.mode === item.mode}
              onClick={() => {
                patch({ mode: item.mode, tried: false });
                if (item.mode === "custom") np.act.focus("#aj-svc-in");
              }}
            >
              {item.label}
            </button>
          ))}
        </RadioGroup>
        <div className="aj-chips">
          {ed.mode === "custom" ? (
            <input
              id="aj-svc-in"
              className="np-input aj-in aj-in-s"
              inputMode="numeric"
              autoComplete="off"
              placeholder="%"
              aria-label={t("novoPedido.adjust.service.inputAria")}
              aria-invalid={showProblem && !showProblem.soft ? "true" : undefined}
              value={ed.raw}
              onChange={(event) => patch({ raw: event.target.value.replace(/\D/g, "").slice(0, 2) })}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  apply(null);
                }
              }}
            />
          ) : null}
        </div>
        <p className="aj-calc" aria-live="polite">
          {changing && then && pct !== null && (!problem || problem.soft)
            ? t("novoPedido.adjust.service.calc", {
                service: np.money(then.serviceCents),
                after: np.money(then.totalCents),
                was: np.money(houseAfter?.serviceCents ?? 0),
              })
            : houseAfter
              ? t("novoPedido.adjust.service.calcIdle", { service: np.money(houseAfter.serviceCents), after: np.money(houseAfter.totalCents) })
              : t("novoPedido.adjust.service.calcNone")}
        </p>
      </div>
      {changing ? (
        <Reasons
          reason={ed.reason}
          onChange={(reason) => {
            patch({ reason });
            if (reason.code === "other") np.act.focus("#aj-other");
          }}
        />
      ) : null}
      {blocked && ed.tried ? (
        <p className="np-msg aj-msg" data-tone="danger" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.adjust.service.onlyManager")}</span>
        </p>
      ) : (
        <Problem problem={changing ? showProblem : null} blockedHigh={null} />
      )}
      <div className="aj-acts">
        <button
          type="button"
          className="np-btn"
          data-v="primary"
          id="aj-apply"
          aria-disabled={(changing && problem) || blocked ? "true" : undefined}
          onClick={() => apply(null)}
        >
          {changing && !problem && needs ? <Lock size={16} aria-hidden="true" /> : null}
          {changing && !problem && needs ? t("novoPedido.adjust.service.askManager", { pct: pct ?? 0 }) : t("novoPedido.adjust.apply")}
        </button>
      </div>
    </>
  );
}

/* ------------------------------ acrescimo ------------------------------ */

const EXTRA_PICKS = ["pack", "extra", "other"] as const;

/** O nome do acrescimo na tela: a traducao das opcoes fixas, ou o digitado. */
function surchargeName(np: Pick<Np, "t">, adj: { label: string; pick?: string }): string {
  return adj.pick === "pack" || adj.pick === "extra" ? np.t(EXTRA_KEY[adj.pick]) : adj.label;
}
type ExtraPick = (typeof EXTRA_PICKS)[number];
const EXTRA_KEY: Record<ExtraPick, string> = {
  pack: "novoPedido.adjust.extra.pack",
  extra: "novoPedido.adjust.extra.extra",
  other: "novoPedido.adjust.extra.other",
};

function SurchargeSection({ open, onToggle, feedback, onDone }: SectionProps) {
  const np = useNp();
  const { t } = np;
  const saved = np.draft.adjust?.surcharge ?? null;
  const value = saved ? t("novoPedido.adjust.extra.summary", { name: surchargeName(np, saved), amount: np.money(saved.cents) }) : t("novoPedido.adjust.none");
  return (
    <Section id="aj-row-extra" icon={<Plus size={18} aria-hidden="true" />} title={t("novoPedido.adjust.extra.title")} value={value} tone={saved ? "ok" : undefined} bad="" feedback={feedback} open={open} onToggle={onToggle}>
      <SurchargeEditor onDone={onDone} />
    </Section>
  );
}

function SurchargeEditor({ onDone }: { onDone: (text: string) => void }) {
  const np = useNp();
  const { t, draft } = np;
  const saved = draft.adjust?.surcharge ?? null;
  const [ed, setEd] = useState(() => {
    const pick: ExtraPick = saved ? saved.pick ?? "other" : "pack";
    return { pick, other: pick === "other" && saved ? saved.label : "", raw: saved ? (saved.cents / 100).toFixed(2).replace(".", ",") : "", tried: false };
  });
  const patch = (next: Partial<typeof ed>) => setEd((current) => ({ ...current, ...next }));
  // O nome que vai ao servidor e ao papel: o fixo em pt-BR, ou o digitado.
  const label = ed.pick === "other" ? ed.other : SURCHARGE_NAMES[ed.pick];
  const shownName = ed.pick === "other" ? ed.other.trim() : t(EXTRA_KEY[ed.pick]);
  const cents = moneyOf(ed.raw);
  const problem = surchargeProblem({ label, raw: ed.raw, cents });
  const showProblem = problem && (!problem.soft || ed.tried) ? problem : null;
  const apply = () => {
    if (problem || cents === null) {
      patch({ tried: true });
      return;
    }
    np.act.setAdjust({ surcharge: { label: label.trim(), cents, pick: ed.pick } });
    onDone(t("novoPedido.adjust.extra.applied", { name: shownName, amount: np.money(cents) }));
  };
  return (
    <>
      <div className="aj-fld">
        <span className="np-lbl">{t("novoPedido.adjust.extra.nameTitle")}</span>
        <RadioGroup className="aj-chips" label={t("novoPedido.adjust.extra.nameAria")}>
          {EXTRA_PICKS.map((pick, index) => (
            <button
              key={pick}
              type="button"
              className="np-chip"
              role="radio"
              data-first={index === 0 ? "" : undefined}
              aria-checked={ed.pick === pick}
              onClick={() => {
                patch({ pick });
                np.act.focus(pick === "other" ? "#aj-xname" : "#aj-x-in");
              }}
            >
              {t(EXTRA_KEY[pick])}
            </button>
          ))}
        </RadioGroup>
        <div className="aj-chips">
          {ed.pick === "other" ? (
            <input
              id="aj-xname"
              className="np-input aj-in"
              autoComplete="off"
              maxLength={SURCHARGE_LABEL_MAX}
              placeholder={t("novoPedido.adjust.extra.namePlaceholder")}
              aria-label={t("novoPedido.adjust.extra.nameAria")}
              value={ed.other}
              onChange={(event) => patch({ other: event.target.value })}
            />
          ) : null}
        </div>
      </div>
      <div className="aj-fld">
        <div className="aj-amt">
          <input
            id="aj-x-in"
            className="np-input aj-in"
            inputMode="decimal"
            autoComplete="off"
            placeholder={np.money(0)}
            aria-label={t("novoPedido.adjust.extra.valueAria")}
            aria-invalid={showProblem && !showProblem.soft ? "true" : undefined}
            value={ed.raw}
            onChange={(event) => patch({ raw: event.target.value.slice(0, 9) })}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                apply();
              }
            }}
          />
          {[100, 200, 500].map((value) => (
            <button key={value} type="button" className="np-chip" onClick={() => patch({ raw: `${value / 100},00` })}>
              {np.money(value)}
            </button>
          ))}
        </div>
      </div>
      <Problem problem={showProblem} blockedHigh={null} />
      <div className="aj-acts">
        {saved ? (
          <button
            type="button"
            className="np-btn"
            data-v="ghost"
            onClick={() => {
              np.act.setAdjust({ surcharge: null });
              onDone(t("novoPedido.adjust.extra.dropped", { name: surchargeName(np, saved) }));
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
            {t("novoPedido.adjust.extra.drop")}
          </button>
        ) : null}
        <button type="button" className="np-btn" data-v="primary" id="aj-apply" aria-disabled={problem ? "true" : undefined} onClick={apply}>
          {!problem && cents !== null ? t("novoPedido.adjust.extra.applyAmount", { amount: np.money(cents) }) : t("novoPedido.adjust.apply")}
        </button>
      </div>
    </>
  );
}

/* ----------------------- confirmacao do gerente ------------------------ */

type MgrError = { key: string; name?: string; minutes?: number } | null;

/**
 * As recusas do `POST /auth/step-up/approve` com codigo proprio, cada uma com a
 * sua frase (`novoPedido.adjust.mgr.<chave>`). Codigo novo do servidor (o 400
 * do valor e o 503 da aprovacao indisponivel, quando ganharem codigo) entra
 * SO aqui, com a chave nos dois idiomas.
 */
const MGR_CODES: Record<string, string> = {
  MFA_FACTOR_INVALID: "errCode",
  APPROVER_MFA_REQUIRED: "errNoMfa",
  APPROVER_NOT_FOUND: "errGone",
  APPROVAL_AMOUNT_INVALID: "errAmount",
  APPROVAL_ACTION_UNKNOWN: "errAction",
  ACTIVE_BRANCH_REQUIRED: "errBranch",
  APPROVAL_UNAVAILABLE: "errUnavailable",
};

/**
 * A recusa do `POST /auth/step-up/approve` (contrato 1), em frase de quem
 * opera: o codigo errado ou ja usado, a conta do gerente travada (com o
 * tempo), sem a permissao, sem o app, fora da loja; o resto e a rede.
 */
function approvalError(error: unknown, name: string, lacksKey: string): MgrError {
  const value = (error ?? {}) as { status?: unknown; payload?: unknown; retryAfterSeconds?: unknown };
  const payload = value.payload && typeof value.payload === "object" ? (value.payload as { code?: unknown; retryAfterSeconds?: unknown }) : null;
  const code = typeof payload?.code === "string" ? payload.code : "";
  const status = typeof value.status === "number" ? value.status : 0;
  // O ponto unico das recusas com codigo: codigo do servidor -> frase da caixa.
  const known = Object.prototype.hasOwnProperty.call(MGR_CODES, code) ? MGR_CODES[code] : null;
  if (known) return { key: known, name };
  if (code === "ACCOUNT_TEMPORARILY_LOCKED" || status === 429) {
    const raw = typeof payload?.retryAfterSeconds === "number" ? payload.retryAfterSeconds : value.retryAfterSeconds;
    const seconds = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
    return seconds ? { key: "errLockedFor", name, minutes: Math.max(1, Math.ceil(seconds / 60)) } : { key: "errLocked" };
  }
  if (code === "APPROVER_LACKS_PERMISSION") return { key: lacksKey, name };
  if (status >= 400 && status < 500 && status !== 408) return { key: "errRefused" };
  return { key: "errNetwork" };
}

function ManagerBox({
  action,
  amountCents,
  lacksKey = "errLacks",
  why,
  onCancel,
  onApproved,
}: {
  action: string;
  /** O que o gerente aprova: centavos (desconto, taxa) ou o % (servico). */
  amountCents: number;
  /** A frase de quem nao pode aprovar esta acao. */
  lacksKey?: string;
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
        setError(approvalError(reason, chosen.name, lacksKey));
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
          <RadioGroup className="aj-chips" label={t("novoPedido.adjust.mgr.who")}>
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
          </RadioGroup>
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
          <span>{t(`novoPedido.adjust.mgr.${error.key}`, { name: error.name ?? "", minutes: error.minutes ?? 0 })}</span>
        </p>
      ) : null}
      <div className="aj-acts">
        <button type="button" className="np-btn" data-v="ghost" id="aj-mgr-cancel" onClick={onCancel}>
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
function comandaRows(np: Pick<Np, "t" | "draft" | "adjust" | "total" | "money" | "mesa">): Array<{ label: string; value: string; big?: boolean }> {
  const money = (cents: number) => (cents < 0 ? "-" : "") + np.money(Math.abs(cents)).replace(/^\D+\s?/, "");
  const rows: Array<{ label: string; value: string; big?: boolean }> = [];
  if (np.draft.channel === "mesa") {
    // A pre-conta da mesa: a conta depois de lancar, o servico e o total.
    const after = np.mesa.projection;
    const saved = np.draft.adjust?.service ?? null;
    const pct = saved ? (saved.mode === "none" ? 0 : saved.pct) : np.mesa.bill?.serviceFeeOverridePercent ?? np.adjust.housePct;
    if (after) rows.push({ label: PAPER.tableBill, value: money(after.subtotalCents) });
    if (pct !== null) {
      const label = pct === 0 ? PAPER.noService : `${PAPER.service} ${pct}%`;
      rows.push({ label: saved && saved.mode !== "house" ? `${label} (${paperReason(saved.reason)})` : label, value: after ? money(after.serviceCents) : "--" });
    }
    const discount = np.adjust.discount;
    const kept = np.draft.adjust?.discount;
    if (discount && kept && !discount.over) {
      rows.push({ label: `${PAPER.discount} (${paperReason(kept.reason)})`, value: money(-discount.cents) });
    }
    rows.push({ label: PAPER.total, value: after ? np.money(after.totalCents) : "--", big: true });
    return rows;
  }
  const items = itemsTotal(np.draft.lines);
  rows.push({ label: PAPER.items, value: money(items) });
  const discount = np.adjust.discount;
  const saved = np.draft.adjust?.discount;
  if (discount && saved && !discount.over) {
    rows.push({ label: `${PAPER.discount} (${paperReason(saved.reason)})`, value: money(-discount.cents) });
  }
  const surcharge = np.draft.adjust?.surcharge;
  if (surcharge && np.adjust.totals.surchargeCents) {
    rows.push({ label: asciiUpper(surcharge.label), value: money(surcharge.cents) });
  }
  if (np.draft.channel === "entrega") {
    const fee = np.adjust.totals.feeCents;
    const changed = np.draft.adjust?.fee && np.adjust.quotedFeeCents !== null ? np.draft.adjust.fee : null;
    rows.push({
      label: changed ? `${PAPER.fee} (${paperReason(changed.reason)})` : PAPER.fee,
      value: fee === null ? "--" : money(fee),
    });
  }
  rows.push({ label: PAPER.total, value: np.money(np.total), big: true });
  return rows;
}

function Comanda() {
  const np = useNp();
  const { t } = np;
  const rows = comandaRows(np);
  const adjust = np.draft.adjust;
  const mesa = np.draft.channel === "mesa";
  const names = [
    adjust?.discount?.approval?.byName,
    np.draft.channel === "entrega" ? adjust?.fee?.approval?.byName : null,
    mesa ? adjust?.service?.approval?.byName : null,
  ].filter(
    (name): name is string => Boolean(name),
  );
  const approvedBy = names.length ? [...new Set(names.map(asciiUpper))].join(" · ") : null;
  return (
    <section className="aj-comanda" aria-label={t("novoPedido.adjust.paperAria")}>
      <h4 className="np-cf-h">
        {t("novoPedido.adjust.paper")}
        <small>{t(mesa ? "novoPedido.adjust.service.paperSub" : "novoPedido.adjust.paperSub")}</small>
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
            <span>{`${PAPER.approved} ${approvedBy}`}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
