import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import { usePermissions } from "../../auth/permissions";
import { Button } from "../../ui/components/Button";
import { formatDateTime } from "../../ui/formatters";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { ShiftDrawer } from "./ShiftDrawer";
import { HANDOFF_DOMAINS, HANDOFF_PERMISSIONS, handoffSnapshotReady, type HandoffContext, type HandoffDestination, type HandoffItem, type HandoffNote, type HandoffReceipt } from "../../lib/shift-handoff";
import "./shift-handoff.css";

type DraftNote = HandoffNote & { selected: boolean; id: string };
export function ShiftHandoff({ token, onClose, canOpenSource, onOpenSource }: {
  token: string; onClose: () => void;
  canOpenSource: (target: HandoffDestination) => boolean;
  onOpenSource: (target: HandoffDestination) => boolean;
}) {
  const { t } = useTranslation();
  const { canAll } = usePermissions();
  const allowed = canAll(HANDOFF_PERMISSIONS);
  const online = useOnlineStatus();
  const [context, setContext] = useState<HandoffContext | null>(null);
  const [receipt, setReceipt] = useState<HandoffReceipt | null>(null);
  const [notes, setNotes] = useState<DraftNote[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [now, setNow] = useState(Date.now);
  const request = useRef<AbortController | null>(null);
  const keys = useRef(new Map<string, string>());
  const key = "brain.handoff.";
  const perform = useCallback(async (work: (signal: AbortSignal) => Promise<void>) => {
    if (!allowed || !online || request.current) return;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(null);
    try { await work(controller.signal); }
    catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && [401, 403].includes(err.status)) { setContext(null); setReceipt(null); setError("permission"); }
      else if (err instanceof ApiError && [409, 410].includes(err.status)) { setChanged(true); setError("changed"); }
      else setError("unavailable");
    } finally { if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setBusy(false); } }
  }, [allowed, online]);
  const refresh = useCallback(() => perform(async signal => {
    const data = await api.request<HandoffContext>("/shifts/handoff/context", { token, signal, cache: "no-store" });
    if (signal.aborted) return;
    setContext(data); setReceipt(null); setChanged(false); setNow(Date.now());
    // Notes are deliberate operator text. A changed source is never silently
    // kept as their authority: detach unavailable links and require review.
    setNotes(current => current.map(note => ({ ...note, sourceRef: data.snapshot.domains.find(d => d.key === note.domain)?.items.some(i => i.sourceRef === note.sourceRef) ? note.sourceRef : undefined })));
  }), [perform, token]);
  useEffect(() => { void refresh(); return () => { request.current?.abort(); request.current = null; }; }, [refresh]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  const snapshot = receipt?.snapshot ?? context?.snapshot ?? null;
  const fresh = handoffSnapshotReady(snapshot, now);
  const sourceChanged = changed || Boolean(receipt?.changedSinceSnapshot);
  const canAct = Boolean(allowed && online && !busy && fresh && !sourceChanged && !error);
  function idempotency(payload: string) { let id = keys.current.get(payload); if (!id) { id = crypto.randomUUID(); keys.current.set(payload, id); } return id; }
  function acceptReceipt(result: HandoffReceipt) {
    setReceipt(result);
    setContext(current => current ? { ...current, recentReceipts: current.recentReceipts.some(item => item.id === result.id)
      ? current.recentReceipts.map(item => item.id === result.id ? result : item)
      : [result, ...current.recentReceipts].slice(0, 20) } : current);
  }
  function save() {
    if (!canAct || !snapshot || receipt) return;
    const body = { snapshotVersion: snapshot.version, notes: notes.filter(n => n.selected && n.text.trim()).map(({ domain, text, sourceRef }) => ({ domain, text: text.trim(), ...(sourceRef ? { sourceRef } : {}) })) };
    void perform(async signal => {
      const result = await api.request<HandoffReceipt>("/shifts/handoff", { method: "POST", token, body, signal, idempotencyKey: idempotency(JSON.stringify(body)) });
      if (!signal.aborted) { acceptReceipt(result); setNotes([]); }
    });
  }
  function openReceipt(id: string) {
    void perform(async signal => {
      const result = await api.request<HandoffReceipt>(`/shifts/handoff/${encodeURIComponent(id)}`, { token, signal, cache: "no-store" });
      if (!signal.aborted) { setReceipt(result); setChanged(result.changedSinceSnapshot); setNow(Date.now()); }
    });
  }
  function acknowledge() {
    if (!canAct || !receipt || receipt.status !== "pending" || !receipt.snapshotFresh || receipt.changedSinceSnapshot) return;
    void perform(async signal => {
      const result = await api.request<HandoffReceipt>(`/shifts/handoff/${encodeURIComponent(receipt.id)}/acknowledge`, { method: "POST", token, signal, idempotencyKey: idempotency(`receive:${receipt.id}`) });
      if (!signal.aborted) acceptReceipt(result);
    });
  }
  function openSource(item: HandoffItem) {
    if (!canAct || !snapshot || !canOpenSource(item.destination)) return;
    void perform(async signal => {
      const current = await api.request<HandoffContext>("/shifts/handoff/context", { token, signal, cache: "no-store" });
      if (signal.aborted) return;
      const latest = current.snapshot.domains.flatMap(d => d.status === "known" ? d.items : []).find(i => i.sourceRef === item.sourceRef);
      if (!handoffSnapshotReady(current.snapshot, Date.now()) || current.snapshot.version !== snapshot.version || !latest) { setChanged(true); setError("changed"); return; }
      if (!onOpenSource(latest.destination)) setError("destinationDenied"); else onClose();
    });
  }
  function patchNote(id: string, patch: Partial<DraftNote>) { setNotes(current => current.map(n => n.id === id ? { ...n, ...patch } : n)); }
  const identity = (id: string) => id.slice(0, 8);
  return <ShiftDrawer title={t(key + "title")} subtitle={t(key + "subtitle")} onClose={onClose} width="lg">
    <div className="shift-handoff" aria-busy={busy}>
      <p className="shift-handoff__notice">{t(key + "boundary")}</p>
      <p>{t(key + "retention")}</p>
      {!allowed && <p role="alert">{t(key + "permission")}</p>}
      {!online && <p role="alert">{t(key + "offline")}</p>}
      {error && <p role="alert">{t(key + error)}</p>}
      <div className="shift-handoff__actions"><Button onClick={() => void refresh()} disabled={!allowed || !online || busy}>{t(key + (receipt ? "newReceipt" : "refresh"))}</Button>{busy && <span role="status">{t(key + "loading")}</span>}</div>
      {!snapshot && <p>{t(key + "unknown")}</p>}
      {allowed && snapshot && <>
        <div className="shift-handoff__basis">
          <p>{t(key + "basis", { at: formatDateTime(snapshot.observedAt), until: formatDateTime(snapshot.freshUntil) })}</p>
          <p>{t(key + "version")} <code title={snapshot.version}>{snapshot.version.slice(0, 12)}</code> · v{snapshot.schemaVersion}</p>
          {!fresh && <p role="status">{t(key + "stale")}</p>}
          {sourceChanged && <p role="status">{t(key + "changed")}</p>}
        </div>
        {receipt && <div className="shift-handoff__receipt" role="status">
          <strong>{t(key + `status.${receipt.status}`)}</strong>
          <p title={receipt.createdBy}>{t(key + "author", { who: identity(receipt.createdBy), at: formatDateTime(receipt.createdAt) })}</p>
          {receipt.receivedBy && <p title={receipt.receivedBy}>{t(key + "receiver", { who: identity(receipt.receivedBy), at: formatDateTime(receipt.receivedAt!) })}</p>}
          <p>{t(key + "receiptExpiry", { at: formatDateTime(receipt.expiresAt), retention: formatDateTime(receipt.retentionUntil) })}</p>
        </div>}
        {HANDOFF_DOMAINS.map(domainKey => { const domain = snapshot.domains.find(d => d.key === domainKey); return <section className="shift-handoff__domain" key={domainKey} aria-label={t(key + `domains.${domainKey}`)}>
          <h3>{t(key + `domains.${domainKey}`)}</h3>
          {!domain || domain.status !== "known" ? <p role="status">{t(key + (domain?.reason === "limit" ? "limited" : "unknown"))}</p> : domain.items.length === 0 ? <p>{t(key + "emptyAtReading")}</p> : null}
          {domain?.items.map(item => <article key={item.id}>
            <strong>{item.label}</strong><span>{item.status}</span>
            <p>{t(key + `responsible.${item.responsible.kind}`, { who: item.responsible.kind === "role" ? t(key + `roles.${item.responsible.ref}`, { defaultValue: item.responsible.ref }) : item.responsible.ref })}</p>
            <p className="shift-handoff__source">{t(key + "source")} <code>{item.sourceRef}</code></p>
            <Button size="sm" disabled={!canAct || domain.status !== "known" || !canOpenSource(item.destination)} onClick={() => openSource(item)}>{t(key + "openSource")}</Button>
          </article>)}
          {domain && <details><summary>{t(key + "consultedSources")}</summary><ul>{domain.sources.map(source => <li key={source}><code>{source}</code></li>)}</ul></details>}
        </section>; })}
        {receipt ? <section aria-label={t(key + "notes")}>
          <h3>{t(key + "notes")}</h3>
          {receipt.notes.length === 0 ? <p>{t(key + "noNotes")}</p> : receipt.notes.map((note, index) => <article className="shift-handoff__saved-note" key={index}><strong>{t(key + `domains.${note.domain}`)}</strong><p>{note.text}</p>{note.sourceRef && <code>{note.sourceRef}</code>}</article>)}
          {receipt.status === "pending" && <Button variant="primary" disabled={!canAct || !receipt.snapshotFresh || receipt.changedSinceSnapshot} onClick={acknowledge}>{t(key + "receive")}</Button>}
        </section> : <section aria-label={t(key + "notes")}>
          <h3>{t(key + "notes")}</h3><p>{t(key + "noteHint")}</p>
          {notes.map((note, index) => <fieldset key={note.id} disabled={busy} className="shift-handoff__note"><legend>{t(key + "noteNumber", { count: index + 1 })}</legend>
            <label className="shift-handoff__check"><input type="checkbox" checked={note.selected} onChange={e => patchNote(note.id, { selected: e.target.checked })}/>{t(key + "include")}</label>
            <label>{t(key + "domain")}<select value={note.domain} onChange={e => patchNote(note.id, { domain: e.target.value as HandoffNote["domain"], sourceRef: undefined })}>{HANDOFF_DOMAINS.map(d => <option value={d} key={d}>{t(key + `domains.${d}`)}</option>)}</select></label>
            <label>{t(key + "sourceOptional")}<select value={note.sourceRef ?? ""} onChange={e => patchNote(note.id, { sourceRef: e.target.value || undefined })}><option value="">{t(key + "noSource")}</option>{snapshot.domains.find(d => d.key === note.domain)?.items.map(i => <option key={i.id} value={i.sourceRef}>{i.label}</option>)}</select></label>
            <label>{t(key + "noteText")}<textarea rows={3} maxLength={500} value={note.text} onChange={e => patchNote(note.id, { text: e.target.value })}/></label>
            <Button size="sm" onClick={() => setNotes(current => current.filter(n => n.id !== note.id))}>{t(key + "remove")}</Button>
          </fieldset>)}
          <div className="shift-handoff__actions"><Button disabled={!canAct || notes.length >= 6} onClick={() => setNotes(current => [...current, { id: crypto.randomUUID(), domain: "money", text: "", selected: true }])}>{t(key + "addNote")}</Button><Button variant="primary" disabled={!canAct} onClick={save}>{t(key + "save")}</Button></div>
        </section>}
      </>}
      {allowed && context && <section className="shift-handoff__history" aria-label={t(key + "history")}><h3>{t(key + "history")}</h3>{context.recentReceipts.length ? context.recentReceipts.map(item => <Button key={item.id} size="sm" disabled={!online || busy} onClick={() => openReceipt(item.id)}>{formatDateTime(item.createdAt)} · {t(key + `status.${item.status}`)} · {identity(item.createdBy)}</Button>) : <p>{t(key + "noHistory")}</p>}</section>}
    </div>
  </ShiftDrawer>;
}
