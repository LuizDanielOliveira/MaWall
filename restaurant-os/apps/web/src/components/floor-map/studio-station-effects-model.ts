import type { StudioAppearance } from './salon-studio-model';

type Point = [number, number, number];
export type StationEffectKind = 'steam' | 'embers' | 'receipt' | 'glint' | 'water' | 'appliance';
export type StationEffectAnchor = { kind: StationEffectKind; position: Point; scale: number };
type EquipmentBasis = { size: Point; origin: Point };

/** Raw equipment bounds, before the builder centres X/Z and normalizes height.
 * Kept separate from the mesh so adding ambience never builds another copy of
 * the furniture. Geometry regression tests verify these measurement snapshots. */
export const STATION_EFFECT_EQUIPMENT_BASIS: Record<string, EquipmentBasis> = {
  'kitchen-industrial': { size: [3.2, 2.253, 1.0775], origin: [0, 0, .05875] },
  'kitchen-bistro': { size: [2.8, 2.183, 1.0365], origin: [0, 0, .05825] },
  'kitchen-pizzeria': { size: [2.7, 1.8615, 1.1415], origin: [0, 0, .02075] },
  'kitchen-sushi': { size: [2.9, 1.413, .9215], origin: [0, 0, .02075] },
  'kitchen-grill': { size: [2.25, 2.253, 1.0685], origin: [0, 0, .03425] },
  'sink-station': { size: [1.82, 1.29, .8495], origin: [0, 0, .00025] },
  'fridge-display': { size: [1.02, 2.045, .87], origin: [0, 0, .03] },
  'prep-station': { size: [1.65, 1.086, .8625], origin: [0, 0, .03125] },
  'cashier-classic': { size: [1.5, 1.412733, .8425], origin: [0, 0, .03125] },
  'cashier-compact': { size: [.95, 1.385399, .7125], origin: [0, 0, .03125] },
  'cashier-host': { size: [.92, 1.2745, .66], origin: [0, .0005, 0] },
  'bar-cafe': { size: [3.05, 2.165, 1.0005], origin: [0, 0, .02075] },
  'bar-cocktail': { size: [3.2, 2.181, 1.006], origin: [0, 0, .018] },
};

// Actual lid, grill, printer slit, faucet and glass coordinates in the models.
// A maximum of two emitters is independent of the editable footprint.
const EQUIPMENT_ANCHORS: Record<string, StationEffectAnchor[]> = {
  'kitchen-industrial': [
    { kind: 'steam', position: [-.93, 1.158, -.17], scale: 1 },
    { kind: 'embers', position: [-.59, 1.009, .16], scale: .45 },
  ],
  'kitchen-bistro': [
    { kind: 'steam', position: [-.74, 1.154, -.17], scale: .9 },
    { kind: 'embers', position: [-.42, 1.005, .15], scale: .4 },
  ],
  'kitchen-pizzeria': [
    { kind: 'embers', position: [-.63, .835, .276], scale: 1 },
    { kind: 'steam', position: [-.63, 1.863, -.115], scale: .5 },
  ],
  'kitchen-sushi': [{ kind: 'glint', position: [-.428, .967, .338], scale: .75 }],
  'kitchen-grill': [
    { kind: 'steam', position: [-.24, 1.12, -.02], scale: .8 },
    { kind: 'embers', position: [-.18, 1.038, .016], scale: .8 },
  ],
  'sink-station': [{ kind: 'water', position: [-.586, 1.105, -.055], scale: .8 }],
  'fridge-display': [{ kind: 'appliance', position: [-.035, 1.969, .423], scale: .65 }],
  'prep-station': [{ kind: 'glint', position: [.46, 1.04, .045], scale: .75 }],
  'cashier-classic': [{ kind: 'receipt', position: [.43, 1.123, -.142], scale: .8 }],
  'cashier-compact': [{ kind: 'receipt', position: [.3, 1.123, -.142], scale: .65 }],
  'cashier-host': [{ kind: 'glint', position: [-.314, 1.255, .18], scale: .65 }],
  'bar-cafe': [{ kind: 'steam', position: [-.63, 1.253, .012], scale: .5 }],
  'bar-cocktail': [
    { kind: 'glint', position: [.28, 1.28, .056], scale: .7 },
    { kind: 'glint', position: [.47, 1.28, .056], scale: .55 },
  ],
};

const safeExtent = (value: number, fallback: number) => Number.isFinite(value) ? Math.min(1000, Math.max(.05, value)) : fallback;

export function studioStationEffectAnchors(appearance: StudioAppearance, width: number, depth: number): StationEffectAnchor[] {
  if (appearance.assetId || !['kitchen', 'cashier', 'bar'].includes(appearance.kind)) return [];
  // The kiosk has no attendant by default and should not print fictitious orders.
  if (appearance.variant === 'cashier-selfservice') return [];
  const w = safeExtent(width, 1), d = safeExtent(depth, .8), h = safeExtent(appearance.height, 1);
  const variant = appearance.variant ?? '';
  const basis = STATION_EFFECT_EQUIPMENT_BASIS[variant];
  if (basis) return EQUIPMENT_ANCHORS[variant].map(anchor => ({
    ...anchor,
    position: [
      (anchor.position[0] - basis.origin[0]) * w / basis.size[0],
      (anchor.position[1] - basis.origin[1]) * h / basis.size[1],
      (anchor.position[2] - basis.origin[2]) * d / basis.size[2],
    ],
    // Steam/paper do not become enormous when the restaurant stretches a unit.
    scale: anchor.scale * Math.max(.55, Math.min(1.2, w / basis.size[0], h / basis.size[1], d / basis.size[2])),
  }));
  // Original Counter geometry uses absolute countertop height, plus bounded props.
  const propScale = Math.min(1, w / 2.5, d / .63);
  if (appearance.kind === 'kitchen') return [{ kind: 'steam', position: [-w * .34, h + .039 + .178 * propScale, -d * .19], scale: Math.max(.4, propScale) }];
  if (appearance.kind === 'cashier') {
    const registerScale = Math.min(1, w / .85);
    return [{ kind: 'receipt', position: [.34 * registerScale, h + .093 * registerScale, .057 * registerScale], scale: .65 }];
  }
  return [{ kind: 'steam', position: [-w * .245 + .066 * propScale, h + .003 + .08 * propScale, d * .055 + .035 * propScale], scale: .45 }];
}

type VisibilityManager = { observe: (element: HTMLElement) => () => void };
const visibilityManagers = new WeakMap<Document, VisibilityManager>();

/** One browser observer and two event listeners for every effect in a room.
 * It writes a CSS play-state only: no React updates, timers or scene invalidations.
 * Also usable by other purely decorative DOM animation layers. */
export function observeStationEffectVisibility(element: HTMLElement): () => void {
  const doc = element.ownerDocument;
  let manager = visibilityManagers.get(doc);
  if (!manager) {
    const view = doc.defaultView;
    const media = view?.matchMedia?.('(prefers-reduced-motion: reduce)');
    const entries = new Map<HTMLElement, boolean>();
    const apply = (target: HTMLElement, intersecting: boolean) => {
      const running = intersecting && doc.visibilityState !== 'hidden' && !media?.matches;
      target.dataset.stationFxRunning = String(running);
      target.style.setProperty('--station-fx-play-state', running ? 'running' : 'paused');
    };
    const refresh = () => entries.forEach((intersecting, target) => apply(target, intersecting));
    const Observer = view?.IntersectionObserver;
    const observer = Observer ? new Observer(changes => {
      for (const entry of changes) {
        const target = entry.target as HTMLElement;
        if (!entries.has(target)) continue;
        entries.set(target, entry.isIntersecting); apply(target, entry.isIntersecting);
      }
    }, { threshold: 0 }) : undefined;
    doc.addEventListener('visibilitychange', refresh);
    media?.addEventListener('change', refresh);
    manager = {
      observe(target) {
        entries.set(target, !observer); apply(target, !observer); observer?.observe(target);
        return () => {
          observer?.unobserve(target); entries.delete(target);
          if (!entries.size) {
            observer?.disconnect(); doc.removeEventListener('visibilitychange', refresh);
            media?.removeEventListener('change', refresh); visibilityManagers.delete(doc);
          }
        };
      },
    };
    visibilityManagers.set(doc, manager);
  }
  return manager.observe(element);
}
