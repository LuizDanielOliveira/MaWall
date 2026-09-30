import { useEffect, useRef, useState } from 'react';
import { api, ShopError } from '../api';
import { reviewApi } from '../api-review';
import { settlesActiveOrder } from '../state/journey';
import { orderCardFacts, type OrderCardRead } from '../state/public-orders';

/** One public read per unique local token per mounting/explicit retry; no poll. */
export function useOrderCardReads(slug: string, tokens: string[], reviewsEnabled: boolean, onSettled?: (token: string) => void) {
  const [reads, setReads] = useState<Record<string, OrderCardRead>>({});
  const [retry, setRetry] = useState(0);
  const settled = useRef(onSettled); settled.current = onSettled;
  const key = JSON.stringify([...new Set(tokens)].sort());
  useEffect(() => {
    let live = true; const controllers: AbortController[] = [];
    const current = JSON.parse(key) as string[];
    setReads((previous) => Object.fromEntries(current.map((token) => [token, {
      facts: previous[token]?.facts ?? null, loading: true, error: null,
      eligibility: null, reviewError: false,
    }])));
    for (const token of current) {
      const controller = new AbortController(); controllers.push(controller);
      void api.track(slug, token, { signal: controller.signal }).then(async (tracked) => {
        if (!live) return;
        const facts = orderCardFacts(tracked);
        const initial: OrderCardRead = { facts, loading: false, error: null, eligibility: null, reviewError: false };
        setReads((previous) => ({ ...previous, [token]: initial }));
        if (settlesActiveOrder(facts.journeyStep)) settled.current?.(token);
        if (!reviewsEnabled || facts.journeyStep !== 'ENTREGUE') return;
        if (facts.review) {
          setReads((previous) => ({ ...previous, [token]: { ...initial, eligibility: { canReview: false, review: facts.review! } } }));
          return;
        }
        try {
          const eligibility = await reviewApi.receivedEligibility(slug, token, controller.signal);
          if (live) setReads((previous) => ({ ...previous, [token]: { ...initial, eligibility } }));
        } catch {
          if (live) setReads((previous) => ({ ...previous, [token]: { ...initial, reviewError: true } }));
        }
      }).catch((error: unknown) => {
        if (!live) return;
        const missing = error instanceof ShopError && error.status === 404;
        setReads((previous) => ({ ...previous, [token]: {
          facts: previous[token]?.facts ?? null, loading: false, error: missing ? 'unavailable' : 'failed',
          eligibility: null, reviewError: false,
        } }));
        if (missing) settled.current?.(token);
      });
    }
    return () => { live = false; for (const controller of controllers) controller.abort(); };
  }, [slug, key, reviewsEnabled, retry]);
  return { reads, refresh: () => setRetry((n) => n + 1), loading: Object.values(reads).some((read) => read.loading) };
}
