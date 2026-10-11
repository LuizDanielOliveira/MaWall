import { Activity, Component, Suspense, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { I18nContext, I18nextProvider, useTranslation } from "react-i18next";
import { createRoot, events, extend, useThree, type Catalogue, type RenderProps, type RootState, type RootStore } from "@react-three/fiber";
import * as THREE from "three";
import { useSectionResourceOwner } from "../../lib/section-resource-owner";
import { SectionResourceOwner, SectionResourceScope } from "../../lib/section-resource-scope";

type CanvasProps = RenderProps<HTMLCanvasElement> & { children: ReactNode };
type Payload = CanvasProps & { language: { i18n: ReturnType<typeof useTranslation>["i18n"]; defaultNS?: string | string[] } };

class RootErrorBoundary extends Component<{ children: ReactNode; report: (error: unknown) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { this.props.report(error); }
  render() { return this.state.failed ? null : this.props.children; }
}

function PendingRoot({ report }: { report: (promise: Promise<never> | false) => void }) {
  useLayoutEffect(() => {
    report(new Promise<never>(() => {}));
    return () => report(false);
  }, [report]);
  return null;
}

function CommittedRoot({ commit, revision }: { commit: (state: RootState, revision: number) => void; revision: number }) {
  const get = useThree(state => state.get);
  useLayoutEffect(() => commit(get(), revision), [commit, revision, get]);
  return null;
}

/** The manager above SectionSwap owns disposal; this record owns one native canvas. */
function createCanvasResource(
  canvas: HTMLCanvasElement,
  container: HTMLDivElement,
  initial: Payload,
  reportError: (error: unknown) => void,
  reportBlock: (promise: Promise<never> | false) => void,
) {
  const root = createRoot(canvas);
  let store: RootStore | null = null;
  let payload = initial;
  let revision = 0;
  let visible = false;
  let sectionActive = true;
  let disposed = false;
  let configured = false;
  let rendered = false;
  let pending = Promise.resolve();
  let failure: unknown = null;
  const pointers = new Set<number>();
  const pointerDown = (event: PointerEvent) => { pointers.add(event.pointerId); };
  const pointerDone = (event: PointerEvent) => { pointers.delete(event.pointerId); };
  container.addEventListener("pointerdown", pointerDown, true);
  container.addEventListener("pointerup", pointerDone, true);
  container.addEventListener("pointercancel", pointerDone, true);
  container.addEventListener("lostpointercapture", pointerDone, true);
  const error = (cause: unknown) => {
    failure = cause;
    if (!disposed && visible) reportError(cause);
  };
  const block = (promise: Promise<never> | false) => { if (!disposed) reportBlock(promise); };
  const pointerMissed = (event: MouseEvent) => payload.onPointerMissed?.(event);
  const contextLost = () => error(new Error("The salon graphics context was lost."));
  canvas.addEventListener("webglcontextlost", contextLost);

  // A renderer resolving after eviction must not bring its old root back to life.
  const originalGl = initial.gl;
  const gl = typeof originalGl === "function" ? async (defaults: Parameters<typeof originalGl>[0]) => {
    const renderer = await originalGl(defaults);
    if (disposed) {
      const releasable = renderer as { dispose?: () => void; forceContextLoss?: () => void };
      releasable.dispose?.();
      releasable.forceContextLoss?.();
      return new Promise<never>(() => {});
    }
    return renderer;
  } : originalGl;

  const commit = (state: RootState, current: number) => {
    if (disposed || current !== revision) return;
    block(false);
    if (!visible || !sectionActive) return;
    state.events.connect?.(container);
    state.setEvents({ enabled: true });
    state.setFrameloop(payload.frameloop ?? "demand");
    state.invalidate();
  };
  const tree = (shown: boolean, current: number) => (
    <I18nextProvider i18n={payload.language.i18n} defaultNS={payload.language.defaultNS}>
      <RootErrorBoundary report={error}>
        <Activity mode={shown ? "visible" : "hidden"}>
          <Suspense fallback={<PendingRoot report={block} />}>
            {payload.children}
            <CommittedRoot commit={commit} revision={current} />
          </Suspense>
        </Activity>
      </RootErrorBoundary>
    </I18nextProvider>
  );
  const pause = () => {
    const state = store?.getState();
    if (!state) return;
    // Finish an actual in-progress gesture before OrbitControls disconnects;
    // reconnecting must not inherit a pointer which ended while hidden.
    for (const pointerId of [...pointers]) {
      canvas.dispatchEvent(new PointerEvent("pointercancel", { pointerId, bubbles: true }));
    }
    pointers.clear();
    state.setFrameloop("never");
    state.setEvents({ enabled: false });
    state.events.disconnect?.();
  };
  return {
    connected: () => canvas.isConnected,
    update(next: Payload, size: { width: number; height: number; top: number; left: number }) {
      if (disposed) return;
      payload = next;
      visible = true;
      if (failure) { reportError(failure); return; }
      const current = ++revision;
      // Serial configuration avoids two async factories for the same canvas.
      // Superseded/hidden work never renders or reconnects event handlers.
      pending = pending.then(async () => {
        if (disposed || !visible || !sectionActive || current !== revision || size.width <= 0 || size.height <= 0) return;
        const state = store?.getState();
        await root.configure({
          ...next,
          gl,
          events: next.events ?? events,
          camera: configured && state ? state.camera : next.camera,
          // DOMRect dimensions are prototype getters. Fiber merges size with
          // object spread, so provide enumerable values instead of the DOMRect.
          size: { width: size.width, height: size.height, top: size.top, left: size.left },
          frameloop: "never",
          onPointerMissed: pointerMissed,
          onCreated: next.onCreated,
        });
        configured = true;
        if (disposed || !visible || !sectionActive || current !== revision) { pause(); return; }
        store = root.render(tree(true, current));
        rendered = true;
      }).catch(error);
    },
    suspend() {
      // A DOM Suspense boundary disconnects layout effects too. Keep the inner
      // fallback alive so its resolution can release the outer suspension.
      if (disposed) return;
      visible = false;
      pause();
    },
    setSectionActive(active: boolean) {
      if (disposed || active === sectionActive) return;
      sectionActive = active;
      if (active) return;
      visible = false;
      revision += 1;
      pause();
      block(false);
      if (rendered) root.render(tree(false, revision));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      visible = false;
      revision += 1;
      pause();
      canvas.removeEventListener("webglcontextlost", contextLost);
      container.removeEventListener("pointerdown", pointerDown, true);
      container.removeEventListener("pointerup", pointerDone, true);
      container.removeEventListener("pointercancel", pointerDone, true);
      container.removeEventListener("lostpointercapture", pointerDone, true);
      // R3F's normal disposal retains its own 500ms cleanup; it runs only when
      // this lease leaves the authorized list, its DOM is removed, or owner dies.
      root.unmount();
    },
  };
}

function NativeStudioCanvas(props: CanvasProps) {
  const owner = useSectionResourceOwner();
  if (!owner) throw new Error("Studio canvas requires a resource owner.");
  const { manager, section } = owner;
  // Match Fiber Canvas's built-in catalogue registration. THREE also exports
  // utility objects, which remain unused unless requested as scene elements.
  useMemo(() => extend(THREE as unknown as Catalogue), []);
  const { i18n } = useTranslation();
  // I18nextProvider includes defaultNS at runtime; its public context type
  // currently declares only i18n. Preserve the optional namespace in the bridge.
  const languageContext = useContext(I18nContext) as Payload["language"] | undefined;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const resourceRef = useRef<ReturnType<typeof createCanvasResource> | null>(null);
  const latest = useRef<Payload>({ ...props, language: { i18n, defaultNS: languageContext?.defaultNS } });
  const [error, setError] = useState<unknown>(null);
  const [block, setBlock] = useState<Promise<never> | false>(false);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const resource = manager.acquire(section, canvas, () =>
      createCanvasResource(canvas, container, latest.current, setError, setBlock));
    resourceRef.current = resource;
    let active = true;
    const resize = () => { if (active) resource.update(latest.current, container.getBoundingClientRect()); };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", resize, { capture: true, passive: true });
    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", resize, true);
      resource.suspend();
      // Activity retains connected DOM. A real canvas replacement/removal has
      // no future effects to release it; hidden-section eviction is reconciled
      // separately by the owner above Activity.
      queueMicrotask(() => { if (!canvas.isConnected) manager.release(canvas, resource); });
    };
  }, [manager, section]);
  useLayoutEffect(() => {
    latest.current = { ...props, language: { i18n, defaultNS: languageContext?.defaultNS } };
    const container = containerRef.current;
    if (container) resourceRef.current?.update(latest.current, container.getBoundingClientRect());
  });
  if (error) throw error;
  if (block) throw block;
  return <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
    <div ref={containerRef} style={{ width: "100%", height: "100%" }}>
      <canvas ref={canvasRef} style={{ display: "block" }} />
    </div>
  </div>;
}

/** Standalone editor/preview has the same lifetime contract without a dashboard. */
export function StudioRetainedCanvas(props: CanvasProps) {
  const owner = useSectionResourceOwner();
  return owner ? <NativeStudioCanvas {...props} /> :
    <SectionResourceOwner sections={STANDALONE_SECTIONS} activeSection="studio">
      <SectionResourceScope section="studio"><NativeStudioCanvas {...props} /></SectionResourceScope>
    </SectionResourceOwner>;
}
const STANDALONE_SECTIONS = ["studio"];
