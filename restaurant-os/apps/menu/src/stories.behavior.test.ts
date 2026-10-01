import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
} from "../../web/src/lib/test-support/component-harness.mjs";

const stories = [
  {
    id: "s1",
    label: "Na brasa",
    targetKind: "PRODUCT",
    targetRef: "p1",
    imageUrl: "https://media.example.invalid/fish.webp",
  },
  { id: "s2", label: "Novidades", targetKind: "CATEGORY", targetRef: "cat" },
];
function fixture(reducedMotion = true) {
  const called: string[] = [],
    steps: number[] = [],
    seen: string[] = [];
  const shell = {
    store: {
      slug: "design",
      name: "Loja Design",
      currency: "BRL",
      locale: "pt-BR",
      capabilities: { coupon: true },
    },
    reducedMotion,
    paymentOpen: false,
    modal: null,
    categories: [
      {
        id: "cat",
        name: "Peixes",
        items: [
          {
            id: "p1",
            name: "Peixe na brasa",
            description: "Com arroz",
            priceCents: 4200,
            priceFromCents: 4200,
            modifierGroups: [],
            available: true,
          },
        ],
      },
    ],
    openProduct: () => called.push("product"),
    openCategory: () => called.push("category"),
    setCouponCode: (code: string) => called.push(code),
    toast() {},
    goTo() {},
  };
  const { StoryViewer } = loadComponent(
    fileURLToPath(new URL("./components/StoryViewer.tsx", import.meta.url)),
    { "../state/shop-shell": { useShopShell: () => shell } },
  );
  return {
    StoryViewer,
    shell,
    called,
    steps,
    seen,
    props: {
      stories,
      index: 0,
      onStep: (delta: number) => steps.push(delta),
      onSeen: (id: string) => seen.push(id),
      onClose: () => called.push("close"),
    },
  };
}

test("story opens an accessible isolated layer and its real product CTA closes before navigating", async () => {
  const state = fixture();
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const screen = await mount(state.StoryViewer, state.props);
  try {
    const dialog = screen.element.querySelector('[role="dialog"]')!;
    assert.equal(dialog.getAttribute("aria-modal"), "true");
    assert.equal(document.activeElement, dialog.querySelector("h2"));
    assert.ok(screen.element.textContent!.includes("Peixe na brasa"));
    assert.ok(screen.element.textContent!.includes("42,00"));
    assert.deepEqual(state.seen, ["s1"]);
    assert.equal(
      screen.element.querySelector("img")?.getAttribute("src"),
      stories[0].imageUrl,
    );
    await click(screen.element.querySelector(".shop-story-viewer__cta"));
    assert.deepEqual(state.called, ["close", "product"]);
  } finally {
    await screen.unmount();
    assert.equal(document.activeElement, opener);
    opener.remove();
  }
});

test("reduced motion starts paused, controls navigate, and invalid targets never become fake actions", async () => {
  const state = fixture();
  const screen = await mount(state.StoryViewer, {
    ...state.props,
    stories: [{ ...stories[0], targetRef: "unknown" }, stories[1]],
  });
  try {
    assert.equal(
      screen.element
        .querySelector(".shop-story-viewer__pause")
        ?.getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(screen.element.querySelector(".shop-story-viewer__cta"), null);
    assert.ok(screen.element.textContent!.includes("indisponível"));
    await click(screen.element.querySelector('[aria-label="Próximo story"]'));
    assert.deepEqual(state.steps, [1]);
    await act(async () =>
      screen.element
        .querySelector(".shop-story-viewer")!
        .dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
          }),
        ),
    );
    assert.deepEqual(state.steps, [1, 1]);
  } finally {
    await screen.unmount();
  }
});

test("the story timer pauses without losing elapsed time and cancels frames on unmount", async () => {
  const previousRequest = globalThis.requestAnimationFrame,
    previousCancel = globalThis.cancelAnimationFrame;
  let key = 0;
  const frames = new Map<number, FrameRequestCallback>();
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++key, callback);
    return key;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  const state = fixture(false);
  const screen = await mount(state.StoryViewer, state.props);
  let now = performance.now();
  const tick = async (count: number) => {
    await act(async () => {
      for (let i = 0; i < count; i++) {
        now += 100;
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(now);
      }
    });
  };
  try {
    await tick(30);
    assert.deepEqual(state.steps, []);
    const progress = screen.element.querySelector<HTMLElement>('.shop-story-viewer__progress > span > span')!;
    const partial = progress.style.transform;
    assert.notEqual(partial, 'scaleX(0)');
    await click(screen.element.querySelector(".shop-story-viewer__pause"));
    assert.equal(frames.size, 0);
    assert.equal(progress.style.transform, partial, 'pausing keeps the visible progress, not just its internal elapsed time');
    await tick(100);
    assert.deepEqual(state.steps, []);
    await click(screen.element.querySelector(".shop-story-viewer__pause"));
    await tick(36);
    assert.deepEqual(state.steps, [1]);
  } finally {
    await screen.unmount();
    assert.equal(frames.size, 0);
    globalThis.requestAnimationFrame = previousRequest;
    globalThis.cancelAnimationFrame = previousCancel;
  }
});

test('a canceled drag springs back without navigation, and a superseded gesture cannot skip the new story', async () => {
  const state = fixture(false);
  const screen = await mount(state.StoryViewer, state.props);
  const pointer = async (type: string, x: number, y: number) => act(async () => {
    const event = new window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
    Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 7 } });
    screen.element.querySelector('.shop-story-viewer__touch')!.dispatchEvent(event);
  });
  try {
    await pointer('pointerdown', 180, 100);
    await pointer('pointermove', 60, 105);
    const frame = screen.element.querySelector<HTMLElement>('.shop-story-viewer__frames')!;
    assert.notEqual(frame.style.getPropertyValue('--story-pull-x'), '0px');
    assert.ok(frame.classList.contains('is-holding'));
    await pointer('pointercancel', 60, 105);
    assert.equal(frame.style.getPropertyValue('--story-pull-x'), '');
    assert.deepEqual(state.steps, []);
    await pointer('pointerdown', 180, 100);
    await screen.render({ ...state.props, index: 1 });
    await pointer('pointerup', 60, 105);
    assert.deepEqual(state.steps, [], 'an interrupted gesture from the previous artwork does not navigate');
    assert.ok(!frame.classList.contains('is-holding'));
  } finally { await screen.unmount(); }
});

test('focusing story actions pauses automatic progress while preserving keyboard navigation', async () => {
  const state = fixture(false);
  const screen = await mount(state.StoryViewer, state.props);
  try {
    await act(async () => screen.element.querySelector<HTMLButtonElement>('.shop-story-viewer__cta')!.focus());
    assert.equal(screen.element.querySelector('.shop-story-viewer__pause')?.getAttribute('aria-pressed'), 'true');
    await act(async () => document.activeElement!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    assert.deepEqual(state.steps, [1]);
  } finally { await screen.unmount(); }
});

test("a story change keeps the dialog and focused controls while only decorative art overlaps", async () => {
  const state = fixture(false);
  const screen = await mount(state.StoryViewer, state.props);
  try {
    const dialog = screen.element.querySelector('[role="dialog"]');
    const next = screen.element.querySelector<HTMLButtonElement>('[aria-label="Próximo story"]')!;
    next.focus();
    await screen.render({ ...state.props, index: 1 });
    assert.equal(screen.element.querySelector('[role="dialog"]'), dialog);
    assert.equal(document.activeElement, next);
    assert.equal(screen.element.querySelectorAll('[role="dialog"]').length, 1);
    assert.equal(screen.element.querySelectorAll('.shop-story-viewer__cta').length, 1);
    assert.equal(screen.element.querySelector('.shop-story-viewer__frames')?.getAttribute('aria-hidden'), 'true');
    assert.ok(screen.element.querySelector('.shop-story-viewer__art.is-leaving'));
    assert.ok(screen.element.querySelector('.shop-story-viewer__art.is-arriving'));
    assert.deepEqual(state.seen, ['s1', 's2']);
    await click(screen.element.querySelector('.shop-story-viewer__cta'));
    assert.deepEqual(state.called, ['close', 'category']);
    await screen.render({ ...state.props, index: 0 });
    assert.ok(screen.element.querySelector('.shop-story-viewer__frames.is-previous'));
    assert.deepEqual(state.seen, ['s1', 's2', 's1']);
  } finally {
    await screen.unmount();
  }
});

test("reduced motion changes stories immediately without retaining the previous artwork", async () => {
  const state = fixture();
  const screen = await mount(state.StoryViewer, state.props);
  try {
    await screen.render({ ...state.props, index: 1 });
    assert.equal(screen.element.querySelector('.shop-story-viewer__art.is-leaving'), null);
    assert.equal(screen.element.querySelector('.shop-story-viewer__art.is-arriving'), null);
    assert.equal(screen.element.querySelector('.shop-story-viewer__pause')?.getAttribute('aria-pressed'), 'true');
    assert.equal(screen.element.querySelector('.shop-story-viewer__copy h3')?.textContent, 'Peixes');
    assert.deepEqual(state.steps, []);
  } finally {
    await screen.unmount();
  }
});
