import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ShopError, newClientRequestId } from '../api';
import { reviewApi } from '../api-review';
import { Icon } from '../components/Icon';
import { OrderHeader } from '../components/OrderHeader';
import { canReviewOrder } from '../state/order-presentation';
import { beginReviewAttempt, emptyReviewDraft, rateDraft, reviewTagsFor, toggleReviewTag, type ReviewAttempt, type ReviewDraft, type ReviewReceipt } from '../state/review-draft';
import { completeReviewAttempt, pendingReviewAttempt, rememberReviewAttempt } from '../state/review-attempt-memory';
import type { OrderScreenProps } from '../state/order-view';
import { useShopShell } from '../state/shop-shell';
import { useCatalogFooter } from '../state/catalog-footer';
import { to } from '../strings-order';
import '../shop-order.css';
import { t } from '../strings';

export function RateScreen({ view }: OrderScreenProps) {
  return <ScopedRateScreen key={`${view.slug}\u0000${view.token}`} view={view} />;
}

function ScopedRateScreen({ view }: OrderScreenProps) {
  const shell = useShopShell();
  const previous = pendingReviewAttempt(view.slug, view.token);
  const [draft, setDraft] = useState<ReviewDraft>(previous?.body ?? emptyReviewDraft);
  const attempt = useRef<ReviewAttempt | null>(previous);
  const [locked, setLocked] = useState(previous !== null);
  const [receipt, setReceipt] = useState<ReviewReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [initialRead, setInitialRead] = useState(true);
  const [eligible, setEligible] = useState<boolean | null>(null);
  const [readTick, setReadTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retryAfter, setRetryAfter] = useState<number | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const recoveryRead = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const available = canReviewOrder(view.store, view.step);
  const { footerRef, footerInFlow } = useCatalogFooter(available && !receipt && !initialRead && eligible === true);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [receipt]);
  useEffect(() => {
    alive.current = true;
    if (receipt || !available) { setInitialRead(false); return () => { alive.current = false; }; }
    let live = true;
    const controller = new AbortController();
    setInitialRead(true); setEligible(null); setError(null);
    // A completed review may have been committed before the prior tab closed.
    void reviewApi.receivedEligibility(view.slug, view.token, controller.signal).then((result) => {
      if (!live) return;
      if (result.review) {
        completeReviewAttempt(view.slug, view.token);
        setReceipt({ rating: result.review.rating, tags: [], thanksPoints: result.review.thanksPoints ?? 0 });
      } else setEligible(result.canReview);
    }).catch((caught) => {
      if (!live) return;
      if (caught instanceof ShopError && caught.status === 404) { setEligible(false); setError(to.rate.unavailable); }
      else setError(attempt.current ? to.rate.unknown : to.rate.failed);
    }).finally(() => { if (live) setInitialRead(false); });
    return () => { live = false; alive.current = false; controller.abort(); recoveryRead.current?.abort(); };
    // The keyed scope prevents an old token's draft/read from authorizing another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.slug, view.token, available, readTick]);
  useEffect(() => {
    if (retryAfter === null || retryAfter <= 0) return;
    const timer = window.setTimeout(() => setRetryAfter((value) => value === null ? null : Math.max(0, value - 1)), 1_000);
    return () => window.clearTimeout(timer);
  }, [retryAfter]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busyRef.current || initialRead || eligible !== true || !available || !view.online || (retryAfter !== null && retryAfter > 0)) return;
    busyRef.current = true;
    setBusy(true); setError(null);
    try {
      // Admission is read before each attempt; an uncertain retry keeps its
      // immutable UUID/body. A missing review is only an observation.
      const controller = new AbortController();
      recoveryRead.current = controller;
      const admission = await reviewApi.receivedEligibility(view.slug, view.token, controller.signal);
      recoveryRead.current = null;
      if (!alive.current) return;
      if (admission.review) {
        completeReviewAttempt(view.slug, view.token);
        setReceipt({ rating: admission.review.rating, tags: [], thanksPoints: admission.review.thanksPoints ?? 0 }); view.onReviewed();
        return;
      }
      if (!admission.canReview) { setEligible(false); setError(to.rate.unavailable); return; }
      const active = attempt.current ?? beginReviewAttempt(draft, newClientRequestId());
      if (!active) return;
      attempt.current = active;
      rememberReviewAttempt(view.slug, view.token, active);
      if (alive.current) setLocked(true);
      const result = await reviewApi.submit(view.slug, view.token, active);
      completeReviewAttempt(view.slug, view.token);
      if (alive.current) { setReceipt(result); view.onReviewed(); }
    } catch (caught) {
      if (!alive.current) return;
      if (caught instanceof ShopError) {
        if (caught.status === 404) { setEligible(false); setError(to.rate.unavailable); }
        else if (caught.code === 'REVIEW_NOT_TERMINAL') { setEligible(false); setError(to.rate.notDelivered); }
        else if (caught.code === 'REVIEW_WINDOW_CLOSED') { setEligible(false); setError(to.rate.closed); }
        else if (caught.status === 429) {
          const seconds = caught.retryAfterSeconds;
          setRetryAfter(seconds); setError(seconds === null ? to.rate.tooMany : to.rate.rateLimit(seconds));
        } else if (caught.status === 503 && caught.kind !== 'network' && caught.kind !== 'timeout' && caught.kind !== 'malformed') setError(to.rate.busy);
        else setError(attempt.current ? to.rate.unknown : to.rate.failed);
      } else setError(to.rate.unknown);
    } finally { recoveryRead.current = null; busyRef.current = false; if (alive.current) setBusy(false); }
  };
  const labels = [to.rate.choose, to.rate.one, to.rate.two, to.rate.three, to.rate.four, to.rate.five];
  const subtitle = [view.displayCode ? to.common.order(view.displayCode) : t.track.trailSent, view.store.name].join(' · ');
  return <main className="shop shop-order shop-order--rate" id="conteudo-principal" data-screen="rate" data-footer-flow={footerInFlow ? 'true' : undefined}>
    <OrderHeader title={to.rate.title} subtitle={subtitle} onBack={view.onBackFromRate} />
    {receipt ? <section className="shop-rate__thanks"><span className="shop-rate__seal" aria-hidden="true"><Icon name="check" /></span><h2 ref={title} tabIndex={-1}>{to.rate.thanks}</h2><p>{to.rate.received(view.store.branchLabel ?? view.store.name)}</p>
      <div className="shop-rate__receipt" role="img" aria-label={to.rate.recorded(receipt.rating)}>{[1, 2, 3, 4, 5].map((rating) => <span key={rating} className={rating <= receipt.rating ? 'is-selected' : undefined} aria-hidden="true"><Icon name="star" /></span>)}</div>
      {shell.account && receipt.thanksPoints > 0 ? <p className="shop-rate__points">{to.rate.points(receipt.thanksPoints)}</p> : null}
      <button type="button" className="shop-order__cta is-ink" onClick={view.onHome}>{to.common.home}</button></section> : !available ? <section className="shop-order__ending"><h2 ref={title} tabIndex={-1}>{view.store.capabilities.reviews ? to.rate.notDelivered : to.rate.unavailable}</h2><button type="button" className="shop-order__cta is-ink" onClick={view.onBackFromRate}>{t.checkout.back}</button></section> : initialRead ? <section className="shop-order__ending"><h2 ref={title} tabIndex={-1}>{to.common.checking}</h2><p role="status">{to.common.checking}</p></section> : eligible !== true ? <section className="shop-order__ending"><h2 ref={title} tabIndex={-1}>{to.rate.unavailable}</h2>{error ? <p role="alert">{error}</p> : null}{eligible === null ? <button type="button" className="shop-order__cta is-ink" disabled={!view.online} onClick={() => setReadTick((value) => value + 1)}>{to.common.retry}</button> : null}<button type="button" className="shop-order__cancel" onClick={view.onBackFromRate}>{t.checkout.back}</button></section> : <form onSubmit={(event) => { void submit(event); }}>
      <section className="shop-rate__intro"><h2 ref={title} tabIndex={-1}>{to.rate.questionOne}<br />{to.rate.questionTwo}</h2><p>{to.rate.kitchen(view.store.branchLabel ?? view.store.name)}</p></section>
      {initialRead ? <p className="shop-rate__status" role="status">{to.common.checking}</p> : null}
      <fieldset className="shop-rate__stars" disabled={busy || locked || initialRead}><legend className="shop-sr">{to.rate.stars}</legend>{[1, 2, 3, 4, 5].map((rating) => <label key={rating} className={rating <= draft.rating ? 'is-selected' : ''}><input type="radio" name="rating" value={rating} checked={draft.rating === rating} aria-label={to.rate.starLabel(rating)} onChange={() => setDraft((current) => rateDraft(current, rating))} /><Icon name="star" /></label>)}</fieldset>
      <p className="shop-rate__label" aria-live="polite">{labels[draft.rating]}</p>
      {draft.rating > 0 ? <fieldset className="shop-rate__tags" disabled={busy || locked || initialRead}><legend className="shop-sr">{to.rate.tags}</legend>{reviewTagsFor(draft.rating).map((tag) => <label key={tag} className={draft.tags.includes(tag) ? 'is-selected' : ''}><input type="checkbox" checked={draft.tags.includes(tag)} onChange={() => setDraft((current) => toggleReviewTag(current, tag))} /><span>{to.rate.tagsLabels[tag]}</span></label>)}</fieldset> : null}
      <div className="shop-rate__comment"><label className="shop-sr" htmlFor="review-comment">{to.rate.comment}</label><textarea id="review-comment" value={draft.comment} maxLength={280} disabled={busy || locked || initialRead} aria-describedby="review-comment-limit" placeholder={to.rate.comment} onChange={(event) => setDraft((current) => ({ ...current, comment: event.target.value }))} /><p id="review-comment-limit">{to.rate.commentHint}<span>{to.rate.characters(draft.comment.length)}</span></p></div>
      {locked ? <p className="shop-rate__status">{to.rate.locked}</p> : null}
      {!view.online ? <p role="status" className="shop-rate__status">{to.common.offline}</p> : null}
      {error ? <p role="alert" className="shop-rate__error">{retryAfter !== null && retryAfter > 0 ? to.rate.rateLimit(retryAfter) : error}</p> : null}
      <footer ref={footerRef} className="shop-order__footer"><button type="submit" className="shop-order__cta" disabled={!draft.rating || busy || initialRead || !view.online || (retryAfter !== null && retryAfter > 0)}>{busy ? to.rate.submitting : locked ? to.rate.retry : to.rate.submit}</button></footer>
    </form>}
  </main>;
}
