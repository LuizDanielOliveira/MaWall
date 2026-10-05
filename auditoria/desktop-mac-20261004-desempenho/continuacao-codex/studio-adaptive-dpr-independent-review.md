# Studio adaptive DPR — independent static review

2026-10-05. Pending patch 55373d04cc1a74ed9462a9ff70d330dc0376d3f42b242a6f37b6e91d6ae9eb83 reviewed without execution. Static approval; root applied it separately. No GPU/performance PASS is claimed here.

The installed Fiber calculateDpr function uses exactly the proposed native density fallback and range clamp. Its public setDpr updates viewport.dpr but keeps the first nonzero initialDpr. Installed Drei AdaptiveDpr scales that lifetime initial value and writes it back during cleanup, so a retained root with a changed full/lite policy can restore obsolete density.

The new controller shares the exact policy object/value with StudioRetainedCanvas, scales by performance.current and calls only public setDpr when target differs. Subscribing to effective viewport.dpr covers configure restoring the base while a gesture remains regressed. That store update affects the controller, not NativeStudioCanvas's DOM layout effects; there is no self-triggered configure loop. Its layout effect appears before CommittedRoot's layout effect in the committed subtree, so the retained root's draw enable follows the DPR correction.

Resize and a rearmed resolution MediaQueryList cover active density changes; useSyncExternalStore refreshes the snapshot on Activity reconnect. Cleanup disconnects listeners without restoring stale DPR. Hidden Activity therefore cannot write an obsolete base. There are no new timers, RAF loops, renderers, financial/authority changes, or private Fiber field writes. The existing .55 / 180ms performance contract is retained. Full range [1,1.5], lite 1, and the same no-MSAA renderer policy remain intact.

Five pending tests use real React/Activity with an explicit external-store reproduction of Fiber's public DPR contract, plus actual scene wiring checks. They cover active/hidden policy changes, gesture regression/recovery, 1x/2x resize and resolution events, configure correction, idle equality and unmount cleanup. Native WebGL still must prove reveal pixels, drawing-buffer density, gesture recovery and idle behavior. Tests were not executed by this reviewer.

Read sources: StudioAdaptiveDpr.tsx; StudioRetainedCanvas.tsx; SalonStudioScene.tsx; installed Fiber dist/events-156d8d12.esm.js lines 93-98, 1077-1085, 15823; installed Drei core/AdaptiveDpr.js.
