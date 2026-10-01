import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StoreStory } from "../api";
import { money } from "../format";
import { resolveHomeTarget } from "../state/home-target";
import { initialsOf, priceFloorOf } from "../state/menu-view";
import { useShopShell } from "../state/shop-shell";
import { storyGesture, type StoryGesture } from "../state/story-gesture";
import { tsr } from "../strings-stories";
import { CampaignArt } from "./CampaignArt";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import "../shop-stories.css";

const STORY_DURATION_MS = 6500;

export function StoryViewer({
  stories,
  index,
  onStep,
  onSeen,
  onClose,
}: {
  stories: StoreStory[];
  index: number;
  onStep: (delta: number) => void;
  onSeen: (id: string) => void;
  onClose: () => void;
}) {
  const shell = useShopShell();
  const [paused, setPaused] = useState(shell.reducedMotion);
  const [holding, setHolding] = useState(false);
  const progress = useRef<HTMLSpanElement>(null);
  const frames = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const gesture = useRef<
    (StoryGesture & { id: number; left: number; top: number }) | null
  >(null);
  const story = stories[index];
  const resetPull = () => {
    frames.current?.style.removeProperty('--story-pull-x');
    frames.current?.style.removeProperty('--story-pull-y');
  };
  const store = shell.store;
  const previousStory = useRef({ story, index });
  const [transition, setTransition] = useState<{
    previous: StoreStory;
    direction: "next" | "previous";
  } | null>(null);
  // Keep only the outgoing artwork during the transition. Controls and focus
  // remain in the same dialog, and the new story is the only interactive one.
  useLayoutEffect(() => {
    const previous = previousStory.current;
    previousStory.current = { story, index };
    if (!story || shell.reducedMotion) { setTransition(null); return; }
    if (previous.story && previous.story.id !== story.id) {
      setTransition({ previous: previous.story, direction: index > previous.index ? "next" : "previous" });
    }
  }, [story?.id, index, shell.reducedMotion]);
  useEffect(() => {
    if (!transition || !frames.current) return;
    // Cleanup also runs when a rapid swipe supersedes this transition.
    const duration = Number.parseFloat(window.getComputedStyle(frames.current!).getPropertyValue("--story-transition-duration"));
    const timer = window.setTimeout(() => setTransition(null), Number.isFinite(duration) ? duration : 360);
    return () => window.clearTimeout(timer);
  }, [transition]);
  useEffect(() => {
    if (shell.reducedMotion) setPaused(true);
  }, [shell.reducedMotion]);
  useEffect(() => {
    if (!story) {
      onClose();
      return;
    }
    elapsed.current = 0;
    gesture.current = null;
    setHolding(false);
    resetPull();
    if (progress.current) progress.current.style.transform = 'scaleX(0)';
    onSeen(story.id);
  }, [story?.id, onSeen, onClose]);
  useEffect(() => {
    if (!story || paused || holding || transition || shell.paymentOpen || shell.modal) return;
    let frame = 0,
      last = performance.now();
    const tick = (now: number) => {
      const delta = Math.max(0, Math.min(100, now - last));
      last = now;
      if (!document.hidden) elapsed.current += delta;
      if (progress.current)
        progress.current.style.transform = `scaleX(${Math.min(1, elapsed.current / STORY_DURATION_MS)})`;
      if (elapsed.current >= STORY_DURATION_MS) {
        onStep(1);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [story?.id, paused, holding, transition, shell.paymentOpen, shell.modal, onStep]);
  useEffect(() => {
    if (shell.paymentOpen || shell.modal) onClose();
  }, [shell.paymentOpen, shell.modal, onClose]);
  if (!story || !store) return null;
  const action = resolveHomeTarget(shell, story.targetKind, story.targetRef);
  const product =
    story.targetKind === "PRODUCT" || story.targetKind === "BUILDER"
      ? shell.categories
          ?.flatMap((category) => category.items)
          .find((item) => item.id === story.targetRef)
      : null;
  const category =
    story.targetKind === "CATEGORY"
      ? shell.categories?.find((item) => item.id === story.targetRef)
      : null;
  const label = product
    ? product.builderKind === "HALF_AND_HALF"
      ? tsr.builder
      : tsr.product
    : category
      ? tsr.category
      : story.targetKind === "COUPON"
        ? tsr.coupon
        : tsr.offer;
  const step = (delta: number) => {
    elapsed.current = 0;
    onStep(delta);
  };
  const outgoingProduct = transition && shell.categories?.flatMap(category => category.items)
    .find(item => item.id === transition.previous.targetRef);
  return (
    <div
      className="shop-story-viewer"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          step(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <Sheet
        title={store.branchLabel ?? store.name}
        subtitle={tsr.position(index + 1, stories.length)}
        onClose={onClose}
      >
        <div className="shop-story-viewer__progress" aria-hidden="true">
          {stories.map((entry, position) => (
            <span key={entry.id}>
              <span
                ref={position === index ? progress : undefined}
                style={{ transform: `scaleX(${position < index ? 1 : position === index ? Math.min(1, elapsed.current / STORY_DURATION_MS) : 0})` }}
              />
            </span>
          ))}
        </div>
        <button
          type="button"
          className="shop-story-viewer__pause"
          aria-label={paused ? tsr.resume : tsr.pause}
          aria-pressed={paused}
          onClick={() => setPaused((value) => !value)}
        >
          {paused ? <Icon name="play" /> : <span aria-hidden="true">Ⅱ</span>}
        </button>
        <div ref={frames} className={`shop-story-viewer__frames${transition ? ` is-${transition.direction}` : ""}${holding ? " is-holding" : ""}${!paused && !holding && !transition && !shell.reducedMotion ? " is-playing" : ""}`} aria-hidden="true">
          {transition ? <CampaignArt
            key={`outgoing:${transition.previous.id}`}
            className="shop-story-viewer__art is-leaving"
            imageUrl={transition.previous.imageUrl ?? outgoingProduct?.imageUrl}
            gradientKey={transition.previous.gradientKey}
            glyph={transition.previous.emoji ?? initialsOf(transition.previous.label)}
            width={900} height={1600} eager
          /> : null}
          <CampaignArt
            key={story.id}
            className={`shop-story-viewer__art${transition ? " is-arriving" : ""}`}
            imageUrl={story.imageUrl ?? product?.imageUrl}
            gradientKey={story.gradientKey}
            glyph={story.emoji ?? initialsOf(story.label)}
            width={900}
            height={1600}
            eager
          />
        </div>
        <div
          className="shop-story-viewer__touch"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            gesture.current = {
              id: event.pointerId,
              x: event.clientX - bounds.left,
              y: event.clientY - bounds.top,
              left: bounds.left,
              top: bounds.top,
              at: performance.now(),
              width: bounds.width,
            };
            event.currentTarget.setPointerCapture?.(event.pointerId);
            setHolding(true);
          }}
          onPointerMove={(event) => {
            const start = gesture.current;
            if (!start || start.id !== event.pointerId || shell.reducedMotion) return;
            const dx = event.clientX - start.left - start.x;
            const dy = event.clientY - start.top - start.y;
            // Follow the finger a little; navigation still happens only on release.
            const horizontal = Math.abs(dx) > Math.abs(dy);
            frames.current?.style.setProperty('--story-pull-x', `${horizontal ? Math.max(-56, Math.min(56, dx * .22)) : 0}px`);
            frames.current?.style.setProperty('--story-pull-y', `${!horizontal ? Math.max(0, Math.min(72, dy * .3)) : 0}px`);
          }}
          onPointerUp={(event) => {
            const start = gesture.current;
            gesture.current = null;
            setHolding(false);
            resetPull();
            if (!start || start.id !== event.pointerId) return;
            const intent = storyGesture(
              start,
              event.clientX - start.left,
              event.clientY - start.top,
              performance.now(),
            );
            if (intent === "close") onClose();
            else if (intent !== "hold") step(intent === "previous" ? -1 : 1);
          }}
          onPointerCancel={() => {
            gesture.current = null;
            setHolding(false);
            resetPull();
          }}
          onLostPointerCapture={() => {
            gesture.current = null;
            setHolding(false);
            resetPull();
          }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            type="button"
            aria-label={tsr.previous}
            disabled={index === 0}
            onClick={(event) => {
              if (event.detail === 0) step(-1);
            }}
          >
            <Icon name="chevron-left" />
          </button>
          <button
            type="button"
            aria-label={index + 1 === stories.length ? tsr.finish : tsr.next}
            onClick={(event) => {
              if (event.detail === 0) step(1);
            }}
          >
            <Icon name="chevron-right" />
          </button>
        </div>
        {(holding || paused) && (
          <span className="shop-story-viewer__paused" role="status">
            {tsr.paused}
          </span>
        )}
        <section className={`shop-story-viewer__copy${transition ? " is-changing" : ""}`} aria-label={story.label} onFocusCapture={() => setPaused(true)}>
          <span className="shop-story-viewer__eyebrow">{story.label}</span>
          <h3>{product?.name ?? category?.name ?? story.label}</h3>
          {product?.description && (
            <p className="shop-story-viewer__description">
              {product.description}
            </p>
          )}
          {product && (
            <strong className="shop-story-viewer__price">
              {priceFloorOf(product).approximate ? `${tsr.from} ` : ""}
              {money(priceFloorOf(product).cents, store)}
            </strong>
          )}
          {action ? (
            <button
              type="button"
              className="shop-story-viewer__cta"
              onClick={() => {
                onClose();
                action();
              }}
            >
              {label}
              <Icon name="chevron-right" />
            </button>
          ) : (
            <p>{tsr.unavailable}</p>
          )}
          <small>{tsr.hint}</small>
        </section>
      </Sheet>
    </div>
  );
}
