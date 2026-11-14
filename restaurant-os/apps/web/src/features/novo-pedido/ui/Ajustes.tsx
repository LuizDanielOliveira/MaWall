import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, Banknote, Bike, Check, ChevronDown, ChevronLeft, ChevronUp, Lock, Plus, Trash2, Undo2, Users } from "lucide-react";
import { useNp, type Np } from "../np-context";
import { Folha } from "./Folha";
import {
  aloneMaxCents,
  approvalLive,
  asciiUpper,
  DISCOUNT_APPROVAL_CENTS,
  discountNeedsApproval,
  discountProblem,
  emptyPctOverLimit,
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
  canRequestApproval,
  feeNeedsApproval,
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
import { ManagerApprovalBox } from "../../../components/manager-approval/ManagerApprovalBox";
import { RadioGroup } from "../../../components/manager-approval/RadioGroup";
import type { LacksKey } from "../../../components/manager-approval/approval-codes";
import { formatNumber, parseMoneyInput } from "../../../ui/formatters";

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

/**
 * O valor do desconto para o texto: com a base zero (comanda vazia) o % ainda
 * vale R$ 0,00, entao mostra o percentual ("10%"), que acompanha os itens.
 */
function discountAmount(money: (cents: number) => string, cents: number, mode: "brl" | "pct", value: number, baseCents: number): string {
  return baseCents <= 0 && mode === "pct" ? pctLabel(value) : money(-cents);
}

/** O limite da filial no idioma da tela (pode ter casas: 12,5). */
function limitText(pct: number): string {
  return formatNumber(pct, { maximumFractionDigits: 2 });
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
  // Quem pede o gerente precisa de `bill.discount.apply` (contrato 1): sem
  // ela, desconto, taxa e servico nao sao oferecidos (so "Tirar" o guardado).
  const canAdjust = canRequestApproval(np.adjust.perms);
  const discountOn = features.discount && np.adjust.allowDiscounts && canAdjust;
  const feeOn = features.fee && channel === "entrega" && canAdjust;
  const serviceOn = features.service && mesa && canAdjust;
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

  const totalTag =
    total === null ? null : (
      <small className="aj-total">{t(mesa ? "novoPedido.adjust.service.total" : "novoPedido.adjust.total", { amount: np.money(total) })}</small>
    );
  const body = (
      <div className="aj-body">
        <div className="aj-list">
          {discountOn ? <DiscountSection {...props("discount")} /> : null}
          {feeOn ? <FeeSection {...props("fee")} /> : null}
          {serviceOn ? <ServiceSection {...props("service")} /> : null}
          {surchargeOn ? <SurchargeSection {...props("surcharge")} /> : null}
          {(Object.keys(off) as Sec[]).filter((sec) => off[sec]).map((sec) => (
            <OffSection key={sec} sec={sec} feedback={feedback?.sec === sec ? feedback.text : null} onDone={(text) => setFeedback({ sec, text })} />
          ))}
          {!canAdjust && (features.discount || features.service || features.fee) && !openNow ? (
            <p className="np-help aj-absent" id="aj-noperm">{t("novoPedido.adjust.noPermission")}</p>
          ) : null}
          {mesa && canAdjust && !openNow ? <p className="np-help aj-absent">{t("novoPedido.adjust.service.absent")}</p> : null}
          {!mesa && features.fee && channel !== "entrega" && !openNow ? <p className="np-help aj-absent">{t("novoPedido.adjust.fee.absent")}</p> : null}
        </div>
        <Comanda />
      </div>
  );
  // Comanda viva (>= 1280 px): os Ajustes sao uma folha sobre o trilho e o
  // cardapio (o Voltar e o Esc no cabecalho), com a comanda a vista ao lado.
  if (np.desenhoNovo) {
    return (
      <Folha title={t("novoPedido.adjust.title")} back={{ id: "aj-back", label: t("novoPedido.adjust.back"), onClick: np.act.closeAdjust }} aside={totalTag}>
        <div className="np-build aj npf-aj" role="region" aria-label={t("novoPedido.adjust.region")} data-open={openNow ? "" : undefined}>
          {body}
        </div>
      </Folha>
    );
  }
  return (
    <div className="np-build aj" role="region" aria-label={t("novoPedido.adjust.region")} data-open={openNow ? "" : undefined}>
      <div className="np-build-head">
        <button type="button" className="np-link np-back" id="aj-back" onClick={np.act.closeAdjust}>
          <ChevronLeft size={18} aria-hidden="true" />
          {t("novoPedido.adjust.back")}
        </button>
        <h3>{t("novoPedido.adjust.title")}</h3>
        {totalTag}
      </div>
      {body}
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
          <span>{t(sec !== "surcharge" && !canRequestApproval(np.adjust.perms) ? "novoPedido.adjust.noPermission" : "novoPedido.adjust.offWhy")}</span>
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
  // Com a comanda vazia (base zero) o teto em % daria "R$ 0,00": vale a regra
  // em % e o teto em R$.
  const limitPct = np.adjust.policy.limitPct;
  let value = !alone
    ? t("novoPedido.adjust.onlyManager")
    : limitPct !== null && np.adjust.discountBase <= 0
      ? t("novoPedido.adjust.aloneShortEmpty", { pct: limitText(limitPct), cap: np.money(np.adjust.policy.approvalCents) })
      : t("novoPedido.adjust.aloneShort", { amount: np.money(aloneMaxCents(np.adjust.discountBase, np.adjust.policy)) });
  let tone: Tone = alone ? undefined : "muted";
  let bad = "";
  if (state && current) {
    value = t("novoPedido.adjust.summary", {
      amount: discountAmount(np.money, state.cents, current.mode, current.value, state.baseCents),
      why: reasonText(np, current.reason),
    });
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
  const perms = np.adjust.perms;
  const policy = np.adjust.policy;
  const base = np.adjust.discountBase;
  const cents = ed.mode === "pct" ? pctOf(base, parsePct(ed.raw)) : moneyOf(ed.raw) ?? 0;
  const problem = discountProblem({ mode: ed.mode, cents, raw: ed.raw, baseCents: base, reason: ed.reason, mesa: draft.channel === "mesa" });
  // A regra unica (`discountNeedsApproval`), mais o "o servidor pediu o gerente".
  const needs = Boolean(saved?.force) || discountNeedsApproval(cents, base, perms, policy);
  // O aprovado e TETO: reabrir e baixar o valor (ou trocar o motivo) reaproveita.
  const kept = saved?.approval && !saved.force && saved.approval.upToCents >= cents && approvalLive(saved.approval, Date.now()) ? saved.approval : null;
  const canAsk = np.adjust.features.approval;
  const after = np.adjust.discountAfter(cents) ?? np.total;
  const patch = (next: Partial<Editor>) => setEd((current) => ({ ...current, ...next }));
  const overLimit = policy.limitPct !== null && overBranchLimit(cents, base, policy.limitPct);
  // Comanda vazia fora da Mesa: o % acima do limite da filial ainda vale R$ 0,00
  // (nao da para pedir o gerente agora); o aviso diz que ele confirma depois.
  const tenths = ed.mode === "pct" ? parsePct(ed.raw) : 0;
  const overEmpty = perms.discount && base <= 0 && draft.channel !== "mesa" && tenths <= 1000 && emptyPctOverLimit(tenths, policy);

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
    const amount = discountAmount(np.money, cents, ed.mode, value, base);
    onDone(
      approval
        ? t("novoPedido.adjust.appliedBy", { amount, why, name: approval.byName })
        : t("novoPedido.adjust.applied", { amount, why }),
    );
  };

  if (ed.asking) {
    const why = saved?.force
        ? t("novoPedido.adjust.mgr.whyForce", { amount: np.money(cents) })
        : cents >= policy.approvalCents
          ? t("novoPedido.adjust.mgr.whyDiscount", { amount: np.money(cents), cap: np.money(policy.approvalCents) })
          : t("novoPedido.adjust.mgr.whyLimit", { amount: np.money(cents), pct: limitText(policy.limitPct ?? 0) });
    return (
      <ManagerBox
        action={APPROVAL_ACTION.discount}
        refused={Boolean(saved?.force)}
        amountCents={cents}
        what={t("managerApproval.whatDiscount", { amount: np.money(cents), why: reasonText(np, ed.reason) })}
        why={why}
        onCancel={() => {
          patch({ asking: false });
          np.act.focus("#aj-apply");
        }}
        onApproved={(approval) => apply(approval)}
      />
    );
  }

  const chips = ed.mode === "pct" ? [50, 100, 150] : [500, 1000, 2000];
  const showProblem = problem && (!problem.soft || ed.tried) ? problem : null;
  const blockedHigh = !problem && needs && !kept && !canAsk && ed.tried;
  const asks = !problem && needs && !kept && canAsk;
  const aloneText =
    policy.limitPct !== null && base <= 0
      ? t("novoPedido.adjust.aloneNoteEmpty", { pct: limitText(policy.limitPct), cap: np.money(policy.approvalCents) })
      : policy.limitPct !== null
        ? t("novoPedido.adjust.aloneNote", { pct: limitText(policy.limitPct), amount: np.money(limitCents(base, policy.limitPct)), cap: np.money(policy.approvalCents) })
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
              {asks && overLimit ? ` · ${t("novoPedido.adjust.calcOverLimit", { pct: limitText(policy.limitPct ?? 0) })}` : null}
            </>
          ) : overEmpty ? (
            t("novoPedido.adjust.calcOverLimitEmpty", { pct: limitText(policy.limitPct ?? 0) })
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
  const needs = feeNeedsApproval(perms);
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
        refused={Boolean(saved?.force)}
        amountCents={cents}
        lacksKey="errLacksFee"
        what={t("managerApproval.whatFee", { amount: np.money(cents), was: np.money(quoted) })}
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
        what={t("managerApproval.whatService", { pct })}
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

/**
 * A caixa do gerente e a compartilhada com a Conta (`components/manager-approval`);
 * aqui ela recebe as chamadas do novo pedido e os ids `aj-mgr-*` (o Esc em
 * camadas acha o "Cancelar" por eles).
 */
function ManagerBox(props: {
  action: string;
  amountCents: number;
  what: string;
  why: string;
  lacksKey?: LacksKey;
  /** O servidor ja recusou este ajuste (o `force`): a caixa aparece, nunca o reaproveitamento. */
  refused?: boolean;
  onCancel: () => void;
  onApproved: (approval: Approval) => void;
}) {
  const np = useNp();
  const { refused, ...boxProps } = props;
  // O proprio logado confirmou ha menos de 300 s (step-up do painel): segue
  // sem perguntar de novo (um codigo para desconto alto + taxa no mesmo pedido)
  // SO quando ele tem autoridade propria para ESTA acao, e nunca depois de o
  // servidor recusar o ajuste (ai a caixa aparece e a lista vem do servidor).
  const own = selfAuthority(np.adjust.perms, props.action);
  const [reuse] = useState(() => (own && !refused ? np.adjust.selfReuse(props.amountCents) : null));
  const { onApproved } = props;
  useEffect(() => {
    if (reuse) onApproved(reuse);
  }, [reuse, onApproved]);
  if (reuse) return null;
  return <ManagerApprovalBox<Approval> {...boxProps} idPrefix="aj-mgr" selfId={np.adjust.selfId} loadApprovers={np.adjust.approvers} approve={np.adjust.approve} />;
}

/** A permissao propria do logado para a acao (a mesma que o servidor confere no step-up). */
function selfAuthority(perms: Np["adjust"]["perms"], action: string): boolean {
  if (action === APPROVAL_ACTION.discount) return perms.discountHigh;
  if (action === APPROVAL_ACTION.fee) return perms.fee;
  if (action === APPROVAL_ACTION.service) return perms.service;
  return false;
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
      rows.push({ label: `${PAPER.discount} (${paperReason(kept.reason)})`, value: discountAmount(money, discount.cents, kept.mode, kept.value, discount.baseCents) });
    }
    rows.push({ label: PAPER.total, value: after ? np.money(after.totalCents) : "--", big: true });
    return rows;
  }
  const items = itemsTotal(np.draft.lines);
  rows.push({ label: PAPER.items, value: money(items) });
  const discount = np.adjust.discount;
  const saved = np.draft.adjust?.discount;
  if (discount && saved && !discount.over) {
    rows.push({ label: `${PAPER.discount} (${paperReason(saved.reason)})`, value: discountAmount(money, discount.cents, saved.mode, saved.value, discount.baseCents) });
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
