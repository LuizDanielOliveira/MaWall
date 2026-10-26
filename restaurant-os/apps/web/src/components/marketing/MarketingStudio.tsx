import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, Check, Copy, ExternalLink, ImageOff, Megaphone, Plus, Search, Sparkles, Ticket, UtensilsCrossed } from "lucide-react";
import { useAuth } from "../../auth/use-auth";
import { authorizationFingerprint } from "../../lib/authorization-session";
import { authenticationContextReady, onAuthenticationTransition } from "../../lib/authentication-transition";
import { operatorErrorMessage } from "../../lib/operator-error";
import { ApiError } from "../../lib/api-error";
import { aggregateRemoteDataSources, deriveRemoteDataState, isRemoteAuthorityKnown, type RemoteDataState } from "../../lib/remote-data-state";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { Button } from "../../ui/components/Button";
import { useWorkspaceNavigationGuard } from "../../ui/use-workspace-navigation-guard";
import { marketingApi, type MarketingCampaign, type MarketingContext, type MarketingObjective, type MarketingRequest, type MarketingResults } from "./marketing-api";
import { MARKETING_OBJECTIVES, campaignExpired, campaignForm, emptyMarketingForm, marketingHttpsUrl, marketingInput, marketingLocalDate, marketingPublicLink, type MarketingForm } from "./marketing-model";
import { marketingDevelopment } from "./marketing-runtime";
import { downloadMarketingPng, marketingPng, type MarketingArtwork } from "./marketing-export";
import { MarketingArtworkEditor } from "./MarketingArtworkEditor";
import { MARKETING_ART_STYLES } from "./marketing-art-catalog";
import { useMarketingArtHistory } from "./useMarketingArtHistory";
import "./marketing-studio.css";

export type MarketingStudioProps = {
  token: string; branchId: string | null; canManage?: boolean; canViewResults?: boolean;
  onOpenSinapse?: (prompt: string) => void; onImportMenu?: () => void;
  onRemoteStateChange?: (state: RemoteDataState | null, updatedAt: number) => void;
};

type ReadStatus = { fetching: boolean; error: unknown; updatedAt: number };
const readSignal = (read: ReadStatus) => ({
  isFetching: read.fetching, isError: read.error !== null, error: read.error,
  isSuccess: read.updatedAt > 0, dataUpdatedAt: read.updatedAt,
});

/** A different authorization identity gets a fresh editor; pending cookie changes unmount it. */
export function MarketingStudio(props: MarketingStudioProps) {
  const { t } = useTranslation();
  const auth = useAuth();
  const [, setPulse] = useState(0);
  useEffect(() => onAuthenticationTransition(() => setPulse((value) => value + 1)), []);
  if (!props.canManage && props.canManage !== undefined)
    return <section className="mkt-state" role="status">{t("marketing.denied")}</section>;
  if (!auth.user || !authenticationContextReady(auth.user))
    return <section className="mkt-state" role="status">{t("marketing.sessionBlocked")}</section>;
  const identity = [authorizationFingerprint(auth.user), auth.sessionVersion, auth.authorizationIdentity, props.branchId].join(":");
  return <MarketingWorkspace key={identity} {...props} />;
}

function MarketingWorkspace({ token, canViewResults = false, onOpenSinapse, onImportMenu, onRemoteStateChange }: MarketingStudioProps) {
  const { t } = useTranslation();
  const online = useOnlineStatus();
  const auth = useAuth();
  const currentUser = useRef(auth.user);
  currentUser.current = auth.user;
  const [context, setContext] = useState<MarketingContext | null>(null);
  const [campaigns, setCampaigns] = useState<MarketingCampaign[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [load, setLoad] = useState<ReadStatus>({ fetching: true, error: null, updatedAt: 0 });
  const [tab, setTab] = useState<"create" | "history" | "results">("create");
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<MarketingForm>(() => emptyMarketingForm());
  const [savedForm, setSavedForm] = useState(() => JSON.stringify(emptyMarketingForm()));
  const [campaign, setCampaign] = useState<MarketingCampaign | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [copyVariant, setCopyVariant] = useState<"caption" | "shortText">("caption");
  const artHistory = useMarketingArtHistory({ format: "story", style: "signature", palette: "signature", photoFocus: { x: 50, y: 50 }, textOnly: false, showQr: true });
  const { format, style: artStyle, textOnly, showQr, palette, photoFocus } = artHistory.value;
  const artworkIdentity = useRef<string | null>(null);
  const [archiveConfirm, setArchiveConfirm] = useState<string | null>(null);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [resultId, setResultId] = useState("");
  const [result, setResult] = useState<ReadStatus & { id: string; data: MarketingResults | null }>({
    id: "", data: null, fetching: false, error: null, updatedAt: 0,
  });
  const [resultReload, setResultReload] = useState(0);
  const lifetime = useRef(new AbortController());
  const pending = useRef(false);
  const attempts = useRef(new Map<string, string>());
  const heading = useRef<HTMLHeadingElement>(null);
  const studioScroll = useRef<HTMLElement>(null);
  const leaveControl = useRef<HTMLButtonElement>(null);
  const dirty = JSON.stringify(form) !== savedForm;
  const copy = (key: string, values?: Record<string, unknown>) => t(`marketing.${key}`, values);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setLoad((current) => ({ ...current, fetching: true, error: null }));
    void Promise.all([marketingApi.context(token, controller.signal), marketingApi.list(token, controller.signal)])
      .then(([nextContext, page]) => {
        if (controller.signal.aborted) return;
        setContext(nextContext); setCampaigns(page.items); setCursor(page.nextCursor);
        setLoad({ fetching: false, error: null, updatedAt: Date.now() });
      }).catch((error: unknown) => { if (!controller.signal.aborted) setLoad((current) => ({ ...current, fetching: false, error })); });
    const off = onAuthenticationTransition(() => {
      if (!authenticationContextReady(currentUser.current)) controller.abort();
    });
    return () => { off(); controller.abort(); };
  }, [token, reload]);

  useWorkspaceNavigationGuard(() => dirty || pending.current,
    (proceed) => { if (!pending.current) setPendingLeave(() => proceed); });
  useEffect(() => { if (pendingLeave) leaveControl.current?.focus(); }, [pendingLeave]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    // Align this step inside the workspace without moving the AppShell/window.
    if (studioScroll.current && heading.current) {
      const scroller = studioScroll.current;
      scroller.scrollTop = tab === "create" && step === 3 ? 0 : Math.max(0, scroller.scrollTop + heading.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16);
    }
  }, [step, tab]);

  useEffect(() => {
    if (!canViewResults || tab !== "results" || !resultId) return;
    const controller = new AbortController();
    const lifetimeSignal = lifetime.current.signal;
    const abort = () => controller.abort();
    lifetimeSignal.addEventListener("abort", abort, { once: true });
    setResult((current) => ({ id: resultId, data: current.id === resultId ? current.data : null,
      fetching: true, error: null, updatedAt: current.id === resultId ? current.updatedAt : 0 }));
    void marketingApi.results(token, resultId, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ id: resultId, data, fetching: false, error: null, updatedAt: Date.now() });
    }).catch((error: unknown) => { if (!controller.signal.aborted) setResult((current) => ({ ...current, fetching: false, error })); });
    return () => { controller.abort(); lifetimeSignal.removeEventListener("abort", abort); };
  }, [tab, resultId, resultReload, reload, token, canViewResults]);

  const remoteState = deriveRemoteDataState({ signals: [readSignal(load)], hasData: context !== null,
    isEmpty: context !== null && context.products.length === 0 && campaigns.length === 0, online });
  const observingResults = canViewResults && tab === "results" && Boolean(resultId);
  const results = result.id === resultId ? result.data : null;
  const resultRead = result.id === resultId ? result : { fetching: true, error: null, updatedAt: 0 };
  const resultState = deriveRemoteDataState({ signals: [readSignal(resultRead)], hasData: results !== null,
    isEmpty: results?.ordersCreated === 0, online });
  const observed = aggregateRemoteDataSources([{ state: remoteState, updatedAt: load.updatedAt },
    { state: resultState, updatedAt: resultRead.updatedAt, enabled: observingResults }])!;
  useEffect(() => { onRemoteStateChange?.(observed.state, observed.updatedAt); }, [onRemoteStateChange, observed.state, observed.updatedAt]);
  useEffect(() => () => onRemoteStateChange?.(null, 0), [onRemoteStateChange]);
  const remoteReady = isRemoteAuthorityKnown(remoteState);

  function change(patch: Partial<MarketingForm>) { setForm((current) => ({ ...current, ...patch })); setReviewed(false); setNotice(null); setError(null); }
  function chooseCoupon(id: string) {
    const coupon = context?.coupons.find((item) => item.id === id);
    change({ couponId: id || null,
      ...(coupon && context ? { startsAt: form.startsAt || marketingLocalDate(coupon.startsAt, context.store.timeZone),
        endsAt: form.endsAt || marketingLocalDate(coupon.endsAt, context.store.timeZone) } : {}),
    });
  }
  function keep(next: MarketingCampaign, timeZone = context!.store.timeZone) {
    adoptArtwork(next);
    setConflict(false);
    setCampaign(next);
    setCampaigns((items) => [next, ...items.filter((item) => item.id !== next.id)]);
    const nextForm = campaignForm(next, timeZone);
    setForm(nextForm); setSavedForm(JSON.stringify(nextForm)); setReviewed(false);
  }
  function adoptArtwork(next: MarketingCampaign) {
    if (artworkIdentity.current === next.id) return;
    artworkIdentity.current = next.id;
    setCopyVariant("caption");
    const recommended = MARKETING_ART_STYLES.find(item => item.recommendedFor.includes(next.objective)) ?? MARKETING_ART_STYLES[0];
    artHistory.reset({ format: next.channel === "instagram_story" || next.channel === "whatsapp_status" ? "story" : "feed",
      style: recommended.id, palette: recommended.defaultPalette, photoFocus: { x: 50, y: 50 }, textOnly: false, showQr: true });
  }
  function leave(action: () => void) {
    if (busy) return;
    if (dirty) setPendingLeave(() => action); else action();
  }
  function start(objective: MarketingObjective) {
    artworkIdentity.current = null;
    const next = emptyMarketingForm(objective);
    setForm(next); setSavedForm(JSON.stringify(next)); setCampaign(null); setStep(1); setTab("create");
    setReviewed(false); setSearch(""); setCategory(""); setError(null); setNotice(null); setConflict(false);
  }
  function open(item: MarketingCampaign, duplicate = false) {
    if (!context) return;
    const next = campaignForm(item, context.store.timeZone);
    if (duplicate) { next.title = ""; next.startsAt = ""; next.endsAt = ""; artworkIdentity.current = null; }
    else adoptArtwork(item);
    setCampaign(duplicate ? null : item); setForm(next);
    setSavedForm(JSON.stringify(duplicate ? emptyMarketingForm(next.objective) : next));
    setTab("create"); setStep(duplicate ? 2 : 3); setReviewed(false); setError(null); setNotice(null); setConflict(false);
  }
  async function command<T>(label: string, key: string, run: (options: MarketingRequest) => Promise<T>): Promise<T | undefined> {
    const signal = lifetime.current.signal;
    if (pending.current || signal.aborted || !remoteReady || !authenticationContextReady(auth.user)) return;
    pending.current = true; setBusy(label); setError(null); setNotice(null);
    let idempotencyKey = attempts.current.get(key);
    if (!idempotencyKey) { idempotencyKey = crypto.randomUUID(); attempts.current.set(key, idempotencyKey); }
    try {
      const value = await run({ signal, idempotencyKey });
      if (signal.aborted || !authenticationContextReady(currentUser.current)) return;
      attempts.current.delete(key); return value;
    } catch (cause) {
      if (!signal.aborted) {
        setError(operatorErrorMessage(cause, t, copy("error")));
        if (cause instanceof ApiError && cause.status === 409) setConflict(true);
        if (cause instanceof ApiError && cause.status === 403) setLoad((current) => ({ ...current, error: cause }));
      }
      return;
    } finally {
      pending.current = false;
      if (!signal.aborted) setBusy(null);
    }
  }
  async function save() {
    if (!context || conflict) return;
    let input;
    try { input = marketingInput(form, context); }
    catch (cause) {
      const code = cause instanceof Error && ["product", "dates", "quantity", "coupon"].includes(cause.message) ? cause.message : "product";
      setError(copy(`validation.${code}`)); return;
    }
    const next = await command("save", `save:${campaign?.id ?? "new"}:${campaign?.version ?? 0}:${JSON.stringify(input)}`,
      (options) => marketingApi.save(token, campaign, input, options));
    if (next) { keep(next); setStep(3); setNotice(copy("saved")); }
  }
  async function ready() {
    if (!campaign || dirty || !reviewed) return;
    const next = await command("ready", `ready:${campaign.id}:${campaign.version}`,
      (options) => marketingApi.transition(token, campaign, "ready", options));
    if (next) { keep(next); setNotice(copy("readyDone")); }
  }
  async function refine() {
    if (!campaign || dirty) return;
    const result = await command("refine", `refine:${campaign.id}:${campaign.version}`,
      (options) => marketingApi.refine(token, campaign, options));
    if (result) {
      keep(result.campaign);
      setNotice(copy(result.ai.status === "refined" ? "refined" : result.ai.reasonCode === "credit_exhausted" ? "aiCreditEmpty" : "aiUnavailable"));
    }
  }
  async function archive(item: MarketingCampaign) {
    const next = await command("archive", `archive:${item.id}:${item.version}`,
      (options) => marketingApi.transition(token, item, "archive", options));
    if (next) { setCampaigns((items) => items.map((row) => row.id === next.id ? next : row));
      if (campaign?.id === next.id) keep(next); setArchiveConfirm(null); setNotice(copy("archived")); }
  }
  async function more() {
    if (!cursor) return;
    const page = await command("more", `more:${cursor}`, (options) => marketingApi.list(token, options.signal, cursor));
    if (page) { setCampaigns((items) => [...items, ...page.items.filter((item) => !items.some((existing) => existing.id === item.id))]); setCursor(page.nextCursor); }
  }
  async function refreshCampaign() {
    if (!campaign) return;
    const value = await command("refresh", `refresh:${campaign.id}`, async (options) => {
      const [next, current] = await Promise.all([marketingApi.get(token, campaign.id, options.signal), marketingApi.context(token, options.signal)]);
      return { next, current };
    });
    if (value) { setContext(value.current); keep(value.next, value.current.store.timeZone); setStep(2); setNotice(copy("reviewCurrent")); }
  }
  async function verifyCampaign(signal: AbortSignal): Promise<boolean> {
    if (!campaign || !usable) return false;
    const fresh = await marketingApi.get(token, campaign.id, signal).catch((cause: unknown) => {
      if (!signal.aborted && cause instanceof ApiError && cause.status === 403)
        setLoad((current) => ({ ...current, error: cause }));
      throw cause;
    });
    if (signal.aborted || !authenticationContextReady(currentUser.current)) return false;
    if (!fresh.readyForUse || fresh.status !== "READY" || fresh.version !== campaign.version || campaignExpired(fresh)) {
      keep(fresh); setNotice(copy("reviewCurrent")); return false;
    }
    return true;
  }
  async function copyText(value: string) {
    const signal = lifetime.current.signal;
    if (pending.current) return;
    pending.current = true; setBusy("copy");
    try { if (!await verifyCampaign(signal)) return; await navigator.clipboard.writeText(value); if (!signal.aborted) setNotice(copy("copied")); }
    catch { if (!signal.aborted) setError(copy("copyError")); }
    finally { pending.current = false; if (!signal.aborted) setBusy(null); }
  }

  const product = context?.products.find((item) => item.id === form.productId);
  const products = useMemo(() => context?.products.filter((item) =>
    (form.objective !== "combo" || item.type === "COMBO") && (!category || item.categoryId === category) &&
    item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? [], [context, form.objective, category, search]);
  const hasObjectiveProducts = context?.products.some(item => form.objective !== "combo" || item.type === "COMBO") === true;
  const usable = remoteReady && campaign?.status === "READY" && campaign.readyForUse === true && !dirty && !conflict && !campaignExpired(campaign);
  const publicLink = usable ? marketingPublicLink(campaign.shareUrl, marketingDevelopment) : null;
  const formatDate = (value: string) => context ? new Intl.DateTimeFormat(context.store.locale, {
    dateStyle: "short", timeStyle: "short", timeZone: context.store.timeZone }).format(new Date(value)) : "";
  const conditions = campaign ? [campaign.coupon ? `${campaign.coupon.code}${campaign.coupon.headline ? ` · ${campaign.coupon.headline}` : ""}. ${campaign.coupon.terms}` : "",
    campaign.startsAt ? `${copy("startsAt")}: ${formatDate(campaign.startsAt)}` : "",
    campaign.endsAt ? `${copy("endsAt")}: ${formatDate(campaign.endsAt)}` : "",
    campaign.product.hasModifiers ? copy("modifiers") : ""].filter(Boolean).join("\n") : "";
  const artwork: MarketingArtwork | null = campaign && context ? {
    storeName: context.store.name, headline: campaign.kit.headline, price: campaign.product.priceLabel,
    callToAction: campaign.kit.callToAction, conditions, imageUrl: marketingHttpsUrl(campaign.product.imageUrl), shareUrl: publicLink, logoUrl: marketingHttpsUrl(context.store.logoUrl),
  } : null;
  async function download() {
    if (!artwork || !usable || pending.current) return;
    const signal = lifetime.current.signal;
    const snapshot = { artwork: { ...artwork }, format, textOnly, style: artStyle,
      options: { palette, photoFocus: { ...photoFocus }, showQr } };
    pending.current = true; setBusy("export"); setError(null); setNotice(null);
    try {
      if (!await verifyCampaign(signal)) return;
      const blob = await marketingPng(snapshot.artwork, snapshot.format, signal, snapshot.textOnly, snapshot.style, snapshot.options);
      if (!signal.aborted && authenticationContextReady(currentUser.current)) downloadMarketingPng(blob, snapshot.format);
    } catch (cause) { if (!signal.aborted) setError(copy(cause instanceof Error && cause.message === "fonts" ? "fontsError" : cause instanceof Error && cause.message === "text-overflow" ? "exportOverflow" : "exportError")); }
    finally { pending.current = false; if (!signal.aborted) setBusy(null); }
  }

  const noCurrentProduct = !product?.available || (form.objective === "combo" && product.type !== "COMBO");
  const isArtWorkspace = tab === "create" && step === 3;

  return <>
    {pendingLeave && <aside className="mkt-leave" role="alert"><strong>{copy("leaveTitle")}</strong><p>{copy("leaveHint")}</p><div className="mkt-actions"><button ref={leaveControl} type="button" className="mkt-text-link" onClick={() => setPendingLeave(null)}>{copy("stay")}</button><Button variant="danger-outline" disabled={Boolean(busy)} onClick={() => { const action = pendingLeave; setPendingLeave(null); action(); }}>{copy("discard")}</Button></div></aside>}
    <RemoteDataBoundary state={remoteState} updatedAt={load.updatedAt} surface="marketing"
    onRetry={busy || load.fetching ? undefined : () => setReload((value) => value + 1)} blockInteractionWhenStale>
    {context && <section ref={studioScroll} className={`mkt-studio${isArtWorkspace ? " is-artwork" : ""}`} aria-labelledby={isArtWorkspace ? "mkt-kit-title" : "mkt-title"}>
    {!isArtWorkspace && <div className="mkt-top-navigation"><header className="mkt-header">
      <div><span className="mkt-eyebrow"><Megaphone size={16} aria-hidden="true" />{copy("eyebrow")}</span><h1 id="mkt-title">{copy("title")}</h1><p>{copy("subtitle")}</p></div>
      {onImportMenu && <Button variant="secondary" icon={<Plus size={17} />} onClick={() => leave(onImportMenu)} disabled={Boolean(busy)}>{copy("importMenu")}</Button>}
    </header>
    <nav className="mkt-tabs" aria-label={copy("title")}>{(["create", "history", "results"] as const).map((item) =>
      <button key={item} type="button" aria-current={tab === item ? "page" : undefined} onClick={() => { setTab(item); setError(null); setNotice(null); }} disabled={Boolean(busy)}>{copy(`tabs.${item}`)}{item === "history" && campaigns.length > 0 ? <span>{campaigns.length}</span> : null}</button>)}</nav></div>}
    {error && <div className="mkt-feedback is-error" role="alert">{error}</div>}
    {notice && !isArtWorkspace && <div className="mkt-feedback" role="status"><Check size={17} aria-hidden="true" />{notice}</div>}
    {conflict && <div className="mkt-feedback" role="alert"><p>{copy("conflict")}</p><Button disabled={Boolean(busy)} onClick={() => leave(() => void refreshCampaign())}>{copy("reloadCampaign")}</Button></div>}
    {!context.store.orderingEnabled && <p className="mkt-note">{copy("storeClosed")}</p>}
    {tab === "create" && <>
      {step > 0 && !isArtWorkspace && <div className="mkt-progress"><button type="button" className="mkt-text-link" disabled={Boolean(busy)} onClick={() => leave(() => { setStep(0); setCampaign(null); const next = emptyMarketingForm(); setForm(next); setSavedForm(JSON.stringify(next)); })}>{copy("changeGoal")}</button><ol className="mkt-steps" aria-label={copy("tabs.create")}>{["product", "details", "kit"].map((item, index) => <li key={item} aria-current={step === index + 1 ? "step" : undefined}><button type="button" disabled={Boolean(busy) || index + 1 > step} onClick={() => setStep(index + 1)}><span>{index + 1 < step ? <Check size={14} /> : index + 1}</span>{copy(`steps.${item}`)}</button></li>)}</ol></div>}
      {step === 0 && <div className="mkt-start">
        <div className="mkt-section-heading"><h2 ref={heading} tabIndex={-1}>{copy("goalsTitle")}</h2><p>{copy("goalsHint")}</p></div>
        <div className="mkt-objectives">{MARKETING_OBJECTIVES.map((objective, index) => <button type="button" key={objective} className={`mkt-objective mkt-objective--${objective}`} onClick={() => start(objective)}><span className="mkt-objective-number">0{index + 1}</span><span className="mkt-objective-copy"><small>{copy(`objectives.${objective}.tag`)}</small><strong>{copy(`objectives.${objective}.title`)}</strong><span>{copy(`objectives.${objective}.body`)}</span></span><ArrowRight size={20} aria-hidden="true" /></button>)}</div>
        <aside className="mkt-independent"><UtensilsCrossed size={26} aria-hidden="true" /><div><strong>{copy("independent")}</strong><p>{copy("independentHint")}</p></div></aside>
      </div>}
      {step === 1 && <>
        <div className="mkt-section-heading"><h2 ref={heading} tabIndex={-1}>{copy("catalogTitle")}</h2><p>{copy("catalogHint")}</p></div>
        {form.objective === "combo" && <p className="mkt-note">{copy("comboOnly")}</p>}
        <div className="mkt-filters"><label><span>{copy("search")}</span><span className="mkt-search"><Search size={18} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={copy("searchPlaceholder")} /></span></label><label><span>{copy("category")}</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">{copy("allCategories")}</option>{context.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
        <div className="mkt-products">{products.map((item) => <button type="button" key={item.id} className={`mkt-product${form.productId === item.id ? " is-selected" : ""}`} disabled={!item.available} aria-pressed={form.productId === item.id} onClick={() => { change({ productId: item.id }); setStep(2); }}>
          <Photo url={item.imageUrl} alt={item.name} fallback={copy("noPhoto")} /><span className="mkt-product-copy"><strong>{item.name}</strong><span>{item.priceLabel}</span><small>{!item.available ? copy("unavailable") : form.productId === item.id ? copy("selected") : copy("choose")}</small></span></button>)}</div>
        {!products.length && <div className="mkt-empty"><UtensilsCrossed size={30} aria-hidden="true" /><h3>{copy(hasObjectiveProducts ? "noMatches" : form.objective === "combo" && context.products.length ? "noCombos" : "noProducts")}</h3>
          {hasObjectiveProducts ? <Button onClick={() => { setSearch(""); setCategory(""); }}>{copy("clearCatalogFilters")}</Button> : <><p>{copy(form.objective === "combo" && context.products.length ? "noCombosHint" : "openCatalog")}</p>{!context.products.length && onImportMenu && <Button onClick={() => leave(onImportMenu)}>{copy("importMenu")}</Button>}</>}
        </div>}
      </>}
      {step === 2 && <div className="mkt-editor">
        <form className="mkt-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="mkt-section-heading"><h2 ref={heading} tabIndex={-1}>{copy("detailsTitle")}</h2><p>{copy("detailsHint")}</p></div>
          <fieldset disabled={Boolean(busy)}>
            {product && <div className="mkt-selected-product"><span>{product.name}</span><strong>{product.priceLabel}</strong><small>{copy("catalogPrice")}</small></div>}
            <label><span>{copy("campaignTitle")} <small>{copy("optional")}</small></span><input maxLength={100} value={form.title} placeholder={product?.name ?? copy("campaignPlaceholder")} onChange={(event) => change({ title: event.target.value })} /><small>{copy("automaticTitle")}</small></label>
            <div className="mkt-field-pair"><label><span>{copy("channel")}</span><select value={form.channel} onChange={(event) => change({ channel: event.target.value as MarketingForm["channel"] })}>{(["instagram_story", "instagram_feed", "whatsapp_status", "whatsapp_message"] as const).map((item) => <option key={item} value={item}>{copy(`channels.${item}`)}</option>)}</select></label><label><span>{copy("tone")}</span><select value={form.tone} onChange={(event) => change({ tone: event.target.value as MarketingForm["tone"] })}>{(["friendly", "direct", "playful"] as const).map((item) => <option key={item} value={item}>{copy(`tones.${item}`)}</option>)}</select></label></div>
            {form.objective === "promotion" && <label><span><Ticket size={16} aria-hidden="true" /> {copy("coupon")}</span><select value={form.couponId ?? ""} onChange={(event) => chooseCoupon(event.target.value)}><option value="">{copy("noCoupon")}</option>{form.couponId && !context.coupons.some((item) => item.id === form.couponId) && <option value={form.couponId} disabled>{copy("couponUnavailable")}</option>}{context.coupons.map((item) => <option key={item.id} value={item.id}>{item.code}{item.headline ? ` · ${item.headline}` : ""}</option>)}</select><small>{copy(context.coupons.length ? "couponHint" : "noCoupons")}</small>{form.couponId && <small>{context.coupons.find((item) => item.id === form.couponId)?.terms}</small>}</label>}
            <PlanningFields key={`ai-${campaign?.id ?? "new"}`} initiallyOpen={Boolean(form.brief)} title={copy("art.aiDirection")} hint={copy("optional")}>
              <label><span>{copy("brief")}</span><textarea maxLength={500} rows={3} value={form.brief} placeholder={copy("briefPlaceholder")} onChange={(event) => change({ brief: event.target.value })} /><small>{copy("briefHint")}</small></label>
            </PlanningFields>
            <PlanningFields key={campaign?.id ?? "new"} initiallyOpen={Boolean(form.startsAt || form.endsAt || form.quantityLimit || form.objective === "quiet_hours")} title={copy("planningTitle")} hint={copy("planningHint")}>
            <div className="mkt-field-pair"><label><span>{copy("startsAt")} <small>{copy("optional")}</small></span><input type="datetime-local" value={form.startsAt} onChange={(event) => change({ startsAt: event.target.value })} /></label><label><span>{copy("endsAt")} <small>{copy("optional")}</small></span><input type="datetime-local" value={form.endsAt} onChange={(event) => change({ endsAt: event.target.value })} /></label></div>
            <p className="mkt-hint">{copy("timeZone", { zone: context.store.timeZone })}</p>
            <label><span>{copy("quantity")} <small>{copy("optional")}</small></span><input type="text" inputMode="numeric" maxLength={5} value={form.quantityLimit} onChange={(event) => change({ quantityLimit: event.target.value })} /><small>{copy("quantityHint")}</small></label>
            </PlanningFields>
          </fieldset>
          {form.objective === "return" && <p className="mkt-note">{copy("returnHint")}</p>}
          {noCurrentProduct && <p className="mkt-feedback is-error" role="alert">{copy("validation.product")}</p>}
          <div className="mkt-actions mkt-form-actions"><Button onClick={() => setStep(1)} disabled={Boolean(busy)} icon={<ArrowLeft size={16} />}>{copy("back")}</Button><Button type="submit" variant="primary" loading={busy === "save"} disabled={Boolean(busy) || noCurrentProduct || conflict}>{copy("save")}</Button></div>
        </form>
        <aside className="mkt-product-proof">{product && <><Photo url={product.imageUrl} alt={product.name} fallback={copy("noPhoto")} /><div><small>{copy("catalogPrice")}</small><h3>{product.name}</h3><strong>{product.priceLabel}</strong>{product.hasModifiers && <p>{copy("modifiers")}</p>}</div></>}<p>{copy("noProfitClaim")}</p></aside>
      </div>}
      {step === 3 && campaign && artwork && <>
        <header className="mkt-kit-heading"><div className="mkt-kit-identity"><Button size="sm" variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => leave(() => { setTab("history"); setNotice(null); })} disabled={Boolean(busy)}>{copy("tabs.history")}</Button><div><div className="mkt-kit-title-line"><h2 id="mkt-kit-title" ref={heading} tabIndex={-1}>{campaign.title}</h2><span className="mkt-status">{copy(`status.${campaign.status}`)}{campaignExpired(campaign) ? ` · ${copy("expired")}` : ""}</span></div>{notice && <span className="mkt-save-status" role="status"><Check size={13} aria-hidden="true" />{notice}</span>}</div></div><div className="mkt-kit-price"><span>{campaign.product.name}</span><strong>{campaign.product.priceLabel}</strong><small>{copy("catalogPrice")}</small></div><Button size="sm" icon={<Plus size={15} />} onClick={() => leave(() => { setStep(0); setCampaign(null); const next = emptyMarketingForm(); setForm(next); setSavedForm(JSON.stringify(next)); })} disabled={Boolean(busy)}>{copy("newKit")}</Button></header>
        {campaign.status !== "ARCHIVED" && <div className={`mkt-review mkt-review-bar${usable ? " is-ready" : ""}`}>
          {usable ? <strong className="mkt-ready"><Check size={16} aria-hidden="true" />{copy("readyDone")}</strong> : <><label className="mkt-check"><input type="checkbox" checked={reviewed} disabled={Boolean(busy) || dirty} onChange={(event) => setReviewed(event.target.checked)} />{copy("reviewed")}</label><Button size="sm" variant="primary" onClick={() => void ready()} loading={busy === "ready"} disabled={Boolean(busy) || dirty || !reviewed || campaignExpired(campaign) || (campaign.objective === "promotion" && !campaign.coupon)}>{copy("ready")}</Button>{dirty && <p role="status">{copy("saveFirst")}</p>}</>}
          <details className="mkt-review-info"><summary>{copy("art.reviewInfo")}</summary><p>{copy("reviewHint")}</p></details>
        </div>}
        {campaign.warnings.length > 0 && <details className="mkt-kit-notes"><summary>{copy("art.reviewConditions")}</summary><ul className="mkt-warnings">{campaign.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
        <MarketingArtworkEditor key={campaign.id} artwork={artwork} objective={campaign.objective}
          channelLabel={copy(`channels.${campaign.channel}`)}
          format={format} style={artStyle} palette={palette} photoFocus={photoFocus} textOnly={textOnly} showQr={showQr}
          onFormat={value => artHistory.set({ format: value })} onStyle={value => artHistory.set({ style: value })}
          onPalette={value => artHistory.set({ palette: value })} onPhotoFocus={(value, group) => artHistory.set({ photoFocus: value }, group)}
          onTextOnly={value => artHistory.set({ textOnly: value })} onShowQr={value => artHistory.set({ showQr: value })}
          canUndo={artHistory.canUndo} canRedo={artHistory.canRedo} onUndo={artHistory.undo} onRedo={artHistory.redo}
          onRecommend={style => artHistory.set({ style, palette: MARKETING_ART_STYLES.find(item => item.id === style)!.defaultPalette })}
          disabled={Boolean(busy)} canExport={Boolean(usable)} exporting={busy === "export"}
          onDownload={() => void download()} onCopy={() => void copyText(campaign.kit.caption)}
          textPanel={<div className="mkt-kit-copy mkt-text-workspace">
            <div className="mkt-text-edit"><Button size="sm" disabled={Boolean(busy)} onClick={() => campaign.status === "ARCHIVED" ? leave(() => open(campaign, true)) : setStep(2)}>{copy("art.editMessage")}</Button><p className="mkt-hint">{copy("art.editMessageHint")}</p></div>
            <span className="mkt-source"><Check size={15} aria-hidden="true" />{copy(campaign.kit.source === "ai" ? "aiSource" : "templateSource")}</span>
            <div className="mkt-copy-switch" role="group" aria-label={copy("art.chooseCopy")}>{(["caption", "shortText"] as const).map(value => <button key={value} type="button" aria-pressed={copyVariant === value} disabled={Boolean(busy)} onClick={() => setCopyVariant(value)}>{copy(value)}</button>)}</div>
            <CopyField label={copy(copyVariant)} value={campaign.kit[copyVariant]} button={copy("copy")} disabled={!usable || Boolean(busy)} onCopy={copyText} />
            <details className="mkt-brief"><summary>{copy("artBrief")}</summary><p>{campaign.kit.artBrief}</p></details>
            <details className="mkt-link"><summary>{copy("link")}</summary>{publicLink ? <><input aria-label={copy("link")} readOnly value={publicLink} /><div className="mkt-actions"><Button size="sm" icon={<Copy size={15} />} onClick={() => void copyText(publicLink)}>{copy("copy")}</Button><a href={publicLink} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} aria-hidden="true" />{copy("openLink")}</a></div></> : <p>{copy("linkPending")}</p>}</details>
            <details className="mkt-ai-disclosure"><summary><Sparkles size={16} aria-hidden="true" />{copy("art.aiDirection")}</summary><div className="mkt-ai"><div><Button variant="ghost" onClick={() => void refine()} loading={busy === "refine"} disabled={Boolean(busy) || dirty || campaign.status === "ARCHIVED"}>{copy("refine")}</Button><p>{copy("aiOptional")}</p>{!context.ai.available && <p>{copy("aiUnavailable")}</p>}{onOpenSinapse && <button className="mkt-text-link" type="button" onClick={() => onOpenSinapse(`${copy("title")}: ${campaign.title}\n${campaign.product.name}\n${campaign.kit.caption}`)}>{copy("askSinapse")}</button>}</div></div></details>
        </div>} />
      </>}
    </>}
    {tab === "history" && <>
      <div className="mkt-section-heading"><h2 ref={heading} tabIndex={-1}>{copy("historyTitle")}</h2><p>{copy("historyHint")}</p></div>
      {!campaigns.length && <div className="mkt-empty"><Megaphone size={32} /><p>{copy("historyEmpty")}</p><Button onClick={() => { setTab("create"); setStep(0); }}>{copy("newKit")}</Button></div>}
      <div className="mkt-history">{campaigns.map((item) => <article key={item.id} className="mkt-history-item"><Photo url={item.product.imageUrl} alt={item.product.name} fallback={copy("noPhoto")} /><div className="mkt-history-copy"><span className="mkt-status">{copy(`status.${item.status}`)}{campaignExpired(item) ? ` · ${copy("expired")}` : ""}</span><h3>{item.title}</h3><p>{item.product.name} · {item.product.priceLabel}</p><small>{formatDate(item.updatedAt)}</small><div className="mkt-actions"><Button size="sm" onClick={() => leave(() => open(item))} disabled={Boolean(busy)}>{copy("edit")}</Button><Button size="sm" variant="ghost" onClick={() => leave(() => open(item, true))} disabled={Boolean(busy)}>{copy("duplicate")}</Button><Button size="sm" variant="ghost" onClick={() => { setResultId(item.id); setTab("results"); }} disabled={Boolean(busy)}>{copy("tabs.results")}</Button>{item.status !== "ARCHIVED" && (archiveConfirm === item.id ? <><Button size="sm" variant="danger-outline" onClick={() => void archive(item)} disabled={Boolean(busy)}>{copy("confirmArchive")}</Button><Button size="sm" onClick={() => setArchiveConfirm(null)}>{copy("cancel")}</Button></> : <Button size="sm" variant="ghost" onClick={() => setArchiveConfirm(item.id)} disabled={Boolean(busy)}>{copy("archive")}</Button>)}</div></div></article>)}</div>
      {cursor && <Button onClick={() => void more()} loading={busy === "more"} disabled={Boolean(busy)}>{copy("loadMore")}</Button>}<p className="mkt-hint">{copy("outdated")}</p>
    </>}
    {tab === "results" && <>
      <div className="mkt-section-heading"><h2 ref={heading} tabIndex={-1}>{copy("resultsTitle")}</h2><p>{copy("resultsHint")}</p></div>
      {!canViewResults ? <p className="mkt-note">{copy("resultsPermission")}</p> : <label className="mkt-result-select"><span>{copy("resultsChoose")}</span><select value={resultId} onChange={(event) => setResultId(event.target.value)}><option value="">{copy("resultsEmpty")}</option>{campaigns.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
      {observingResults && <RemoteDataBoundary state={resultState} updatedAt={resultRead.updatedAt} surface="marketing-results"
        onRetry={resultRead.fetching ? undefined : () => setResultReload((value) => value + 1)}>
        {results && <div className="mkt-results"><dl><div><dt>{copy("orders")}</dt><dd>{results.ordersCreated}</dd></div><div><dt>{copy("revenue")}</dt><dd>{new Intl.NumberFormat(context.store.locale, { style: "currency", currency: context.store.currency }).format(results.associatedOrderValueCents / 100)}</dd></div></dl>{results.ordersCreated === 0 && <p>{copy("noResults")}</p>}<p>{results.note}</p><p className="mkt-hint">{copy("noCausality")}</p></div>}
      </RemoteDataBoundary>}
    </>}
    {dirty && <span className="mkt-unsaved" role="status">{copy("unsaved")}</span>}
    </section>}
    </RemoteDataBoundary>
  </>;
}

function PlanningFields({ initiallyOpen, title, hint, children }: { initiallyOpen: boolean; title: string; hint: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  return <details className="mkt-planning" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{title}<span>{hint}</span></summary><div>{children}</div>
  </details>;
}

function Photo({ url, alt, fallback }: { url: string | null; alt: string; fallback: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const safe = marketingHttpsUrl(url);
  return safe && !broken ? <img className="mkt-photo" src={safe} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <span className="mkt-photo mkt-no-photo"><ImageOff size={26} aria-hidden="true" /><span>{fallback}</span></span>;
}

function CopyField({ label, value, button, disabled, onCopy }: { label: string; value: string; button: string; disabled: boolean; onCopy: (value: string) => Promise<void> }) {
  return <div className="mkt-copy-field"><label><span>{label}</span><textarea readOnly rows={5} value={value} /></label><Button size="sm" icon={<Copy size={15} />} disabled={disabled} onClick={() => void onCopy(value)}>{button}</Button></div>;
}
